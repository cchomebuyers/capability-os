import {
  dayKey, weekStart, monthKey, addWeeks, toUtcIso,
} from './time.mjs';

// ---------------------------------------------------------------------------
// Levels & stages (spec §3.3, §3.5)
// ---------------------------------------------------------------------------

export function xpToReachLevel(n, coefficient = 100) {
  return Math.round(coefficient * Math.pow(n, 1.6));
}

export function levelFromXp(xp, coefficient = 100) {
  let n = 0;
  while (xpToReachLevel(n + 1, coefficient) <= xp) n++;
  return n;
}

const STAGE_BANDS = [
  [50, 'Master'], [40, 'Expert'], [30, 'Professional'], [20, 'Craftsman'],
  [10, 'Practitioner'], [5, 'Apprentice'], [0, 'Novice'],
];

export function stageFromLevel(level) {
  for (const [min, name] of STAGE_BANDS) if (level >= min) return name;
  return 'Novice';
}

// Teacher/Steward (§3.5) require contribution evidence, not accumulation.
// Steward's "artifact still active/in use ≥1 year after creation" is not
// machine-verifiable in phases 1–2; the closest computable condition used
// here is a contribution event ≥1 year old.
export function stageForSkill(db, skillId, level) {
  const base = stageFromLevel(level);
  if (base !== 'Master') return base;
  const rows = db.prepare(
    `SELECT ts FROM evidence_events
     WHERE skill_id = ? AND json_extract(meta, '$.type') = 'contribution'`
  ).all(skillId);
  if (rows.length < 3) return 'Master';
  const yearAgo = new Date(Date.now() - 365 * 86400000).toISOString();
  const hasAgedArtifact = rows.some((r) => r.ts <= yearAgo);
  return hasAgedArtifact ? 'Steward' : 'Teacher';
}

// ---------------------------------------------------------------------------
// Momentum & hygiene gate (spec §3.2)
// ---------------------------------------------------------------------------

// activeWeeks counts the 6 completed calendar weeks before the event's week.
export function momentumFromActiveWeeks(activeWeeks) {
  return 1.0 + 0.25 * activeWeeks;
}

export function gateFromScore(hygieneScore) {
  return 0.5 + 0.5 * hygieneScore;
}

// Hygiene gate for events occurring in week `week`, from the prior week's
// reconciliation (§2.2). Before the first-ever completed weekly review the
// gate is 1.0 (there was no review to skip); after that, a week with no
// hygiene rows means the review was skipped → gate capped at 0.75.
function computeGateForWeek(db, week) {
  const prev = addWeeks(week, -1);
  const rows = db.prepare('SELECT met FROM hygiene_weeks WHERE week_start = ?').all(prev);
  if (rows.length > 0) {
    const score = rows.filter((r) => r.met).length / rows.length;
    return gateFromScore(score);
  }
  const firstReview = db.prepare(
    'SELECT MIN(week_start) AS w FROM weekly_reviews WHERE completed_ts IS NOT NULL'
  ).get();
  if (firstReview && firstReview.w && firstReview.w <= prev) return 0.75;
  return 1.0;
}

// ---------------------------------------------------------------------------
// Daily caps (spec §8.2) & contribution monthly cap (§3.5)
// ---------------------------------------------------------------------------

const GIT_COMMITS_PER_REPO_PER_DAY = 3;
const VAULT_FILES_PER_DAY = 5;
const PHOTOS_PER_BODY_SKILL_PER_DAY = 1;
const CONTRIBUTIONS_PER_MONTH = 2;

// ---------------------------------------------------------------------------
// Ingest — the ONLY path that inserts evidence_events (§8.1). Called
// exclusively by adapters (and test fixtures acting as adapters).
// ---------------------------------------------------------------------------

