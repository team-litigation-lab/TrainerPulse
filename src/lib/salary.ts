/**
 * Trainee salary to date: hours between Time In and Time Out each day (from the Discord sheet) × the training
 * hourly rate, which only an admin (Lead PIN) sets. An unpaid break is taken off days longer than 5 hours.
 */
import type { DB, Row } from './metrics';

export const rateOf = (db: DB) => Number(db.settings.training_rate) || 0;
export const breakOf = (db: DB) => Number(db.settings.training_break_min) || 0;
const mins = (t?: string | null) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3] || 0) / 60 : NaN; };

/** Paid hours for one attendance day: 0 without both times. */
export function paidHours(rec: Row, breakMin = 0): number {
  const d = mins(rec.time_out) - mins(rec.time_in);
  if (!(d > 0)) return 0;
  return (breakMin && d > 300 ? d - breakMin : d) / 60;
}

export type PayDay = { trainee: Row; date: string; hours: number; pay: number; noOut: boolean };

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
    const hours = paidHours(a, brk);
    out.push({ trainee: t, date: a.date, hours, pay: hours * rate, noOut: !a.time_out });
  }
  return out;
}

export type PaySum = { trainee: Row; days: number; hours: number; pay: number; noOut: number; first: string; last: string };
export function payByTrainee(days: PayDay[]): PaySum[] {
  const m = new Map<number, PaySum>();
  for (const d of days) {
    const x = m.get(d.trainee.id) || { trainee: d.trainee, days: 0, hours: 0, pay: 0, noOut: 0, first: d.date, last: d.date };
    x.days += d.hours > 0 ? 1 : 0; x.hours += d.hours; x.pay += d.pay; x.noOut += d.noOut ? 1 : 0;
    if (d.date < x.first) x.first = d.date; if (d.date > x.last) x.last = d.date;
    m.set(d.trainee.id, x);
  }
  return [...m.values()].sort((a, b) => b.pay - a.pay || a.trainee.full_name.localeCompare(b.trainee.full_name));
}
export const total = (xs: { pay: number }[]) => xs.reduce((n, x) => n + x.pay, 0);
export const totalHours = (xs: { hours: number }[]) => xs.reduce((n, x) => n + x.hours, 0);
