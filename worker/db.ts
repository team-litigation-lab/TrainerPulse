/** Data layer for Cloudflare D1: schema, column whitelist and small async CRUD helpers. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_TZ?: string;
  PORTAL_DB?: D1Database;   // the LSH Training Portal's logins D1 (read-only)
  COURSE_KV?: KVNamespace;  // the Portal courses' KV, for attendance (read-only)
  AUTH_DISABLED?: string;
}
export type Row = Record<string, any>;

export const SCHEMA_VERSION = '24';
export const DDL = `
CREATE TABLE IF NOT EXISTS trainers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  text_color TEXT,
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
  lead_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  schedule TEXT,
  tracks TEXT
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
  discord_name TEXT,
  outcome TEXT,
  turnover_reason TEXT,
  exit_type TEXT,
  exit_date TEXT,
  exit_stage TEXT,
  refresher TEXT,
  moves TEXT
);
CREATE TABLE IF NOT EXISTS attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  org_status TEXT,
  time_in TEXT,
  time_out TEXT,
  sessions TEXT,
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
  summary_notes TEXT,
  drill_days TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS action_plan_documents (
  plan_id INTEGER PRIMARY KEY REFERENCES trainee_action_plans(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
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
  completed_at TEXT,
  days TEXT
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
  personal INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS schedule_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainer_id INTEGER REFERENCES trainers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  start_datetime TEXT NOT NULL,
  end_datetime TEXT NOT NULL,
  notes TEXT,
  source TEXT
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
CREATE TABLE IF NOT EXISTS roadmap_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  headline TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'Training',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL,
  trainee_ids TEXT,
  facilitator_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  co_facilitator_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  status TEXT DEFAULT 'Scheduled',
  notes TEXT,
  created_by_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT (datetime('now'))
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
CREATE TABLE IF NOT EXISTS outcome_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  quarter INTEGER NOT NULL,
  endorsed INTEGER DEFAULT 0,
  retained INTEGER DEFAULT 0,
  still_training INTEGER DEFAULT 0,
  resigned_after INTEGER DEFAULT 0,
  vlf INTEGER DEFAULT 0,
  end_of_project INTEGER DEFAULT 0,
  resigned_before INTEGER DEFAULT 0,
  transferred INTEGER DEFAULT 0,
  reasons TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS report_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  section TEXT NOT NULL,
  title TEXT NOT NULL,
  focus TEXT,
  detail TEXT,
  action TEXT,
  status TEXT,
  owner_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS excellence_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  area TEXT NOT NULL,
  metric TEXT NOT NULL,
  pct REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS trainer_coaching (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainer_id INTEGER NOT NULL REFERENCES trainers(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  session_type TEXT DEFAULT '1:1 Coaching',
  focus TEXT,
  notes TEXT,
  agreed_actions TEXT,
  rating INTEGER,
  follow_up_date TEXT,
  status TEXT DEFAULT 'Open',
  coaching_log_id INTEGER REFERENCES coaching_logs(id) ON DELETE SET NULL,
  visibility TEXT DEFAULT 'Private',
  acknowledged_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS trainee_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  learning_curve TEXT,
  sections TEXT,
  updated_at TEXT,
  UNIQUE (trainee_id)
);
CREATE TABLE IF NOT EXISTS trainee_screenshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  section TEXT,
  label TEXT,
  mime TEXT,
  modified_at TEXT,
  UNIQUE (trainee_id, file_id)
);
CREATE TABLE IF NOT EXISTS shift_extensions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  approved_until TEXT,
  reviewed_out TEXT,
  note TEXT,
  decided_by_trainer_id INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  decided_at TEXT,
  UNIQUE (trainee_id, date)
);
CREATE TABLE IF NOT EXISTS course_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  course TEXT NOT NULL,
  score REAL,
  kc REAL,
  practice REAL,
  task REAL,
  roleplay REAL,
  done INTEGER,
  total INTEGER,
  updated_at TEXT,
  hand_score REAL,
  hand_by INTEGER,
  hand_at TEXT,
  UNIQUE (trainee_id, course)
);
CREATE TABLE IF NOT EXISTS attendance_reasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  reason TEXT NOT NULL,
  UNIQUE (trainee_id, date)
);
CREATE TABLE IF NOT EXISTS attention_resolved (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trainee_id INTEGER NOT NULL REFERENCES trainees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL DEFAULT 0,
  causes TEXT,
  note TEXT,
  undo TEXT,
  resolved_by INTEGER REFERENCES trainers(id) ON DELETE SET NULL,
  resolved_at TEXT NOT NULL,
  UNIQUE (trainee_id, kind, ref_id)
);
CREATE TABLE IF NOT EXISTS survey_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sent_id TEXT NOT NULL UNIQUE,
  submitted_at TEXT NOT NULL,
  date TEXT NOT NULL,
  cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL,
  batch TEXT NOT NULL,
  name TEXT,
  ratings TEXT NOT NULL,
  comments TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trainer_calendars (
  trainer_id INTEGER PRIMARY KEY REFERENCES trainers(id) ON DELETE CASCADE,
  ics_url TEXT NOT NULL,
  last_sync TEXT,
  last_error TEXT,
  events INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trainer_logins (
  trainer_id INTEGER PRIMARY KEY REFERENCES trainers(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS system_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  value TEXT
);
CREATE TABLE IF NOT EXISTS team_sessions (
  token_hash TEXT PRIMARY KEY,
  device TEXT,
  created_at TEXT,
  last_seen TEXT,
  trainer_id INTEGER
);
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  fails INTEGER DEFAULT 0,
  locked_until INTEGER
);
`;

/** Tables exposed through the generic CRUD API (system_settings, sessions, the trainees' survey and the plans' documents are handled separately). */
export const TABLES = [
  'trainers', 'daily_pulse_updates', 'cohorts', 'trainees', 'attendance_records', 'coaching_logs',
  'trainee_action_plans', 'action_plan_milestones', 'competency_scores', 'feedback_logs',
  'tasks', 'schedule_events', 'personal_goals', 'personal_reminders', 'resources',
  'resource_acknowledgments', 'portal_sync_logs', 'trainee_flags', 'roadmap_entries',
  'outcome_stats', 'report_items', 'excellence_ratings', 'trainer_coaching', 'attendance_reasons', 'course_scores', 'trainee_profiles', 'trainee_screenshots', 'shift_extensions', 'attention_resolved',
] as const;