// Per-batch tally state, preloaded from the DB once so historical backfills
// don't re-query per event.
function loadTallies(db) {
  const weekCounts = new Map();   // skillId -> Map(weekStart -> n)
  const gitRepoDay = new Map();   // `${repo}|${day}` -> n
  const vaultDay = new Map();     // day -> n
  const contribMonth = new Map(); // month -> n
  const photoSkillDay = new Map();// `${skillId}|${day}` -> n
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  const rows = db.prepare(
    `SELECT adapter_id, skill_id, ts,
            json_extract(meta, '$.repo') AS repo,
            json_extract(meta, '$.type') AS type
     FROM evidence_events`
  ).all();
  for (const r of rows) {
    const day = dayKey(r.ts);
    const wk = weekStart(r.ts);
    if (!weekCounts.has(r.skill_id)) weekCounts.set(r.skill_id, new Map());
    bump(weekCounts.get(r.skill_id), wk);
    if (r.adapter_id === 'git') bump(gitRepoDay, `${r.repo}|${day}`);
    if (r.adapter_id === 'vault') {
      bump(vaultDay, day);
      if (r.type === 'contribution') bump(contribMonth, monthKey(r.ts));
    }
    if (r.adapter_id === 'photos') bump(photoSkillDay, `${r.skill_id}|${day}`);
  }
  return { weekCounts, gitRepoDay, vaultDay, contribMonth, photoSkillDay, bump };
}

function isCapped(tallies, ev, day, month) {
  if (ev.adapterId === 'git') {
    const repo = ev.meta?.repo ?? '';
    return (tallies.gitRepoDay.get(`${repo}|${day}`) || 0) >= GIT_COMMITS_PER_REPO_PER_DAY;
  }
  if (ev.adapterId === 'vault') {
    if ((tallies.vaultDay.get(day) || 0) >= VAULT_FILES_PER_DAY) return true;
    if (ev.meta?.type === 'contribution'
      && (tallies.contribMonth.get(month) || 0) >= CONTRIBUTIONS_PER_MONTH) return true;
    return false;
  }
  if (ev.adapterId === 'photos') {
    return (tallies.photoSkillDay.get(`${ev.skillId}|${day}`) || 0) >= PHOTOS_PER_BODY_SKILL_PER_DAY;
  }
  return false;
}

function recordTally(tallies, ev, day, month, wk) {
  const { bump } = tallies;
  if (!tallies.weekCounts.has(ev.skillId)) tallies.weekCounts.set(ev.skillId, new Map());
  bump(tallies.weekCounts.get(ev.skillId), wk);
  if (ev.adapterId === 'git') bump(tallies.gitRepoDay, `${ev.meta?.repo ?? ''}|${day}`);
  if (ev.adapterId === 'vault') {
    bump(tallies.vaultDay, day);
    if (ev.meta?.type === 'contribution') bump(tallies.contribMonth, month);
  }
  if (ev.adapterId === 'photos') bump(tallies.photoSkillDay, `${ev.skillId}|${day}`);
}

function activeWeeksAt(tallies, skillId, eventWeek) {
  const counts = tallies.weekCounts.get(skillId);
  if (!counts) return 0;
  let n = 0;
  for (let i = 1; i <= 6; i++) {
    if ((counts.get(addWeeks(eventWeek, -i)) || 0) >= 1) n++;
  }
  return n;
}

