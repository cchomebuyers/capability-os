// Phase 2 adapter tests — fixture git repo + fixture vault files.
// Run: node test/adapters.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { openDb } from '../lib/db.mjs';
import { setTimezone } from '../lib/time.mjs';
import { ingestEvents } from '../lib/engine.mjs';
import { createGitAdapter } from '../lib/adapters/git.mjs';
import { createVaultAdapter, parseFrontmatter } from '../lib/adapters/vault.mjs';

setTimezone('America/Toronto');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    console.error(err.stack ?? err.message);
    process.exitCode = 1;
  }
}

const root = mkdtempSync(join(tmpdir(), 'capos-fixture-'));
process.on('exit', () => {
  rmSync(root, { recursive: true, force: true });
  console.log(process.exitCode ? '\nFAILURES above' : `\nall ${passed} tests passed`);
});

// --- fixture git repo --------------------------------------------------------

const repo = join(root, 'repo');
mkdirSync(repo);
const git = (args, env = {}) => execFileSync('git', args, {
  cwd: repo,
  encoding: 'utf8',
  env: {
    ...process.env,
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'f@x',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'f@x',
    ...env,
  },
});
const commit = (file, content, message, isoDate) => {
  writeFileSync(join(repo, file), content);
  git(['add', '-A']);
  git(['commit', '-m', message, '--date', isoDate],
    { GIT_COMMITTER_DATE: isoDate, GIT_AUTHOR_DATE: isoDate });
};

git(['init', '-q']);
mkdirSync(join(repo, 'skills'), { recursive: true });
commit('a.txt', '1', 'add feature module alpha', '2026-07-06T09:00:00-04:00');
commit('a.txt', '2', 'fix', '2026-07-06T10:00:00-04:00');                      // <10 chars: skipped
commit('skills/tool.md', 'x', 'add claude skill for tooling', '2026-07-06T11:00:00-04:00'); // ai_skills
commit('a.txt', '3', 'refactor alpha internals', '2026-07-07T09:00:00-04:00');
commit('a.txt', '4', 'commit two of the day', '2026-07-07T10:00:00-04:00');
commit('a.txt', '5', 'commit three of the day', '2026-07-07T11:00:00-04:00');
commit('a.txt', '6', 'commit four of the day', '2026-07-07T12:00:00-04:00');   // capped at ingest

const gitConfig = { repos: [repo], aiSkillGlobs: ['skills/**', 'prompts/**', '.claude/**'] };

test('git adapter: qualifying rules and glob → ai_skills mapping', () => {
  const adapter = createGitAdapter(gitConfig);
  const { events } = adapter.scan(null);
  assert.equal(events.length, 6); // 7 commits, 1 disqualified by short message
  const bySkill = Object.groupBy(events, (e) => e.skillId);
  assert.equal(bySkill.ai_skills.length, 1);
  assert.equal(bySkill.systems.length, 5);
});

test('git adapter: 4th commit of the day stores with effective_xp = 0', () => {
  const db = openDb(':memory:');
  const adapter = createGitAdapter(gitConfig);
  const { events } = adapter.scan(null);
  const summary = ingestEvents(db, events);
  assert.equal(summary.inserted, 6);
  assert.equal(summary.capped, 1); // July 7 has 4 qualifying commits
  const capped = db.prepare(
    `SELECT COUNT(*) AS n FROM evidence_events WHERE effective_xp = 0`
  ).get().n;
  assert.equal(capped, 1);
});

test('git adapter: rescan via cursor + dedupe inserts nothing', () => {
  const db = openDb(':memory:');
  const adapter = createGitAdapter(gitConfig);
  const first = adapter.scan(null);
  ingestEvents(db, first.events);
  const second = adapter.scan(first.cursor); // cursor overlaps 2 days on purpose
  const summary = ingestEvents(db, second.events);
  assert.equal(summary.inserted, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n, 6);
});

// --- fixture vault -----------------------------------------------------------

const vault = join(root, 'vault');
mkdirSync(vault);
const filler = 'evidence body text. '.repeat(15); // ≥200 chars
const md = (name, frontmatter, body = filler) =>
  writeFileSync(join(vault, name), `---\n${frontmatter}\n---\n${body}`);

md('note-ok.md', 'type: note\ncreated: 2026-07-08');
md('note-short.md', 'type: note\ncreated: 2026-07-08', 'too short');
md('model-no-applied.md', 'type: model\ncreated: 2026-07-08');
md('model-ok.md', 'type: model\ncreated: 2026-07-08\napplied: "used inversion on a deal decision"');
md('writing-draft.md', 'type: writing\ncreated: 2026-07-08\nstatus: draft');
md('writing-final.md', 'type: writing\ncreated: 2026-07-08\nstatus: final');
md('contrib-missing.md', 'type: contribution\ncreated: 2026-07-08\nskill: systems');
md('contrib-ok.md', 'type: contribution\ncreated: 2026-07-08\nskill: systems\nevidence: "onboarding doc a teammate now runs"');

test('frontmatter parser extracts fields and body', () => {
  const p = parseFrontmatter('---\ntype: note\ncreated: 2026-07-08\n---\nbody here');
  assert.equal(p.fields.type, 'note');
  assert.equal(p.body, 'body here');
});

test('vault adapter: validation rules (200 chars, applied:, status: final, skill+evidence)', () => {
  const db = openDb(':memory:');
  const adapter = createVaultAdapter({ vaultPath: vault }, db);
  const { events, notes } = adapter.scan(null);
  const ids = events.map((e) => e.meta.path).sort();
  assert.deepEqual(ids, ['contrib-ok.md', 'model-ok.md', 'note-ok.md', 'writing-final.md']);
  assert.equal(notes.length, 4); // each rejected file reports a reason
  const contrib = events.find((e) => e.meta.type === 'contribution');
  assert.equal(contrib.skillId, 'systems');
  assert.equal(contrib.baseXp, 40);
});

test('vault adapter: edits never re-score (first-seen-hash externalId)', () => {
  const db = openDb(':memory:');
  const adapter = createVaultAdapter({ vaultPath: vault }, db);
  ingestEvents(db, adapter.scan(null).events);
  const before = db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n;

  writeFileSync(join(vault, 'note-ok.md'),
    `---\ntype: note\ncreated: 2026-07-08\n---\n${filler} EDITED LATER`);
  const rescan = adapter.scan(null);
  assert.ok(!rescan.events.some((e) => e.meta.path === 'note-ok.md'));
  ingestEvents(db, rescan.events);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n, before);
});

test('vault adapter: rescan is idempotent', () => {
  const db = openDb(':memory:');
  const adapter = createVaultAdapter({ vaultPath: vault }, db);
  ingestEvents(db, adapter.scan(null).events);
  const summary = ingestEvents(db, adapter.scan(null).events);
  assert.equal(summary.inserted, 0);
});
