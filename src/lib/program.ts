import type { DB, Row } from './metrics';
import { TO_NEXT, TRANSFERRED } from './moves';
import { addDays, parseDate, todayStr, toMinutes } from './util';

/**
 * The LSH training route, in order. Day counts are the defaults; each batch can override them.
 * `course` is the training's course on the Portal, where its scores and the day a batch really starts come from.
 * Orientation is a batch's first day, the one its Batch ID is made from: Foundational counts from the next training day.
 * Litigation has no course: it is still taught from the deck, so it follows Foundational and a trainer enters its score.
 */
export const ROUTE = [
  // Expected hours (Eastern): Foundational 8:00–17:00, and 8:00–12:00 from Litigation on; later than that is overtime, for
  // the Lead to approve. Expected Hours changes them for every batch, Training Days for one.
  { key: 'orientation', name: 'Orientation', short: 'Orientation', course: '', days: 1, from: '08:00', to: '17:00' },
  { key: 'foundational', name: 'Foundational', short: 'Foundational', course: 'ft', days: 16, from: '08:00', to: '17:00' },
  { key: 'litigation', name: 'Litigation', short: 'Litigation', course: 'lit', days: 8, from: '08:00', to: '12:00' },
  { key: 'medsum', name: 'Medsum and Demand', short: 'Medsum', course: 'md', days: 5, from: '08:00', to: '12:00' },
  { key: 'settlement', name: 'Settlement and Liens Specialist', short: 'Settlement', course: 'cs', days: 5, from: '08:00', to: '12:00' },
  { key: 'casemgmt', name: 'Case Management', short: 'Case Mgmt', course: 'cm', days: 5, from: '08:00', to: '12:00' },
  { key: 'eapa', name: 'EA/PA', short: 'EA/PA', course: 'eapa', days: 10, from: '08:00', to: '12:00' },
] as const;
export type StageKey = (typeof ROUTE)[number]['key'];
/** Batches that start on this day or later begin with Orientation; the ones before keep the days they had. */
const ORIENTATION_SINCE = '2026-12-30';
/** How many days a training has in a batch that starts on a day, before any change of its own. */
export const standardDays = (key: StageKey, start?: string | null): number => (key === 'orientation' && String(start || '') < ORIENTATION_SINCE ? 0 : ROUTE.find((r) => r.key === key)!.days);
/** Litigation's place among the course scores; it is not a course on the Portal. */
export const LITIGATION = 'lit';

/** `by`: what set the first day. By hand (Training Days), by the Portal (the day the batch started the course) or by the plan. */
export type Stage = { key: StageKey; name: string; short: string; course: string; days: string[]; start: string; end: string; by: 'hand' | 'portal' | 'plan'; from: string; to: string };
type Overrides = Partial<Record<StageKey, { start?: string; days?: number; from?: string; to?: string }>>;

/* ---------- US holidays + the department's moved / extra off days ---------- */
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const nthDow = (y: number, m: number, dow: number, n: number) => { // n = -1 → last
  if (n > 0) { const first = new Date(y, m - 1, 1).getDay(); return ymd(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7); }
  const lastDate = new Date(y, m, 0); const back = (lastDate.getDay() - dow + 7) % 7;
  return ymd(y, m, lastDate.getDate() - back);
};
const observed = (d: string) => { const w = parseDate(d).getDay(); return w === 6 ? addDays(d, -1) : w === 0 ? addDays(d, 1) : d; };

/** US federal holidays as observed (Saturday → Friday, Sunday → Monday). */
export function usHolidays(y: number): { date: string; name: string }[] {
  return [
    { date: observed(ymd(y, 1, 1)), name: "New Year's Day" },
    { date: nthDow(y, 1, 1, 3), name: 'Martin Luther King Jr. Day' },
    { date: nthDow(y, 2, 1, 3), name: "Presidents' Day" },
    { date: nthDow(y, 5, 1, -1), name: 'Memorial Day' },
    { date: observed(ymd(y, 6, 19)), name: 'Juneteenth' },
    { date: observed(ymd(y, 7, 4)), name: 'Independence Day' },
    { date: nthDow(y, 9, 1, 1), name: 'Labor Day' },
    { date: nthDow(y, 10, 1, 2), name: 'Columbus Day' },
    { date: observed(ymd(y, 11, 11)), name: 'Veterans Day' },
    { date: nthDow(y, 11, 4, 4), name: 'Thanksgiving Day' },
    { date: observed(ymd(y, 12, 25)), name: 'Christmas Day' },
  ];
}