// events: [{ adapterId, skillId, externalId, ts, meta, baseXp? }]
// baseXp defaults to the skill's base_xp; contribution events pass 40 (§3.5).
export function ingestEvents(db, events) {
  const summary = { found: events.length, inserted: 0, duplicate: 0, capped: 0, skillsTouched: new Set() };
  if (events.length === 0) return finishSummary(db, summary);

  const tallies = loadTallies(db);
  const gateCache = new Map();
  const skillBase = new Map(
    db.prepare('SELECT id, base_xp FROM skills').all().map((s) => [s.id, s.base_xp])
  );
  const exists = db.prepare(
    'SELECT 1 FROM evidence_events WHERE adapter_id = ? AND external_id = ?'
  );
  const insert = db.prepare(
    `INSERT INTO evidence_events
       (adapter_id, external_id, skill_id, ts, base_xp, momentum, hygiene_gate, effective_xp, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const sorted = [...events]
    .map((e) => ({ ...e, ts: toUtcIso(e.ts) }))
    .sort((a, b) => a.ts.localeCompare(b.ts));

  for (const ev of sorted) {
    if (!skillBase.has(ev.skillId)) continue; // unknown skill: adapter bug, drop
    if (exists.get(ev.adapterId, ev.externalId)) { summary.duplicate++; continue; }

    const day = dayKey(ev.ts);
    const month = monthKey(ev.ts);
    const wk = weekStart(ev.ts);
    const baseXp = ev.baseXp ?? skillBase.get(ev.skillId);
    const momentum = momentumFromActiveWeeks(activeWeeksAt(tallies, ev.skillId, wk));
    if (!gateCache.has(wk)) gateCache.set(wk, computeGateForWeek(db, wk));
    const gate = gateCache.get(wk);
    const capped = isCapped(tallies, ev, day, month);
    const effectiveXp = capped ? 0 : Math.round(baseXp * momentum * gate);

    insert.run(
      ev.adapterId, ev.externalId, ev.skillId, ev.ts,
      baseXp, momentum, gate, effectiveXp,
      ev.meta ? JSON.stringify(ev.meta) : null
    );
    recordTally(tallies, ev, day, month, wk);
    summary.inserted++;
    if (capped) summary.capped++;
    summary.skillsTouched.add(ev.skillId);
  }

  return finishSummary(db, summary);
}

function finishSummary(db, summary) {
  for (const skillId of summary.skillsTouched) detectMilestones(db, skillId);
  summary.skillsTouched = [...summary.skillsTouched];
  return summary;
}

// ---------------------------------------------------------------------------
// Compound bonuses (spec §3.4) — detection is idempotent; each award is a
// milestones_awarded row and awards are keyed so rescans never duplicate.
// ---------------------------------------------------------------------------

const VOLUME_TIERS = [100, 250, 500, 1000, 2500];

export function detectMilestones(db, skillId) {
  const nowIso = new Date().toISOString();
  const skill = db.prepare('SELECT base_xp FROM skills WHERE id = ?').get(skillId);
  if (!skill) return;

  // Volume milestones — lifetime units = uncapped evidence events (capped
  // events are stored but worthless, §8.2, and do not farm milestones).
  const volume = db.prepare(
    'SELECT COUNT(*) AS n FROM evidence_events WHERE skill_id = ? AND effective_xp > 0'
  ).get(skillId).n;
  const awarded = new Set(
    db.prepare('SELECT kind FROM milestones_awarded WHERE skill_id = ?').all(skillId)
      .map((r) => r.kind)
  );
  const insertMilestone = db.prepare(
    'INSERT INTO milestones_awarded (skill_id, kind, awarded_ts, bonus_xp) VALUES (?, ?, ?, ?)'
  );
  VOLUME_TIERS.forEach((tier, i) => {
    const kind = `volume_${tier}`;
    if (volume >= tier && !awarded.has(kind)) {
      insertMilestone.run(skillId, kind, nowIso, 25 * (i + 1));
    }
  });

  // Consistency window: ≥3 events/week for 5 consecutive calendar weeks →
  // bonus 10 × base XP; re-armable after a 1-week cooldown (next window may
  // start no earlier than 2 weeks after the last awarded window's end).
  const rows = db.prepare('SELECT ts FROM evidence_events WHERE skill_id = ?').all(skillId);
  if (rows.length === 0) return;
  const perWeek = new Map();
  for (const r of rows) {
    const wk = weekStart(r.ts);
    perWeek.set(wk, (perWeek.get(wk) || 0) + 1);
  }
  const weeks = [...perWeek.keys()].sort();
  const firstWeek = weeks[0];
  const lastWeek = weeks[weeks.length - 1];

  // Consistency awards store the window-end week in `kind` for idempotence.
  const priorEnds = db.prepare(
    `SELECT kind FROM milestones_awarded WHERE skill_id = ? AND kind LIKE 'consistency_%'`
  ).all(skillId).map((r) => r.kind.slice('consistency_'.length)).sort();
  let lastEnd = priorEnds.length ? priorEnds[priorEnds.length - 1] : null;

  let streak = 0;
  for (let wk = firstWeek; wk <= lastWeek; wk = addWeeks(wk, 1)) {
    streak = (perWeek.get(wk) || 0) >= 3 ? streak + 1 : 0;
    if (streak >= 5) {
      const windowStart = addWeeks(wk, -4);
      if (lastEnd === null || windowStart >= addWeeks(lastEnd, 2)) {
        insertMilestone.run(skillId, `consistency_${wk}`, nowIso, 10 * skill.base_xp);
        lastEnd = wk;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Read-time state (spec §6: levels/momentum/totals always computed from
// evidence_events; milestone bonus XP counts toward totals).
// ---------------------------------------------------------------------------

function skillTotalXp(db, skillId) {
  const evXp = db.prepare(
    'SELECT COALESCE(SUM(effective_xp), 0) AS x FROM evidence_events WHERE skill_id = ?'
  ).get(skillId).x;
  const bonusXp = db.prepare(
    'SELECT COALESCE(SUM(bonus_xp), 0) AS x FROM milestones_awarded WHERE skill_id = ?'
  ).get(skillId).x;
  return evXp + bonusXp;
}

function currentMomentum(db, skillId, now) {
  const wk = weekStart(now);
  const rows = db.prepare('SELECT ts FROM evidence_events WHERE skill_id = ?').all(skillId);
  const active = new Set(rows.map((r) => weekStart(r.ts)));
  let n = 0;
  for (let i = 1; i <= 6; i++) if (active.has(addWeeks(wk, -i))) n++;
  return { activeWeeks: n, value: momentumFromActiveWeeks(n) };
}

export function skillState(db, skillId, now = Date.now()) {
  const skill = db.prepare('SELECT * FROM skills WHERE id = ?').get(skillId);
  if (!skill) return null;
  const totalXp = skillTotalXp(db, skillId);
  const level = levelFromXp(totalXp);
  const volume = db.prepare(
    'SELECT COUNT(*) AS n FROM evidence_events WHERE skill_id = ? AND effective_xp > 0'
  ).get(skillId).n;
  const nextTier = VOLUME_TIERS.find((t) => t > volume) ?? null;
  return {
    id: skill.id,
    pillar: skill.pillar,
    name: skill.name,
    unit: skill.unit,
    baseXp: skill.base_xp,
    status: skill.status,
    totalXp,
    level,
    stage: stageForSkill(db, skillId, level),
    xpForCurrentLevel: xpToReachLevel(level),
    xpForNextLevel: xpToReachLevel(level + 1),
    momentum: skill.status === 'active' ? currentMomentum(db, skillId, now) : null,
    volume,
    nextVolumeMilestone: nextTier,
  };
}

export function pillarState(db, pillar, now = Date.now()) {
  const skills = db.prepare('SELECT id, status FROM skills WHERE pillar = ?').all(pillar);
  let totalXp = 0;
  const momenta = [];
  for (const s of skills) {
    totalXp += skillTotalXp(db, s.id);
    if (s.status === 'active') momenta.push(currentMomentum(db, s.id, now).value);
  }
  const level = levelFromXp(totalXp, 300); // pillar curve: 3× coefficient (§3.3)
  return {
    id: pillar,
    totalXp,
    level,
    xpForCurrentLevel: xpToReachLevel(level, 300),
    xpForNextLevel: xpToReachLevel(level + 1, 300),
    stage: stageFromLevel(level),
    avgMomentum: momenta.length
      ? Math.round((momenta.reduce((a, b) => a + b, 0) / momenta.length) * 100) / 100
      : null,
  };
}

// Votes = evidence events (§7.5). Exploring skills excluded at query level (§8.14).
export function voteCounts(db, now = Date.now()) {
  const today = dayKey(now);
  const wkStart = weekStart(now);
  const rows = db.prepare(
    `SELECT e.ts, e.skill_id, s.pillar FROM evidence_events e
     JOIN skills s ON s.id = e.skill_id
     WHERE s.status = 'active'`
  ).all();
  const counts = { today: 0, week: 0, todayByPillar: {}, weekByPillar: {} };
  for (const r of rows) {
    const d = dayKey(r.ts);
    if (d === today) {
      counts.today++;
      counts.todayByPillar[r.pillar] = (counts.todayByPillar[r.pillar] || 0) + 1;
    }
    if (weekStart(r.ts) === wkStart) {
      counts.week++;
      counts.weekByPillar[r.pillar] = (counts.weekByPillar[r.pillar] || 0) + 1;
    }
  }
  return counts;
}

export function skillDetail(db, skillId, now = Date.now()) {
  const state = skillState(db, skillId, now);
  if (!state) return null;
  const wk = weekStart(now);
  const rows = db.prepare(
    'SELECT ts FROM evidence_events WHERE skill_id = ?'
  ).all(skillId);
  const perWeek = new Map();
  for (const r of rows) {
    const w = weekStart(r.ts);
    perWeek.set(w, (perWeek.get(w) || 0) + 1);
  }
  const momentumGrid = [];
  for (let i = 6; i >= 1; i--) {
    const w = addWeeks(wk, -i);
    momentumGrid.push({ weekStart: w, events: perWeek.get(w) || 0 });
  }
  const twelveWeekChart = [];
  for (let i = 11; i >= 0; i--) {
    const w = addWeeks(wk, -i);
    twelveWeekChart.push({ weekStart: w, events: perWeek.get(w) || 0 });
  }
  const history = db.prepare(
    `SELECT id, adapter_id, external_id, ts, base_xp, momentum, hygiene_gate, effective_xp, meta
     FROM evidence_events WHERE skill_id = ? ORDER BY ts DESC LIMIT 50`
  ).all(skillId).map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));
  const milestones = db.prepare(
    'SELECT kind, awarded_ts, bonus_xp FROM milestones_awarded WHERE skill_id = ? ORDER BY awarded_ts'
  ).all(skillId);
  return { ...state, momentumGrid, twelveWeekChart, history, milestones };
}

// Today's evidence feed (§5). Exploring/retired skills excluded (§8.14).
export function todayEvents(db, now = Date.now()) {
  const today = dayKey(now);
  const floor = new Date(new Date(now).getTime() - 2 * 86400000).toISOString();
  const rows = db.prepare(
    `SELECT e.id, e.ts, e.adapter_id, e.skill_id, e.effective_xp, e.meta, s.pillar, s.name AS skill_name
     FROM evidence_events e JOIN skills s ON s.id = e.skill_id
     WHERE s.status = 'active' AND e.ts >= ? ORDER BY e.ts DESC`
  ).all(floor);
  return rows
    .filter((r) => dayKey(r.ts) === today)
    .map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));
}

// CHARACTER tile (§5): promise ratio + due-today prompts. Never feeds XP (§8.4).
export function characterSummary(db, now = Date.now()) {
  const today = dayKey(now);
  const year = today.slice(0, 4);
  const rows = db.prepare('SELECT status, due_date, description FROM promises').all();
  const thisYear = rows.filter((r) => r.due_date.startsWith(year));
  const kept = thisYear.filter((r) => r.status === 'kept').length;
  const broken = thisYear.filter((r) => r.status === 'broken').length;
  return {
    promisesKept: kept,
    promisesDue: kept + broken,
    dueToday: rows
      .filter((r) => r.status === 'open' && r.due_date === today)
      .map((r) => r.description),
  };
}

// LIFE tile (§5): days since last entry — the tile's single permitted number.
export function lifeSummary(db, now = Date.now()) {
  const last = db.prepare('SELECT ts FROM life_entries ORDER BY ts DESC LIMIT 1').get();
  if (!last) return { daysSinceLastEntry: null };
  const ms = Date.UTC(...dayKey(now).split('-').map(Number).map((v, i) => (i === 1 ? v - 1 : v)))
    - Date.UTC(...dayKey(last.ts).split('-').map(Number).map((v, i) => (i === 1 ? v - 1 : v)));
  return { daysSinceLastEntry: Math.round(ms / 86400000) };
}

// OUTCOMES tile (§5): latest recorded outcome.
export function outcomesSummary(db) {
  const last = db.prepare(
    'SELECT ts, kind, value, note FROM outcomes ORDER BY ts DESC LIMIT 1'
  ).get();
  return { latest: last ?? null };
}

export function fullState(db, now = Date.now()) {
  const pillars = ['BUILDER', 'SCHOLAR', 'BODY'].map((p) => pillarState(db, p, now));
  // Retired skills stay in the payload (Record renders them); active views
  // filter on status client-side per §7.6.
  const skills = db.prepare('SELECT id FROM skills ORDER BY pillar, id')
    .all()
    .map((s) => skillState(db, s.id, now));
  return {
    generatedAt: new Date(now).toISOString(),
    week: { start: weekStart(now) },
    pillars,
    skills,
    votes: voteCounts(db, now),
  };
}
