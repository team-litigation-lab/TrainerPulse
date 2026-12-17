import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DB_PATH = process.env.DB_PATH || path.resolve('data', 'trainerpulse.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const DDL = `
CREATE TABLE IF NOT EXISTS trainers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_portal_id TEXT,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT DEFAULT 'Trainer',
  color_code TEXT DEFAULT '#257de0',
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS daily_pulse_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  column_type TEXT NOT NULL CHECK (column_type IN ('whats_new','whats_up','whats_tomorrow')),
  content TEXT NOT NULL,
  author_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  target_date TEXT NOT NULL,
  is_pinned INTEGER DEFAULT 0,
  is_resolved INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cohorts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_portal_id TEXT,
  name TEXT NOT NULL,
  program_track TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT DEFAULT 'Active',
  lead_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS trainees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_portal_id TEXT,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT,
  pre_training_score REAL,
  overall_status TEXT DEFAULT 'On Track',
  deployment_status TEXT DEFAULT 'In Training',
  deployment_date TEXT,
  retained_90_days INTEGER,
  assessment_score REAL,
  mock_score REAL,
  qa_score REAL,
  last_synced_at TEXT
);
CREATE TABLE IF NOT EXISTS attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  notes TEXT,
  logged_by_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  source TEXT DEFAULT 'manual',
  UNIQUE (trainee_id, date)
);
CREATE TABLE IF NOT EXISTS coaching_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  focus_metric TEXT,
  observation TEXT,
  action_plan TEXT,
  follow_up_date TEXT,
  status TEXT DEFAULT 'Open',
  needs_calibration INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trainee_action_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  owner_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  source_coaching_log_id INTEGER REFERENCES coaching_logs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  plan_type TEXT,
  target_metric TEXT,
  start_date TEXT,
  target_date TEXT,
  status TEXT DEFAULT 'Draft',
  is_visible_on_portal INTEGER DEFAULT 0,
  summary_notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS action_plan_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_plan_id INTEGER NOT NULL REFERENCES trainee_action_plans(id) ON DELETE CASCADE,
  step_description TEXT NOT NULL,
  assigned_to TEXT DEFAULT 'trainee',
  due_date TEXT,
  is_completed INTEGER DEFAULT 0,
  check_in_note TEXT,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS competency_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  pre_score REAL,
  mid_score REAL,
  post_score REAL,
  recorded_at TEXT
);
CREATE TABLE IF NOT EXISTS dept_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL,
  month_year TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  budgeted_amount REAL DEFAULT 0,
  actual_amount REAL DEFAULT 0,
  created_by_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS feedback_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL,
  trainee_id INTEGER REFERENCES trainees(id) ON DELETE SET NULL,
  trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  overall_rating REAL,
  curriculum_rating REAL,
  support_rating REAL,
  comments TEXT,
  improvement_suggestions TEXT,
  form_source_url TEXT,
  source TEXT DEFAULT 'manual',
  status TEXT DEFAULT 'New'
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  assigned_to_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  assigned_by_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  priority TEXT DEFAULT 'Normal',
  due_date TEXT,
  status TEXT DEFAULT 'To Do',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS schedule_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainer_id INTEGER REFERENCES trainers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  start_datetime TEXT NOT NULL,
  end_datetime TEXT NOT NULL,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS personal_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainer_id INTEGER NOT NULL REFERENCES trainers(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  goal_text TEXT NOT NULL,
  is_completed INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS personal_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainer_id INTEGER NOT NULL REFERENCES trainers(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  remind_at TEXT,
  is_done INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  url TEXT,
  is_pinned INTEGER DEFAULT 0,
  publish_to_portal INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS resource_acknowledgments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  trainer_id INTEGER NOT NULL REFERENCES trainers(id) ON DELETE CASCADE,
  read_at TEXT DEFAULT (datetime('now')),
  UNIQUE (resource_id, trainer_id)
);
CREATE TABLE IF NOT EXISTS portal_sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  records_processed INTEGER DEFAULT 0,
  status TEXT NOT NULL,
  message TEXT,
  synced_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trainee_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  reported_by_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  owner_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT DEFAULT 'Medium',
  title TEXT NOT NULL,
  description TEXT,
  impact TEXT,
  status TEXT DEFAULT 'Open',
  resolution_notes TEXT,
  resolved_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS system_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  value TEXT
);
`;

db.exec(DDL);

/** Tables exposed through the generic CRUD API (system_settings is handled separately). */
export const TABLES = [
  'trainers', 'daily_pulse_updates', 'cohorts', 'trainees', 'attendance_records', 'coaching_logs',
  'trainee_action_plans', 'action_plan_milestones', 'competency_scores', 'dept_costs', 'feedback_logs',
  'tasks', 'schedule_events', 'personal_goals', 'personal_reminders', 'resources',
  'resource_acknowledgments', 'portal_sync_logs', 'trainee_flags',
] as const;
export type TableName = (typeof TABLES)[number];

type ColumnInfo = { name: string; notnull: number; dflt_value: string | null; pk: number };
export const COLUMNS: Record<string, ColumnInfo[]> = {};
for (const t of TABLES) COLUMNS[t] = db.prepare(`PRAGMA table_info(${t})`).all() as unknown as ColumnInfo[];

type Row = Record<string, any>;
const clean = (v: any) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v === '' ? null : v);

function pick(table: string, data: Row): Row {
  const out: Row = {};
  for (const c of COLUMNS[table]) if (c.name !== 'id' && c.name in data) out[c.name] = clean(data[c.name]);
  return out;
}

export const all = (table: string): Row[] => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Row[];
export const get = (table: string, id: number): Row | undefined =>
  db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;

export function insert(table: string, data: Row): Row {
  const row = pick(table, data);
  const missing = COLUMNS[table].filter((c) => c.notnull && !c.pk && c.dflt_value === null && (row[c.name] === null || row[c.name] === undefined));
  if (missing.length) throw new HttpError(400, `Missing required field(s): ${missing.map((c) => c.name).join(', ')}`);
  const keys = Object.keys(row);
  const info = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
  return get(table, Number(info.lastInsertRowid))!;
}

export function update(table: string, id: number, data: Row): Row {
  const row = pick(table, data);
  const keys = Object.keys(row);
  if (!get(table, id)) throw new HttpError(404, 'Record not found');
  if (keys.length) db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => row[k]), id);
  return get(table, id)!;
}

export function remove(table: string, id: number): void {
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---- settings helpers -------------------------------------------------------
export function getSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of db.prepare('SELECT key, value FROM system_settings').all() as Row[]) out[r.key] = r.value ?? '';
  return out;
}
export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
