// Weekly Review as a wizard (spec §5 flow, one screen per step): summary →
// hygiene → 3 audit prompts → promises due → Life question → focus intention
// → record. One insert, ever — weekly_reviews is append-only (§8.9). The
// skip consequence (gate capped at 0.75) is stated factually, never as guilt.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

let r = null;
let step = 0;
const answers = {
  hygiene: {}, audit_q1: '', audit_q2: '', audit_q3: '',
  life_answer: '', focus_intention: '', promises: {},
};

async function load() {
  r = await (await fetch('/api/review')).json();
  document.getElementById('week-label').textContent = `Week of ${r.week}`;
  if (r.completed) return renderCompleted();
  render();
}

function steps() {
  const s = [];
  s.push({ label: 'The week in evidence', render: renderSummary });
  s.push({ label: 'Hygiene reconciliation', render: renderHygiene });
  r.auditPrompts.forEach((q, i) => s.push({
    label: `Character audit`, render: () => renderText(`audit_q${i + 1}`, q),
  }));
  if (r.promisesDue.length) s.push({ label: 'Promises due', render: renderPromises });
  s.push({ label: 'Life', render: () => renderText('life_answer', r.lifeQuestion) });
  s.push({ label: 'Next week', render: () => renderText('focus_intention', 'What is the focus intention — one line?', true) });
  s.push({ label: 'Record', render: renderRecord });
  return s;
}

function render() {
  const all = steps();
  const cur = all[step];
  const root = document.getElementById('review');
  root.innerHTML = `
    <div class="wizard">
      <div class="w-progress">${all.map((_, i) => `<i class="${i < step ? 'done' : ''}"></i>`).join('')}</div>
      <div class="w-step-label">${esc(cur.label)} · ${step + 1} of ${all.length}</div>
      <div id="w-body"></div>
      <div class="w-actions">
        ${step > 0 ? '<button class="btn" id="w-back">Back</button>' : ''}
        <button class="btn primary" id="w-next">${step === all.length - 1 ? 'Record the week' : 'Next'}</button>
        <span class="w-hint">${step === all.length - 1 ? 'recording is final — the review is append-only' : 'Enter ↵'}</span>
      </div>
      <div class="result" id="w-result"></div>
    </div>`;
  cur.render();
  const back = document.getElementById('w-back');
  if (back) back.onclick = () => { collect(); step--; render(); };
  document.getElementById('w-next').onclick = advance;
  const input = document.querySelector('#w-body textarea, #w-body input[type="text"]');
  if (input) {
    input.focus();
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && (input.tagName === 'INPUT' || e.metaKey)) { e.preventDefault(); advance(); }
    };
  }
}

function collect() {
  const input = document.querySelector('#w-body [data-field]');
  if (input) answers[input.dataset.field] = input.value;
}

async function advance() {
  collect();
  const all = steps();
  if (step < all.length - 1) { step++; render(); return; }
  const out = await (await fetch('/api/review', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hygiene: answers.hygiene,
      audit_q1: answers.audit_q1, audit_q2: answers.audit_q2, audit_q3: answers.audit_q3,
      life_answer: answers.life_answer, focus_intention: answers.focus_intention,
      promises: Object.entries(answers.promises).map(([id, status]) => ({ id: Number(id), status })),
    }),
  })).json();
  if (out.error) {
    const el = document.getElementById('w-result');
    el.textContent = out.error; el.classList.add('err');
    return;
  }
  load();
}

// --- step renderers ------------------------------------------------------------

function renderSummary() {
  const rows = ['BUILDER', 'SCHOLAR', 'BODY'].map((p) => `
    <div class="vote-row">
      <span>${p}</span>
      <span class="xp num">${r.summary.thisWeek[p].toLocaleString()} XP this week · ${r.summary.lastWeek[p].toLocaleString()} last week</span>
    </div>`).join('');
  const bonuses = r.summary.bonuses.length
    ? `<p class="sub" style="margin-top:10px">Bonuses this week: ${r.summary.bonuses.map((b) => `${esc(b.skill_id)} +${b.bonus_xp}`).join(', ')}</p>`
    : '';
  document.getElementById('w-body').innerHTML = `
    <div class="w-question">The ledger, before you say a word.</div>
    <div class="panel">${rows}${bonuses}</div>`;
}

