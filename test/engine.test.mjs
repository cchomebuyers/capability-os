// Phase 1 engine tests — plain asserts, no framework. Run: node test/engine.test.mjs
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import {
  setTimezone, addDays, addWeeks, dateToTs, weekStart, dayKey,
} from '../lib/time.mjs';
import {
  xpToReachLevel, levelFromXp, stageFromLevel,
  momentumFromActiveWeeks, gateFromScore,
  ingestEvents, skillState,
} from '../lib/engine.mjs';

setTimezone('America/Toronto');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    console.error(err.message);
    process.exitCode = 1;
  }
}

const W = '2026-07-06'; // a Monday (weeks start Monday, America/Toronto)
const mkDb = () => openDb(':memory:');

// Fixture events use the 'crm' adapter id (a real adapter slot with no daily
// cap) unless the test targets a specific cap. Tests act as fixture adapters;
// there is no manual-log path anywhere.
let seq = 0;
const ev = (skillId, dateStr, extra = {}) => ({
  adapterId: 'crm',
  skillId,
  externalId: `fix-${seq++}`,
  ts: dateToTs(dateStr),
  ...extra,
});

// --- calendar sanity -------------------------------------------------------

test('weekStart returns the Monday of the event week in Toronto time', () => {
  assert.equal(weekStart(dateToTs('2026-07-06')), '2026-07-06');
  assert.equal(weekStart(dateToTs('2026-07-12')), '2026-07-06'); // Sunday
  assert.equal(dayKey(dateToTs('2026-07-12')), '2026-07-12');
});

// --- momentum (§3.2): 0–6 active weeks -------------------------------------

for (let k = 0; k <= 6; k++) {
  test(`momentum with ${k} active prior weeks = ${(1 + 0.25 * k).toFixed(2)}x`, () => {
    const db = mkDb();
    const seeds = [];
    for (let i = 1; i <= k; i++) seeds.push(ev('outreach', addWeeks(W, -i)));
    ingestEvents(db, seeds);
    ingestEvents(db, [ev('outreach', W, { externalId: `target-${k}` })]);
    const row = db.prepare(
      `SELECT momentum FROM evidence_events WHERE external_id = 'target-${k}'`
    ).get();
    assert.equal(row.momentum, momentumFromActiveWeeks(k));
    assert.equal(row.momentum, 1 + 0.25 * k);
  });
}

test('a week outside the 6-week window does not count', () => {
  const db = mkDb();
  ingestEvents(db, [ev('outreach', addWeeks(W, -7))]);
  ingestEvents(db, [ev('outreach', W, { externalId: 'outside' })]);
  assert.equal(
    db.prepare(`SELECT momentum FROM evidence_events WHERE external_id = 'outside'`).get().momentum,
    1.0
  );
});

test('events in the event\'s own week do not count toward its momentum', () => {
  const db = mkDb();
  ingestEvents(db, [ev('outreach', W), ev('outreach', addDays(W, 1))]);
  ingestEvents(db, [ev('outreach', addDays(W, 2), { externalId: 'same-week' })]);
  assert.equal(
    db.prepare(`SELECT momentum FROM evidence_events WHERE external_id = 'same-week'`).get().momentum,
    1.0
  );
});

// --- hygiene gate (§2.2, §3.2) ----------------------------------------------

test('gate formula: 0.5 + 0.5 × score', () => {
  assert.equal(gateFromScore(0), 0.5);
  assert.equal(gateFromScore(0.8), 0.9);
  assert.equal(gateFromScore(1), 1.0);
});

test('gate is 1.0 before any weekly review exists (bootstrap)', () => {
  const db = mkDb();
  ingestEvents(db, [ev('outreach', W, { externalId: 'g1' })]);
  assert.equal(
    db.prepare(`SELECT hygiene_gate FROM evidence_events WHERE external_id = 'g1'`).get().hygiene_gate,
    1.0
  );
});

test('gate uses last week\'s hygiene reconciliation (4/5 met → 0.9)', () => {
  const db = mkDb();
  const prev = addWeeks(W, -1);
  db.prepare(
    `INSERT INTO weekly_reviews (week_start, completed_ts) VALUES (?, ?)`
  ).run(prev, dateToTs(prev));
  const items = ['sleep', 'protein', 'hydration', 'stretch', 'dental'];
  items.forEach((item, i) => {
    db.prepare('INSERT INTO hygiene_weeks (week_start, item, met) VALUES (?, ?, ?)')
      .run(prev, item, i < 4 ? 1 : 0);
  });
  ingestEvents(db, [ev('outreach', W, { externalId: 'g2' })]);
  assert.equal(
    db.prepare(`SELECT hygiene_gate FROM evidence_events WHERE external_id = 'g2'`).get().hygiene_gate,
    0.9
  );
});

