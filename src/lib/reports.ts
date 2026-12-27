/**
 * Reports: every report is built from TrainerPulse's own data (the single source of truth) for the
 * range and cohort chosen in the top bar. The same report goes to Google Sheets (formatted in the
 * LSH branding by the Google script) or to CSV.
 */
import {
  attendanceRate, byId, cohortName, competencyDelta, eventHours, inRange, planProgress, teamTasks, traineeName, trainerName,
  type DB, type Row,
} from './metrics';
import { statusName } from './dayMarks';
import { batchOn, inStay } from './moves';
import { decisionOf, earlyBy, fmtSpan, markOf, overtimeOf } from './overtime';
import { everyone } from './refreshers';

/** A column's kind tells the Google script how to format it. */
export type ColType = 'text' | 'date' | 'number' | 'percent' | 'money' | 'status';
export type Section = { name: string; columns: { title: string; type?: ColType }[]; rows: (string | number | null)[][] };
export type Report = { title: string; subtitle: string; sections: Section[] };
export type Scope = { db: DB; from: string; to: string; cohortId: number | 'all' };

const r1 = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? null : Math.round(n * 10) / 10);
const inCohort = (s: Scope, cohortId: any) => s.cohortId === 'all' || Number(cohortId) === s.cohortId;
const traineesOf = (s: Scope, of = s.db.trainees) => of.filter((t) => inCohort(s, t.cohort_id));
const cohortOfTrainee = (s: Scope, traineeId: any) => byId(s.db.trainees, traineeId)?.cohort_id;
const sec = (name: string, cols: [string, ColType?][], rows: Section['rows']): Section => ({ name, columns: cols.map(([title, type]) => ({ title, type: type || 'text' })), rows });

function attendance(s: Scope): Section[] {
  const { db } = s;
  const batch = (a: Row) => batchOn(byId(db.trainees, a.trainee_id), a.date); // the one they were in that day
  const recs = db.attendance_records
    .filter((a) => inRange(a.date, s) && inCohort(s, batch(a)))
    .sort((a, b) => a.date.localeCompare(b.date) || traineeName(db, a.trainee_id).localeCompare(traineeName(db, b.trainee_id)));
  const daily = sec('Attendance Log', [['Date', 'date'], ['Trainee'], ['Cohort'], ['Status', 'status'], ['Marked As', 'status'], ['Time In'], ['Time Out'], ['Left Early'], ['Overtime'], ['Overtime Approval'], ['Source'], ['Notes']],
    recs.map((a) => {
      const ot = overtimeOf(db, a), early = earlyBy(db, a);
      return [a.date, traineeName(db, a.trainee_id), cohortName(db, batch(a)), statusName(a.status), markOf(db, a).value, a.time_in || '', a.time_out || '', early ? fmtSpan(early) : '', ot ? fmtSpan(ot.over) : '', ot ? decisionOf(db, ot) : '', a.source || '', a.notes || ''];
    }));
  const summary = sec('Attendance Summary', [['Trainee'], ['Cohort'], ['Present', 'number'], ['Late', 'number'], ['Absent', 'number'], ['OOO', 'number'], ['NCNS', 'number'], ['Attendance Rate', 'percent']],
    traineesOf(s, everyone(db)).map((t) => {
      const mine = recs.filter((a) => a.trainee_id === t.id && inStay(t, a.date));
      const n = (st: string) => mine.filter((a) => a.status === st).length;
      const counted = mine.filter((a) => a.status !== 'Excused');
      return [t.full_name, cohortName(db, t.cohort_id), n('Present'), n('Late'), n('Absent'), n('Excused'), mine.filter((a) => a.org_status === 'NCNS').length,
        counted.length ? r1((counted.filter((a) => a.status !== 'Absent').length / counted.length) * 100) : null];
    }));
  return [summary, daily];
}

function roster(s: Scope): Section[] {
  const { db } = s;
  return [sec('Trainee Roster', [['Trainee'], ['Cohort'], ['Program'], ['Email'], ['Status', 'status'], ['Deployment', 'status'], ['Deployment Date', 'date'], ['Baseline', 'number'], ['Assessment', 'number'], ['Mock / Sim', 'number'], ['QA', 'number'], ['Improvement', 'percent'], ['Attendance Rate', 'percent']],
    traineesOf(s).sort((a, b) => a.cohort_id - b.cohort_id || a.full_name.localeCompare(b.full_name)).map((t) => [
      t.full_name, cohortName(db, t.cohort_id), byId(db.cohorts, t.cohort_id)?.program_track || '', t.email || '', t.overall_status || '', t.deployment_status || '', t.deployment_date || '',
      r1(t.pre_training_score), r1(t.assessment_score), r1(t.mock_score), r1(t.qa_score), r1(competencyDelta(db, t.id)?.pctChange), r1(attendanceRate(db, t.id)),
    ]))];
}