/** Stored in settings.off_days: US holidays the team works, and extra (moved) off days. */
export type OffDayRules = { work: string[]; add: { date: string; name: string }[] };
export function offRulesOf(db: DB): OffDayRules {
  try { const r = JSON.parse((db.settings as Row)?.off_days || '{}'); return { work: r.work || [], add: r.add || [] }; } catch { return { work: [], add: [] }; }
}
/** Every off day (weekday) the training calendar skips, with its name. */
export function offDaysOf(db: DB): Map<string, string> {
  const r = offRulesOf(db);
  const work = new Set(r.work);
  const y = new Date().getFullYear();
  const out = new Map<string, string>();
  for (let yy = y - 2; yy <= y + 2; yy++) for (const h of usHolidays(yy)) if (!work.has(h.date)) out.set(h.date, h.name);
  for (const a of r.add) out.set(a.date, a.name || 'Off Day');
  return out;
}

let OFF: Map<string, string> = new Map();
type HourRules = Partial<Record<StageKey, { from?: string; to?: string }>>;
/** The department's expected hours per training (settings.expected_hours); a training not in it keeps the standard hours. */
export function hourRulesOf(db: DB): HourRules {
  try { return JSON.parse((db.settings as Row)?.expected_hours || '{}') || {}; } catch { return {}; }
}
let HOURS: HourRules = {};
/** Set from what is saved before any schedule is worked out (in the app by the store, on the server by each job), so every one skips the same days and uses the same hours. */
export const setRules = (db: DB) => { OFF = offDaysOf(db); HOURS = hourRulesOf(db); };
/** A training's expected hours before any change of the batch's own. */
export const standardHours = (key: StageKey) => { const r = ROUTE.find((x) => x.key === key)!; return { from: HOURS[key]?.from || r.from, to: HOURS[key]?.to || r.to }; };
export const isWorkday = (d: string) => parseDate(d).getDay() % 6 !== 0 && !OFF.has(d);
const nextWeekday = (d: string) => { let x = d; while (!isWorkday(x)) x = addDays(x, 1); return x; };
/** Off days that fall inside a stage's span (for the column header note). */
export const offDaysBetween = (a: string, b: string) => [...OFF].filter(([d]) => d > a && d < b && parseDate(d).getDay() % 6 !== 0);

export function overridesOf(c: Row | undefined): Overrides {
  try { return c?.schedule ? JSON.parse(c.schedule) : {}; } catch { return {}; }
}

/** The days a batch started its courses on the Portal, by training (cohorts.tracks, kept by worker/services/tracks.ts). */
export function tracksOf(c: Row | undefined): Partial<Record<StageKey, string>> {
  try { return (c?.tracks && JSON.parse(c.tracks)) || {}; } catch { return {}; }
}

/** How many working days a training may run past its plan before the next course on the Portal; after a longer gap the batch had a break. */
const LONGER = 20;
/**
 * A batch's training calendar: each stage runs N weekdays, starting the weekday after the previous one ends. A start
 * that is known ends the trainings before it: one set by hand, which always stays, or else the day the batch started
 * the course on the Portal; when that is up to four weeks later than planned, the training before it ran until then.
 * The training after Orientation always starts on the next training day, whenever its course was opened.
 */
export function scheduleOf(c: Row | undefined): Stage[] {
  if (!c?.start_date) return [];
  const ov = overridesOf(c), tracks = tracksOf(c);
  const out: Stage[] = [];
  const keep = (s: Stage, days: string[]) => { s.days = days; s.start = days[0] || ''; s.end = days[days.length - 1] || ''; };
  let cursor = nextWeekday(c.start_date);
  for (const r of ROUTE) {
    const o = ov[r.key] || {};
    const n = Math.max(0, Math.min(60, Number(o.days ?? standardDays(r.key, c.start_date)) || 0));
    const prev = out.filter((x) => x.days.length).pop();
    const seen = n && prev && prev.key !== 'orientation' && !o.start && String(tracks[r.key] || '') > prev.start ? nextWeekday(tracks[r.key]!) : '';
    if (seen && prev && ov[prev.key]?.days === undefined) {
      const more = [...prev.days];
      for (let d = nextWeekday(addDays(prev.end, 1)); d < seen && more.length <= prev.days.length + LONGER; d = nextWeekday(addDays(d, 1))) more.push(d);
      if (more.length <= prev.days.length + LONGER) keep(prev, more);
    }
    const known = !n ? '' : o.start ? nextWeekday(o.start) : seen;
    if (known) for (const x of out) if (x.by === 'plan' || x.start < known) keep(x, x.days.filter((d) => d < known));
    let d = known || nextWeekday(o.start || cursor);
    const days: string[] = [];
    for (let i = 0; i < n; i++) { days.push(d); d = nextWeekday(addDays(d, 1)); }
    out.push({ key: r.key, name: r.name, short: r.short, course: r.course, days, start: days[0] || '', end: days[days.length - 1] || '', by: o.start ? 'hand' : seen ? 'portal' : 'plan', from: o.from ?? standardHours(r.key).from, to: o.to ?? standardHours(r.key).to });
    if (days.length) cursor = d;
  }
  return out;
}