test('skipped review after adoption caps gate at 0.75', () => {
  const db = mkDb();
  const adopted = addWeeks(W, -3);
  db.prepare('INSERT INTO weekly_reviews (week_start, completed_ts) VALUES (?, ?)')
    .run(adopted, dateToTs(adopted));
  // no hygiene rows for W-1 → skipped
  ingestEvents(db, [ev('outreach', W, { externalId: 'g3' })]);
  assert.equal(
    db.prepare(`SELECT hygiene_gate FROM evidence_events WHERE external_id = 'g3'`).get().hygiene_gate,
    0.75
  );
});

test('effective XP = round(base × momentum × gate)', () => {
  const db = mkDb();
  const prev = addWeeks(W, -1);
  db.prepare('INSERT INTO weekly_reviews (week_start, completed_ts) VALUES (?, ?)')
    .run(prev, dateToTs(prev));
  ['sleep', 'protein', 'hydration', 'stretch', 'dental'].forEach((item, i) => {
    db.prepare('INSERT INTO hygiene_weeks (week_start, item, met) VALUES (?, ?, ?)')
      .run(prev, item, i < 4 ? 1 : 0); // score 0.8 → gate 0.9
  });
  for (let i = 1; i <= 5; i++) ingestEvents(db, [ev('notes', addWeeks(W, -i))]); // momentum 2.25
  ingestEvents(db, [ev('notes', W, { externalId: 'fx' })]);
  const row = db.prepare(`SELECT * FROM evidence_events WHERE external_id = 'fx'`).get();
  assert.equal(row.momentum, 2.25);
  assert.equal(row.hygiene_gate, 0.9);
  assert.equal(row.effective_xp, Math.round(10 * 2.25 * 0.9)); // 20
});

// --- levels (§3.3) -----------------------------------------------------------

test('level thresholds: n = 2/5/10/20/50', () => {
  assert.equal(xpToReachLevel(1), 100);
  assert.equal(xpToReachLevel(2), 303);
  assert.equal(xpToReachLevel(5), 1313);
  assert.equal(xpToReachLevel(10), 3981);
  assert.equal(xpToReachLevel(20), 12068);
  assert.equal(xpToReachLevel(50), 52282);
});

test('levelFromXp boundaries', () => {
  for (const n of [2, 5, 10, 20, 50]) {
    const t = xpToReachLevel(n);
    assert.equal(levelFromXp(t), n);
    assert.equal(levelFromXp(t - 1), n - 1);
  }
  assert.equal(levelFromXp(0), 0);
  assert.equal(levelFromXp(99), 0);
  assert.equal(levelFromXp(100), 1);
});

test('pillar curve uses 3× coefficient', () => {
  assert.equal(xpToReachLevel(2, 300), Math.round(300 * 2 ** 1.6));
});

test('stage bands (§3.5)', () => {
  assert.equal(stageFromLevel(0), 'Novice');
  assert.equal(stageFromLevel(4), 'Novice');
  assert.equal(stageFromLevel(5), 'Apprentice');
  assert.equal(stageFromLevel(10), 'Practitioner');
  assert.equal(stageFromLevel(20), 'Craftsman');
  assert.equal(stageFromLevel(30), 'Professional');
  assert.equal(stageFromLevel(40), 'Expert');
  assert.equal(stageFromLevel(55), 'Master');
});

// --- daily caps (§8.2) --------------------------------------------------------

test('4th qualifying commit in a repo in one day stores with effective_xp = 0', () => {
  const db = mkDb();
  const commits = [0, 1, 2, 3].map((i) => ({
    adapterId: 'git',
    skillId: 'systems',
    externalId: `hash-${i}`,
    ts: new Date(Date.parse(dateToTs(W)) + i * 60000).toISOString(),
    meta: { repo: '/r1' },
  }));
  const summary = ingestEvents(db, commits);
  assert.equal(summary.inserted, 4);
  assert.equal(summary.capped, 1);
  const rows = db.prepare(
    `SELECT external_id, effective_xp FROM evidence_events ORDER BY ts`
  ).all();
  assert.equal(rows.filter((r) => r.effective_xp > 0).length, 3);
  assert.equal(rows[3].effective_xp, 0);
});

test('commit cap is per repo — another repo same day is not capped', () => {
  const db = mkDb();
  const mk = (repo, i) => ({
    adapterId: 'git', skillId: 'systems', externalId: `${repo}-${i}`,
    ts: dateToTs(W), meta: { repo },
  });
  ingestEvents(db, [0, 1, 2].map((i) => mk('/r1', i)));
  const summary = ingestEvents(db, [mk('/r2', 0)]);
  assert.equal(summary.capped, 0);
});

test('6th vault file in one day stores with effective_xp = 0', () => {
  const db = mkDb();
  const files = [0, 1, 2, 3, 4, 5].map((i) => ({
    adapterId: 'vault', skillId: 'notes', externalId: `n${i}.md#h${i}`,
    ts: new Date(Date.parse(dateToTs(W)) + i * 60000).toISOString(),
    meta: { path: `n${i}.md`, type: 'note' },
  }));
  const summary = ingestEvents(db, files);
  assert.equal(summary.capped, 1);
  const last = db.prepare(
    `SELECT effective_xp FROM evidence_events WHERE external_id = 'n5.md#h5'`
  ).get();
  assert.equal(last.effective_xp, 0);
});