function coaching(s: Scope): Section[] {
  const { db } = s;
  const logs = db.coaching_logs.filter((l) => inRange(l.date, s) && inCohort(s, cohortOfTrainee(s, l.trainee_id))).sort((a, b) => a.date.localeCompare(b.date));
  const plans = db.trainee_action_plans.filter((p) => inCohort(s, cohortOfTrainee(s, p.trainee_id)) && (inRange(p.start_date, s) || inRange(p.target_date, s) || p.status === 'Active'));
  return [
    sec('Coaching Logs', [['Date', 'date'], ['Trainee'], ['Cohort'], ['Trainer'], ['Focus'], ['Observation'], ['Action Plan'], ['Follow-up', 'date'], ['Status', 'status']],
      logs.map((l) => [l.date, traineeName(db, l.trainee_id), cohortName(db, cohortOfTrainee(s, l.trainee_id)), trainerName(db, l.trainer_id), l.focus_metric || '', l.observation || '', l.action_plan || '', l.follow_up_date || '', l.status || ''])),
    sec('Action Plans', [['Trainee'], ['Plan'], ['Type'], ['Owner'], ['Start', 'date'], ['Target', 'date'], ['Goal'], ['Progress', 'percent'], ['Status', 'status']],
      plans.map((p) => [traineeName(db, p.trainee_id), p.title || '', p.plan_type || '', trainerName(db, p.owner_trainer_id), p.start_date || '', p.target_date || '', p.target_metric || '', r1(planProgress(db, p.id)), p.status || ''])),
  ];
}

function flags(s: Scope): Section[] {
  const { db } = s;
  const rows = db.trainee_flags.filter((f) => inRange(f.date, s) && inCohort(s, cohortOfTrainee(s, f.trainee_id))).sort((a, b) => a.date.localeCompare(b.date));
  return [sec('Red Flags', [['Date', 'date'], ['Trainee'], ['Cohort'], ['Category'], ['Severity', 'status'], ['Issue'], ['Details'], ['Impact'], ['Flagged By'], ['Owner'], ['Status', 'status'], ['Resolution']],
    rows.map((f) => [f.date, traineeName(db, f.trainee_id), cohortName(db, cohortOfTrainee(s, f.trainee_id)), f.category, f.severity, f.title, f.description || '', f.impact || '', trainerName(db, f.reported_by_trainer_id), trainerName(db, f.owner_trainer_id), f.status, f.resolution_notes || '']))];
}

function feedback(s: Scope): Section[] {
  const { db } = s;
  const rows = db.feedback_logs.filter((f) => inRange(f.date, s) && inCohort(s, f.cohort_id)).sort((a, b) => a.date.localeCompare(b.date));
  return [sec('Trainee Feedback', [['Date', 'date'], ['Cohort'], ['Trainee'], ['Trainer'], ['Overall', 'number'], ['Curriculum', 'number'], ['Trainer Support', 'number'], ['Key Takeaways'], ['Suggestions'], ['Source']],
    rows.map((f) => [f.date, cohortName(db, f.cohort_id), f.trainee_id ? traineeName(db, f.trainee_id) : 'Anonymous', trainerName(db, f.trainer_id), f.overall_rating, f.curriculum_rating, f.support_rating, f.comments || '', f.improvement_suggestions || '', f.source || '']))];
}

function team(s: Scope): Section[] {
  const { db } = s;
  const tasks = teamTasks(db).filter((t) => inRange(t.due_date || t.created_at, s)).sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
  const events = db.schedule_events.filter((e) => inRange(e.start_datetime, s));
  return [
    sec('Dept. Tasks', [['Due', 'date'], ['Task'], ['Assigned To'], ['Assigned By'], ['Priority', 'status'], ['Status', 'status'], ['Details']],
      tasks.map((t) => [t.due_date || '', t.title, trainerName(db, t.assigned_to_id), trainerName(db, t.assigned_by_id), t.priority || '', t.status || '', t.description || ''])),
    sec('Trainer Hours', [['Trainer'], ['Role'], ['Scheduled Blocks', 'number'], ['Training Hours', 'number'], ['Admin Hours', 'number'], ['Team Hours', 'number'], ['Management Hours', 'number'], ['Total Hours', 'number']],
      db.trainers.filter((t) => t.is_active).map((t) => {
        const mine = events.filter((e) => e.trainer_id === t.id);
        const h = (cat: RegExp) => r1(mine.filter((e) => cat.test(e.category || '')).reduce((n, e) => n + eventHours(e), 0));
        return [t.name, t.role || '', mine.length, h(/train/i), h(/admin/i), h(/team|meeting/i), h(/manag/i), r1(mine.reduce((n, e) => n + eventHours(e), 0))];
      })),
  ];
}