// Column whitelist, read from the DDL itself so there is one source of truth.
type Col = { name: string; required: boolean };
export const COLUMNS: Record<string, Col[]> = {};
for (const m of DDL.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
  COLUMNS[m[1]] = m[2].split('\n').map((l) => l.trim()).filter((l) => /^[a-z_0-9]+ (INTEGER|TEXT|REAL)/.test(l)).map((l) => ({
    name: l.split(' ')[0],
    required: /NOT NULL/.test(l) && !/DEFAULT|PRIMARY KEY/.test(l),
  }));
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Row = {}) {
    super(message);
  }
}

const clean = (v: any) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v === '' ? null : v);
function pick(table: string, data: Row): Row {
  const out: Row = {};
  for (const c of COLUMNS[table]) if (c.name !== 'id' && c.name in data) out[c.name] = clean(data[c.name]);
  return out;
}
export const lit = (v: any) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? '1' : '0') : `'${String(v).replace(/'/g, "''")}'`);

export class Store {
  private kept: Record<string, string> | null = null;
  private everyone: { trainees: Row[]; cohorts: Row[] } | null = null;
  /**
   * `job`: the 15-minute job's. Its parts need the same settings and people again and again, so it keeps them, the people
   * until something is written and both until forget, and does not write a setting that has not changed: D1's free plan
   * allows 50 questions in one run.
   */
  constructor(public db: D1Database, private job = false) {}