test('3rd contribution in a month stores with effective_xp = 0 (§3.5)', () => {
  const db = mkDb();
  const mk = (i, day) => ({
    adapterId: 'vault', skillId: 'systems', externalId: `c${i}.md#h`,
    ts: dateToTs(day), baseXp: 40, meta: { path: `c${i}.md`, type: 'contribution' },
  });
  const summary = ingestEvents(db, [mk(0, W), mk(1, addDays(W, 1)), mk(2, addDays(W, 2))]);
  assert.equal(summary.capped, 1);
  const rows = db.prepare('SELECT effective_xp FROM evidence_events ORDER BY ts').all();
  assert.equal(rows[2].effective_xp, 0);
});

test('2nd photo for a Body skill in one day stores with effective_xp = 0', () => {
  const db = mkDb();
  const mk = (i) => ({
    adapterId: 'photos', skillId: 'strength', externalId: `sha-${i}`, ts: dateToTs(W),
  });
  const summary = ingestEvents(db, [mk(0), mk(1)]);
  assert.equal(summary.capped, 1);
});

// --- idempotent rescans (§4.1) -------------------------------------------------

test('rescanning the same events inserts nothing and duplicates no milestones', () => {
  const db = mkDb();
  const batch = [];
  for (let i = 0; i < 100; i++) {
    batch.push({
      adapterId: 'crm', skillId: 'outreach', externalId: `row-${i}`,
      ts: dateToTs(addDays('2026-01-05', i % 90)),
    });
  }
  const first = ingestEvents(db, batch);
  assert.equal(first.inserted, 100);
  const countBefore = db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n;
  const msBefore = db.prepare('SELECT COUNT(*) AS n FROM milestones_awarded').get().n;

  const second = ingestEvents(db, batch);
  assert.equal(second.inserted, 0);
  assert.equal(second.duplicate, 100);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n, countBefore);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM milestones_awarded').get().n, msBefore);
});

// --- compound bonuses (§3.4) ----------------------------------------------------

test('volume milestone at 100 lifetime units awards 25 bonus XP into the total', () => {
  const db = mkDb();
  const batch = [];
  for (let i = 0; i < 100; i++) {
    batch.push({
      adapterId: 'crm', skillId: 'outreach', externalId: `v-${i}`,
      ts: dateToTs(addDays('2026-01-05', i % 90)),
    });
  }
  ingestEvents(db, batch);
  const ms = db.prepare(
    `SELECT * FROM milestones_awarded WHERE skill_id = 'outreach' AND kind = 'volume_100'`
  ).get();
  assert.ok(ms);
  assert.equal(ms.bonus_xp, 25);
  const state = skillState(db, 'outreach');
  assert.equal(state.volume, 100);
  assert.equal(state.nextVolumeMilestone, 250);
  const evXp = db.prepare(
    `SELECT SUM(effective_xp) AS x FROM evidence_events WHERE skill_id = 'outreach'`
  ).get().x;
  // The same batch legitimately earns consistency awards too; the total must
  // equal event XP plus every awarded bonus.
  const bonusXp = db.prepare(
    `SELECT SUM(bonus_xp) AS x FROM milestones_awarded WHERE skill_id = 'outreach'`
  ).get().x;
  assert.equal(state.totalXp, evXp + bonusXp);
  assert.ok(bonusXp >= 25);
});

function weeklyNotes(db, startWeek, weeks) {
  const batch = [];
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 3; d++) {
      batch.push(ev('notes', addDays(addWeeks(startWeek, w), d)));
    }
  }
  ingestEvents(db, batch);
}

test('consistency window: 5 consecutive ≥3-event weeks awards 10 × base XP', () => {
  const db = mkDb();
  weeklyNotes(db, '2026-01-05', 5);
  const rows = db.prepare(
    `SELECT * FROM milestones_awarded WHERE skill_id = 'notes' AND kind LIKE 'consistency_%'`
  ).all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bonus_xp, 100); // 10 × base 10
});

test('consistency: 4 weeks is not enough', () => {
  const db = mkDb();
  weeklyNotes(db, '2026-01-05', 4);
  const n = db.prepare(
    `SELECT COUNT(*) AS n FROM milestones_awarded WHERE kind LIKE 'consistency_%'`
  ).get().n;
  assert.equal(n, 0);
});

test('consistency re-arms after cooldown: 12 straight weeks → exactly 2 awards', () => {
  const db = mkDb();
  weeklyNotes(db, '2026-01-05', 12);
  const rows = db.prepare(
    `SELECT kind FROM milestones_awarded WHERE skill_id = 'notes' AND kind LIKE 'consistency_%' ORDER BY kind`
  ).all();
  assert.equal(rows.length, 2);
});

process.on('exit', () => {
  console.log(process.exitCode ? '\nFAILURES above' : `\nall ${passed} tests passed`);
});
