/**
 * Trainee salary to date: hours between Time In and Time Out each day (from the Discord sheet) × the training
 * hourly rate, which only an admin (Lead PIN) sets. An unpaid break is taken off days longer than 5 hours.
 * Overtime counts once the Lead approves it; until then a day is paid to the end of its expected hours.
 */
import type { DB, Row } from './metrics';
import { expectedOn, paidUntil, stretches } from './overtime';
import { onRefresher } from './refreshers';
import { toMinutes } from './util';

export const rateOf = (db: DB) => Number(db.settings.training_rate) || 0;
export const breakOf = (db: DB) => Number(db.settings.training_break_min) || 0;

/** Paid hours for one attendance day, up to a time of day: 0 without both times. Time logged out in between is not paid, and counts toward the break. */
export function paidHours(rec: Row, breakMin = 0, until?: string | null): number {
  const cap = until ? toMinutes(until) : Infinity;
  const at = stretches(rec).map(([a, b]) => [a, Math.min(b, cap)]).filter(([a, b]) => b > a);
  if (!at.length) return 0;
  const d = at.reduce((n, [a, b]) => n + b - a, 0), away = at[at.length - 1][1] - at[0][0] - d;
  return (breakMin && d > 300 ? d - Math.max(0, breakMin - away) : d) / 60;
}

/** held: hours past the expected hours that are not approved, so not paid. */
export type PayDay = { trainee: Row; date: string; hours: number; pay: number; noOut: boolean; held: number };

/** Every paid day in [from, to] for trainees matching `keep`. */
export function payDays(db: DB, from: string, to: string, keep: (t: Row) => boolean = () => true): PayDay[] {
  const rate = rateOf(db), brk = breakOf(db);
  const byId = new Map(db.trainees.map((t) => [t.id, t]));
  const out: PayDay[] = [];
  for (const a of db.attendance_records) {
    if (a.date < from || a.date > to) continue;
    const t = byId.get(a.trainee_id);
    if (!t || !keep(t)) continue;
    if (!a.time_in) continue;
    // A VA on a refresher logs in for client work too: their day counts only up to the hours a trainer set for the training.
    if (onRefresher(t, a.date) && !expectedOn(db, t, a.date)?.to) continue;
    const hours = paidHours(a, brk, paidUntil(db, a));
    out.push({ trainee: t, date: a.date, hours, pay: hours * rate, noOut: !a.time_out, held: paidHours(a, brk) - hours });
  }
  return out;
}

export type PaySum = { trainee: Row; days: number; hours: number; pay: number; noOut: number; held: number; first: string; last: string };
export function payByTrainee(days: PayDay[]): PaySum[] {
  const m = new Map<number, PaySum>();
  for (const d of days) {
    const x = m.get(d.trainee.id) || { trainee: d.trainee, days: 0, hours: 0, pay: 0, noOut: 0, held: 0, first: d.date, last: d.date };
    x.days += d.hours > 0 ? 1 : 0; x.hours += d.hours; x.pay += d.pay; x.noOut += d.noOut ? 1 : 0; x.held += d.held;
    if (d.date < x.first) x.first = d.date; if (d.date > x.last) x.last = d.date;
    m.set(d.trainee.id, x);
  }
  return [...m.values()].sort((a, b) => b.pay - a.pay || a.trainee.full_name.localeCompare(b.trainee.full_name));
}
export const total = (xs: { pay: number }[]) => xs.reduce((n, x) => n + x.pay, 0);
export const totalHours = (xs: { hours: number }[]) => xs.reduce((n, x) => n + x.hours, 0);
