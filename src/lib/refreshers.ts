/**
 * Refreshers: VAs who are back for a training. They are not in a batch's training, so nothing is assumed about their
 * attendance. It is followed only on the days of a training they take: from the day they open its course on the Portal
 * (worker/services/refreshers.ts), or from the first day a trainer gives it. On any other day their time stamps are not
 * kept, as VAs log in for their client work too, and a day without one is never counted as NCNS by itself.
 *
 * trainees.refresher holds what they take, by training (the ids of TRAININGS):
 *   { since: "2026-12-22", eapa: { start: "2026-12-22", by: "portal", last: "2026-12-24" }, cm: { start: "", by: "hand" } }
 * `since`: they came back that day; only what they do on the Portal from then on counts. `until`: the day that ended.
 */
import type { DB, Row } from './metrics';
import { joinedOn, leftOn, movesOf, pastSelves } from './moves';
import { isWorkday, stageOn, type Stage } from './program';
import { TRAININGS } from './scorecard';
import { addDays } from './util';

export const REFRESHER = 'Refresher';
export const isRefresher = (t?: Row | null) => t?.deployment_status === REFRESHER;

/**
 * start: blank when a trainer said it is not to be followed. days, from, to: set by a trainer; without hours nobody is
 * late, and no log-out is overtime. last: the day they last worked in it on the Portal; done: they finished it there;
 * again: they had already finished it before this refresher, so that says nothing about where they are. check: noted by
 * version 18, which could put a day's work on the day after; the next sync looks at it once more.
 */
export type Taken = { start: string; by: 'portal' | 'hand'; days?: number; from?: string; to?: string; last?: string; done?: boolean; again?: boolean; check?: boolean };
export type Plan = { since?: string; until?: string; taken: Record<string, Taken> };
export function planOf(t?: Row | null): Plan {
  try { const { since, until, ...taken } = JSON.parse(t?.refresher || '{}') || {}; return { since, until, taken }; } catch { return { taken: {} }; }
}
export const planText = ({ since, until, taken }: Plan) => JSON.stringify({ since, until, ...taken });

/** Whether a date is in someone's time as a refresher. */
export function onRefresher(t: Row | undefined | null, date: string): boolean {
  if (!t?.refresher) return isRefresher(t);
  const { since = '', until = '' } = planOf(t);
  return date >= since && (isRefresher(t) || date <= until);
}

/** A training a refresher takes, on its own days. */
export type Own = Omit<Stage, 'key'>;
/**
 * The trainings someone takes as a refresher, the one started last first. Each runs its usual number of working days,
 * longer while they still work in it on the Portal, shorter once they finished it there; or the days a trainer set.
 */
export function ownTrainings(t?: Row | null): Own[] {
  if (!t?.refresher) return [];
  const { taken } = planOf(t);
  return TRAININGS.filter((x) => taken[x.id]?.start).map((x) => {
    const { start, by, days: set, from = '', to = '', last = '', done } = taken[x.id], days = [start];
    for (let d = addDays(start, 1); days.length < 60; d = addDays(d, 1)) {
      if (set ? days.length >= set : d > last && (done || days.length >= x.days)) break;
      if (isWorkday(d)) days.push(d);
    }
    return { name: x.name, short: x.short, course: x.id, days, start, end: days[days.length - 1], by, from, to };
  }).sort((a, b) => b.start.localeCompare(a.start));
}

/** The training someone has on a date: a refresher's own, else their batch's; null when there is none. */
export function trainingOn(t: Row | undefined, c: Row | undefined, date: string): { stage: Own; day: number } | null {
  for (const stage of ownTrainings(t)) if (stage.days.includes(date)) return { stage, day: stage.days.indexOf(date) + 1 };
  return onRefresher(t, date) ? null : stageOn(c, date);
}

/** Whether a time stamp in the Discord sheet is part of someone's training: not a refresher's other days, and nobody's once they left or were endorsed, until they are back. */
export function countsOn(t: Row, date: string): boolean {
  if (onRefresher(t, date)) return !!trainingOn(t, undefined, date);
  if (leftOn(t, date)) return false;
  const last = t.exit_date || t.deployment_date;
  return t.deployment_status === 'In Training' || (last ? date <= last : !t.refresher);
}

/**
 * Where someone stood on a date. away: they had left the training by then, and were not back. canReturn: they can be put
 * back in it from that day; on the day they left, that takes it back. canLeave: that can be set from that day, or the way
 * they left corrected: not while they were away, nor in the batch they had before.
 */
export function standingOn(t: Row, date: string): { away: boolean; canReturn: boolean; canLeave: boolean } {
  const moves = movesOf(t), i = moves.findIndex((m) => date >= m.from && date < m.back), gap = moves[i], now = t.deployment_status === 'In Training';
  const out = !now && !onRefresher(t, date), left = (out && (t.exit_date || t.deployment_date)) || '';
  const same = !!gap && gap.cohort === (moves[i + 1]?.cohort ?? t.cohort_id); // back in the same batch
  const away = gap ? date > gap.from : !!left && date > left;
  return { away, canReturn: gap ? now && (same || away) : out && date >= left, canLeave: !away && !gap && date >= joinedOn(t) };
}

/** Whether someone was in their batch's training here, and not only came in as a refresher. */
export const trainedIn = (db: DB, t: Row) => !t.refresher || db.attendance_records.some((a) => a.trainee_id === t.id && !onRefresher(t, a.date));
/** Everyone, and those who moved on to another batch once more for each one they left, as they left it. */
export const everyone = (db: DB): Row[] => [...db.trainees, ...db.trainees.flatMap(pastSelves)];
/** Everyone who is or was in a batch's training. */
export const teamOf = (db: DB, c: Row): Row[] => everyone(db).filter((t) => t.cohort_id === c.id && trainedIn(db, t));
/** A batch TrainerPulse only knows from its refreshers: there is nothing to show for the batch itself. */
export const onlyRefreshers = (db: DB, c: Row) => db.trainees.some((t) => t.cohort_id === c.id) && !teamOf(db, c).length;
/** The people a batch's results are about, a refresher among them as the endorsed VA they are. */
export const batchPeople = (db: DB): Row[] => everyone(db).filter((t) => trainedIn(db, t)).map((t) => (isRefresher(t) ? { ...t, deployment_status: 'Deployed' } : t));
