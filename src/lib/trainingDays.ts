import type { DB, Row } from './metrics';
import { awayOn, inStay } from './moves';
import { scheduleOf, type Stage } from './program';
import { onlyRefreshers, onRefresher, teamOf } from './refreshers';

/** One day of a batch's training: which day it is, who was in it, and how many of them logged in. */
export type TrainingDay = { c: Row; stage: Stage; day: number; date: string; team: Row[]; came: number };

const TONES = ['batch-1', 'batch-2', 'batch-3'], kept = new WeakMap<object, Map<number, string>>();
/**
 * A batch's color, for good: one that the two batches nearest to its start date, of those added before it, do not have,
 * so batches that run at the same time differ. (A batch only known from its refreshers is left out.) Worked out once per
 * data load.
 */
export function batchTone(db: DB, c: Row): string {
  let tones = kept.get(db);
  if (!tones) {
    kept.set(db, tones = new Map());
    const all = db.cohorts.filter((x) => !onlyRefreshers(db, x)).sort((a, b) => a.id - b.id), apart = (a: Row, b: Row) => Math.abs(Date.parse(a.start_date) - Date.parse(b.start_date)) || 0;
    for (const [i, x] of all.entries()) {
      const near = all.slice(0, i).sort((a, b) => apart(a, x) - apart(b, x)).slice(0, 2).map((y) => tones!.get(y.id)!);
      tones.set(x.id, TONES.find((t) => !near.includes(t))!);
    }
  }
  return tones.get(c.id) || TONES[0];
}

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
