import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Schema per spec §6. Append-only tables (§8.9) — weekly_reviews,
// constitution_versions, life_entries, timeline_annotations, drift_reviews,
// annual_letters, letter_annotations — have no UPDATE/DELETE statements
// anywhere in this codebase. evidence_events is insert-only as well (§1.10).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY, pillar TEXT NOT NULL, name TEXT NOT NULL,
  unit TEXT NOT NULL, base_xp INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',   -- active|exploring|retired
  retired_ts TEXT
);

CREATE TABLE IF NOT EXISTS evidence_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adapter_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  skill_id TEXT REFERENCES skills(id),
  ts TEXT NOT NULL,
  base_xp INTEGER NOT NULL,
  momentum REAL NOT NULL,
  hygiene_gate REAL NOT NULL,
  effective_xp INTEGER NOT NULL,
  meta TEXT,
  UNIQUE(adapter_id, external_id)
);

CREATE TABLE IF NOT EXISTS adapter_cursors (adapter_id TEXT PRIMARY KEY, cursor TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS photos (
  sha256 TEXT PRIMARY KEY, path TEXT NOT NULL,
  exif_date TEXT NOT NULL, skill_id TEXT NOT NULL, ingested_ts TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hygiene_weeks (
  week_start TEXT NOT NULL, item TEXT NOT NULL, met INTEGER NOT NULL,
  PRIMARY KEY (week_start, item)
);

CREATE TABLE IF NOT EXISTS promises (
  id INTEGER PRIMARY KEY AUTOINCREMENT, made_ts TEXT NOT NULL,
  description TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS character_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL, note TEXT
);

CREATE TABLE IF NOT EXISTS weekly_reviews (
  week_start TEXT PRIMARY KEY,
  audit_q1 TEXT, audit_q2 TEXT, audit_q3 TEXT,
  life_answer TEXT, focus_intention TEXT, completed_ts TEXT
);

CREATE TABLE IF NOT EXISTS life_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  category TEXT NOT NULL, note TEXT NOT NULL, photo_path TEXT
);

CREATE TABLE IF NOT EXISTS outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL, value REAL, note TEXT, source TEXT DEFAULT 'manual'
);

CREATE TABLE IF NOT EXISTS milestones_awarded (
  id INTEGER PRIMARY KEY AUTOINCREMENT, skill_id TEXT NOT NULL,
  kind TEXT NOT NULL, awarded_ts TEXT NOT NULL, bonus_xp INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS constitution_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  q_become TEXT, q_why TEXT, q_life TEXT, q_principles TEXT
);

CREATE TABLE IF NOT EXISTS timeline_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id INTEGER, template_text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timeline_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reflections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, period TEXT NOT NULL,
  observation TEXT NOT NULL, evidence_ids TEXT NOT NULL,
  weeks_of_data INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drift_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, season TEXT NOT NULL,
  constitution_version_id INTEGER NOT NULL,
  evidence_snapshot TEXT NOT NULL,
  user_answer TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS annual_letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT, year INTEGER NOT NULL,
  user_reflection TEXT NOT NULL,
  letter TEXT,
  citations TEXT,
  validated INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS letter_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, letter_id INTEGER NOT NULL,
  ts TEXT NOT NULL, text TEXT NOT NULL
);
`;

// Spec §2.1 skills with base XP from §3.1.
const SEED_SKILLS = [
  ['systems',           'BUILDER', 'Systems',           'commit',  10],
  ['ai_skills',         'BUILDER', 'AI Skills',         'file',    20],
  ['outreach',          'BUILDER', 'Outreach',          'row',      2],
  ['sales_reps',        'BUILDER', 'Sales Reps',        'row',     15],
  ['marketing',         'BUILDER', 'Marketing',         'file',    15],
  ['writing',           'BUILDER', 'Writing',           'file',    25],
  ['notes',             'SCHOLAR', 'Notes',             'file',    10],
  ['reflection',        'SCHOLAR', 'Reflection',        'file',    10],
  ['mental_models',     'SCHOLAR', 'Mental Models',     'file',    30],
  ['applied_knowledge', 'SCHOLAR', 'Applied Knowledge', 'file',    40],
  ['strength',          'BODY',    'Strength',          'session', 15],
  ['cardio',            'BODY',    'Cardio',            'session', 15],
  ['mobility',          'BODY',    'Mobility',          'session', 15],
  ['sport',             'BODY',    'Sport',             'session', 15],
];

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  const seed = db.prepare(
    'INSERT OR IGNORE INTO skills (id, pillar, name, unit, base_xp) VALUES (?, ?, ?, ?, ?)'
  );
  for (const row of SEED_SKILLS) seed.run(...row);
  return db;
}
