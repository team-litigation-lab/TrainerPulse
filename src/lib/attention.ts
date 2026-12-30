/**
 * Who needs attention, and why. The Trainee Tracker, Home and the Lead's workspace all go by this one list, and so does what
 * a trainer marks resolved (table attention_resolved). A red flag, a coaching log, an escalated plan and the status At Risk
 * are settled by that. Absences, scores and the late steps of a plan stay what they are: there it stands for what was known
 * at that moment (`causes`), and the reason shows again as soon as something is added to it.
 */
import { absentDays, byId, isOverdueLog, milestonesOf, openPlans, pastTarget, threshold, type DB, type Row } from './metrics';
import { todayStr } from './util';

export type Kind = 'flag' | 'absences' | 'status' | 'score' | 'plan' | 'followup' | 'calibration';
/** One reason. `row`: the red flag, coaching log or plan it is about, or the trainee; `ref`: its id, 0 for the trainee; `short`: for a list. */
export type Reason = { kind: Kind; ref: number; row: Row; causes: string[]; tone: string; short: string };

const listOf = (json?: string | null): string[] => { try { return JSON.parse(json || '[]') || []; } catch { return []; } };
/** Whether one of these came up after somebody had marked the reason resolved. */
function isNew(db: DB, trainee: number, kind: Kind, causes: string[], ref = 0): boolean {
  const known = listOf((db.attention_resolved || []).find((r) => r.trainee_id === trainee && r.kind === kind && r.ref_id === ref)?.causes);
  return causes.some((c) => !known.includes(c));
}

const lowScores = (db: DB, t: Row): string[] => [['Assessment', t.assessment_score], ['QA', t.qa_score]].filter(([, v]) => v !== null && v !== undefined && v < threshold(db)).map(([k, v]) => `${k} ${v}%`);
/** The steps of a plan that are past their date. */
export const lateSteps = (db: DB, p: Row): Row[] => milestonesOf(db, p.id).filter((m) => !m.is_completed && m.due_date && m.due_date < todayStr());
const lateIn = (db: DB, p: Row): string[] => [...lateSteps(db, p).map((m) => `step ${m.id} ${m.due_date}`), ...(pastTarget(db, p) ? [`target ${p.target_date}`] : [])];
export const planNeedsReview = (db: DB, p: Row): boolean => p.status === 'Escalated' || (p.status === 'Active' && isNew(db, p.trainee_id, 'plan', lateIn(db, p), p.id));

/** Every reason why this trainee needs attention, without those that are resolved. The red ones first. */
export function reasonsOf(db: DB, t: Row): Reason[] {
  const out: Reason[] = [], low = lowScores(db, t), days = absentDays(db, t.id), logs = db.coaching_logs.filter((l) => l.trainee_id === t.id);
  const add = (kind: Kind, row: Row, tone: string, short: string, causes: string[] = []) => out.push({ kind, ref: row === t ? 0 : row.id, row, causes, tone, short });
  for (const f of db.trainee_flags || []) if (f.trainee_id === t.id && f.status !== 'Resolved' && ['High', 'Critical'].includes(f.severity)) add('flag', f, 'bad', 'high-severity red flag');
  if (days.length > 1 && isNew(db, t.id, 'absences', days)) add('absences', t, 'bad', `${days.length} consecutive absences`, days);
  if (t.overall_status === 'At Risk') add('status', t, 'bad', 'At Risk');
  if (isNew(db, t.id, 'score', low)) add('score', t, 'warn', `${low.join(' · ')} (below ${threshold(db)}%)`, low);
  for (const p of openPlans(db, t.id)) if (planNeedsReview(db, p)) add('plan', p, 'purple', `Plan needs review: ${p.title}`, lateIn(db, p));
  for (const l of logs) if (isOverdueLog(l)) add('followup', l, 'warn', 'Overdue Follow-up');
  for (const l of logs) if (l.needs_calibration && l.status !== 'Resolved') add('calibration', l, 'info', 'Needs Team Calibration');
  return out;
}
/** The same in a few words: each kind once, and how many red flags. */
export function inShort(reasons: Reason[]): { text: string; tone: string }[] {
  const flags = reasons.filter((r) => r.kind === 'flag').length;
  return [...new Map(reasons.map((r) => [r.kind === 'flag' ? `${flags} ${r.short}${flags > 1 ? 's' : ''}` : r.short, r.tone]))].map(([text, tone]) => ({ text, tone }));
}

const inTraining = (db: DB, cohortId: number | 'all') => db.trainees.filter((t) => t.deployment_status === 'In Training' && (cohortId === 'all' || t.cohort_id === cohortId));
/** Everyone in training who needs attention, whoever has the most reasons first. */
export const spotlight = (db: DB, cohortId: number | 'all'): { trainee: Row; reasons: Reason[] }[] =>
  inTraining(db, cohortId).map((trainee) => ({ trainee, reasons: reasonsOf(db, trainee) })).filter((x) => x.reasons.length).sort((a, b) => b.reasons.length - a.reasons.length);

/** The reason a row of attention_resolved is about, or null when that has been deleted since. */
export function reasonOf(db: DB, kept: Row): Reason | null {
  const kind = kept.kind as Kind, table = kind === 'flag' ? db.trainee_flags : kind === 'plan' ? db.trainee_action_plans : kind === 'followup' || kind === 'calibration' ? db.coaching_logs : null;
  const row = table ? byId(table, kept.ref_id) : byId(db.trainees, kept.trainee_id);
  return row ? { kind, ref: kept.ref_id, row, causes: listOf(kept.causes), tone: 'good', short: '' } : null;
}
/** Whether it still counts as resolved: not opened again, changed, or over by itself since. */
function holds(db: DB, kept: Row, { kind, row }: Reason): boolean {
  const known = (causes: string[]) => causes.length > 0 && !isNew(db, kept.trainee_id, kind, causes, kept.ref_id);
  if (kind === 'flag') return row.status === 'Resolved' && row.resolved_at === kept.resolved_at;
  if (kind === 'followup') return row.status === 'Resolved';
  if (kind === 'calibration') return !row.needs_calibration;
  if (kind === 'status') return row.overall_status === 'On Track';
  if (kind === 'score') return known(lowScores(db, row));
  if (kind === 'absences') return absentDays(db, row.id).length > 1 && known(absentDays(db, row.id));
  const late = lateIn(db, row);
  return row.status === 'Active' && (late.length ? known(late) : !!kept.undo);
}
export type Resolved = { trainee: Row; kept: Row; reason: Reason };
/** What was marked resolved since this moment, of those in training, and can be brought back. The newest first. */
export const resolvedSince = (db: DB, cohortId: number | 'all', since: string): Resolved[] =>
  inTraining(db, cohortId).flatMap((trainee) => (db.attention_resolved || []).filter((r) => r.trainee_id === trainee.id && r.resolved_at >= since).flatMap((kept) => { const reason = reasonOf(db, kept); return reason && holds(db, kept, reason) ? [{ trainee, kept, reason }] : []; }))
    .sort((a, b) => b.kept.resolved_at.localeCompare(a.kept.resolved_at));
/** What was written when this coaching log was marked resolved, as long as it still is. */
export const logNote = (db: DB, l: Row): string =>
  (db.attention_resolved || []).filter((r) => r.ref_id === l.id && r.note && (r.kind === 'followup' ? l.status === 'Resolved' : r.kind === 'calibration' && !l.needs_calibration)).map((r) => r.note).join('\n');
