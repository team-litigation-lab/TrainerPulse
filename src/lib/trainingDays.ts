import type { DB, Row } from './metrics';
import { awayOn, inStay } from './moves';
import { scheduleOf, type Stage } from './program';
import { onRefresher, teamOf } from './refreshers';

/** One day of a batch's training: which day it is, who was in it, and how many of them logged in. */
export type TrainingDay = { c: Row; stage: Stage; day: number; date: string; team: Row[]; came: number };

/** One of three colors, always the same one for a batch. */
export const batchTone = (c: Row) => `batch-${((Number(c.id) - 1) % 3) + 1}`;

/**
 * Every batch's training days from one date to another, newest batch first, one training a day. A batch that is
 * Completed, or whose trainees have all left, keeps only the days someone logged in.
 */
export function trainingDays(db: DB, from: string, to: string): TrainingDay[] {
  const stamped = new Set(db.attendance_records.filter((a) => a.time_in && a.date >= from && a.date <= to).map((a) => `${a.trainee_id}|${a.date}`));
  const out: TrainingDay[] = [];
  for (const c of [...db.cohorts].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')))) {
    const all = teamOf(db, c), known = all.length > 0 || db.trainees.some((t) => t.cohort_id === c.id), taken = new Set<string>();
    for (const stage of scheduleOf(c)) stage.days.forEach((date, i) => {
      if (date < from || date > to || taken.has(date)) return;
      taken.add(date);
      const here = (t: Row) => stamped.has(`${t.id}|${date}`);
      const team = all.filter((t) => !onRefresher(t, date) && inStay(t, date) && ((t.deployment_status === 'In Training' && !awayOn(t, date)) || String(t.exit_date || '') > date || here(t)));
      const came = team.filter(here).length;
      if (came || (c.status !== 'Completed' && (team.length || !known))) out.push({ c, stage, day: i + 1, date, team, came });
    });
  }
  return out;
}