  async all(table: string): Promise<Row[]> {
    return (await this.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results as Row[];
  }
  /** Reads several tables in one round trip. */
  async tables(names: readonly string[]): Promise<Record<string, Row[]>> {
    const res = await this.db.batch(names.map((t) => this.db.prepare(`SELECT * FROM ${t} ORDER BY id`)));
    return Object.fromEntries(names.map((t, i) => [t, res[i].results as Row[]]));
  }
  /** Everyone and their batches. */
  async people(): Promise<{ trainees: Row[]; cohorts: Row[] }> {
    if (this.everyone) return this.everyone;
    const { trainees, cohorts } = await this.tables(['trainees', 'cohorts']);
    if (this.job) this.everyone = { trainees, cohorts };
    return { trainees, cohorts };
  }
  get(table: string, id: number): Promise<Row | null> {
    return this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first<Row>();
  }
  insertStmt(table: string, data: Row): D1PreparedStatement {
    const row = pick(table, data);
    const missing = COLUMNS[table].filter((c) => c.required && (row[c.name] === null || row[c.name] === undefined));
    if (missing.length) throw new HttpError(400, `Missing required field(s): ${missing.map((c) => c.name).join(', ')}`);
    const keys = Object.keys(row);
    return this.db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')}) RETURNING *`).bind(...keys.map((k) => row[k]));
  }
  updateStmt(table: string, id: number, data: Row): D1PreparedStatement | null {
    const row = pick(table, data);
    const keys = Object.keys(row);
    if (!keys.length) return null;
    return this.db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`).bind(...keys.map((k) => row[k]), id);
  }
  async insert(table: string, data: Row): Promise<Row> {
    this.everyone = null;
    return (await this.insertStmt(table, data).first<Row>())!;
  }
  /** Adds a record, unless one with the same Portal ID is there already, as from another run at the same moment: then it is that one. */
  async insertOnce(table: 'cohorts' | 'trainees', data: Row): Promise<Row> {
    this.everyone = null;
    const row = pick(table, data), keys = Object.keys(row), there = `FROM ${table} WHERE external_portal_id = ? COLLATE NOCASE`;
    const made = await this.db.prepare(`INSERT INTO ${table} (${keys.join(',')}) SELECT ${keys.map(() => '?').join(',')} WHERE NOT EXISTS (SELECT 1 ${there}) RETURNING *`)
      .bind(...keys.map((k) => row[k]), row.external_portal_id).first<Row>();
    return made || (await this.db.prepare(`SELECT * ${there}`).bind(row.external_portal_id).first<Row>())!;
  }
  async update(table: string, id: number, data: Row): Promise<Row> {
    this.everyone = null;
    const stmt = this.updateStmt(table, id, data);
    const row = stmt ? await stmt.first<Row>() : await this.get(table, id);
    if (!row) throw new HttpError(404, 'Record not found');
    return row;
  }
  async remove(table: string, id: number): Promise<void> {
    this.everyone = null;
    await this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  }
  async batch(stmts: (D1PreparedStatement | null)[]): Promise<void> {
    this.everyone = null;
    const list = stmts.filter(Boolean) as D1PreparedStatement[];
    if (list.length) await this.db.batch(list);
  }

  async getSettings(): Promise<Record<string, string>> {
    if (this.kept) return { ...this.kept };
    const out: Record<string, string> = {};
    for (const r of (await this.db.prepare('SELECT key, value FROM system_settings').all()).results as Row[]) out[r.key] = r.value ?? '';
    if (this.job) this.kept = { ...out };
    return out;
  }
  /** The next part of the job reads everything anew: someone may have changed it since. */
  forget(): void { this.kept = this.everyone = null; }
  settingStmt(key: string, value: string): D1PreparedStatement {
    if (this.kept) this.kept[key] = value;
    return this.db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);
  }
  async setSetting(key: string, value: string): Promise<void> {
    if (this.kept && this.kept[key] === value) return;
    await this.settingStmt(key, value).run();
  }
}

/** Today's date (YYYY-MM-DD) in the team's time zone — Workers run in UTC. */
export function todayIn(tz = 'America/New_York'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
/** The time zone training days go by, the attendance sheet's: whatever is about a day of training is counted in it. */
export const trainingZone = (settings: Row): string => settings.attendance_tz || 'America/New_York';
