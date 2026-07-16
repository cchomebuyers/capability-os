// Calendar helpers. All day/week boundaries follow the configured timezone
// (spec §10: America/Toronto, weeks start Monday). Event timestamps are
// normalized to UTC ISO strings before storage so string comparison is safe.

let TZ = 'America/Toronto';

export function setTimezone(tz) {
  TZ = tz;
}

const dayFmtCache = new Map();
function dayFmt() {
  if (!dayFmtCache.has(TZ)) {
    dayFmtCache.set(TZ, new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    }));
  }
  return dayFmtCache.get(TZ);
}

export function toUtcIso(ts) {
  return new Date(ts).toISOString();
}

// 'YYYY-MM-DD' of the instant, in the configured timezone.
export function dayKey(ts) {
  const parts = dayFmt().formatToParts(new Date(ts));
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// 'YYYY-MM'
export function monthKey(ts) {
  return dayKey(ts).slice(0, 7);
}

const WEEKDAYS = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

// Monday 'YYYY-MM-DD' of the week containing the instant, in the configured timezone.
export function weekStart(ts) {
  const parts = dayFmt().formatToParts(new Date(ts));
  const get = (t) => parts.find((p) => p.type === t).value;
  const offset = WEEKDAYS[get('weekday')];
  return addDays(`${get('year')}-${get('month')}-${get('day')}`, -offset);
}

// Date-string arithmetic (dates are timezone-free once extracted).
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function addWeeks(dateStr, n) {
  return addDays(dateStr, n * 7);
}

// UTC instant for local noon-ish on a calendar date: 17:00 UTC is 12:00 or
// 13:00 in Toronto year-round, so dayKey() round-trips to the same date.
export function dateToTs(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 17)).toISOString();
}

// EXIF timestamps carry no timezone; they are wall-clock in the configured
// timezone. Find the UTC instant whose local rendering matches.
export function localToUtcIso(y, m, d, h, min, s) {
  for (let offset = -12; offset <= 14; offset++) {
    const candidate = new Date(Date.UTC(y, m - 1, d, h + offset, min, s));
    const parts = dayFmt().formatToParts(candidate);
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const hour = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })
      .format(candidate);
    if (`${get('year')}-${get('month')}-${get('day')}` === `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      && Number(hour) === h) {
      return candidate.toISOString();
    }
  }
  return new Date(Date.UTC(y, m - 1, d, h, min, s)).toISOString();
}
