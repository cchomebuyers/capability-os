import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { setTimezone } from './lib/time.mjs';
import { openDb } from './lib/db.mjs';
import {
  ingestEvents, fullState, skillDetail,
  todayEvents, characterSummary, lifeSummary, outcomesSummary,
} from './lib/engine.mjs';
import { createGitAdapter } from './lib/adapters/git.mjs';
import { createVaultAdapter } from './lib/adapters/vault.mjs';
import { createPhotosAdapter } from './lib/adapters/photos.mjs';
import { createCrmAdapter } from './lib/adapters/crm.mjs';
import { writeVaultFile } from './lib/vault-write.mjs';
import {
  reviewState, saveReview, createPromise, answerPromise,
  addLifeEntry, lifeTimeline, openPromises, LIFE_CATEGORIES,
} from './lib/review.mjs';
import { statementsForSkill, statementForPillar, promisesStatement, monthlyDelta } from './lib/statements.mjs';
import {
  syncTimeline, annotate, timelineFeed,
  constitutionVersions, addConstitutionVersion,
  retireSkill, reactivateSkill,
  driftWindow, driftData, saveDriftAnswer,
} from './lib/timeline.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const resolvePath = (p) => (p.startsWith('/') ? p : join(ROOT, p));

setTimezone(config.timezone);
mkdirSync(resolvePath(config.vaultPath), { recursive: true });
mkdirSync(resolvePath(config.photoInbox), { recursive: true });
// Scrapbook photos are not evidence — kept apart from the session inbox so
// they never enter XP classification (§2.4: Life is never scored).
const LIFE_PHOTOS_DIR = join(ROOT, 'evidence', 'life');
mkdirSync(LIFE_PHOTOS_DIR, { recursive: true });

const db = openDb(join(ROOT, 'data', 'capability.db'));

const photosAdapter = createPhotosAdapter({ photoInbox: resolvePath(config.photoInbox) }, db);
const adapters = [
  createGitAdapter({ ...config, repos: config.repos }),
  createVaultAdapter({ ...config, vaultPath: resolvePath(config.vaultPath) }, db),
  photosAdapter,
  createCrmAdapter(config, db),
];

const getCursor = db.prepare('SELECT cursor FROM adapter_cursors WHERE adapter_id = ?');
const setCursor = db.prepare(
  `INSERT INTO adapter_cursors (adapter_id, cursor) VALUES (?, ?)
   ON CONFLICT(adapter_id) DO UPDATE SET cursor = excluded.cursor`
);
const setSetting = db.prepare(
  `INSERT INTO settings (key, value) VALUES (?, ?)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value`
);
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');

// The scanner is the only path into evidence_events (§8.1). Idempotent (§4.1).
function runScan() {
  const results = [];
  for (const adapter of adapters) {
    const prior = getCursor.get(adapter.id)?.cursor ?? null;
    let scanned;
    try {
      scanned = adapter.scan(prior);
    } catch (err) {
      results.push({ adapter: adapter.id, error: err.message });
      continue;
    }
    const summary = ingestEvents(db, scanned.events);
    if (scanned.cursor) setCursor.run(adapter.id, scanned.cursor);
    results.push({
      adapter: adapter.id,
      found: summary.found,
      inserted: summary.inserted,
      duplicate: summary.duplicate,
      capped: summary.capped,
      notes: scanned.notes,
    });
  }
  const scan = { scannedAt: new Date().toISOString(), results };
  setSetting.run('last_scan', JSON.stringify(scan));
  syncTimeline(db); // factual chapter markers only (§7.3, §8.8)
  return scan;
}