function renderHygiene() {
  document.getElementById('w-body').innerHTML = `
    <div class="w-question">Reconcile the week. This can only gate XP downward — never create it.</div>
    <div class="hyg-grid">
      ${r.hygieneItems.map((h) => `
        <label class="check-row">
          <input type="checkbox" data-hyg="${esc(h.id)}" ${answers.hygiene[h.id] ? 'checked' : ''}> ${esc(h.label)}
        </label>`).join('')}
    </div>`;
  for (const cb of document.querySelectorAll('[data-hyg]')) {
    cb.onchange = () => { answers.hygiene[cb.dataset.hyg] = cb.checked; };
  }
}

function renderText(field, question, isInput = false) {
  document.getElementById('w-body').innerHTML = `
    <div class="w-question">${esc(question)}</div>
    ${isInput
      ? `<input type="text" data-field="${field}" value="${esc(answers[field])}">`
      : `<textarea data-field="${field}" rows="3">${esc(answers[field])}</textarea>`}
    ${isInput ? '' : '<p class="w-hint" style="margin-top:8px">⌘-Enter to continue</p>'}`;
}

function renderPromises() {
  document.getElementById('w-body').innerHTML = `
    <div class="w-question">You said you would. Did you?</div>
    ${r.promisesDue.map((p) => `
      <div class="check-row" data-promise="${p.id}">
        <span style="flex:1">${esc(p.description)} <span class="chip">due ${esc(p.due_date)}</span></span>
        <button class="btn small ${answers.promises[p.id] === 'kept' ? 'primary' : ''}" data-answer="kept">Kept</button>
        <button class="btn small ${answers.promises[p.id] === 'broken' ? 'primary' : ''}" data-answer="broken">Broken</button>
      </div>`).join('')}`;
  document.getElementById('w-body').onclick = (e) => {
    const btn = e.target.closest('button[data-answer]');
    if (!btn) return;
    const row = btn.closest('[data-promise]');
    answers.promises[row.dataset.promise] = btn.dataset.answer;
    renderPromises();
  };
}

function renderRecord() {
  document.getElementById('w-body').innerHTML = `
    <div class="w-question">Seal the week.</div>
    <p class="sub">Everything you wrote becomes part of the permanent record. It cannot be edited or deleted — that is the point.</p>`;
}

// --- completed view ---------------------------------------------------------------

async function renderCompleted() {
  const root = document.getElementById('review');
  root.innerHTML = `
    <div class="panel"><div class="p-title">Recorded</div>
      <p class="sub" style="margin:0 0 10px">This week's review is in the record.</p>
      ${[['patience', r.review.audit_q1], ['avoidance', r.review.audit_q2], ['alignment', r.review.audit_q3],
         ['life', r.review.life_answer], ['focus', r.review.focus_intention]]
        .filter(([, v]) => v)
        .map(([k, v]) => `<p style="margin:6px 0"><span class="chip">${k}</span> ${esc(v)}</p>`).join('')}
    </div>
    <div class="panel"><div class="p-title">Promises</div><div id="promise-tool"></div></div>`;
  const open = (await (await fetch('/api/promises')).json()).open;
  document.getElementById('promise-tool').innerHTML = `
    ${open.length
      ? `<ul class="plain">${open.map((p) => `<li>${esc(p.description)} <span class="chip">due ${esc(p.due_date)}</span></li>`).join('')}</ul>`
      : '<p class="sub" style="margin:0">No open promises.</p>'}
    <div class="field" style="margin-top:10px"><label>New promise</label>
      <div style="display:flex;gap:8px">
        <input id="np" type="text" style="flex:2"><input id="npd" type="date" style="flex:1">
        <button class="btn" id="npb" type="button">Add</button>
      </div>
    </div><div class="result" id="np-result"></div>`;
  document.getElementById('npb').onclick = async () => {
    const out = await (await fetch('/api/promises', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: document.getElementById('np').value,
        due_date: document.getElementById('npd').value,
      }),
    })).json();
    document.getElementById('np-result').textContent = out.error ?? 'Recorded — the system will ask on the due date.';
    if (!out.error) load();
  };
}

load();
