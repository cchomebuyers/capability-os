// Scrapbook helpers shared by Life / Becoming. The Life screen renders zero
// numerals (§5) — dates are spelled out in words, which is also just more
// scrapbook.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
  'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth',
  'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth',
  'twenty-first', 'twenty-second', 'twenty-third', 'twenty-fourth', 'twenty-fifth',
  'twenty-sixth', 'twenty-seventh', 'twenty-eighth', 'twenty-ninth', 'thirtieth', 'thirty-first'];

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function yearWords(y) {
  if (y < 2000 || y > 2099) return String(y);
  if (y === 2000) return 'two thousand';
  const rest = y - 2000;
  if (rest < 10) return `two thousand ${ONES[rest]}`;
  const sub = rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? '-' + ONES[rest % 10] : ''}`;
  return `twenty ${sub}`;
}

function spelledDate(ts) {
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${ORDINALS[d.getDate()]}`;
}

function monthDivider(ts) {
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} · ${yearWords(d.getFullYear())}`;
}

function monthKeyOf(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}`;
}

// One Life entry as a polaroid (photo) or ticket stub (words only).
function lifeCard(e, i) {
  const tilt = ['tilt-a', 'tilt-b', 'tilt-c'][i % 3];
  if (e.photo_path) {
    return `<figure class="polaroid ${tilt}">
      <span class="tag">${esc(e.category)}</span>
      <img src="/life-photos/${encodeURIComponent(e.photo_path)}" alt="${esc(e.note)}" loading="lazy">
      <figcaption>${esc(e.note)}<span class="when">${esc(spelledDate(e.ts))}</span></figcaption>
    </figure>`;
  }
  return `<figure class="stub ${tilt}">
    <span class="tag">${esc(e.category)}</span>
    <blockquote>${esc(e.note)}</blockquote>
    <span class="when">${esc(spelledDate(e.ts))}</span>
  </figure>`;
}
