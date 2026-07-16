// Skill Detail (spec §5): level + stage + progress, momentum grid, 12-week
// chart, volume + next milestone, identity statements (§7.1), evidence
// history with photos as a visual training log (§4.2). Capped events greyed.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const ACCENT = { BUILDER: 'var(--builder)', SCHOLAR: 'var(--scholar)', BODY: 'var(--body-a)' };
const id = new URLSearchParams(location.search).get('id');

function milestoneLabel(kind) {
  if (kind.startsWith('volume_')) return `Volume ${Number(kind.slice(7)).toLocaleString()}`;
  if (kind.startsWith('consistency_')) return `Consistency window ended ${kind.slice(12)}`;
  return kind;
}

async function load() {
  const res = await fetch(`/api/skill/${encodeURIComponent(id)}`);
  if (!res.ok) {
    document.getElementById('detail').innerHTML = '<p class="sub">Unknown skill.</p>';
    return;
  }
  const s = await res.json();
  document.title = `${s.name} — Capability OS`;
  const accent = ACCENT[s.pillar] ?? 'var(--mark)';

  const span = s.xpForNextLevel - s.xpForCurrentLevel;
  const pct = Math.max(0, Math.min(100, ((s.totalXp - s.xpForCurrentLevel) / span) * 100));

  const momo = s.momentum
    ? `${s.momentum.activeWeeks > 0 ? '<span class="flame">🔥</span> ' : ''}${s.momentum.value.toFixed(2)}x — ${s.momentum.activeWeeks} of last 6 weeks`
    : 'retired — level and history frozen';

  const grid = s.momentumGrid.map((w) => `
    <div class="momo-cell${w.events > 0 ? ' on' : ''}">
      ${w.events > 0 ? w.events : '·'}<span class="wk">${esc(w.weekStart.slice(5))}</span>
    </div>`).join('');

  const max = Math.max(1, ...s.twelveWeekChart.map((w) => w.events));
  const bars = s.twelveWeekChart.map((w) => `
    <div class="bar-slot" title="week of ${esc(w.weekStart)} — ${w.events} event${w.events === 1 ? '' : 's'}">
      ${w.events === max && w.events > 0 ? `<span class="val num">${w.events}</span>` : ''}
      <div class="bar" style="height:${(w.events / max) * 100}%;${w.events === 0 ? 'background:transparent' : `background:${accent}`}"></div>
    </div>`).join('');
  const xLabels = s.twelveWeekChart
    .map((w, i) => `<span>${i % 2 === 0 ? esc(w.weekStart.slice(5)) : ''}</span>`).join('');

  const statements = s.statements.length
    ? `<div class="panel"><div class="p-title">Statements of record</div>
       <ul class="plain statements">${s.statements.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`
    : '';

  const history = s.history.map((e) => {
    const capped = e.effective_xp === 0;
    const isPhoto = e.adapter_id === 'photos' && e.meta?.path;
    const detail = isPhoto
      ? `<img class="thumb" src="/photos/${encodeURIComponent(e.meta.path)}" alt="session photo ${esc(e.ts.slice(0, 10))}">`
      : esc(e.meta?.subject ?? e.meta?.path ?? e.meta?.table ?? '');
    return `<tr${capped ? ' class="capped"' : ''}>
      <td class="num">${esc(e.ts.slice(0, 10))}</td>
      <td>${esc(e.adapter_id)}</td>
      <td>${detail}</td>
      <td class="xp num">${capped ? '<span class="chip">capped</span>' : `+${e.effective_xp}`}</td>
    </tr>`;
  }).join('');

  const milestones = s.milestones.length
    ? `<ul class="plain">${s.milestones.map((m) =>
        `<li>${esc(milestoneLabel(m.kind))} · +${m.bonus_xp} XP · ${esc(m.awarded_ts.slice(0, 10))}</li>`).join('')}</ul>`
    : '<p class="sub" style="margin:0">None yet.</p>';

  document.getElementById('detail').innerHTML = `
    <div class="detail-head">
      <h1>${esc(s.name)}</h1>
      <div class="stage-card" style="--a:${accent}">
        <span class="stage">${esc(s.stage)}</span>
        <span class="lvl num">Level ${s.level}</span>
      </div>
    </div>
    <div class="sub">${esc(s.pillar)} · unit: ${esc(s.unit)} · base ${s.baseXp} XP</div>

    <div class="panel">
      <span class="num" style="font-size:22px;font-weight:800">${s.totalXp.toLocaleString()} XP</span>
      <span class="sub" style="margin:0"> · ${(s.xpForNextLevel - s.totalXp).toLocaleString()} to level ${s.level + 1}</span>
      <div class="progress-track"><div class="progress-fill" data-w="${pct}" style="background:${accent};box-shadow:0 0 10px ${accent}"></div></div>
    </div>

    ${statements}

    <div class="panel">
      <div class="p-title">Momentum</div>
      <div class="num">${momo}</div>
      <div class="momo-grid">${grid}</div>
    </div>

    <div class="panel">
      <div class="p-title">Events per week — last 12 weeks</div>
      <div class="chart">${bars}</div>
      <div class="chart-x">${xLabels}</div>
    </div>

    <div class="panel num">
      Lifetime: ${s.volume.toLocaleString()} ${esc(s.unit)}${s.volume === 1 ? '' : 's'}
      ${s.nextVolumeMilestone ? ` · next milestone at ${s.nextVolumeMilestone.toLocaleString()}` : ''}
    </div>

    <div class="panel">
      <div class="p-title">Milestones</div>
      ${milestones}
    </div>

    <div class="panel">
      <div class="p-title">Evidence history</div>
      <table class="history">
        <thead><tr><th>Date</th><th>Source</th><th>Detail</th><th style="text-align:right">XP</th></tr></thead>
        <tbody>${history}</tbody>
      </table>
    </div>`;

  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const el of document.querySelectorAll('[data-w]')) el.style.width = `${el.dataset.w}%`;
  }));
}

load();
