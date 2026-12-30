import { lit, SCHEMA_VERSION, TABLES, todayIn, trainingZone, type Row, type Store, DDL } from './db.ts';
import { checkDays, markRefreshers } from './services/refreshers.ts';

/**
 * Sample data. Rows are collected in memory with explicit ids, then written as a handful of
 * multi-row INSERTs in one D1 batch. All dates are relative to "today" in the team's time zone.
 */
let BASE = 0;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const day = (offset: number) => new Date(BASE + offset * 86400000);
const D = (offset: number) => iso(day(offset));
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
/** The last `n` weekdays ending at (and including) `endOffset` days from today. */
function weekdaysBack(endOffset: number, n: number): string[] {
  const out: string[] = [];
  for (let o = endOffset; out.length < n; o--) if (!isWeekend(day(o))) out.unshift(D(o));
  return out;
}
const stamp = (offsetMinutes: number) => new Date(Date.now() - offsetMinutes * 60000).toISOString();

let rows: Record<string, Row[]> = {};
let settingsOut: Record<string, string> = {};
function insert(table: string, data: Row): Row {
  const list = (rows[table] ||= []);
  const row = { id: list.length + 1, ...data };
  list.push(row);
  return row;
}
const setSetting = (k: string, v: string) => { settingsOut[k] = v; };

const ddlStatements = () => DDL.split(';').map((x) => x.trim()).filter(Boolean);

/** Older databases: add any column the DDL now has but the table lacks (new tables are created above). */
async function addMissingColumns(store: Store): Promise<void> {
  const tables = [...DDL.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)], add: D1PreparedStatement[] = [];
  // One question for all of them: the free plan allows 50 in one run. Only these: D1 refuses to say anything about its own tables.
  const found = await store.db.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name IN (${tables.map((m) => lit(m[1])).join(',')})`).all<Row>();
  const have = new Set(found.results.map((x) => `${x.t}.${x.c}`));
  for (const m of tables) for (const line of m[2].split('\n')) {
    const col = /^\s*([a-z_0-9]+) (INTEGER|TEXT|REAL)/.exec(line);
    if (col && !have.has(`${m[1]}.${col[1]}`)) add.push(store.db.prepare(`ALTER TABLE ${m[1]} ADD COLUMN ${col[1]} ${col[2]}`));
  }
  // Two visitors may arrive in the same moment: the second one finds the columns already there, all of them.
  await store.batch(add).catch((e) => { if (!/duplicate column/i.test(String(e?.message || e))) throw e; });
}

/** The team, each with their own title. Who has "Lead" in it has the Lead's rights. */
const TEAM = [
  { name: 'Matt', email: 'matt@trainerpulse.example', role: 'Lead / Manager', color_code: '#6a4ce2' },
  { name: 'Mitch', email: 'mitch@trainerpulse.example', role: 'Training Facilitator', color_code: '#257de0' },
  { name: 'Lei', email: 'lei@trainerpulse.example', role: 'Lesson Developer / Upskill Coach', color_code: '#00b894' },
  { name: 'Mikee', email: 'mikee@trainerpulse.example', role: 'Upskill Coach', color_code: '#f47230' },
];

/** Creates the schema if needed and loads the sample data when the database is empty. */
export async function ensureSchema(store: Store, tz?: string): Promise<void> {
  const db = store.db;
  let from = 0;
  try {
    const v = await db.prepare("SELECT value FROM system_settings WHERE key = 'schema_version'").first<Row>();
    if (v?.value === SCHEMA_VERSION) return;
    from = Number(v?.value) || 0;
  } catch { /* first run: no tables yet */ }
  await db.batch(ddlStatements().map((x) => db.prepare(x)));
  await addMissingColumns(store);
  const n = await db.prepare('SELECT COUNT(*) AS n FROM trainers').first<Row>();
  if (!n?.n) await seed(store, tz);
  if (from && from < 21) { // upgrading: look for the time stamps tab again at the next run (an old copy had taken its place), and read the Discord log once more, for the times that copy changed and every day's log-outs and returns
    await db.prepare("UPDATE system_settings SET value = '' WHERE key = 'discord_search_at'").run();
    if ((await store.getSettings()).history_done === '1') await store.setSetting('history_done', 'again');
  }
  if (from && from < 17) await db.prepare('UPDATE tasks SET personal = 1 WHERE assigned_to_id = assigned_by_id AND assigned_to_id IN (SELECT trainer_id FROM trainer_logins)').run(); // upgrading: what someone added for themselves shows only on their own workspace, once they have one to open
  if (from && from < 18) await markRefreshers(store, todayIn(trainingZone(await store.getSettings()))); // upgrading: VAs from an old batch are here for a refresher
  if (from === 18) await checkDays(store); // upgrading: the days it noted from the Portal are looked at once more
  if (from && from < 25) await db.batch(TEAM.map((t) => db.prepare("UPDATE trainers SET role = ? WHERE name = ? AND role = 'Trainer'").bind(t.role, t.name))); // upgrading: their titles, where it only said "Trainer"
  await store.setSetting('schema_version', SCHEMA_VERSION);
}

/**
 * sample = false (a new live database): only the four trainers and the default settings.
 * sample = true (local development reset): the full sample data set.
 */
export async function seed(store: Store, tz?: string, sample = false): Promise<void> {
  BASE = Date.parse(`${todayIn(tz)}T12:00:00Z`);
  rows = {};
  settingsOut = {};
  run();
  if (!sample) {
    rows = { trainers: rows.trainers.map((t) => ({ ...t, email: null })) };
    Object.assign(settingsOut, { discord_since: '', portal_connected: '0' });
  }
  const stmts = insertStatements(store, rows);
  stmts.push(store.db.prepare(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ${Object.entries(settingsOut).map(([k, v]) => `(${lit(k)},${lit(v)})`).join(',')}`));
  await store.db.batch(stmts);
}

