// Today — the character sheet (spec §5). Copy rules live here: no praise
// vocabulary, no streaks, no daily targets, no "missed", and votes never
// render zero-states (§8.10).

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const PILLAR_LABEL = { BUILDER: 'Builder', SCHOLAR: 'Scholar', BODY: 'Body' };

let state = null;

async function load() {
  state = await (await fetch('/api/state')).json();
  render();
}

function render() {
  renderIdentity();
  renderHeroMeta();
  renderSheet();
  renderVotes();
  renderCards();
  renderTicker();
  fillSkillSelect();
}

// --- identity -----------------------------------------------------------------

function renderIdentity() {
  const slot = document.getElementById('identity-slot');
  const sentence = state.identity;
  slot.innerHTML = sentence
    ? `<div class="identity" title="Click to edit">${esc(sentence)}</div>`
    : `<div class="identity unset" title="Click to edit">Write your identity line — one sentence, edited weekly.</div>`;
  slot.firstElementChild.onclick = () => {
    slot.innerHTML = `<input class="identity-edit" value="${esc(sentence ?? '')}" maxlength="300">`;
    const input = slot.firstElementChild;
    input.focus();
    const save = async () => {
      await fetch('/api/identity', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sentence: input.value }),
      });
      await load();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') render(); };
    input.onblur = save;
  };
}

function renderHeroMeta() {
  const el = document.getElementById('hero-meta');
  const votes = state.votes.week;
  el.innerHTML = (votes > 0 ? `<span class="votes-week num">${votes}</span>votes this week · ` : '')
    + `week of ${esc(state.week.start)}`;
}

// --- the sheet -------------------------------------------------------------------

function miniBar(s) {
  const span = s.xpForNextLevel - s.xpForCurrentLevel;
  const pct = Math.max(0, Math.min(100, ((s.totalXp - s.xpForCurrentLevel) / span) * 100));
  return `<div class="s-bar"><div data-w="${pct}"></div></div>`;
}

function flame(m) {
  if (!m) return '';
  return `${m.activeWeeks > 0 ? '<span class="flame">🔥</span> ' : ''}${m.value.toFixed(2)}x`;
}

// Bars render at zero width, then fill — the load-in is the juice (§10 calm:
// a fill, not a fanfare).
function animateBars() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const el of document.querySelectorAll('[data-w]')) {
      el.style.width = `${el.dataset.w}%`;
    }
  }));
}

function renderSheet() {
  const root = document.getElementById('sheet');
  root.innerHTML = state.pillars.map((p) => {
    const skills = state.skills.filter((s) => s.pillar === p.id && s.status === 'active');
    const span = p.xpForNextLevel - p.xpForCurrentLevel;
    const pct = Math.max(0, Math.min(100, ((p.totalXp - p.xpForCurrentLevel) / span) * 100));
    const statement = state.pillarStatements[p.id];
    const rows = skills.map((s) => `
      <a class="skill-row" href="/skill.html?id=${encodeURIComponent(s.id)}">
        <div class="s-top">
          <span class="s-name">${esc(s.name)}</span>
          <span class="s-lv num">LV ${s.level}</span>
        </div>
        ${miniBar(s)}
        <div class="s-foot">
          <span>${esc(s.stage)}</span>
          <span class="num">${flame(s.momentum)} · ${s.totalXp.toLocaleString()} XP</span>
        </div>
      </a>`).join('');
    const bodyActions = p.id === 'BODY'
      ? `<div class="p-actions"><button class="btn small" id="log-session-btn">Log session — photo</button>
         ${state.pendingPhotos.length ? `<span class="chip">${state.pendingPhotos.length} photo${state.pendingPhotos.length === 1 ? '' : 's'} awaiting classification</span>` : ''}</div>`
      : '';
    return `
      <section class="pillar ${p.id}">
        <div class="p-head">
          <span class="p-name">${esc(p.id)}</span>
          <span class="stage-chip">${esc(p.stage)}</span>
        </div>
        <div class="p-level"><span class="lv num">${p.level}</span><span class="lv-label">level</span></div>
        <div class="p-momo num">${p.avgMomentum != null ? `${p.avgMomentum > 1 ? '<span class="flame">🔥</span> ' : ''}${p.avgMomentum.toFixed(2)}x avg momentum` : ''}</div>
        <div class="xp-track"><div class="xp-fill" data-w="${pct}"></div></div>
        <div class="xp-nums num"><span>${p.totalXp.toLocaleString()} XP</span><span>next level ${p.xpForNextLevel.toLocaleString()}</span></div>
        ${statement ? `<div class="p-statement">${esc(statement)}</div>` : ''}
        <div class="skill-list">${rows}</div>
        ${bodyActions}
      </section>`;
  }).join('');

  const logBtn = document.getElementById('log-session-btn');
  if (logBtn) logBtn.onclick = openSessionDialog;
  animateBars();
}

