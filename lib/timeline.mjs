import { dayKey, weekStart, addWeeks } from './time.mjs';
import { levelFromXp, stageFromLevel } from './engine.mjs';

// Becoming Timeline (spec §7.3): factual template sentences only (§8.8) —
// the user's own words (annotations, audits) carry the story. Timeline
// markers are generated idempotently after each scan; timeline_annotations,
// constitution_versions, and drift_reviews are append-only (§8.9).

function addEvent(db, ts, kind, refId, text) {
  db.prepare(
    'INSERT INTO timeline_events (ts, kind, ref_id, template_text) VALUES (?, ?, ?, ?)'
  ).run(ts, kind, refId, text);
}

function marker(db, key) {
  return {
    seen: () => !!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key),
    set: (value = '1') => db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, value),
    get: () => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null,
  };
}

export function syncTimeline(db, now = Date.now()) {
  const nowIso = new Date(now).toISOString();

  // Milestone awards → chapters (idempotent via marker per milestone id).
  const milestones = db.prepare(
    `SELECT m.id, m.skill_id, m.kind, m.awarded_ts, m.bonus_xp, s.name, s.unit
     FROM milestones_awarded m JOIN skills s ON s.id = m.skill_id`
  ).all();
  for (const m of milestones) {
    const mk = marker(db, `tl_milestone_${m.id}`);
    if (mk.seen()) continue;
    const text = m.kind.startsWith('volume_')
      ? `${m.name}: ${Number(m.kind.slice(7)).toLocaleString()} lifetime ${m.unit}s reached`
      : `${m.name}: 5 consecutive weeks with 3+ evidence events, window ended ${m.kind.slice(12)}`;
    addEvent(db, m.awarded_ts, 'milestone', m.id, text);
    mk.set();
  }

  // Stage changes → chapters (compare current stage to last recorded).
  const skills = db.prepare(`SELECT id, name FROM skills WHERE status != 'retired'`).all();
  for (const s of skills) {
    const totalXp =
      db.prepare('SELECT COALESCE(SUM(effective_xp),0) AS x FROM evidence_events WHERE skill_id = ?').get(s.id).x
      + db.prepare('SELECT COALESCE(SUM(bonus_xp),0) AS x FROM milestones_awarded WHERE skill_id = ?').get(s.id).x;
    const level = levelFromXp(totalXp);
    const stage = stageFromLevel(level);
    const mk = marker(db, `tl_stage_${s.id}`);
    const last = mk.get();
    if (stage !== 'Novice' && stage !== last) {
      addEvent(db, nowIso, 'stage', null, `${s.name} reached ${stage} — level ${level}`);
      mk.set(stage);
    }
  }

  // Pillar crossovers: total-XP order changes (§7.3).
  const order = db.prepare(
    `SELECT s.pillar, COALESCE(SUM(e.effective_xp),0) AS xp
     FROM skills s LEFT JOIN evidence_events e ON e.skill_id = s.id
     GROUP BY s.pillar ORDER BY xp DESC`
  ).all().map((r) => r.pillar).join('>');
  const orderMk = marker(db, 'tl_pillar_order');
  const prevOrder = orderMk.get();
  if (prevOrder && prevOrder !== order) {
    addEvent(db, nowIso, 'crossover', null, `Pillar order by total XP changed: ${order.replaceAll('>', ' > ')}`);
  }
  orderMk.set(order);

  // Regime changes (§7.3): weekly evidence rate sustained ≥2× or ≤0.5× the
  // prior 12-week average, for 12 weeks — marked only after the hold.
  const wk = weekStart(now);
  for (const s of skills) {
    const rows = db.prepare('SELECT ts FROM evidence_events WHERE skill_id = ?').all(s.id);
    if (rows.length < 24) continue;
    const per = new Map();
    for (const r of rows) per.set(weekStart(r.ts), (per.get(weekStart(r.ts)) || 0) + 1);
    let recent = 0, prior = 0;
    for (let i = 1; i <= 12; i++) recent += per.get(addWeeks(wk, -i)) || 0;
    for (let i = 13; i <= 24; i++) prior += per.get(addWeeks(wk, -i)) || 0;
    if (prior === 0) continue;
    const ratio = recent / prior;
    const mk = marker(db, `tl_regime_${s.id}`);
    const lastMark = mk.get(); // week of last regime chapter
    const cooled = !lastMark || lastMark <= addWeeks(wk, -12);
    if (cooled && ratio >= 2) {
      addEvent(db, nowIso, 'regime_change', null,
        `${s.name} weekly evidence rate held at ${ratio.toFixed(1)}× its prior 12-week average for 12 weeks`);
      mk.set(wk);
    } else if (cooled && ratio <= 0.5) {
      addEvent(db, nowIso, 'regime_change', null,
        `${s.name} weekly evidence rate held at ${ratio.toFixed(1)}× its prior 12-week average for 12 weeks`);
      mk.set(wk);
    }
  }
}

export function annotate(db, text, now = Date.now()) {
  if (!text?.trim()) throw new Error('annotation text required');
  const ts = new Date(now).toISOString();
  const res = db.prepare('INSERT INTO timeline_annotations (ts, text) VALUES (?, ?)').run(ts, text.trim());
  addEvent(db, ts, 'annotation', Number(res.lastInsertRowid), text.trim());
}

export function timelineFeed(db, limit = 200) {
  return db.prepare(
    'SELECT ts, kind, ref_id, template_text FROM timeline_events ORDER BY ts DESC, id DESC LIMIT ?'
  ).all(limit);
}

// --- North Star (§7.2): versioned append-only constitution -------------------

export function constitutionVersions(db) {
  return db.prepare('SELECT * FROM constitution_versions ORDER BY id DESC').all();
}

