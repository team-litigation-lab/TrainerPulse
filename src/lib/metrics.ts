import { noShowAt, whoIsExpected } from './attendance';
import { joinedOn } from './moves';
import { drillDays } from './planShape';
import { setRules, shiftOn } from './program';
import { addDays, avg, nowIn, thisYear, todayStr } from './util';

export type Row = Record<string, any>;
export type DB = Record<string, Row[]> & { settings: any };
export type Filters = { cohortId: number | 'all'; range: 'YTD' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Custom'; year: number; from: string; to: string };

export const SCHEDULE_CATS = [
  { name: 'Training / Facilitation', cls: 'cat-training', short: 'Training', color: 'var(--cat-training)' },
  { name: 'Admin / Grading', cls: 'cat-admin', short: 'Admin', color: 'var(--cat-admin)' },
  { name: 'Team Meeting', cls: 'cat-team', short: 'Team Meeting', color: 'var(--cat-team)' },
  { name: 'Management Meeting', cls: 'cat-mgmt', short: 'Management Meeting', color: 'var(--cat-mgmt)' },
];
export const catOf = (name: string) => SCHEDULE_CATS.find((c) => c.name === name) || SCHEDULE_CATS[1];

// The statuses each list has. What is saved with another one shows in none of them.
export const TASK_STATUSES = ['To Do', 'In Progress', 'Blocked', 'Done'];
export const PLAN_STATUSES = ['Draft', 'Active', 'Completed', 'On Hold', 'Escalated'];
/** Coaching logs and red flags. */
export const LOG_STATUSES = ['Open', 'In Progress', 'Resolved'];

/** An event that the next look at Google Calendar writes anew: it is changed there, not here. What was over before yesterday is no longer read. */
export const fromGoogle = (e: Row) => e.source === 'gcal' && String(e.end_datetime).slice(0, 10) >= addDays(todayStr(), -1);

export const byId = (rows: Row[], id: any) => rows.find((r) => r.id === Number(id));
export const trainerName = (db: DB, id: any) => byId(db.trainers, id)?.name ?? '—';
export const traineeName = (db: DB, id: any) => byId(db.trainees, id)?.full_name ?? 'Anonymous';
export const cohortName = (db: DB, id: any) => byId(db.cohorts, id)?.name ?? '—';
export const activeTrainers = (db: DB) => db.trainers.filter((t) => t.is_active);
export const matt = (db: DB) => db.trainers.find((t) => /manager|lead/i.test(t.role || '')) || db.trainers[0];
/** Whether someone has the Lead's rights (approving overtime, the trainer coaching notes); the server goes by the same rule. */
export const leads = (t?: Row | null): boolean => !!t && Number(t.is_active ?? 1) !== 0 && /lead/i.test(String(t.role || ''));
export const threshold = (db: DB) => Number(db.settings.passing_threshold) || 80;

export function rangeBounds(f: Filters): { from: string; to: string } {
  const y = f.year;
  if (f.range === 'Custom') return { from: f.from || `${y}-01-01`, to: f.to || `${y}-12-31` };
  if (f.range === 'YTD') return { from: `${y}-01-01`, to: y === thisYear() ? todayStr() : `${y}-12-31` };
  const q = Number(f.range[1]);
  const end = new Date(y, q * 3, 0).getDate();
  return { from: `${y}-${String(q * 3 - 2).padStart(2, '0')}-01`, to: `${y}-${String(q * 3).padStart(2, '0')}-${end}` };
}
export const inRange = (date: string | null | undefined, b: { from: string; to: string }) => !!date && date.slice(0, 10) >= b.from && date.slice(0, 10) <= b.to;

// ---- attendance ---------------------------------------------------------------
export const attendanceFor = (db: DB, traineeId: number) => db.attendance_records.filter((a) => a.trainee_id === traineeId).sort((a, b) => a.date.localeCompare(b.date));
/** Days they came in, out of those that count: not the OOO ones, whose status in the data is Excused. `keep`: only some of their days. */
export function attendanceRate(db: DB, traineeId: number, keep: (a: Row) => boolean = () => true): number | null {
  const recs = attendanceFor(db, traineeId).filter((a) => a.status !== 'Excused' && keep(a));
  if (!recs.length) return null;
  return (recs.filter((a) => a.status === 'Present' || a.status === 'Late').length / recs.length) * 100;
}
export function consecutiveAbsences(db: DB, traineeId: number): number {
  const recs = attendanceFor(db, traineeId);
  let n = 0;
  for (let i = recs.length - 1; i >= 0 && recs[i].status === 'Absent'; i--) n++;
  return n;
}

// ---- action plans & coaching --------------------------------------------------
export const milestonesOf = (db: DB, planId: number) => db.action_plan_milestones.filter((m) => m.action_plan_id === planId).sort((a, b) => (a.due_date || '').localeCompare(b.due_date || '') || a.id - b.id);
/** How far a plan is: from the builder by the days that have a result, written by hand by the steps that are done. */
export function planDone(db: DB, p: Row | undefined): { done: number; total: number; of: 'days' | 'steps' } {
  const days = drillDays(p);
  if (days.length) return { done: days.filter((x) => x.r).length, total: days.length, of: 'days' };
  const ms = milestonesOf(db, p?.id);
  return { done: ms.filter((m) => m.is_completed).length, total: ms.length, of: 'steps' };
}
export function planProgress(db: DB, planId: number): number {
  const { done, total } = planDone(db, byId(db.trainee_action_plans, planId));
  return total ? Math.round((done / total) * 100) : 0;
}
/** Its target date is over. A plan from the builder goes on after its last drill, until the last check that is still to come. */
export const pastTarget = (db: DB, p: Row) => !!p.target_date && p.target_date < todayStr() && !(p.drill_days && milestonesOf(db, p.id).some((m) => !m.is_completed && (m.due_date || '') >= todayStr()));
export const openPlans = (db: DB, traineeId: number) => db.trainee_action_plans.filter((p) => p.trainee_id === traineeId && ['Active', 'Escalated', 'On Hold'].includes(p.status));
export const planNeedsReview = (db: DB, p: Row) =>
  p.status === 'Escalated' || (p.status === 'Active' && (milestonesOf(db, p.id).some((m) => !m.is_completed && m.due_date && m.due_date < todayStr()) || pastTarget(db, p)));
export const isOverdueLog = (l: Row) => l.status !== 'Resolved' && !!l.follow_up_date && l.follow_up_date < todayStr();
export const assigneeLabel = (db: DB, m: Row) => (m.assigned_to === 'trainee' ? 'Trainee' : trainerName(db, m.assigned_to));

export function spotlight(db: DB, cohortId: number | 'all'): { trainee: Row; reasons: { text: string; tone: string }[] }[] {
  const th = threshold(db);
  const out: { trainee: Row; reasons: { text: string; tone: string }[] }[] = [];
  for (const t of db.trainees) {
    if (t.deployment_status !== 'In Training') continue;
    if (cohortId !== 'all' && t.cohort_id !== cohortId) continue;
    const reasons: { text: string; tone: string }[] = [];
    if (t.overall_status === 'At Risk') reasons.push({ text: 'At Risk', tone: 'bad' });
    const low = [['Assessment', t.assessment_score], ['QA', t.qa_score]].filter(([, v]) => v !== null && v !== undefined && v < th);
    if (low.length) reasons.push({ text: `${low.map(([k, v]) => `${k} ${v}%`).join(' · ')} (below ${th}%)`, tone: 'warn' });
    const abs = consecutiveAbsences(db, t.id);
    if (abs >= 2) reasons.push({ text: `${abs} consecutive absences`, tone: 'bad' });
    for (const p of openPlans(db, t.id)) if (planNeedsReview(db, p)) reasons.push({ text: `Plan needs review: ${p.title}`, tone: 'purple' });
    const logs = db.coaching_logs.filter((l) => l.trainee_id === t.id && l.status !== 'Resolved');
    if (logs.some((l) => l.needs_calibration)) reasons.push({ text: 'Needs Team Calibration', tone: 'info' });
    if (logs.some(isOverdueLog)) reasons.push({ text: 'Overdue Follow-up', tone: 'warn' });
    const flags = (db.trainee_flags || []).filter((f) => f.trainee_id === t.id && f.status !== 'Resolved' && ['High', 'Critical'].includes(f.severity));
    if (flags.length) reasons.push({ text: `${flags.length} high-severity red flag${flags.length > 1 ? 's' : ''}`, tone: 'bad' });
    if (reasons.length) out.push({ trainee: t, reasons });
  }
  return out.sort((a, b) => b.reasons.length - a.reasons.length);
}

// ---- competency ---------------------------------------------------------------
export function competencyDelta(db: DB, traineeId: number): { pre: number; post: number; delta: number; pctChange: number } | null {
  const rows = db.competency_scores.filter((c) => c.trainee_id === traineeId && c.pre_score !== null);
  if (!rows.length) return null;
  const pre = avg(rows.map((r) => r.pre_score));
  const post = avg(rows.map((r) => r.post_score ?? r.mid_score ?? r.pre_score));
  return { pre, post, delta: post - pre, pctChange: pre ? ((post - pre) / pre) * 100 : 0 };
}

// ---- schedule -----------------------------------------------------------------
export const eventsOn = (db: DB, date: string, trainerId?: number) =>
  db.schedule_events.filter((e) => e.start_datetime.slice(0, 10) === date && (!trainerId || e.trainer_id === trainerId)).sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
export const eventHours = (e: Row) => Math.max(0, (new Date(e.end_datetime).getTime() - new Date(e.start_datetime).getTime()) / 3600000);
export function currentStatus(db: DB, trainerId: number): { label: string; cls: string; event?: Row } {
  const { date, hm: hhmm } = nowIn();
  const evs = eventsOn(db, date, trainerId);
  const cur = evs.find((e) => e.start_datetime.slice(11, 16) <= hhmm && e.end_datetime.slice(11, 16) > hhmm) || evs.find((e) => e.start_datetime.slice(11, 16) > hhmm);
  if (!cur) return { label: evs.length ? 'Done for today' : 'Unscheduled', cls: 'cat-admin' };
  const c = catOf(cur.category);
  return { label: c.short, cls: c.cls, event: cur };
}

// ---- Discord time stamps -----------------------------------------------------------------------
/**
 * Training days of the last two weeks with no Discord time stamp and no status, for those who should have one
 * (whoIsExpected, the same rule as the server's). Today counts once it is past the time for it (noShowAt).
 * Each is counted NCNS automatically (source 'auto'), on days the sheet has time stamps at all; a trainer changes one that
 * had another reason.
 */
export function missingStamps(db: DB): { trainee: Row; date: string; record: Row | null }[] {
  const st = db.settings || {};
  if (!st.discord_since) return [];
  let now: { date: string; hm: string };
  try { now = nowIn(st.attendance_tz || 'America/New_York'); } catch { now = nowIn('America/New_York'); }
  const from = [st.discord_since, addDays(now.date, -13)].sort()[1];
  const days: string[] = [];
  for (let d = from; d <= now.date; d = addDays(d, 1)) days.push(d);
  const recs = new Map<string, Row>(), first = new Map<number, string>(), fed = new Set<string>(), began = new Map(db.cohorts.map((c) => [c.id, String(c.start_date || '')]));
  const joined = new Map(db.trainees.map((t) => [t.id, [joinedOn(t), began.get(t.cohort_id) || ''].sort()[1]]));
  for (const a of db.attendance_records) {
    recs.set(`${a.trainee_id}|${a.date}`, a);
    if (!a.time_in) continue;
    if (a.date < (first.get(a.trainee_id) || '9') && a.date >= (joined.get(a.trainee_id) || '')) first.set(a.trainee_id, a.date);
    if (a.source === 'discord') fed.add(a.date);
  }
  setRules(db);
  const expected = whoIsExpected(db.trainees, db.cohorts, first, now.date), by = new Map(db.cohorts.map((c) => [c.id, noShowAt(st, shiftOn(c, now.date)?.from)]));
  const out: { trainee: Row; date: string; record: Row | null }[] = [];
  for (const t of db.trainees) {
    if (t.deployment_status !== 'In Training') continue;
    for (const d of days) {
      if (d === now.date && now.hm < (by.get(t.cohort_id) || '')) continue;
      const r = recs.get(`${t.id}|${d}`) || null;
      if (r ? r.time_in || r.status !== 'Absent' || (r.org_status && r.source !== 'auto') : !fed.has(d) || !expected(t, d)) continue;
      out.push({ trainee: t, date: d, record: r });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.trainee.full_name.localeCompare(b.trainee.full_name));
}

/** Personal workspaces are private: 'own' = a trainer signed in with their own password, 'none' = team password, 'all' = local dev. */
/** "All Trainers" as the person a task is for: the server makes one task for each of them. */
export const ALL_TRAINERS = -1;
/** The team's tasks. One that somebody keeps to their own workspace (personal) is not among them. */
export const teamTasks = (db: DB) => db.tasks.filter((t) => !t.personal);
export const workspaceAccess = (db: DB): 'all' | 'own' | 'none' => ((db as any).workspace_access || 'all');
export const canOpenWorkspace = (db: DB, trainerId: number) => {
  const a = workspaceAccess(db);
  return a === 'all' || (a === 'own' && Number((db as any).signed_in_as) === trainerId);
};