// --- votes feed --------------------------------------------------------------------

function renderVotes() {
  const root = document.getElementById('votes');
  root.innerHTML = '';
  const byPillar = state.votes.todayByPillar || {};
  if (!Object.values(byPillar).some((n) => n > 0)) return; // renders nothing at zero

  root.insertAdjacentHTML('beforeend', '<h2>Today’s votes</h2>');
  for (const pillar of ['BUILDER', 'SCHOLAR', 'BODY']) {
    const n = byPillar[pillar];
    if (!n) continue;
    const rows = state.todayEvents.filter((e) => e.pillar === pillar).map((e) => {
      const time = new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const detail = e.meta?.subject ?? e.meta?.path ?? e.meta?.table ?? e.adapter_id;
      const capped = e.effective_xp === 0;
      return `<div class="vote-row${capped ? ' capped' : ''}">
        <span class="t num">${esc(time)}</span>
        <span>${esc(e.skill_name)}</span>
        <span>${esc(detail)}</span>
        <span class="xp num">${capped ? '<span class="chip">capped</span>' : `+${e.effective_xp} XP`}</span>
      </div>`;
    }).join('');
    root.insertAdjacentHTML('beforeend', `
      <div class="vote-group">
        <div class="vg-head">${n} vote${n === 1 ? '' : 's'} for ${PILLAR_LABEL[pillar]}</div>
        ${rows}
      </div>`);
  }
}

// --- ledgers ------------------------------------------------------------------------

function renderCards() {
  const c = state.character;
  const life = state.life;
  const o = state.outcomes.latest;
  document.getElementById('cards').innerHTML = `
    <a class="card" href="/review.html">
      <div class="c-name">Character</div>
      ${c.statement
        ? `<div class="c-main">${esc(c.statement)}</div>`
        : `<div class="c-empty">No promises answered yet. Promises are made and answered in the weekly review.</div>`}
      ${c.dueToday.length ? `<div class="c-sub">Due today: ${c.dueToday.map(esc).join(' · ')}</div>` : ''}
    </a>
    <a class="card" href="/life.html">
      <div class="c-name">Life</div>
      ${life.daysSinceLastEntry != null
        ? `<div class="c-main">Last entry ${life.daysSinceLastEntry === 0 ? 'today' : `${life.daysSinceLastEntry} day${life.daysSinceLastEntry === 1 ? '' : 's'} ago`}</div>`
        : `<div class="c-empty">No entries yet. The timeline starts with the first one.</div>`}
    </a>
    <a class="card" href="/outcomes.html">
      <div class="c-name">Outcomes</div>
      ${o
        ? `<div class="c-main">${esc(o.kind)}${o.value != null ? ` · ${Number(o.value).toLocaleString()}` : ''}</div>
           <div class="c-sub">${esc(o.note ?? '')} · ${esc(o.ts.slice(0, 10))}</div>`
        : `<div class="c-empty">Nothing recorded yet. Outcomes are recorded, never earned.</div>`}
    </a>`;
}

// --- ticker --------------------------------------------------------------------------

const ADAPTER_NOUN = { git: 'commit', vault: 'vault file', crm: 'CRM row', photos: 'photo' };