/** Wipes every table and loads fresh sample data (local development only). */
export async function resetAll(store: Store, tz?: string): Promise<void> {
  await store.db.batch([...TABLES, 'action_plan_documents', 'survey_responses', 'system_settings', 'team_sessions', 'login_attempts'].reverse().map((t) => store.db.prepare(`DELETE FROM ${t}`)));
  await store.db.prepare('DELETE FROM sqlite_sequence').run().catch(() => {});
  await seed(store, tz, true);
  await store.setSetting('schema_version', SCHEMA_VERSION);
}

function run(): void {
  // ---- Trainers -------------------------------------------------------------
  const [matt, mitch, lei, mikee] = TEAM.map((t) => insert('trainers', t).id as number);

  // ---- Cohorts --------------------------------------------------------------
  const cohortDefs = [
    { name: 'Batch 10 - Q1 General VA', program_track: 'General VA', start: -330, end: -265, status: 'Completed', lead: mitch, pid: 'PRT-COH-1010' },
    { name: 'Batch 11 - Q2 E-Commerce', program_track: 'E-Commerce VA', start: -240, end: -175, status: 'Completed', lead: lei, pid: 'PRT-COH-1011' },
    { name: 'Batch 12 - Q3 General VA', program_track: 'General VA', start: -75, end: 9, status: 'Active', lead: mitch, pid: 'PRT-COH-1012' },
    { name: 'Batch 13 - Q4 E-Commerce', program_track: 'E-Commerce VA', start: -24, end: 46, status: 'Active', lead: mikee, pid: 'PRT-COH-1013' },
  ];
  const cohorts = cohortDefs.map((c) =>
    insert('cohorts', { name: c.name, program_track: c.program_track, start_date: D(c.start), end_date: D(c.end), status: c.status, lead_trainer_id: c.lead, external_portal_id: c.pid }).id as number,
  );

  // ---- Trainees -------------------------------------------------------------
  // [cohortIdx, name, pre, assessment, mock, qa, overall_status, deployment_status, retained_90_days]
  const T: [number, string, number, number | null, number | null, number | null, string, string, number | null][] = [
    [0, 'Andrea Santos', 62, 91, 4.5, 93, 'Ready for Production', 'Deployed', 1],
    [0, 'Bryan Dela Cruz', 58, 86, 4.0, 88, 'Ready for Production', 'Deployed', 1],
    [0, 'Camille Reyes', 66, 89, 4.3, 90, 'Ready for Production', 'Deployed', 0],
    [0, 'Daniel Mercado', 55, 84, 3.9, 85, 'Ready for Production', 'Deployed', 1],
    [0, 'Erika Villanueva', 49, 68, 3.0, 70, 'At Risk', 'Dropped/Attrited', null],
    [1, 'Francis Lim', 64, 92, 4.6, 94, 'Ready for Production', 'Deployed', 1],
    [1, 'Grace Navarro', 60, 88, 4.2, 89, 'Ready for Production', 'Deployed', 1],
    [1, 'Harold Aquino', 57, 85, 4.0, 86, 'Ready for Production', 'Deployed', 1],
    [1, 'Isabel Torres', 61, 83, 3.8, 84, 'On Track', 'Graduated', null],
    [1, 'Jerome Castillo', 52, 71, 3.2, 73, 'Needs Coaching', 'Dropped/Attrited', null],
    [2, 'Katrina Bautista', 63, 90, 4.4, 91, 'Ready for Production', 'In Training', null],
    [2, 'Lorenzo Garcia', 59, 82, 3.9, 84, 'On Track', 'In Training', null],
    [2, 'Maricel Ramos', 54, 76, 3.4, 72, 'Needs Coaching', 'In Training', null],
    [2, 'Nathan Ong', 51, 69, 2.9, 66, 'At Risk', 'In Training', null],
    [3, 'Olivia Fernandez', 65, 85, 4.1, 86, 'On Track', 'In Training', null],
    [3, 'Paolo Mendoza', 60, 81, 3.7, 82, 'On Track', 'In Training', null],
    [3, 'Queenie Salazar', 56, 74, 3.3, 75, 'Needs Coaching', 'In Training', null],
    [3, 'Rafael Tan', 50, 64, 2.8, null, 'At Risk', 'In Training', null],
  ];
  const trainees = T.map(([ci, name, pre, assess, mock, qa, overall, deploy, retained], i) => {
    const def = cohortDefs[ci];
    return insert('trainees', {
      external_portal_id: `PRT-TRN-${2001 + i}`,
      cohort_id: cohorts[ci],
      full_name: name,
      email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@va-trainee.example`,
      pre_training_score: pre,
      assessment_score: assess,
      mock_score: mock,
      qa_score: qa,
      overall_status: overall,
      deployment_status: deploy,
      deployment_date: deploy === 'Deployed' ? D(def.end + 7) : null,
      retained_90_days: retained,
    }).id as number;
  });
  const byName = (n: string) => trainees[T.findIndex((t) => t[1].startsWith(n))];

  // ---- Competency scores ----------------------------------------------------
  const cats = ['Communication', 'Accuracy', 'Tool Mastery', 'Productivity'];
  T.forEach(([ci, , pre, assess, , qa], i) => {
    cats.forEach((category, k) => {
      const preScore = Math.max(35, Math.round(pre + [3, -2, -6, 1][k] + ((i * 7 + k * 3) % 5) - 2));
      const target = Math.round(((qa ?? assess ?? pre + 12) + (assess ?? pre + 12)) / 2 + [-1, 2, 3, -2][k]);
      const done = cohortDefs[ci].status === 'Completed';
      insert('competency_scores', {
        trainee_id: trainees[i],
        cohort_id: cohorts[ci],
        category,
        pre_score: preScore,
        mid_score: Math.round(preScore + (target - preScore) * (ci === 3 ? 0.45 : 0.6)),
        post_score: done ? Math.min(100, target) : null,
        recorded_at: D(done ? cohortDefs[ci].end : -3),
      });
    });
  });

  // ---- Attendance -----------------------------------------------------------
  const pattern = (name: string, idx: number, n: number, i: number): string => {
    if (name.startsWith('Rafael')) return idx >= n - 3 ? 'Absent' : idx === 2 ? 'Late' : 'Present'; // 3 consecutive absences
    if (name.startsWith('Nathan')) return [1, 4, 8].includes(idx) ? 'Late' : idx === 6 ? 'Absent' : 'Present';
    if (name.startsWith('Maricel')) return idx === 3 ? 'Excused' : idx === n - 1 ? 'Late' : 'Present';
    if (name.startsWith('Queenie')) return idx === n - 1 ? 'Excused' : idx === 5 ? 'Late' : 'Present';
    if (name.startsWith('Erika') || name.startsWith('Jerome')) return idx % 3 === 1 ? 'Absent' : idx % 4 === 0 ? 'Late' : 'Present';
    return (idx * 5 + i * 3) % 17 === 0 ? 'Late' : (idx + i) % 23 === 0 ? 'Excused' : 'Present';
  };
  T.forEach(([ci, name], i) => {
    const def = cohortDefs[ci];
    const dates = weekdaysBack(def.status === 'Active' ? 0 : def.end, 10);
    dates.forEach((date, idx) => {
      // A few recent days with no Discord time stamp and no status yet, so trainers see what needs a status.
      if (def.status === 'Active' && idx >= dates.length - 2 && (i + idx) % 7 === 3) return;
      const status = pattern(name, idx, dates.length, i);
      const sec = pad((idx * 17 + i * 7) % 60);
      const time_in = status === 'Present' ? `07:${pad(40 + ((idx + i) % 19))}:${sec}` : status === 'Late' ? `08:${pad(6 + ((idx * 3 + i) % 40))}:${sec}` : null;
      insert('attendance_records', {
        trainee_id: trainees[i],
        date,
        status,
        org_status: status === 'Absent' ? ['NCNS', 'Sick Leave', 'Absent with Notif', 'RL'][(idx + i) % 4] : status === 'Late' ? (idx % 2 ? 'Late with Notif' : 'Late') : status === 'Present' ? 'Present' : null,
        time_in,
        time_out: time_in ? `17:${pad((idx * 11 + i) % 60)}:${sec}` : null,
        logged_by_trainer_id: def.lead,
        source: time_in && idx % 4 === 0 ? 'discord' : 'manual',
      });
    });
  });

  // ---- Coaching logs --------------------------------------------------------
  const logs = [
    { trainee: 'Nathan', trainer: mitch, date: -6, focus_metric: 'Accuracy', observation: 'QA audits show repeated data-entry errors on CRM ticket fields; rushes through the verification step when the queue builds up.', action_plan: 'Use the 3-point verification checklist on every ticket for the next 5 shifts; Mitch to spot-audit 10 tickets daily.', follow: -1, status: 'In Progress', cal: 1 },
    { trainee: 'Rafael', trainer: mikee, date: -2, focus_metric: 'Attendance', observation: 'Three consecutive absences this week. Cited an unstable internet connection and a family situation; has not submitted the required notice.', action_plan: 'Schedule a 1-on-1 to confirm a backup connectivity plan; align with Matt on attendance policy next steps.', follow: 1, status: 'Open', cal: 1 },
    { trainee: 'Maricel', trainer: mitch, date: -4, focus_metric: 'Communication', observation: 'Mock call pacing is too fast and she skips empathy statements when the caller escalates.', action_plan: 'Daily 15-minute shadow-read drills plus two recorded mock calls reviewed with Lei.', follow: 2, status: 'In Progress', cal: 0 },
    { trainee: 'Queenie', trainer: mikee, date: -3, focus_metric: 'Tool Mastery', observation: 'Struggles navigating Shopify order edits and refunds; relies on a seatmate to finish tasks.', action_plan: 'Assign the Shopify sandbox lab (modules 3–5) and re-test on Friday.', follow: 0, status: 'Open', cal: 0 },
    { trainee: 'Lorenzo', trainer: lei, date: -8, focus_metric: 'Productivity', observation: 'Handle time on email tickets was 30% above target in week 6.', action_plan: 'Introduced text-expander macros and time-boxing; monitor AHT for one week.', follow: -3, status: 'Resolved', cal: 0 },
    { trainee: 'Katrina', trainer: lei, date: -5, focus_metric: 'Communication', observation: 'Consistently strong mock call ratings; ready for stretch scenarios and peer-mentoring.', action_plan: 'Enroll in the fast-track escalation-handling module and pair her with Maricel for peer coaching.', follow: 3, status: 'In Progress', cal: 0 },
    { trainee: 'Paolo', trainer: mikee, date: -9, focus_metric: 'Accuracy', observation: 'Missed two SKU mismatches in the product listing exercise.', action_plan: 'Re-do listing QA exercise B with the double-check rubric.', follow: -4, status: 'Open', cal: 0 },
  ].map((l) =>
    insert('coaching_logs', {
      trainee_id: byName(l.trainee), trainer_id: l.trainer, date: D(l.date), focus_metric: l.focus_metric, observation: l.observation,
      action_plan: l.action_plan, follow_up_date: D(l.follow), status: l.status, needs_calibration: l.cal,
    }).id as number,
  );

  // ---- Action plans & milestones -------------------------------------------
  const plan = (p: any, steps: [string, string, number, number, string?][]) => {
    const id = insert('trainee_action_plans', p).id as number;
    steps.forEach(([step_description, assigned_to, due, done, note]) =>
      insert('action_plan_milestones', {
        action_plan_id: id, step_description, assigned_to, due_date: D(due), is_completed: done,
        check_in_note: note ?? null, completed_at: done ? stamp((1 - due) * 1440) : null,
      }),
    );
    return id;
  };
  plan(
    { trainee_id: byName('Nathan'), owner_trainer_id: mitch, source_coaching_log_id: logs[0], title: 'QA Accuracy Remediation', plan_type: 'Remediation / At-Risk', target_metric: 'Raise QA Score from 66% to 85%+', start_date: D(-6), target_date: D(8), status: 'Active', summary_notes: 'Focus on verification discipline before speed. Review progress at every Friday 1-on-1.' },
    [
      ['Complete the "Ticket Verification Checklist" refresher module', 'trainee', -4, 1, 'Completed with 90% on the module quiz.'],
      ['Apply the 3-point checklist on 25 consecutive tickets', 'trainee', -1, 1, 'Error rate down from 9 to 4 per 25 tickets.'],
      ['Daily spot-audit of 10 tickets with written feedback', String(mitch), 1, 0],
      ['Score 80%+ on mid-plan QA audit', 'trainee', 3, 0],
      ['Final QA audit at 85%+ and sign-off review', String(mitch), 8, 0],
    ],
  );
  plan(
    { trainee_id: byName('Rafael'), owner_trainer_id: mikee, source_coaching_log_id: logs[1], title: 'Attendance Recovery Plan', plan_type: 'Attendance Recovery', target_metric: '100% attendance for 10 consecutive training days', start_date: D(-1), target_date: D(14), status: 'Escalated', summary_notes: 'Escalated to Matt after the third consecutive absence. Awaiting policy decision.' },
    [
      ['1-on-1 to identify attendance barriers', String(mikee), -1, 0, 'Trainee was absent — reschedule.'],
      ['Submit backup internet / power contingency plan', 'trainee', 1, 0],
      ['Daily check-in message 30 minutes before shift', 'trainee', 5, 0],
      ['Review attendance record with Matt', String(matt), 7, 0],
    ],
  );
  plan(
    { trainee_id: byName('Katrina'), owner_trainer_id: lei, source_coaching_log_id: logs[5], title: 'Fast-Track: Escalation Handling & Peer Mentoring', plan_type: 'Fast-Track / Upskill', target_metric: 'Certify on Tier-2 escalations before graduation', start_date: D(-5), target_date: D(7), status: 'Active', summary_notes: 'Stretch plan for a top performer.' },
    [
      ['Finish Escalation Handling module (advanced track)', 'trainee', -2, 1, 'Scored 96%.'],
      ['Run two peer-coaching sessions with Maricel', 'trainee', 1, 0],
      ['Tier-2 escalation mock call assessment', String(lei), 4, 0],
    ],
  );

  plan(
    { trainee_id: byName('Lorenzo'), owner_trainer_id: lei, source_coaching_log_id: logs[4], title: 'Email Handle-Time Improvement', plan_type: 'Skill Improvement', target_metric: 'Bring email AHT within 10% of target', start_date: D(-8), target_date: D(-2), status: 'Completed', summary_notes: 'Completed — AHT now within target after adopting macros and time-boxing.' },
    [
      ['Set up text-expander macros for the top 10 replies', 'trainee', -6, 1],
      ['Time-box each ticket and log AHT for one week', 'trainee', -3, 1, 'AHT down 24%.'],
      ['Review the AHT log and sign off', String(lei), -2, 1],
    ],
  );

  // ---- Feedback -------------------------------------------------------------
  const fb: [number, string | null, number, number, number, number, number, string, string, string, string][] = [
    // cohortIdx, trainee, trainer, dayOffset, overall, curriculum, support, comments, suggestions, source, status
    [0, 'Andrea', mitch, -300, 4, 4, 5, 'Mock calls were the most useful part of the program.', 'More time on CRM tooling in week 2.', 'portal', 'Actioned'],
    [0, null, mitch, -285, 3, 3, 4, 'Good pacing overall but the email module felt rushed.', 'Split the email-handling module into two sessions.', 'portal', 'Actioned'],
    [0, 'Bryan', mitch, -266, 5, 4, 5, 'Trainers were always available for questions.', 'Add a glossary of client terms.', 'manual', 'Reviewed'],
    [0, 'Daniel', mitch, -266, 4, 4, 4, 'Clear expectations and rubrics.', 'Earlier exposure to live tickets.', 'portal', 'Reviewed'],
    [1, 'Francis', lei, -210, 5, 5, 5, 'The Shopify sandbox labs made everything click.', 'None — keep the labs!', 'portal', 'Reviewed'],
    [1, 'Grace', lei, -195, 4, 4, 5, 'Loved the weekly 1-on-1 check-ins.', 'More practice on Amazon Seller Central.', 'portal', 'Actioned'],
    [1, null, lei, -176, 4, 3, 4, 'Helpful trainers; some slides were outdated.', 'Refresh the product-listing deck.', 'portal', 'Actioned'],
    [1, 'Harold', lei, -176, 5, 4, 5, 'Felt confident going into deployment.', 'Add a client-communication roleplay.', 'manual', 'Reviewed'],
    [2, 'Katrina', mitch, -45, 5, 5, 5, 'Escalation scenarios are challenging in a good way.', 'More advanced scenarios for fast learners.', 'portal', 'Reviewed'],
    [2, 'Lorenzo', lei, -30, 4, 4, 4, 'Macros and time-boxing tips improved my speed.', 'Share a cheat sheet of macros.', 'portal', 'Reviewed'],
    [2, null, mitch, -12, 4, 4, 5, 'QA feedback is detailed and fair.', 'Post QA rubrics before the audits.', 'portal', 'New'],
    [3, 'Olivia', mikee, -10, 5, 4, 5, 'Mikee explains tools step by step.', 'Record the tool demos for replay.', 'portal', 'New'],
    [3, 'Paolo', mikee, -4, 4, 4, 4, 'Week 3 workload is heavy but manageable.', 'Spread the listing exercises across two days.', 'manual', 'New'],
  ];
  fb.forEach(([ci, tr, trainer, off, o, c, s, comments, sug, source, status]) =>
    insert('feedback_logs', {
      cohort_id: cohorts[ci], trainee_id: tr ? byName(tr) : null, trainer_id: trainer, date: D(off), overall_rating: o, curriculum_rating: c,
      support_rating: s, comments, improvement_suggestions: sug, source, status,
    }),
  );

  // ---- Tasks ----------------------------------------------------------------
  [
    ['Finalize Batch 12 graduation readiness list', 'Confirm which trainees are Ready for Production and flag holdouts before the client handoff meeting.', mitch, matt, 'Urgent', 0, 'In Progress'],
    ['Submit Rafael Tan attendance escalation summary', 'One-page summary with attendance record, coaching log and recommendation.', mikee, matt, 'Urgent', 1, 'To Do'],
    ['Update QA rubric v3 with new client accuracy weights', 'Client raised accuracy weighting from 30% to 40%. Update the rubric and re-publish to the vault.', lei, matt, 'Urgent', 1, 'To Do'],
    ['Grade Week 4 e-commerce listing assessments', 'Batch 13 — 4 submissions pending.', mikee, matt, 'High', 2, 'In Progress'],
    ['Record refreshed "Email Handling 101" demo', 'Replace the outdated slides flagged in Batch 11 feedback.', lei, mitch, 'Normal', 5, 'To Do'],
    ['Prepare Q4 training cost summary for finance', 'Pull actuals vs. budget from YTD Analytics.', matt, matt, 'High', 4, 'To Do'],
    ['Book mock-call simulator slots for next week', 'Vendor needs seat counts by Friday.', mitch, matt, 'Normal', 3, 'Blocked'],
    ['Archive Batch 11 assessment files to the portal', 'Completed and verified by Lei.', lei, matt, 'Normal', -6, 'Done'],
    ['Draft onboarding checklist for Batch 14', 'Reuse the Batch 13 checklist as the baseline.', mikee, mitch, 'Normal', 9, 'To Do'],
  ].forEach(([title, description, assigned_to_id, assigned_by_id, priority, due, status]) =>
    insert('tasks', { title, description, assigned_to_id, assigned_by_id, priority, due_date: D(due as number), status }),
  );

  // ---- Schedule events (this week, next week; always covers today & tomorrow) -
  const ev = (trainer_id: number, off: number, title: string, category: string, s: string, e: string, notes = '') =>
    insert('schedule_events', { trainer_id, title, category, start_datetime: `${D(off)}T${s}`, end_datetime: `${D(off)}T${e}`, notes });
  for (let off = -4; off <= 7; off++) {
    const d = day(off);
    if (isWeekend(d) && off !== 0 && off !== 1) continue;
    const dow = d.getUTCDay();
    ev(matt, off, 'Morning Huddle', 'Team Meeting', '08:30', '09:00', 'Daily calibration: What\'s New / What\'s Up / Tomorrow');
    ev(mitch, off, 'Morning Huddle', 'Team Meeting', '08:30', '09:00');
    ev(lei, off, 'Morning Huddle', 'Team Meeting', '08:30', '09:00');
    ev(mikee, off, 'Morning Huddle', 'Team Meeting', '08:30', '09:00');
    ev(mitch, off, 'Batch 12 — Live Ticket Simulation', 'Training / Facilitation', '09:00', '12:00');
    ev(mitch, off, dow % 2 ? 'QA Audits & Grading' : 'Batch 12 — Mock Calls', dow % 2 ? 'Admin / Grading' : 'Training / Facilitation', '13:00', '16:00');
    ev(mikee, off, 'Batch 13 — E-Commerce Tools Lab', 'Training / Facilitation', '09:30', '12:30');
    ev(mikee, off, dow % 2 ? 'Batch 13 — Listing Workshop' : 'Assessment Grading', dow % 2 ? 'Training / Facilitation' : 'Admin / Grading', '13:30', '16:00');
    ev(lei, off, dow % 2 ? 'Curriculum Updates' : 'Batch 12 — Communication Drills', dow % 2 ? 'Admin / Grading' : 'Training / Facilitation', '09:30', '11:30');
    ev(lei, off, 'Coaching 1-on-1s', 'Training / Facilitation', '14:00', '16:00');
    ev(matt, off, dow === 2 || dow === 4 ? 'Client & Ops Leadership Sync' : 'Management Stand-up', 'Management Meeting', '10:00', '11:00');
    ev(matt, off, 'Reports & Planning', 'Admin / Grading', '13:00', '15:00');
    if (dow === 5) [matt, mitch, lei, mikee].forEach((t) => ev(t, off, 'Weekly Training Team Retro', 'Team Meeting', '16:00', '17:00'));
  }
  ev(matt, 1, 'Batch 12 Graduation Readiness Review', 'Management Meeting', '15:00', '16:00', 'Bring the readiness list and at-risk plans.');

  // ---- Daily pulse ----------------------------------------------------------
  [
    ['whats_new', 'Client raised the QA accuracy weighting from 30% → 40%. Rubric v3 update is in progress (see SOPs & Rubrics).', matt, 0, 1],
    ['whats_new', 'Win: Katrina B. scored 96% on the advanced Escalation Handling module — first in Batch 12 to clear it.', lei, 0, 0],
    ['whats_new', 'Portal sync pulled 4 new feedback responses overnight — two mention outdated listing slides.', mikee, 0, 0],
    ['whats_up', 'Top priority: lock the Batch 12 graduation readiness list before the 3 PM handoff prep.', matt, 0, 1],
    ['whats_up', 'Blocker: mock-call simulator vendor has not confirmed next week\'s seats — Mitch is chasing.', mitch, 0, 0],
    ['whats_up', 'Rafael T. is absent for a third straight day — attendance plan escalated, needs team calibration.', mikee, 0, 0],
    ['whats_tomorrow', 'Prep: bring updated at-risk plans to the Graduation Readiness Review.', matt, 1, 0],
    ['whats_tomorrow', 'Handoff: Lei covers Batch 12 communication drills while Mitch finishes QA audits.', mitch, 1, 0],
  ].forEach(([column_type, content, author_trainer_id, off, is_pinned]) =>
    insert('daily_pulse_updates', { column_type, content, author_trainer_id, target_date: D(off as number), is_pinned }),
  );

  // ---- Personal goals & reminders ------------------------------------------
  [
    [matt, 'Review at-risk trainee plans before huddle', 1], [matt, 'Approve Q4 cost entries', 0], [matt, 'Reply to client on QA weighting', 0],
    [mitch, 'Spot-audit 10 of Nathan\'s tickets', 1], [mitch, 'Finish graduation readiness list', 0], [mitch, 'Chase simulator vendor', 0],
    [lei, 'Draft QA rubric v3 changes', 0], [lei, 'Review Maricel\'s recorded mock calls', 0],
    [mikee, 'Call Rafael re: attendance', 0], [mikee, 'Grade 2 listing assessments', 1],
  ].forEach(([trainer_id, goal_text, is_completed]) => insert('personal_goals', { trainer_id, date: D(0), goal_text, is_completed }));
  [
    [matt, 'Send monthly training summary to Ops Director', 3], [matt, 'Budget check-in with finance', 6],
    [mitch, 'Ask Lei for the latest empathy-statement cheat sheet', 1], [lei, 'Book room for peer-coaching session', 2],
    [mikee, 'Renew Shopify sandbox seats before month end', 8],
  ].forEach(([trainer_id, content, off]) => insert('personal_reminders', { trainer_id, content, remind_at: D(off as number) }));

  // ---- Resources ------------------------------------------------------------
  const res = [
    ['Curriculum', 'General VA — 10-Week Master Curriculum', 'Week-by-week lesson plans, objectives and assessments.', 'https://drive.example.com/curriculum/general-va-master', 1],
    ['Curriculum', 'E-Commerce VA — Shopify & Amazon Track', 'Lesson plans, sandbox labs and listing exercises.', 'https://drive.example.com/curriculum/ecommerce-va', 0],
    ['Curriculum', 'Mock Call Scenario Bank', '40 graded call scenarios from basic to Tier-2 escalations.', 'https://drive.example.com/curriculum/mock-call-bank', 0],
    ['SOP', 'QA Scoring Rubric v3 (Draft)', 'Updated accuracy weighting (40%). Pending final review.', 'https://drive.example.com/sops/qa-rubric-v3', 1],
    ['SOP', 'Attendance & Escalation Policy', 'Notice requirements, consecutive-absence thresholds and escalation path.', 'https://drive.example.com/sops/attendance-policy', 0],
    ['SOP', 'Coaching Log & Action Plan SOP', 'How to document check-ins and convert them to action plans.', 'https://drive.example.com/sops/coaching-sop', 0],
    ['Management Update', 'Client QA weighting change effective next cohort', 'Accuracy weighting increases from 30% to 40%. All trainers to acknowledge.', 'https://drive.example.com/updates/qa-weighting-change', 1],
    ['Management Update', 'Q4 training calendar & holiday coverage', 'Coverage plan for the holiday weeks and Batch 14 kickoff date.', 'https://drive.example.com/updates/q4-calendar', 0],
    ['Management Update', 'New portal feedback form is live', 'Use the portal form link for all end-of-week trainee feedback.', 'https://drive.example.com/updates/portal-feedback-form', 0],
  ].map(([category, title, description, url, is_pinned]) =>
    insert('resources', { category, title, description, url, is_pinned }).id as number,
  );
  [[res[6], matt], [res[6], lei], [res[7], matt], [res[7], mitch], [res[7], lei], [res[7], mikee], [res[8], matt], [res[8], mikee]].forEach(
    ([resource_id, trainer_id]) => insert('resource_acknowledgments', { resource_id, trainer_id }),
  );

  // ---- Trainee flags (tech / tools / compliance / other issues) -------------
  [
    ['Rafael', mikee, mikee, -2, 'Tech Issue', 'High', 'Unstable home internet — drops during live sessions', 'Connection dropped 4 times during the tools lab; no backup ISP or mobile data.', 'Missed 3 training days', 'Open', null],
    ['Nathan', mitch, mitch, -5, 'Tools & Access', 'Medium', 'CRM sandbox login locked out', 'Account locked after password reset; cannot open practice tickets.', 'Lost ~2 hours of ticket practice', 'In Progress', null],
    ['Queenie', mikee, lei, -3, 'Tools & Access', 'Medium', 'No Shopify sandbox seat assigned', 'Seat was not provisioned at batch start; sharing a login with a seatmate.', 'Behind on sandbox labs 3–5', 'Open', null],
    ['Maricel', lei, matt, -7, 'Compliance', 'High', 'NDA and data-privacy acknowledgment not signed', 'Portal shows the compliance packet still pending after two reminders.', 'Cannot be given live client data', 'In Progress', null],
    ['Paolo', mikee, mikee, -6, 'Tech Issue', 'Low', 'Headset microphone crackling on mock calls', 'Audio quality affects mock call grading.', 'Minor', 'Resolved', 'Replacement headset issued from the training materials budget.'],
    ['Lorenzo', mitch, matt, -11, 'Compliance', 'Medium', 'Used personal email for a client sandbox ticket', 'Flagged during QA audit; reminded of the communication policy.', 'Policy reminder issued', 'Resolved', 'Completed the data-handling refresher and signed the acknowledgment.'],
    ['Olivia', mikee, mikee, -1, 'Other', 'Low', 'Requested schedule adjustment for a medical appointment', 'Needs to leave 2 hours early next Tuesday.', 'One partial day', 'Open', null],
  ].forEach(([tr, by, owner, off, category, severity, title, description, impact, status, resolution_notes]) =>
    insert('trainee_flags', {
      trainee_id: byName(tr as string), reported_by_trainer_id: by, owner_trainer_id: owner, date: D(off as number), category, severity, title,
      description, impact, status, resolution_notes, resolved_at: status === 'Resolved' ? stamp(1440) : null,
    }),
  );

  // ---- Year-End Report: the figures of last year and the year before, as if typed in from older reports ----
  const lastYear = Number(D(0).slice(0, 4)) - 1;
  // endorsed, retained, still in training, resigned after endorsement, VLF, end of project, resigned before endorsement, transferred
  [[30, 14, 0, 2, 3, 5, 6, 0], [28, 15, 0, 1, 2, 4, 5, 1], [32, 18, 0, 2, 1, 6, 5, 0], [24, 13, 0, 1, 2, 3, 5, 0], [36, 20, 0, 2, 3, 5, 6, 0], [30, 18, 0, 1, 2, 4, 5, 0], [34, 21, 1, 1, 2, 4, 5, 0], [20, 11, 2, 1, 1, 2, 3, 0]]
    .forEach(([endorsed, retained, still_training, resigned_after, vlf, end_of_project, resigned_before, transferred], i) =>
      insert('outcome_stats', { year: lastYear - 1 + Math.floor(i / 4), quarter: (i % 4) + 1, endorsed, retained, still_training, resigned_after, vlf, end_of_project, resigned_before, transferred, reasons: i > 3 ? 'Better opportunities, Personal and health problems' : '' }));
  [
    ['Challenge', 'Feedback on written work', 'Turnaround', 'Trainees waited too long for feedback.', 'Two trainers share the grading.', 'Done'],
    ['Challenge', 'Material for other practice areas', 'Curriculum', 'Most lessons are about one practice area.', 'New decks are being written.', 'In Progress'],
    ['Milestone', 'High ratings for the trainers', null, 'Clear explanations and patience were praised most.', null, null],
    ['Weakness', 'Pacing of the heavy topics', 'Slight improvement', 'Some lessons still run long.', null, 'Still Observed'],
    ['Threat', 'Trainees leave for other offers', null, 'Long waits for a client may cost trainees.', 'Earlier matching with clients.', null],
    ['Comparison', 'Training materials', null, 'Clearer than the year before.', null, 'Improved'],
    ['Plan', 'Interaction', null, 'More lessons led by the trainees themselves.', null, 'Planned'],
  ].forEach(([section, title, focus, detail, action, status]) => insert('report_items', { year: lastYear, section, title, focus, detail, action, status }));
  [['Trainer Effectiveness', 'Knowledgeable', 82, 86], ['Trainer Effectiveness', 'Feedback timeliness', 74, 79], ['Training Materials', 'Easy to understand', 72, 77], ['Program', 'Time allocation', 65, 70]].forEach(([area, metric, before, last]) =>
    [before, last].forEach((pct, i) => insert('excellence_ratings', { year: lastYear - 1 + i, area, metric, pct })));

  // ---- Portal sync logs -----------------------------------------------------
  [
    ['inbound', 'Trainees', 18, 'success', 'Inbound Trainees Synced: 18 (4 cohorts)', 1445],
    ['inbound', 'Assessments', 17, 'partial', 'Assessment scores updated: 17 of 18 — 1 trainee has no QA audit yet (PRT-TRN-2018)', 1444],
    ['outbound', 'Action Plans', 1, 'success', 'Outbound Action Plan Published: 1 ("QA Accuracy Remediation")', 610],
    ['inbound', 'Feedback', 4, 'success', 'Inbound Feedback Responses: 4', 480],
    ['outbound', 'Trainees', 0, 'error', 'Push deployment statuses failed: portal returned 504 Gateway Timeout', 185],
    ['outbound', 'Trainees', 8, 'success', 'Deployment statuses pushed: 8', 180],
    ['inbound', 'Trainees', 18, 'success', 'Inbound Trainees Synced: 18 (no changes)', 2],
  ].forEach(([direction, entity_type, records_processed, status, message, mins]) =>
    insert('portal_sync_logs', { direction, entity_type, records_processed, status, message, synced_at: stamp(mins as number) }),
  );

  // ---- Settings -------------------------------------------------------------
  const settings: Record<string, string> = {
    portal_connected: '1',
    passing_threshold: '80',
    currency_symbol: '$',
    // Discord attendance sheet
    attendance_tz: 'America/New_York',
    late_after: '08:00',
    no_stamp_after: '10:00',
    discord_since: D(-9),
  };
  for (const [k, v] of Object.entries(settings)) setSetting(k, v);
}

/** INSERT statements for rows keyed by table, grouping rows that share columns so column defaults still apply. */
function insertStatements(store: Store, rows: Record<string, Row[]>): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  for (const table of TABLES) {
    // group rows that share the same columns so every INSERT is rectangular and column defaults still apply
    const groups = new Map<string, Row[]>();
    for (const r of rows[table] || []) {
      const k = Object.keys(r).join(',');
      groups.set(k, [...(groups.get(k) || []), r]);
    }
    for (const [cols, list] of groups)
      for (let i = 0; i < list.length; i += 100)
        stmts.push(store.db.prepare(`INSERT INTO ${table} (${cols}) VALUES ${list.slice(i, i + 100).map((r) => `(${Object.values(r).map(lit).join(',')})`).join(',')}`));
  }
  return stmts;
}
