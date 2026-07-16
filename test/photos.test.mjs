// Phase 5 photos adapter tests — synthetic JPEGs with real EXIF structure.
// Run: node test/photos.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { openDb } from '../lib/db.mjs';
import { setTimezone, dayKey } from '../lib/time.mjs';
import { createPhotosAdapter } from '../lib/adapters/photos.mjs';
import { exifDateTimeOriginal } from '../lib/exif.mjs';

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

// Minimal JPEG: SOI + APP1(Exif → TIFF → IFD0 → ExifIFD → DateTimeOriginal) + EOI.
// `extra` varies the trailing bytes so each fixture has a distinct SHA-256.
function jpegWithExif(exifDateString, extra = '') {
  const date = Buffer.from(`${exifDateString}\0`, 'latin1'); // 20 bytes
  assert.equal(date.length, 20);
  const tiff = Buffer.alloc(64);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);           // IFD0 at 8
  tiff.writeUInt16LE(1, 8);           // IFD0: 1 entry
  tiff.writeUInt16LE(0x8769, 10);     //   ExifIFD pointer
  tiff.writeUInt16LE(4, 12);          //   type LONG
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);         //   ExifIFD at 26
  tiff.writeUInt32LE(0, 22);          // next IFD: none
  tiff.writeUInt16LE(1, 26);          // ExifIFD: 1 entry
  tiff.writeUInt16LE(0x9003, 28);     //   DateTimeOriginal
  tiff.writeUInt16LE(2, 30);          //   type ASCII
  tiff.writeUInt32LE(20, 32);
  tiff.writeUInt32LE(44, 36);         //   value at 44
  tiff.writeUInt32LE(0, 40);
  date.copy(tiff, 44);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]),
    payload,
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), app1,
    Buffer.from(extra, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);
}

const inbox = mkdtempSync(join(tmpdir(), 'capos-photos-'));
process.on('exit', () => {
  rmSync(inbox, { recursive: true, force: true });
  console.log(process.exitCode ? '\nFAILURES above' : `\nall ${passed} tests passed`);
});

const today = dayKey(Date.now());
const todayExif = `${today.replace(/-/g, ':')} 14:30:00`;

test('EXIF parser reads DateTimeOriginal from a JPEG', () => {
  const file = join(inbox, 'parse-check.jpg');
  writeFileSync(file, jpegWithExif('2026:07:12 14:30:00'));
  const out = exifDateTimeOriginal(file, jpegWithExif('2026:07:12 14:30:00'));
  assert.equal(out.raw, '2026:07:12 14:30:00');
  assert.equal(dayKey(out.iso), '2026-07-12');
  rmSync(file);
});

test('classify verifies EXIF, stores the photo, and scores the session', () => {
  const db = openDb(':memory:');
  writeFileSync(join(inbox, 'soccer.jpg'), jpegWithExif(todayExif, 'a'));
  const adapter = createPhotosAdapter({ photoInbox: inbox }, db);
  assert.deepEqual(adapter.pending(), ['soccer.jpg']);
  const result = adapter.classify('soccer.jpg', 'sport');
  assert.equal(result.error, undefined);
  assert.equal(result.sessionDate, today);
  assert.equal(result.effectiveXp, 15); // base 15 × momentum 1.0 × gate 1.0
  assert.deepEqual(adapter.pending(), []); // classified photos leave the queue
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 1);
});

test('photo without EXIF is rejected loudly with the reason', () => {
  const db = openDb(':memory:');
  writeFileSync(join(inbox, 'no-exif.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const adapter = createPhotosAdapter({ photoInbox: inbox }, db);
  const result = adapter.classify('no-exif.jpg', 'cardio');
  assert.match(result.error, /no EXIF DateTimeOriginal/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence_events').get().n, 0);
  rmSync(join(inbox, 'no-exif.jpg'));
});

test('SHA-256 dedupe: the same image cannot claim two sessions', () => {
  const db = openDb(':memory:');
  writeFileSync(join(inbox, 'dup-1.jpg'), jpegWithExif(todayExif, 'same'));
  writeFileSync(join(inbox, 'dup-2.jpg'), jpegWithExif(todayExif, 'same'));
  const adapter = createPhotosAdapter({ photoInbox: inbox }, db);
  assert.equal(adapter.classify('dup-1.jpg', 'strength').error, undefined);
  assert.match(adapter.classify('dup-2.jpg', 'strength').error, /duplicate photo/);
  rmSync(join(inbox, 'dup-1.jpg'));
  rmSync(join(inbox, 'dup-2.jpg'));
});

test('2nd session for the same Body skill same day stores capped (§8.2)', () => {
  const db = openDb(':memory:');
  writeFileSync(join(inbox, 'run-am.jpg'), jpegWithExif(todayExif, 'am'));
  writeFileSync(join(inbox, 'run-pm.jpg'), jpegWithExif(todayExif, 'pm'));
  const adapter = createPhotosAdapter({ photoInbox: inbox }, db);
  assert.equal(adapter.classify('run-am.jpg', 'cardio').capped, false);
  const second = adapter.classify('run-pm.jpg', 'cardio');
  assert.equal(second.capped, true);
  assert.equal(second.effectiveXp, 0);
  rmSync(join(inbox, 'run-am.jpg'));
  rmSync(join(inbox, 'run-pm.jpg'));
});

test('classify rejects a non-Body skill', () => {
  const db = openDb(':memory:');
  const adapter = createPhotosAdapter({ photoInbox: inbox }, db);
  assert.match(adapter.classify('soccer.jpg', 'systems').error, /skill must be one of/);
});
