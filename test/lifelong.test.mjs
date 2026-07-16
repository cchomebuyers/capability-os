// Phases 4/6/7/8 tests. Run: node test/lifelong.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

import { openDb } from '../lib/db.mjs';
import { setTimezone, dayKey, dateToTs, addWeeks, weekStart } from '../lib/time.mjs';
import { ingestEvents } from '../lib/engine.mjs';
import { saveReview, createPromise, answerPromise, addLifeEntry, reviewState } from '../lib/review.mjs';
import { statementsForSkill, monthlyDelta } from '../lib/statements.mjs';
import { syncTimeline, annotate, timelineFeed, retireSkill, reactivateSkill, addConstitutionVersion } from '../lib/timeline.mjs';
import { createCrmAdapter } from '../lib/adapters/crm.mjs';

setTimezone('America/Toronto');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (err) { console.error(`FAIL ${name}`); console.error(err.stack ?? err.message); process.exitCode = 1; }
}
process.on('exit', () => console.log(process.exitCode ? '\nFAILURES above' : `\nall ${passed} tests passed`));

let seq = 0;
const ev = (skillId, dateStr) => ({
  adapterId: 'crm', skillId, externalId: `ll-${seq++}`, ts: dateToTs(dateStr),
});

// --- §8.9 enforced in source: no UPDATE/DELETE on append-only tables ------------

test('append-only tables have no UPDATE/DELETE anywhere in the codebase', () => {
  const APPEND_ONLY = ['weekly_reviews', 'constitution_versions', 'life_entries',
    'timeline_annotations', 'drift_reviews', 'annual_letters', 'letter_annotations',
    'evidence_events'];
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.name === 'node_modules' || name.name.startsWith('.')) continue;
      const full = join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (name.name.endsWith('.mjs') || name.name.endsWith('.js')) files.push(full);
    }
  };
  walk(new URL('..', import.meta.url).pathname);
  for (const file of files) {
    if (file.includes('/test/')) continue;
    const src = readFileSync(file, 'utf8');
    for (const table of APPEND_ONLY) {
      assert.ok(!new RegExp(`UPDATE\\s+${table}`, 'i').test(src), `UPDATE ${table} found in ${file}`);
      assert.ok(!new RegExp(`DELETE\\s+FROM\\s+${table}`, 'i').test(src), `DELETE FROM ${table} found in ${file}`);
    }
  }
});

// --- Phase 4 ------------------------------------------------------------------------

test('weekly review records once; a second recording is refused', () => {
  const db = openDb(':memory:');
  const out = saveReview(db, {
    hygiene: { sleep: true, protein: true, hydration: false, stretch: true, dental: true },
    audit_q1: 'a', audit_q2: 'b', audit_q3: 'c', life_answer: 'lived', focus_intention: 'leads',
  });
  assert.equal(out.completed, true);
  assert.throws(() => saveReview(db, {}), /append-only/);
  const rows = db.prepare('SELECT met FROM hygiene_weeks WHERE week_start = ?').all(out.week);
  assert.equal(rows.length, 5);
  assert.equal(rows.filter((r) => r.met).length, 4);
});

test('review hygiene gates the following week at 0.5 + 0.5 × score', () => {
  const db = openDb(':memory:');
  saveReview(db, { hygiene: { sleep: true, protein: true, hydration: true, stretch: true, dental: true } });
  // event next week gets gate 1.0 from a 5/5 reconciliation
  const nextWeek = addWeeks(weekStart(Date.now()), 1);
  ingestEvents(db, [{ adapterId: 'crm', skillId: 'outreach', externalId: 'gw', ts: dateToTs(nextWeek) }]);
  assert.equal(db.prepare(`SELECT hygiene_gate FROM evidence_events WHERE external_id = 'gw'`).get().hygiene_gate, 1.0);
});

test('promises: create, due appears in review, answer once', () => {
  const db = openDb(':memory:');
  createPromise(db, 'call three sellers', dayKey(Date.now()));
  const r = reviewState(db);
  assert.equal(r.promisesDue.length, 1);
  answerPromise(db, r.promisesDue[0].id, 'kept');
  assert.throws(() => answerPromise(db, r.promisesDue[0].id, 'broken'), /no open promise/);
});

