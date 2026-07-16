// Phase 3 in-app editor tests — the editor writes files; only the adapter
// scores them. Run: node test/vault-write.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { openDb } from '../lib/db.mjs';
import { setTimezone } from '../lib/time.mjs';
import { ingestEvents } from '../lib/engine.mjs';
import { createVaultAdapter } from '../lib/adapters/vault.mjs';
import { buildVaultMarkdown, writeVaultFile } from '../lib/vault-write.mjs';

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

const vault = mkdtempSync(join(tmpdir(), 'capos-editor-'));
process.on('exit', () => {
  rmSync(vault, { recursive: true, force: true });
  console.log(process.exitCode ? '\nFAILURES above' : `\nall ${passed} tests passed`);
});

const filler = 'evidence body text. '.repeat(15);

test('buildVaultMarkdown emits valid frontmatter per type', () => {
  const note = buildVaultMarkdown({ type: 'note', body: filler });
  assert.ok(note.content.startsWith('---\ntype: note\ncreated: '));

  const model = buildVaultMarkdown({ type: 'model', body: filler, applied: 'used it once' });
  assert.ok(model.content.includes('applied: "used it once"'));
  assert.throws(() => buildVaultMarkdown({ type: 'model', body: filler }), /applied/);

  const contrib = buildVaultMarkdown({
    type: 'contribution', body: filler, skill: 'systems', evidence: 'doc link',
  });
  assert.ok(contrib.content.includes('skill: systems'));
  assert.ok(contrib.content.includes('evidence: "doc link"'));
  assert.throws(() => buildVaultMarkdown({ type: 'contribution', body: filler }), /skill/);
  assert.throws(() => buildVaultMarkdown({ type: 'bogus', body: filler }), /unknown type/);
});

test('written file is scored by the adapter, not the editor', () => {
  const db = openDb(':memory:');
  const { relPath } = writeVaultFile(vault, { type: 'note', title: 'First Note', body: filler });
  assert.match(relPath, /^\d{4}-\d{2}-\d{2}-first-note\.md$/);
  // nothing in evidence_events until the adapter runs
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n, 0);
  const adapter = createVaultAdapter({ vaultPath: vault }, db);
  const summary = ingestEvents(db, adapter.scan(null).events);
  assert.equal(summary.inserted, 1);
  const row = db.prepare(`SELECT skill_id, effective_xp FROM evidence_events`).get();
  assert.equal(row.skill_id, 'notes');
  assert.ok(row.effective_xp > 0);
});

test('duplicate filenames get a numeric suffix, never overwritten', () => {
  const a = writeVaultFile(vault, { type: 'reflection', body: filler });
  const b = writeVaultFile(vault, { type: 'reflection', body: filler + ' more' });
  assert.notEqual(a.relPath, b.relPath);
  assert.ok(readFileSync(join(vault, a.relPath), 'utf8') !== readFileSync(join(vault, b.relPath), 'utf8'));
});

test('draft writing is stored as a file but not scored', () => {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'capos-editor2-'));
  writeVaultFile(dir, { type: 'writing', body: filler, status: 'draft' });
  const adapter = createVaultAdapter({ vaultPath: dir }, db);
  const { events, notes } = adapter.scan(null);
  assert.equal(events.length, 0);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /status: final/);
  rmSync(dir, { recursive: true, force: true });
});