function lastScan() {
  const row = getSetting.get('last_scan');
  return row ? JSON.parse(row.value) : null;
}

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.heic': 'image/heic', '.svg': 'image/svg+xml',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes = 40_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { reject(new Error('file too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safePhotoName(name) {
  const cleaned = (name || 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.includes('.') ? cleaned : `${cleaned}.jpg`;
}

function stateResponse() {
  return {
    ...fullState(db),
    identity: getSetting.get('identity_sentence')?.value ?? null,
    todayEvents: todayEvents(db),
    character: { ...characterSummary(db), statement: promisesStatement(db) },
    life: lifeSummary(db),
    outcomes: outcomesSummary(db),
    pendingPhotos: photosAdapter.pending(),
    pillarStatements: Object.fromEntries(
      ['BUILDER', 'SCHOLAR', 'BODY'].map((p) => [p, statementForPillar(db, p)])
    ),
    drift: driftWindow(db),
    lastScan: lastScan(),
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${config.port}`);
  const path = url.pathname;

  try {
    if (req.method === 'GET' && path === '/api/state') {
      return sendJson(res, 200, stateResponse());
    }
    if (req.method === 'GET' && path.startsWith('/api/skill/') && !path.endsWith('/retire') && !path.endsWith('/reactivate')) {
      const id = decodeURIComponent(path.slice('/api/skill/'.length));
      const detail = skillDetail(db, id);
      if (!detail) return sendJson(res, 404, { error: `unknown skill: ${id}` });
      // Identity statements (§7.1): fixed template grammar, recomputed on read.
      return sendJson(res, 200, { ...detail, statements: statementsForSkill(db, id) });
    }
    if (req.method === 'POST' && /^\/api\/skill\/[^/]+\/(retire|reactivate)$/.test(path)) {
      const [, , , id, action] = path.split('/');
      try {
        if (action === 'retire') retireSkill(db, decodeURIComponent(id));
        else reactivateSkill(db, decodeURIComponent(id));
        return sendJson(res, 200, { ok: true });
      } catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    // --- Phase 4: weekly review, promises, life --------------------------------
    if (req.method === 'GET' && path === '/api/review') {
      return sendJson(res, 200, reviewState(db));
    }
    if (req.method === 'POST' && path === '/api/review') {
      try { return sendJson(res, 200, saveReview(db, await readBody(req))); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    if (req.method === 'GET' && path === '/api/promises') {
      return sendJson(res, 200, { open: openPromises(db) });
    }
    if (req.method === 'POST' && path === '/api/promises') {
      const body = await readBody(req);
      try { createPromise(db, body.description, body.due_date); return sendJson(res, 200, { ok: true }); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    if (req.method === 'POST' && path === '/api/promises/answer') {
      const body = await readBody(req);
      try { answerPromise(db, body.id, body.status); return sendJson(res, 200, { ok: true }); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    if (req.method === 'GET' && path === '/api/life') {
      return sendJson(res, 200, { entries: lifeTimeline(db), categories: LIFE_CATEGORIES });
    }
    // Scrapbook photo for a Life entry — no EXIF checks, no dedupe, no XP:
    // this is memory-keeping, not evidence (§2.4).
    if (req.method === 'POST' && path === '/api/life/photo') {
      const name = safePhotoName(url.searchParams.get('name'));
      const buf = await readRawBody(req);
      if (!buf.length) return sendJson(res, 400, { error: 'empty upload' });
      let fileName = `${Date.now()}-${name}`;
      writeFileSync(join(LIFE_PHOTOS_DIR, fileName), buf);
      return sendJson(res, 200, { photo_path: fileName });
    }
    if (req.method === 'GET' && path.startsWith('/life-photos/')) {
      const name = safePhotoName(decodeURIComponent(path.slice('/life-photos/'.length)));
      const file = join(LIFE_PHOTOS_DIR, name);
      if (existsSync(file)) {
        res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'image/jpeg' });
        return res.end(readFileSync(file));
      }
      return sendJson(res, 404, { error: 'not found' });
    }
    if (req.method === 'POST' && path === '/api/life') {
      const body = await readBody(req);
      try { addLifeEntry(db, body.category, body.note, body.photo_path ?? null); return sendJson(res, 200, { ok: true }); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    // --- Phase 7: delta + outcomes ------------------------------------------------
    if (req.method === 'GET' && path === '/api/delta') {
      return sendJson(res, 200, monthlyDelta(db));
    }
    if (req.method === 'GET' && path === '/api/outcomes') {
      const rows = db.prepare('SELECT * FROM outcomes ORDER BY ts DESC').all();
      const counters = db.prepare(
        'SELECT kind, COUNT(*) AS n, SUM(COALESCE(value,0)) AS total FROM outcomes GROUP BY kind'
      ).all();
      return sendJson(res, 200, { rows, counters });
    }
    // Manual milestone entries live here ONLY (§2.5, §5) — outcomes are
    // recorded, never earned; this cannot touch evidence_events.
    if (req.method === 'POST' && path === '/api/outcomes') {
      const body = await readBody(req);
      if (!body.kind?.trim()) return sendJson(res, 400, { error: 'kind required (e.g. revenue, deal, PR)' });
      db.prepare(`INSERT INTO outcomes (ts, kind, value, note, source) VALUES (?, ?, ?, ?, 'manual')`)
        .run(new Date().toISOString(), body.kind.trim(), body.value ?? null, body.note ?? null);
      return sendJson(res, 200, { ok: true });
    }
    // --- Phase 8: timeline, north star, drift --------------------------------------
    if (req.method === 'GET' && path === '/api/timeline') {
      return sendJson(res, 200, { events: timelineFeed(db) });
    }
    if (req.method === 'POST' && path === '/api/timeline/annotations') {
      const body = await readBody(req);
      try { annotate(db, body.text); return sendJson(res, 200, { ok: true }); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    if (req.method === 'GET' && path === '/api/constitution') {
      return sendJson(res, 200, { versions: constitutionVersions(db) });
    }
    if (req.method === 'POST' && path === '/api/constitution') {
      addConstitutionVersion(db, await readBody(req));
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && path === '/api/drift') {
      const window = driftWindow(db);
      return sendJson(res, 200, { window, data: window.open ? driftData(db) : null });
    }
    if (req.method === 'POST' && path === '/api/drift') {
      const window = driftWindow(db);
      if (!window.open) return sendJson(res, 400, { error: 'drift review opens in the season-close window' });
      const body = await readBody(req);
      try { saveDriftAnswer(db, body.answer); return sendJson(res, 200, { ok: true }); }
      catch (err) { return sendJson(res, 400, { error: err.message }); }
    }
    // One-click JSON dump (§10).
    if (req.method === 'GET' && path === '/api/export') {
      const dump = {};
      for (const t of ['skills', 'evidence_events', 'adapter_cursors', 'photos', 'hygiene_weeks',
        'promises', 'character_events', 'weekly_reviews', 'life_entries', 'outcomes',
        'milestones_awarded', 'settings', 'constitution_versions', 'timeline_events',
        'timeline_annotations', 'reflections', 'drift_reviews', 'annual_letters', 'letter_annotations']) {
        dump[t] = db.prepare(`SELECT * FROM ${t}`).all();
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="capability-export-${new Date().toISOString().slice(0, 10)}.json"`,
      });
      return res.end(JSON.stringify(dump, null, 2));
    }
    if (req.method === 'POST' && path === '/api/scan') {
      return sendJson(res, 200, runScan());
    }
    if (req.method === 'POST' && path === '/api/identity') {
      const body = await readBody(req);
      if (typeof body.sentence !== 'string') return sendJson(res, 400, { error: 'sentence required' });
      setSetting.run('identity_sentence', body.sentence.trim().slice(0, 300));
      return sendJson(res, 200, { ok: true });
    }
    // In-app vault editor (§4.2): writes a markdown artifact, then rescans.
    // Scoring is decided by the vault adapter, never by this endpoint (§8.1).
    if (req.method === 'POST' && path === '/api/vault/write') {
      const body = await readBody(req);
      let relPath;
      try {
        ({ relPath } = writeVaultFile(resolvePath(config.vaultPath), body));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      const scan = runScan();
      const vaultResult = scan.results.find((r) => r.adapter === 'vault');
      const scored = db.prepare(
        `SELECT effective_xp FROM evidence_events
         WHERE adapter_id = 'vault' AND json_extract(meta, '$.path') = ?`
      ).get(relPath);
      return sendJson(res, 200, {
        file: relPath,
        scored: !!scored,
        effectiveXp: scored?.effective_xp ?? null,
        notes: (vaultResult?.notes ?? []).filter((n) => n.startsWith(relPath)),
      });
    }
    // Photo upload → inbox, then classification runs the adapter's EXIF /
    // dedupe / cap verification (§4.2). Rejections are returned loudly (§8.7).
    if (req.method === 'POST' && path === '/api/photos/upload') {
      const name = safePhotoName(url.searchParams.get('name'));
      const skill = url.searchParams.get('skill') ?? '';
      const buf = await readRawBody(req);
      if (!buf.length) return sendJson(res, 400, { error: 'empty upload' });
      const inbox = resolvePath(config.photoInbox);
      let fileName = name;
      for (let i = 2; existsSync(join(inbox, fileName)); i++) {
        fileName = name.replace(/(\.[^.]+)$/, `-${i}$1`);
      }
      writeFileSync(join(inbox, fileName), buf);
      const result = photosAdapter.classify(fileName, skill);
      if (result.error) {
        rmSync(join(inbox, fileName), { force: true }); // rejected upload leaves no artifact
        return sendJson(res, 400, result);
      }
      return sendJson(res, 200, result);
    }
    if (req.method === 'GET' && path === '/api/photos/pending') {
      return sendJson(res, 200, { pending: photosAdapter.pending() });
    }
    if (req.method === 'POST' && path === '/api/photos/classify') {
      const body = await readBody(req);
      const result = photosAdapter.classify(body.file ?? '', body.skill ?? '');
      return sendJson(res, result.error ? 400 : 200, result);
    }
    // Photos render in skill history as a visual training log (§4.2).
    if (req.method === 'GET' && path.startsWith('/photos/')) {
      const name = safePhotoName(decodeURIComponent(path.slice('/photos/'.length)));
      const file = join(resolvePath(config.photoInbox), name);
      if (existsSync(file)) {
        res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'image/jpeg' });
        return res.end(readFileSync(file));
      }
      return sendJson(res, 404, { error: 'not found' });
    }

  // Static files from public/.
  if (req.method === 'GET') {
    const rel = path === '/' ? 'index.html' : path.slice(1);
    const file = normalize(join(ROOT, 'public', rel));
    if (file.startsWith(join(ROOT, 'public')) && existsSync(file)) {
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      return res.end(readFileSync(file));
    }
  }
  sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

const boot = runScan();
server.listen(config.port, () => {
  const parts = boot.results.map((r) => (r.error
    ? `${r.adapter}: error`
    : `${r.adapter}: ${r.inserted} new of ${r.found}`)).join(', ');
  console.log(`capability-os on http://localhost:${config.port}`);
  console.log(`boot scan — ${parts}`);
});
