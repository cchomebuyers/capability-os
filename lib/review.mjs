import { dayKey, weekStart, addWeeks } from './time.mjs';

// Weekly Review (spec §5): auto summary, hygiene reconciliation (§2.2),
// character audit (§2.3), Life question (§2.4), focus intention.
// weekly_reviews and life_entries are append-only (§8.9): a completed review
// is never updated or deleted; life entries only accumulate.

export const HYGIENE_ITEMS = [
  { id: 'sleep', label: 'Sleep ≥7h — 5 of 7 days' },
  { id: 'protein', label: 'Protein — 5 of 7 days' },
  { id: 'hydration', label: 'Hydration — 5 of 7 days' },
  { id: 'stretch', label: 'Stretch / recovery — 2 this week' },
  { id: 'dental', label: 'Dental — 6 of 7 days' },
];

export const AUDIT_PROMPTS = [
  'Where was I patient or kind — and where wasn\'t I?',
  'What did I avoid that I shouldn\'t have?',
  'Did my actions match what I say I value?',
];

export const LIFE_QUESTION = 'Did I actually live this week, or only progress?';

export const LIFE_CATEGORIES = [
  'relationships', 'family', 'friends', 'dating', 'travel', 'nature', 'creativity', 'music',
];

export function reviewState(db, now = Date.now()) {
  const week = weekStart(now);
  const today = dayKey(now);
  const existing = db.prepare('SELECT * FROM weekly_reviews WHERE week_start = ?').get(week);

  // Auto summary: XP by pillar this week vs last, momentum shifts, bonuses.
  const rows = db.prepare(
    `SELECT e.ts, e.effective_xp, s.pillar, s.id AS skill_id, s.name
     FROM evidence_events e JOIN skills s ON s.id = e.skill_id WHERE s.status = 'active'`
  ).all();
  const thisWeek = { BUILDER: 0, SCHOLAR: 0, BODY: 0 };
  const lastWeek = { BUILDER: 0, SCHOLAR: 0, BODY: 0 };
  const prev = addWeeks(week, -1);
  for (const r of rows) {
    const w = weekStart(r.ts);
    if (w === week) thisWeek[r.pillar] += r.effective_xp;
    else if (w === prev) lastWeek[r.pillar] += r.effective_xp;
  }
  const bonuses = db.prepare(
    'SELECT skill_id, kind, bonus_xp, awarded_ts FROM milestones_awarded ORDER BY awarded_ts DESC LIMIT 5'
  ).all().filter((b) => weekStart(b.awarded_ts) === week);

  const promisesDue = db.prepare(
    `SELECT id, description, due_date FROM promises WHERE status = 'open' AND due_date <= ? ORDER BY due_date`
  ).all(today);

  return {
    week,
    completed: !!existing?.completed_ts,
    review: existing ?? null,
    summary: { thisWeek, lastWeek, bonuses },
    hygieneItems: HYGIENE_ITEMS,
    auditPrompts: AUDIT_PROMPTS,
    lifeQuestion: LIFE_QUESTION,
    promisesDue,
  };
}

export function saveReview(db, payload, now = Date.now()) {
  const week = weekStart(now);
  const existing = db.prepare('SELECT completed_ts FROM weekly_reviews WHERE week_start = ?').get(week);
  if (existing) throw new Error('review for this week is already recorded — the record is append-only');

  db.prepare(
    `INSERT INTO weekly_reviews (week_start, audit_q1, audit_q2, audit_q3, life_answer, focus_intention, completed_ts)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    week,
    payload.audit_q1 ?? '', payload.audit_q2 ?? '', payload.audit_q3 ?? '',
    payload.life_answer ?? '', payload.focus_intention ?? '',
    new Date(now).toISOString()
  );

  const insertHygiene = db.prepare(
    'INSERT OR REPLACE INTO hygiene_weeks (week_start, item, met) VALUES (?, ?, ?)'
  );
  for (const item of HYGIENE_ITEMS) {
    insertHygiene.run(week, item.id, payload.hygiene?.[item.id] ? 1 : 0);
  }

  // Promise answers: the system asked on the due date; the user answers (§2.3).
  const answer = db.prepare(
    `UPDATE promises SET status = ? WHERE id = ? AND status = 'open'`
  );
  for (const p of payload.promises ?? []) {
    if (p.status === 'kept' || p.status === 'broken') answer.run(p.status, p.id);
  }
  return { week, completed: true };
}

export function createPromise(db, description, dueDate, now = Date.now()) {
  if (!description?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate ?? '')) {
    throw new Error('promise needs a description and a due date (YYYY-MM-DD)');
  }
  db.prepare('INSERT INTO promises (made_ts, description, due_date) VALUES (?, ?, ?)')
    .run(new Date(now).toISOString(), description.trim(), dueDate);
}

export function answerPromise(db, id, status) {
  if (status !== 'kept' && status !== 'broken') throw new Error('status must be kept or broken');
  const res = db.prepare(`UPDATE promises SET status = ? WHERE id = ? AND status = 'open'`).run(status, id);
  if (res.changes === 0) throw new Error('no open promise with that id');
}

export function addLifeEntry(db, category, note, photoPath, now = Date.now()) {
  if (!LIFE_CATEGORIES.includes(category)) {
    throw new Error(`category must be one of: ${LIFE_CATEGORIES.join(', ')}`);
  }
  if (!note?.trim()) throw new Error('a life entry is one line — it needs the line');
  db.prepare('INSERT INTO life_entries (ts, category, note, photo_path) VALUES (?, ?, ?, ?)')
    .run(new Date(now).toISOString(), category, note.trim(), photoPath ?? null);
}

export function lifeTimeline(db) {
  // Reverse-chron scrapbook. No counts, no aggregates (§2.4, §8.3).
  return db.prepare(
    'SELECT ts, category, note, photo_path FROM life_entries ORDER BY ts DESC'
  ).all();
}

export function openPromises(db) {
  return db.prepare(
    `SELECT id, description, due_date FROM promises WHERE status = 'open' ORDER BY due_date`
  ).all();
}