test('life entries validate category and are insert-only', () => {
  const db = openDb(':memory:');
  addLifeEntry(db, 'nature', 'walked the ravine');
  assert.throws(() => addLifeEntry(db, 'work', 'nope'), /category/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM life_entries').get().n, 1);
});

// --- Phase 7 --------------------------------------------------------------------------

test('identity statements come from the fixed grammar and carry numbers', () => {
  const db = openDb(':memory:');
  const wk = weekStart(Date.now());
  for (let i = 1; i <= 4; i++) ingestEvents(db, [ev('notes', addWeeks(wk, -i))]);
  const stmts = statementsForSkill(db, 'notes');
  assert.ok(stmts.some((s) => /^Shipped Notes evidence in 4 of the last 12 weeks$/.test(s)));
  assert.ok(stmts.some((s) => /^Lifetime: 4 files$/.test(s)));
  // no praise vocabulary can appear — the grammar has no adjective slots
  for (const s of stmts) assert.ok(!/consistent|disciplined|persistent|great|impressive/i.test(s), s);
});

test('monthly delta sentences use the More/Less/Same template only', () => {
  const db = openDb(':memory:');
  ingestEvents(db, [ev('outreach', dayKey(Date.now()))]);
  const d = monthlyDelta(db);
  for (const p of d.pillars) {
    assert.match(p.sentence, /^(More|Less|Same) capable: [\d,]+ XP across \d+ active weeks? this month vs [\d,]+ XP across \d+ last month\.$/);
  }
});

// --- Phase 8 ----------------------------------------------------------------------------

test('timeline: milestones become chapters once; annotations append', () => {
  const db = openDb(':memory:');
  const batch = [];
  for (let i = 0; i < 100; i++) batch.push(ev('outreach', addWeeks('2026-01-05', i % 20)));
  ingestEvents(db, batch);
  syncTimeline(db);
  const before = timelineFeed(db).filter((e) => e.kind === 'milestone').length;
  assert.ok(before >= 1);
  syncTimeline(db); // idempotent
  assert.equal(timelineFeed(db).filter((e) => e.kind === 'milestone').length, before);
  annotate(db, 'this was the grind month');
  assert.equal(timelineFeed(db)[0].kind, 'annotation');
});

test('constitution versions append and never overwrite', () => {
  const db = openDb(':memory:');
  addConstitutionVersion(db, { q_become: 'v1' });
  addConstitutionVersion(db, { q_become: 'v2' });
  const rows = db.prepare('SELECT q_become FROM constitution_versions ORDER BY id').all();
  assert.deepEqual(rows.map((r) => r.q_become), ['v1', 'v2']);
});

test('retirement freezes and reactivation resumes', () => {
  const db = openDb(':memory:');
  ingestEvents(db, [ev('outreach', dayKey(Date.now()))]);
  retireSkill(db, 'outreach');
  assert.equal(db.prepare(`SELECT status FROM skills WHERE id = 'outreach'`).get().status, 'retired');
  const chapter = timelineFeed(db).find((e) => e.kind === 'retirement');
  assert.match(chapter.template_text, /^Retired: Outreach — /);
  reactivateSkill(db, 'outreach');
  assert.equal(db.prepare(`SELECT status FROM skills WHERE id = 'outreach'`).get().status, 'active');
});

// --- Phase 6: crm adapter ------------------------------------------------------------------

test('crm adapter maps tables to skills, advances cursor, autofills outcomes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'capos-crm-'));
  const crmPath = join(dir, 'crm.db');
  const crm = new DatabaseSync(crmPath);
  crm.exec(`
    CREATE TABLE emails (id INTEGER PRIMARY KEY, direction TEXT, created_at TEXT);
    CREATE TABLE call_outcomes (id INTEGER PRIMARY KEY, created_at TEXT);
    CREATE TABLE ws_deals (id INTEGER PRIMARY KEY, created_at TEXT, assignment_fee_target REAL, dispo_stage TEXT);
    INSERT INTO emails VALUES (1, 'out', '2026-07-10T10:00:00Z'), (2, 'in', '2026-07-10T11:00:00Z');
    INSERT INTO call_outcomes VALUES (1, '2026-07-10T12:00:00Z');
    INSERT INTO ws_deals VALUES (1, '2026-07-11T09:00:00Z', 10000, 'blast_sent');
  `);
  crm.close();

  const db = openDb(':memory:');
  const adapter = createCrmAdapter({
    crmDbPath: crmPath,
    crmMap: [
      { table: 'emails', skill: 'outreach', tsColumn: 'created_at', where: "direction = 'out'" },
      { table: 'call_outcomes', skill: 'sales_reps', tsColumn: 'created_at' },
    ],
    crmOutcomes: [{ table: 'ws_deals', kind: 'deal', tsColumn: 'created_at', valueColumn: 'assignment_fee_target', noteColumn: 'dispo_stage' }],
  }, db);

  const first = adapter.scan(null);
  assert.equal(first.events.length, 2); // outbound email + call outcome; inbound excluded
  assert.deepEqual(first.events.map((e) => e.skillId).sort(), ['outreach', 'sales_reps']);
  ingestEvents(db, first.events);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outcomes').get().n, 1);
  assert.equal(db.prepare('SELECT value FROM outcomes').get().value, 10000);

  const second = adapter.scan(first.cursor); // cursor advanced: nothing new, no duplicate outcomes
  assert.equal(second.events.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outcomes').get().n, 1);
  rmSync(dir, { recursive: true, force: true });
});
