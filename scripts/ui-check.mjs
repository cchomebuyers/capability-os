// Visual + code check for every UI change. Run: node scripts/ui-check.mjs [outDir]
// 1. Syntax-checks all app JS (node --check).
// 2. Cross-checks CSS classes used in HTML/JS templates against style.css.
// 3. Fetches every page + API on the running server: expects 200, and no
//    "undefined" / "NaN" / "[object Object]" leaking into markup.
// 4. Screenshots every page headless (Playwright Chromium from ~/capos-tools)
//    and captures any browser console errors — the screenshots are then
//    inspected manually before a change is called done.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://localhost:4180';
const OUT = process.argv[2] ?? join(ROOT, 'scripts', 'shots');
mkdirSync(OUT, { recursive: true });

const PAGES = ['/', '/skill.html?id=systems', '/review.html', '/delta.html',
  '/outcomes.html', '/life.html', '/timeline.html', '/northstar.html',
  '/record.html', '/drift.html'];
const APIS = ['/api/state', '/api/review', '/api/delta', '/api/outcomes',
  '/api/timeline', '/api/constitution', '/api/drift', '/api/life', '/api/promises'];

let failures = 0;
const fail = (msg) => { failures++; console.error(`FAIL ${msg}`); };
const ok = (msg) => console.log(`ok   ${msg}`);

// --- 1. syntax ------------------------------------------------------------------
const pub = join(ROOT, 'public');
for (const f of readdirSync(pub).filter((n) => n.endsWith('.js'))) {
  try { execFileSync('node', ['--check', join(pub, f)]); ok(`syntax ${f}`); }
  catch (e) { fail(`syntax ${f}: ${e.message.split('\n')[1] ?? e.message}`); }
}

// --- 2. CSS classes used vs defined ------------------------------------------------
const css = readFileSync(join(pub, 'style.css'), 'utf8');
const defined = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
// dynamic/state classes assigned at runtime or from data
const ALLOW = new Set(['BUILDER', 'SCHOLAR', 'BODY', 'on', 'here', 'err', 'open',
  'unset', 'capped', 'primary', 'small']);
const used = new Set();
for (const f of readdirSync(pub)) {
  if (!f.endsWith('.html') && !f.endsWith('.js')) continue;
  const src = readFileSync(join(pub, f), 'utf8');
  for (const m of src.matchAll(/class(?:Name)?="([^"$]*)"/g)) {
    for (const c of m[1].split(/\s+/)) if (c && !c.includes('{')) used.add(c);
  }
}
const missing = [...used].filter((c) => !defined.has(c) && !ALLOW.has(c));
if (missing.length) fail(`classes used but not in style.css: ${missing.join(', ')}`);
else ok(`css classes (${used.size} used, all defined)`);

// --- 3. live pages + APIs -------------------------------------------------------------
const LEAKS = /(\bundefined\b|\bNaN\b|\[object Object\])/;
for (const p of [...PAGES, ...APIS]) {
  try {
    const res = await fetch(BASE + p);
    if (res.status !== 200) { fail(`${p} -> ${res.status}`); continue; }
    const text = await res.text();
    if (p.startsWith('/api')) { ok(`api ${p}`); continue; }
    const m = LEAKS.exec(text);
    if (m) fail(`${p} leaks "${m[1]}" into markup`);
    else ok(`page ${p}`);
  } catch (e) { fail(`${p}: ${e.message}`); }
}

// --- 4. headless screenshots + console errors ---------------------------------------------
const { chromium } = await import(join(homedir(), 'capos-tools', 'node_modules', 'playwright', 'index.mjs'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const consoleErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`${page.url()}: ${msg.text()}`); });
page.on('pageerror', (err) => consoleErrors.push(`${page.url()}: ${err.message}`));
for (const p of PAGES) {
  const name = p === '/' ? 'today' : p.replace(/[/?=.]+/g, '-').replace(/^-|-$/g, '').replace('-html', '');
  await page.goto(BASE + p, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400); // let load animations settle
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  ok(`shot ${name}.png`);
}
await browser.close();
if (consoleErrors.length) for (const e of consoleErrors) fail(`console: ${e}`);
else ok('no browser console errors');

console.log(failures ? `\n${failures} FAILURES — screenshots in ${OUT}` : `\nall checks passed — inspect screenshots in ${OUT}`);
process.exit(failures ? 1 : 0);