/** The YTD summary sheets, from the rows the Analytics page already works out. */
export function ytdSections(k: Row, extra: { cohortRows: Row[]; traineeRows: Row[]; costRows: Row[]; trainerRows: Row[]; programRows: Row[] }, sym: string): Section[] {
  const asSection = (name: string, rows: Row[]): Section => {
    const clean = rows.map(({ _row, ...rest }) => rest);
    const keys = clean.length ? Object.keys(clean[0]) : [];
    const typeOf = (key: string): ColType => (/%|rate|retention/i.test(key) ? 'percent' : /cost|budget|spend|actual|\(\$\)|amount/i.test(key) ? 'money' : /status/i.test(key) ? 'status' : /date/i.test(key) ? 'date' : typeof clean.find((r) => r[key] != null)?.[key] === 'number' ? 'number' : 'text');
    return { name, columns: keys.map((title) => ({ title, type: typeOf(title) })), rows: clean.map((r) => keys.map((key) => (r[key] ?? null) as any)) };
  };
  return [
    sec('YTD Summary', [['Measure'], ['Value']], [
      ['Trainees onboarded', k.onboarded], ['Total deployed', k.deployed], ['Retention rate', k.retention == null || Number.isNaN(k.retention) ? '—' : `${r1(k.retention)}%`],
      ['Avg competency improvement', Number.isNaN(k.improvement) ? '—' : `+${r1(k.improvement)}%`], ['Action plan completion', Number.isNaN(k.planRate) ? '—' : `${r1(k.planRate)}%`],
      ['Trainee salary to date', `${sym}${Math.round(k.totalCost || 0).toLocaleString()}`], ['Salary per deployed trainee', Number.isNaN(k.costPer) ? '—' : `${sym}${Math.round(k.costPer).toLocaleString()}`],
      ['Avg feedback rating', Number.isNaN(k.csat) ? '—' : `${r1(k.csat)} / 5`],
    ]),
    asSection('YTD Cohorts', extra.cohortRows), asSection('YTD Competency', extra.traineeRows), asSection('YTD Trainee Salary', extra.costRows), asSection('YTD Trainer Utilization', extra.trainerRows), asSection('YTD Programs', extra.programRows),
  ];
}

function roadmap(s: Scope): Section[] {
  const { db } = s;
  const rows = (db.roadmap_entries || []).filter((e) => e.start_date <= s.to && (e.end_date || e.start_date) >= s.from && (s.cohortId === 'all' || e.cohort_id === s.cohortId))
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || (a.start_time || '').localeCompare(b.start_time || ''));
  const who = (e: Row) => { const ids = String(e.trainee_ids || '').split(',').map(Number).filter(Boolean); return ids.length ? ids.map((id) => traineeName(db, id)).join(', ') : ''; };
  return [
    sec('Facilitation Log', [['Start', 'date'], ['End', 'date'], ['Headline'], ['Type', 'status'], ['Batch'], ['Trainees'], ['Facilitator'], ['Co-facilitator'], ['Time'], ['Status', 'status'], ['Notes']],
      rows.map((e) => [e.start_date, e.end_date || e.start_date, e.headline, e.kind, e.cohort_id ? cohortName(db, e.cohort_id) : '', who(e), trainerName(db, e.facilitator_id), e.co_facilitator_id ? trainerName(db, e.co_facilitator_id) : '',
        e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : '', e.status || 'Scheduled', e.notes || ''])),
    sec('Sessions by Facilitator', [['Facilitator'], ['Trainings', 'number'], ['Check-ins', 'number'], ['Coaching', 'number'], ['Other', 'number'], ['Done', 'number'], ['Cancelled / No-show', 'number']],
      db.trainers.filter((t) => t.is_active).map((t) => {
        const mine = rows.filter((e) => e.facilitator_id === t.id || e.co_facilitator_id === t.id);
        const n = (k: string) => mine.filter((e) => e.kind === k).length;
        return [t.name, n('Training'), n('Check-in'), n('Coaching'), mine.length - n('Training') - n('Check-in') - n('Coaching'), mine.filter((e) => e.status === 'Done').length, mine.filter((e) => ['Cancelled', 'No-show'].includes(e.status)).length];
      })),
  ];
}

export const REPORTS = [
  { id: 'roadmap', name: 'Training Roadmap & Facilitation Log', covers: 'Every booked training, check-in and coaching, and who facilitated', build: roadmap },
  { id: 'attendance', name: 'Attendance', covers: 'Daily log with Discord time in/out, summary per trainee', build: attendance },
  { id: 'roster', name: 'Trainee Roster & Scores', covers: 'Every trainee: status, deployment, scores, attendance rate', build: roster },
  { id: 'coaching', name: 'Coaching & Action Plans', covers: 'Coaching logs and action plan progress', build: coaching },
  { id: 'flags', name: 'Red Flags', covers: 'Issues logged on the trainee end and their resolution', build: flags },
  { id: 'feedback', name: 'Trainee Feedback', covers: 'Ratings and comments from trainees', build: feedback },
  { id: 'team', name: 'Dept. Tasks & Trainer Hours', covers: 'Tasks and scheduled hours per trainer', build: team },
] as const;

export function subtitleFor(s: Scope) {
  return `${s.cohortId === 'all' ? 'All batches' : cohortName(s.db, s.cohortId)} · ${s.from} to ${s.to}`;
}
