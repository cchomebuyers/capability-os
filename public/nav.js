// Shared nav. Drift Review appears in the menu only during the season-close
// window (§5, §7.7) — checked live, never shown otherwise.
(async () => {
  const links = [
    ['/', 'Today'],
    ['/review.html', 'Review'],
    ['/delta.html', 'Delta'],
    ['/outcomes.html', 'Outcomes'],
    ['/life.html', 'Life'],
    ['/timeline.html', 'Becoming'],
    ['/northstar.html', 'North Star'],
    ['/record.html', 'Record'],
  ];
  const nav = document.createElement('nav');
  nav.className = 'main';
  const here = location.pathname === '/' ? '/' : location.pathname;
  nav.innerHTML = links.map(([href, label]) =>
    `<a href="${href}" class="${href === here ? 'here' : ''}">${label}</a>`).join('')
    + '<span class="gap"></span><a href="/api/export">Export</a>';
  document.querySelector('.wrap').prepend(nav);
  try {
    const drift = await (await fetch('/api/drift')).json();
    if (drift.window?.open) {
      const a = document.createElement('a');
      a.href = '/drift.html';
      a.textContent = 'Drift Review';
      a.className = location.pathname === '/drift.html' ? 'here' : '';
      nav.insertBefore(a, nav.querySelector('.gap'));
    }
  } catch { /* nav works without it */ }
})();
