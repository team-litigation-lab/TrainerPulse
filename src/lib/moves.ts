/**
 * Someone who left and came back to training, or moved on to the next batch. A trainee's own record says where they stand
 * now (cohort_id, exit_*); what was before that is in trainees.moves, oldest first:
 *   { why: "Endorsed to Client", from: "2026-12-10", back: "2026-12-21", cohort: 1, stage: "Litigation · Day 3 of 8" }
 * They left batch `cohort` on `from` and are in training since `back`, in the same batch or in another one. Nothing is
 * expected of them in between. `portal`: the Portal has them in the next batch too. The server keeps it
 * (worker/services/moves.ts).
 */
import type { Row } from './metrics';

export type Move = { why: string; from: string; back: string; cohort: number; stage: string; portal?: boolean };
export function movesOf(t?: Row | null): Move[] {
  try { return (t?.moves && JSON.parse(t.moves)) || []; } catch { return []; }
}
/** Status and outcome of someone who waits for their next batch, or left a batch for another. */
export const TRANSFERRED = 'Transferred', TO_NEXT = 'Transferred to Next Batch';

/** The day they joined the batch they have now; blank when they never had another. */
export const joinedOn = (t: Row): string => movesOf(t).filter((m) => m.cohort !== t.cohort_id).map((m) => m.back).pop() || '';
/** The batch they were in on a date. */
export const batchOn = (t: Row | undefined, date: string): number | undefined => movesOf(t).find((m) => date < m.back)?.cohort ?? t?.cohort_id;
/** Whether they had left on a date and were not back yet. */
export const leftOn = (t: Row, date: string) => movesOf(t).some((m) => date > m.from && date < m.back);
/** Whether nothing is expected of them on a date in the batch they have now: they had left, or did not have it yet. */
export const awayOn = (t: Row, date: string) => date < joinedOn(t) || movesOf(t).some((m) => date >= m.from && date < m.back);

/** Someone as they left each batch they had before; `past` is the day they did. */
export const pastSelves = (t: Row): Row[] => {
  const all = movesOf(t);
  return all.flatMap((m, i) => (m.cohort === (all[i + 1]?.cohort ?? t.cohort_id) ? [] : [{
    ...t, cohort_id: m.cohort, deployment_status: TRANSFERRED, outcome: TO_NEXT, exit_type: m.why, exit_date: m.from, exit_stage: m.stage, refresher: null, moves: JSON.stringify(all.slice(0, i)), past: m.from,
  }]));
};
/** Whether a day is part of someone's time in the batch of this record: not before they joined it, nor after they left it for another. */
export const inStay = (t: Row, date: string) => date >= joinedOn(t) && !(t.past && date > t.past);
