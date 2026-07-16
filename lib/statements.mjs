import { dayKey, weekStart, monthKey, addWeeks } from './time.mjs';
import { momentumFromActiveWeeks } from './engine.mjs';

// Identity statements (spec §7.1): falsifiable sentences with a number and a
// time window, recomputed on read, losable when no longer true. Generated
// from this fixed template grammar ONLY — no free-text path exists into them
// (§8.8), so adjectives are structurally impossible. A statement that stops
// being true simply is not returned.

function weeklyCounts(db, skillId) {
  const rows = db.prepare('SELECT ts FROM evidence_events WHERE skill_id = ?').all(skillId);
  const per = new Map();
  for (const r of rows) per.set(weekStart(r.ts), (per.get(weekStart(r.ts)) || 0) + 1);
  return per;
}

export function statementsForSkill(db, skillId, now = Date.now()) {
  const skill = db.prepare('SELECT * FROM skills WHERE id = ?').get(skillId);
  if (!skill) return [];
  const out = [];
  const wk = weekStart(now);
  const per = weeklyCounts(db, skillId);

  // Shipped {skill} evidence in {n} of the last {window} weeks
  let active12 = 0;
  for (let i = 1; i <= 12; i++) if (per.has(addWeeks(wk, -i))) active12++;
  if (active12 > 0) out.push(`Shipped ${skill.name} evidence in ${active12} of the last 12 weeks`);

  // Lifetime: {volume} {unit}
  const volume = db.prepare(
    'SELECT COUNT(*) AS n FROM evidence_events WHERE skill_id = ? AND effective_xp > 0'
  ).get(skillId).n;
  if (volume > 0) out.push(`Lifetime: ${volume.toLocaleString()} ${skill.unit}${volume === 1 ? '' : 's'}`);

  // Longest gap this year: {days} days
  const year = dayKey(now).slice(0, 4);
  const days = [...new Set(
    db.prepare('SELECT ts FROM evidence_events WHERE skill_id = ?').all(skillId)
      .map((r) => dayKey(r.ts)).filter((d) => d.startsWith(year))
  )].sort();
  if (days.length >= 2) {
    let maxGap = 0;
    for (let i = 1; i < days.length; i++) {
      const gap = (Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400000 - 1;
      if (gap > maxGap) maxGap = gap;
    }
    if (maxGap >= 1) out.push(`Longest gap this year: ${maxGap} days`);
  }

  // Current momentum held ≥{x}x for {weeks} weeks
  const momentumAt = (week) => {
    let n = 0;
    for (let i = 1; i <= 6; i++) if (per.has(addWeeks(week, -i))) n++;
    return momentumFromActiveWeeks(n);
  };
  const current = momentumAt(wk);
  if (current >= 1.5) {
    let held = 0;
    for (let w = wk; momentumAt(w) >= current && held < 52; w = addWeeks(w, -1)) held++;
    if (held >= 2) out.push(`Current momentum held ≥${current.toFixed(2)}x for ${held} weeks`);
  }

  return out;
}

export function statementForPillar(db, pillar, now = Date.now()) {
  // One per tile, highest-signal: the statement of the pillar's most
  // momentum-active skill, else its largest lifetime volume.
  const skills = db.prepare(
    `SELECT id FROM skills WHERE pillar = ? AND status = 'active'`
  ).all(pillar);
  let best = null;
  for (const s of skills) {
    const stmts = statementsForSkill(db, s.id, now);
    if (stmts.length && (!best || stmts.length > best.length)) best = stmts;
  }
  return best?.[0] ?? null;
}

export function promisesStatement(db, now = Date.now()) {
  const year = dayKey(now).slice(0, 4);
  const rows = db.prepare('SELECT status, due_date FROM promises').all()
    .filter((r) => r.due_date.startsWith(year) && (r.status === 'kept' || r.status === 'broken'));
  if (!rows.length) return null;
  const kept = rows.filter((r) => r.status === 'kept').length;
  return `${kept} promises kept of ${rows.length} due this year`;
}

// Monthly Delta (spec §5): one templated sentence per pillar, evidence slots
// only — More/Less/Same capable: [evidence]. No praise adjectives can enter:
// every word outside the slots is fixed here.

export function monthlyDelta(db, now = Date.now()) {
  const thisMonth = monthKey(now);
  const [y, m] = thisMonth.split('-').map(Number);
  const lastMonth = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;

  const rows = db.prepare(
    `SELECT e.ts, e.effective_xp, s.pillar FROM evidence_events e
     JOIN skills s ON s.id = e.skill_id WHERE s.status = 'active'`
  ).all();

  const agg = {};
  for (const pillar of ['BUILDER', 'SCHOLAR', 'BODY']) {
    agg[pillar] = {
      thisXp: 0, lastXp: 0,
      thisWeeks: new Set(), lastWeeks: new Set(),
    };
  }
  for (const r of rows) {
    const mk = monthKey(r.ts);
    const a = agg[r.pillar];
    if (!a) continue;
    if (mk === thisMonth) { a.thisXp += r.effective_xp; a.thisWeeks.add(weekStart(r.ts)); }
    if (mk === lastMonth) { a.lastXp += r.effective_xp; a.lastWeeks.add(weekStart(r.ts)); }
  }

  const milestones = db.prepare('SELECT awarded_ts FROM milestones_awarded').all();
  const msThis = milestones.filter((r) => monthKey(r.awarded_ts) === thisMonth).length;
  const msLast = milestones.filter((r) => monthKey(r.awarded_ts) === lastMonth).length;

  const pillars = ['BUILDER', 'SCHOLAR', 'BODY'].map((p) => {
    const a = agg[p];
    const dir = a.thisXp > a.lastXp ? 'More' : a.thisXp < a.lastXp ? 'Less' : 'Same';
    return {
      pillar: p,
      thisXp: a.thisXp,
      lastXp: a.lastXp,
      thisActiveWeeks: a.thisWeeks.size,
      lastActiveWeeks: a.lastWeeks.size,
      sentence: `${dir} capable: ${a.thisXp.toLocaleString()} XP across ${a.thisWeeks.size} active week${a.thisWeeks.size === 1 ? '' : 's'} this month vs ${a.lastXp.toLocaleString()} XP across ${a.lastWeeks.size} last month.`,
    };
  });

  return {
    thisMonth, lastMonth, pillars,
    milestones: { thisMonth: msThis, lastMonth: msLast },
    promises: promisesStatement(db, now),
  };
}
