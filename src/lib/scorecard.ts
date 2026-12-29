import type { DB, Row } from './metrics';
import { ROUTE, type Stage } from './program';

/** The trainings with a score (not Orientation), in the order they are taken; the two extra courses show once someone has a score in them. */
export const TRAININGS = [
  ...ROUTE.filter((r) => r.course).map((r) => ({ id: r.course as string, name: r.name as string, short: r.short as string, days: r.days as number, extra: false })),
  { id: 'pd', name: 'PD Claims', short: 'PD Claims', days: 5, extra: true },
  { id: 'ln', name: 'Lien Negotiator', short: 'Lien Neg.', days: 3, extra: true },
];
export type Training = (typeof TRAININGS)[number];

/** Scores are kept as percents, as the Portal has them, and shown out of 5 like the department's score cards: 84 → "4.2". */
export const toFive = (percent: number) => Math.round(percent / 2) / 10;
export const five = (percent: number) => toFive(percent).toFixed(1);

/** What a trainer types as a score, as a percent: "4.2", "4.2/5", points such as "186/224", or "84%". Null when it is none of these, such as "42" for 4.2. */
export function readScore(text: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:(%)|(?:\/|out of|of)\s*(\d+(?:[.,]\d+)?))?\s*$/i.exec(text);
  if (!m) return null;
  const num = (x: string) => Number(x.replace(',', '.'));
  const n = num(m[1]), most = m[2] ? 100 : m[3] ? num(m[3]) : 5;
  return most > 0 && n <= most ? (n / most) * 100 : null;
}

const has = (v: unknown) => v !== null && v !== undefined;
export type Score = { percent: number; from: 'portal' | 'hand'; row: Row };
/** A trainee's score in a training: the Portal's, else the one a trainer entered. */
export function scoreOf(db: DB, traineeId: number, course: string): Score | null {
  const row = ((db.course_scores || []) as Row[]).find((x) => x.trainee_id === traineeId && x.course === course);
  return row && has(row.score) ? { percent: Number(row.score), from: 'portal', row } : row && has(row.hand_score) ? { percent: Number(row.hand_score), from: 'hand', row } : null;
}
/** The total: the average of every training's score. */
export function totalOf(db: DB, traineeId: number): number | null {
  const all = TRAININGS.map((c) => scoreOf(db, traineeId, c.id)?.percent).filter((x) => x !== undefined);
  return all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
}

/** The days each trainee came in: a time stamp, or marked Present or Late. */
export function stampsOf(db: DB): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const a of db.attendance_records) if (a.time_in || a.status === 'Present' || a.status === 'Late') (out.get(a.trainee_id) || out.set(a.trainee_id, new Set()).get(a.trainee_id)!).add(a.date);
  return out;
}
/** Where a trainee is with a training that has no score yet: a time stamp on one of its days means they went through it. */
export function progressOf<T extends Omit<Stage, 'key'>>(stages: T[], stamps: Set<string> | undefined, course: string, today: string): { stage: T; day: number; stamped: boolean; over: boolean } | null {
  const stage = stages.find((s) => s.course === course);
  return stage?.days.length ? { stage, day: stage.days.indexOf(today) + 1, over: stage.end < today, stamped: stage.days.some((d) => stamps?.has(d)) } : null;
}
