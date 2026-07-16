import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { exifDateTimeOriginal } from '../exif.mjs';
import { ingestEvents } from '../engine.mjs';

// photos adapter (spec §4.2): verification order —
//   1. EXIF DateTimeOriginal required; missing → rejected with reason (§8.7)
//   2. SHA-256 dedupe against all prior photos
//   3. classification: the user picks which Body skill (the single surviving
//      human input — a classification, not a quantity)
// The 1-session-per-Body-skill-per-day cap is enforced at ingest; a second
// photo the same day is stored greyed with effective_xp = 0 (§8.2).
// Files land in the inbox by in-app upload or by being dropped in the folder;
// either way they sit as "pending" until classified.

const BODY_SKILLS = ['strength', 'cardio', 'mobility', 'sport'];
const IMAGE_EXT = /\.(jpe?g|heic|heif|png)$/i;

export function createPhotosAdapter(config, db) {
  const inbox = config.photoInbox;

  const known = db.prepare('SELECT 1 FROM photos WHERE sha256 = ?');
  const knownPath = db.prepare('SELECT 1 FROM photos WHERE path = ?');
  const insertPhoto = db.prepare(
    'INSERT INTO photos (sha256, path, exif_date, skill_id, ingested_ts) VALUES (?, ?, ?, ?, ?)'
  );

  function pending() {
    if (!existsSync(inbox)) return [];
    return readdirSync(inbox)
      .filter((name) => IMAGE_EXT.test(name) && !knownPath.get(name))
      .sort();
  }

  // Validate + ingest one inbox file as a Body-skill session.
  function classify(fileName, skillId) {
    if (!BODY_SKILLS.includes(skillId)) {
      return { error: `skill must be one of: ${BODY_SKILLS.join(', ')}` };
    }
    const full = join(inbox, fileName);
    if (fileName.includes('/') || fileName.includes('..') || !existsSync(full)) {
      return { error: `no such photo in inbox: ${fileName}` };
    }
    const buf = readFileSync(full);
    const sha = createHash('sha256').update(buf).digest('hex');
    if (known.get(sha)) {
      return { error: 'duplicate photo — this image was already used for a session' };
    }
    const exif = exifDateTimeOriginal(full, buf);
    if (exif.error) return { error: exif.error };

    insertPhoto.run(sha, fileName, exif.iso, skillId, new Date().toISOString());
    const summary = ingestEvents(db, [{
      adapterId: 'photos',
      skillId,
      externalId: sha,
      ts: exif.iso,
      meta: { path: fileName, exif: exif.raw },
    }]);
    const row = db.prepare(
      `SELECT effective_xp, ts FROM evidence_events WHERE adapter_id = 'photos' AND external_id = ?`
    ).get(sha);
    return {
      file: fileName,
      skill: skillId,
      sessionDate: exif.iso.slice(0, 10),
      effectiveXp: row?.effective_xp ?? null,
      capped: row?.effective_xp === 0,
      inserted: summary.inserted,
    };
  }

  return {
    id: 'photos',
    // Photos enter only through classification; the scheduled scan has
    // nothing to auto-ingest, it just reports what waits in the inbox.
    scan(_cursor) {
      const waiting = pending();
      return {
        events: [],
        cursor: new Date().toISOString(),
        notes: waiting.length ? [`${waiting.length} photo(s) in inbox awaiting classification`] : [],
      };
    },
    pending,
    classify,
  };
}