function renderTicker() {
  const el = document.getElementById('ticker-text');
  const scan = state.lastScan;
  if (!scan) { el.textContent = 'Not scanned yet.'; return; }
  const time = new Date(scan.scannedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const parts = scan.results
    .filter((r) => !r.error && r.inserted > 0)
    .map((r) => `${r.inserted} ${ADAPTER_NOUN[r.adapter] ?? r.adapter}${r.inserted === 1 ? '' : 's'}`);
  const notes = scan.results.flatMap((r) => r.notes ?? []);
  let text = `Scanned ${time} — ${parts.length ? parts.join(', ') : 'nothing new'}`;
  if (notes.length) text += ` · ${notes.length} note${notes.length === 1 ? '' : 's'}`;
  el.textContent = text;
  el.title = notes.join('\n');
}

document.getElementById('rescan-btn').onclick = async () => {
  await fetch('/api/scan', { method: 'POST' });
  await load();
};

// --- composer (in-app vault editor, §4.2) ----------------------------------------------

const dialog = document.getElementById('composer');
const typeSel = document.getElementById('c-type');
const bodyEl = document.getElementById('c-body');
const resultEl = document.getElementById('c-result');

document.getElementById('write-btn').onclick = () => { resultEl.textContent = ''; dialog.showModal(); };
document.getElementById('c-cancel').onclick = () => dialog.close();

function syncFields() {
  const t = typeSel.value;
  document.getElementById('f-applied').hidden = t !== 'model';
  document.getElementById('f-status').hidden = t !== 'writing';
  document.getElementById('f-skill').hidden = t !== 'contribution';
  document.getElementById('f-evidence').hidden = t !== 'contribution';
}
typeSel.onchange = syncFields;
syncFields();

function fillSkillSelect() {
  const sel = document.getElementById('c-skill');
  if (!state || sel.options.length) return;
  sel.innerHTML = state.skills.filter((s) => s.status === 'active')
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
}

bodyEl.oninput = () => {
  document.getElementById('char-count').textContent =
    `${bodyEl.value.trim().length} chars — the adapter scores files of 200+ chars`;
};

document.getElementById('composer-form').onsubmit = async (e) => {
  e.preventDefault();
  const res = await fetch('/api/vault/write', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: typeSel.value,
      title: document.getElementById('c-title').value,
      body: bodyEl.value,
      applied: document.getElementById('c-applied').value,
      status: document.getElementById('c-status').value,
      skill: document.getElementById('c-skill').value,
      evidence: document.getElementById('c-evidence').value,
    }),
  });
  const out = await res.json();
  resultEl.classList.toggle('err', !!out.error);
  if (out.error) { resultEl.textContent = out.error; return; }
  resultEl.textContent = out.scored
    ? `Saved ${out.file} — ${out.effectiveXp === 0 ? 'stored, capped for the day' : `+${out.effectiveXp} XP`}`
    : `Saved ${out.file} — not scored${out.notes.length ? `: ${out.notes[0].split(': ').slice(1).join(': ')}` : ''}`;
  document.getElementById('c-title').value = '';
  bodyEl.value = '';
  bodyEl.dispatchEvent(new Event('input'));
  await load();
};

// --- session logging (photos adapter, §4.2) -----------------------------------------------

const sDialog = document.getElementById('session-dialog');
const sResult = document.getElementById('s-result');
let chosenSkill = null;

function openSessionDialog() {
  sResult.textContent = '';
  renderPending();
  sDialog.showModal();
}
document.getElementById('s-cancel').onclick = () => sDialog.close();

document.getElementById('s-skills').onclick = (e) => {
  const btn = e.target.closest('button[data-skill]');
  if (!btn) return;
  chosenSkill = btn.dataset.skill;
  for (const b of document.querySelectorAll('#s-skills .btn')) b.classList.toggle('on', b === btn);
};

function renderPending() {
  const root = document.getElementById('s-pending');
  if (!state.pendingPhotos.length) { root.innerHTML = ''; return; }
  root.innerHTML = `<div class="field"><label>Already in the inbox — pick one instead of uploading</label>
    ${state.pendingPhotos.map((f) => `
      <div class="check-row">
        <span style="flex:1">${esc(f)}</span>
        <button class="btn small" data-pending="${esc(f)}">Classify</button>
      </div>`).join('')}</div>`;
  root.onclick = async (e) => {
    const btn = e.target.closest('button[data-pending]');
    if (!btn) return;
    if (!chosenSkill) { sResult.classList.add('err'); sResult.textContent = 'Pick which skill it was first.'; return; }
    await classify({ file: btn.dataset.pending, skill: chosenSkill });
  };
}

async function classify(payload) {
  const res = await fetch('/api/photos/classify', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const out = await res.json();
  showSessionResult(out);
}

document.getElementById('s-upload').onclick = async () => {
  const input = document.getElementById('s-file');
  if (!chosenSkill) { sResult.classList.add('err'); sResult.textContent = 'Pick which skill it was.'; return; }
  if (!input.files[0]) { sResult.classList.add('err'); sResult.textContent = 'Pick the photo from the session.'; return; }
  const file = input.files[0];
  const res = await fetch(`/api/photos/upload?name=${encodeURIComponent(file.name)}&skill=${chosenSkill}`, {
    method: 'POST', body: file,
  });
  showSessionResult(await res.json());
  input.value = '';
};

function showSessionResult(out) {
  sResult.classList.toggle('err', !!out.error);
  if (out.error) { sResult.textContent = out.error; return; } // rejected loudly (§8.7)
  sResult.textContent = out.capped
    ? `Verified for ${out.sessionDate} — stored, capped: a ${out.skill} session is already logged that day`
    : `Verified — ${out.skill} session on ${out.sessionDate}, +${out.effectiveXp} XP`;
  load();
}

// Evidence renders as it arrives (§5).
load();
setInterval(load, 60000);
