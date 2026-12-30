/**
 * What the lists, the workspaces and the server need to know of a plan from the builder, without its drill library: whether
 * a plan is whole, which rows it becomes, and how its days are going.
 */
import type { PlanDocument } from './planBuilder';

type Row = Record<string, any>;
export const MAX_DAYS = 90;
export type DayResult = '' | 'pass' | 'redo' | 'missed';
export const RESULTS = [['pass', 'Pass', 'good'], ['redo', 'Redo', 'warn'], ['missed', 'Missed', 'bad']] as const;
/** A day in trainee_action_plans.drill_days: its date, its title and its result. */
export type DrillDay = { d: string; t: string; r: DayResult };

/** The days of a plan from the builder. A plan written by hand has none. */
export function drillDays(p: Row | null | undefined): DrillDay[] {
  try { return JSON.parse(p?.drill_days || '[]') || []; } catch { return []; }
}
/** The days up to this one that have no result yet. */
export const openDays = (p: Row, upTo: string) => drillDays(p).map((x, k) => ({ ...x, n: k + 1 })).filter((x) => !x.r && x.d <= upTo);

const isText = (x: unknown, max = 6000) => typeof x === 'string' && x.trim() !== '' && x.length <= max;
const isDate = (x: unknown) => typeof x === 'string' && /^20\d\d-\d\d-\d\d$/.test(x) && !Number.isNaN(Date.parse(x));
const isList = (x: unknown, each: (v: any) => boolean): x is any[] => Array.isArray(x) && x.length > 0 && x.every(each);

/** What is missing from a plan, or ''. The server takes only whole ones. */
export function planProblem(d: any): string {
  if (d?.v !== 1 || !isText(d.title, 300) || !isText(d.goal) || !isText(d.type, 60) || !isList(d.protocols, (p) => isText(p?.label) && isText(p.brief) && isList(p.rules, Array.isArray))) return 'This is not a whole plan. Open the builder again.';
  const n = Array.isArray(d.days) ? d.days.length : 0;
  if (n < 1 || n > MAX_DAYS) return `A plan has 1 to ${MAX_DAYS} days.`;
  const day = (x: any, k: number) => x?.n === k + 1 && isDate(x.date) && (!k || x.date > d.days[k - 1].date) && isText(x.title, 300)
    && isList(x.parts, (q) => !!d.protocols[q?.c] && isList(q.run, (t) => isText(t)) && isList(q.pass, (t) => isText(t)));
  const off = d.days.findIndex((x: any, k: number) => !day(x, k));
  if (off >= 0) return `Day ${off + 1} of this plan is not whole.`;
  const span = (x: unknown) => { const m = /^(\d+)-(\d+)$/.exec(String(x)); return x === '' || (!!m && Number(m[1]) >= 1 && Number(m[1]) <= Number(m[2]) && Number(m[2]) <= n); };
  if (!isList(d.follow, (f) => isDate(f?.date) && ['trainee', 'trainer', 'lead'].includes(f.who) && isText(f.text) && span(f.days))) return 'The follow-through schedule of this plan is not whole.';
  if (!isList(d.leap, (x) => isText(x?.name, 60) && isList(x.say, (t) => isText(t))) || d.leap.length !== 4) return 'The coaching script of this plan is not whole.';
  return '';
}

/** Its row in the list of plans. */
export const planRow = (d: PlanDocument): Row => ({
  title: d.title, plan_type: d.type, target_metric: d.goal, status: 'Active', summary_notes: d.notes || null,
  start_date: d.days[0].date, target_date: d.days[d.days.length - 1].date,
  drill_days: JSON.stringify(d.days.map((x): DrillDay => ({ d: x.date, t: x.title, r: '' }))),
});
/** The follow-through schedule as the plan's steps. What is for the Lead goes to the owner while there is none. */
export const planSteps = (d: PlanDocument, owner: number, lead?: number | null): Row[] =>
  d.follow.map((f) => ({ step_description: f.text, assigned_to: f.who === 'trainee' ? 'trainee' : String((f.who === 'lead' && lead) || owner), due_date: f.date, days: f.days }));