/** Where a batch is on a date: the stage and day number, or null before/after the route. */
export function stageOn(c: Row | undefined, date = todayStr()): { stage: Stage; day: number } | null {
  for (const st of scheduleOf(c)) {
    const i = st.days.indexOf(date);
    if (i >= 0) return { stage: st, day: i + 1 };
  }
  return null;
}
/** The shift hours a batch keeps on a date (from its training that day); blank when that module has no hours set. */
export function shiftOn(c: Row | undefined, date: string): { from: string; to: string; stage: string } | null {
  const at = stageOn(c, date);
  return at ? { from: at.stage.from, to: at.stage.to, stage: at.stage.name } : null;
}
/** Minutes late against a shift start plus grace (0 when on time or no start). */
export function minutesLate(timeIn: string, from: string, grace = 0): number {
  const d = toMinutes(timeIn) - toMinutes(from) - grace;
  return Number.isNaN(d) || d <= 0 ? 0 : d;
}

/** "Day 3 of 16", or just "Day 1" for a training of one day, such as Orientation. */
export const dayText = (day: number, of: number) => (of > 1 ? `Day ${day} of ${of}` : `Day ${day}`);
export const stageLabel = (c: Row | undefined, date = todayStr()) => {
  const at = stageOn(c, date);
  return at ? `${at.stage.name} · ${dayText(at.day, at.stage.days.length)}` : '';
};

/** One dropdown for the trainee's standing; each choice writes the matching tracker fields. */
export const TRAINEE_STATUSES = ['In Training', 'Refresher', 'Endorsed to Client', 'Endorsed to VLF', TO_NEXT, 'EOP', 'RL', 'NCNS', 'No Response to Job Offer'] as const;
export type TraineeStatus = (typeof TRAINEE_STATUSES)[number];

/** The deployment status that goes with a kind of leaving. */
export const leftAs = (kind?: string | null): string => (!kind ? '' : /^Endorsed/.test(kind) ? 'Deployed' : kind === TO_NEXT ? TRANSFERRED : 'Dropped/Attrited');

export function traineeStatus(t: Row): string {
  if (t.deployment_status === 'In Training' || t.deployment_status === 'Refresher') return t.deployment_status;
  if (leftAs(t.exit_type) === t.deployment_status) return t.exit_type; // one that is left from another status says nothing
  if (t.outcome === 'Endorsed to VLF') return 'Endorsed to VLF';
  if (t.deployment_status === 'Deployed') return 'Endorsed to Client';
  if (t.outcome === 'End of Project') return 'EOP';
  return t.deployment_status || 'In Training';
}

/** Where a batch was when someone left it: the training and its day, or the last training before that. */
export const leftAt = (c: Row | undefined, date: string) => stageLabel(c, date) || (scheduleOf(c).filter((s) => s.end && s.end < date).pop()?.name ?? '');

/** A standing from a date on. `back`: the day someone who had left is in training again; the server keeps it (src/lib/moves.ts). */
export function statusPatch(t: Row, c: Row | undefined, status: TraineeStatus, date = todayStr()): Row {
  const leave = { exit_type: status, exit_date: date, exit_stage: leftAt(c, date) };
  switch (status) {
    case 'In Training':
      return { deployment_status: 'In Training', deployment_date: null, outcome: null, exit_type: null, exit_date: null, exit_stage: null, back: date };
    case 'Refresher': // a VA back for a training: how their first training ended stays
      return { deployment_status: 'Refresher' };
    case 'Endorsed to Client':
      return { ...leave, deployment_status: 'Deployed', outcome: 'Retained & Endorsed to Client', deployment_date: t.deployment_date || date };
    case 'Endorsed to VLF':
      return { ...leave, deployment_status: 'Deployed', outcome: 'Endorsed to VLF', deployment_date: t.deployment_date || date };
    case TO_NEXT:
      return { ...leave, deployment_status: TRANSFERRED, outcome: TO_NEXT };
    case 'EOP':
      return { ...leave, deployment_status: 'Dropped/Attrited', outcome: 'End of Project' };
    default: // RL, NCNS, No Response to Job Offer
      return { ...leave, deployment_status: 'Dropped/Attrited', outcome: t.deployment_status === 'Refresher' ? 'Resigned After Endorsement' : 'Resigned Before Endorsement' };
  }
}