export function addConstitutionVersion(db, payload, now = Date.now()) {
  const ts = new Date(now).toISOString();
  const res = db.prepare(
    'INSERT INTO constitution_versions (ts, q_become, q_why, q_life, q_principles) VALUES (?, ?, ?, ?, ?)'
  ).run(ts, payload.q_become ?? '', payload.q_why ?? '', payload.q_life ?? '', payload.q_principles ?? '');
  addEvent(db, ts, 'constitution', Number(res.lastInsertRowid),
    `North Star version ${res.lastInsertRowid} recorded`);
}

// --- Retirement (§7.6): graduation, not failure -------------------------------

export function retireSkill(db, skillId, now = Date.now()) {
  const skill = db.prepare(`SELECT * FROM skills WHERE id = ? AND status != 'retired'`).get(skillId);
  if (!skill) throw new Error('no active skill with that id');
  const ts = new Date(now).toISOString();
  db.prepare(`UPDATE skills SET status = 'retired', retired_ts = ? WHERE id = ?`).run(ts, skillId);
  const totalXp =
    db.prepare('SELECT COALESCE(SUM(effective_xp),0) AS x FROM evidence_events WHERE skill_id = ?').get(skillId).x
    + db.prepare('SELECT COALESCE(SUM(bonus_xp),0) AS x FROM milestones_awarded WHERE skill_id = ?').get(skillId).x;
  const volume = db.prepare(
    'SELECT COUNT(*) AS n FROM evidence_events WHERE skill_id = ? AND effective_xp > 0'
  ).get(skillId).n;
  const first = db.prepare('SELECT MIN(ts) AS t FROM evidence_events WHERE skill_id = ?').get(skillId).t;
  const stage = stageFromLevel(levelFromXp(totalXp));
  const span = first ? `${first.slice(0, 4)}–${ts.slice(0, 4)}` : ts.slice(0, 4);
  addEvent(db, ts, 'retirement', null,
    `Retired: ${skill.name} — ${stage}, ${volume.toLocaleString()} lifetime ${skill.unit}s, ${span}`);
}

export function reactivateSkill(db, skillId, now = Date.now()) {
  const skill = db.prepare(`SELECT * FROM skills WHERE id = ? AND status = 'retired'`).get(skillId);
  if (!skill) throw new Error('no retired skill with that id');
  db.prepare(`UPDATE skills SET status = 'active', retired_ts = NULL WHERE id = ?`).run(skillId);
  addEvent(db, new Date(now).toISOString(), 'retirement', null,
    `Reactivated: ${skill.name} — level resumes where frozen, momentum restarts at 1.00x`);
}

// --- Drift Review (§7.7): juxtaposition, not judgment --------------------------

const SEASON_WINDOW_DAYS = 21;

export function driftWindow(db, now = Date.now()) {
  const mk = marker(db, 'season_start');
  let start = mk.get();
  if (!start) { start = dayKey(now); mk.set(start); }
  const [y, m, d] = start.split('-').map(Number);
  const today = new Date(`${dayKey(now)}T12:00:00Z`);
  const startDate = new Date(Date.UTC(y, m - 1, d, 12));
  // First close is a full year after the season began; then annually.
  const anniversary = new Date(Date.UTC(y + 1, m - 1, d, 12));
  while (anniversary <= startDate || anniversary < today) {
    anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
  }
  const daysUntil = Math.round((anniversary - today) / 86400000);
  return { seasonStart: start, daysUntilSeasonClose: daysUntil, open: daysUntil <= SEASON_WINDOW_DAYS };
}

export function driftData(db, now = Date.now()) {
  const constitution = db.prepare('SELECT * FROM constitution_versions ORDER BY id DESC LIMIT 1').get() ?? null;
  const since = new Date(new Date(now).getTime() - 365 * 86400000).toISOString();
  const votes = db.prepare(
    `SELECT s.pillar, s.name, COUNT(*) AS n FROM evidence_events e
     JOIN skills s ON s.id = e.skill_id WHERE e.ts >= ? AND s.status = 'active'
     GROUP BY s.id ORDER BY n DESC`
  ).all(since);
  const total = votes.reduce((a, r) => a + r.n, 0) || 1;
  const lifeCategories = db.prepare(
    'SELECT DISTINCT category FROM life_entries WHERE ts >= ?'
  ).all(since).map((r) => r.category);
  const promises = db.prepare('SELECT status, COUNT(*) AS n FROM promises GROUP BY status').all();
  return {
    constitution,
    voteShare: votes.map((v) => ({ ...v, share: Math.round((v.n / total) * 100) })),
    lifeCategoriesPresent: lifeCategories,
    lifeCategoriesAbsent: ['relationships', 'family', 'friends', 'dating', 'travel', 'nature', 'creativity', 'music']
      .filter((c) => !lifeCategories.includes(c)),
    promises,
    limitation: 'This review can only see measured drift; drift that leaves no evidence will not appear here.',
  };
}

export function saveDriftAnswer(db, answer, now = Date.now()) {
  if (!answer?.trim()) throw new Error('the question is answered in your words — they are required');
  const constitution = db.prepare('SELECT id FROM constitution_versions ORDER BY id DESC LIMIT 1').get();
  const ts = new Date(now).toISOString();
  const season = dayKey(now).slice(0, 4);
  db.prepare(
    'INSERT INTO drift_reviews (season, constitution_version_id, evidence_snapshot, user_answer) VALUES (?, ?, ?, ?)'
  ).run(season, constitution?.id ?? 0, JSON.stringify(driftData(db, now).voteShare), answer.trim());
  addEvent(db, ts, 'season', null, `Drift review recorded for season ${season}`);
}
