/**
 * Overtime needs the Lead's approval. The expected hours come from each batch's training that day (Expected Hours, or the
 * batch's own hours in Training Days); a log-out past the end shows in red until the Lead approves the extension.
 * A decision is one shift_extensions row per trainee and day: approved_until is the time the extension runs to (set by
 * hand ahead of time, or from the log-out being approved); reviewed_out is a log-out the Lead turned down.
 * A log-out well before the end makes the day an Early Out (markOf), which nobody has to approve.
 */
import { markNamed, savedMark, type DayMark } from './dayMarks';
import { matt, trainerName, type DB, type Row } from './metrics';
import { batchOn } from './moves';
import { scheduleOf, setRules } from './program';
import { onRefresher, trainingOn } from './refreshers';
import { nowIn } from './util';

/** "17:42" or "17:42:10" as minutes; "24:10" is ten past midnight, the next day. */
export const toMinutes = (t?: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
/** 1062 → "17:42" */
export const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** 81 → "1 h 21 m" */
export const fmtSpan = (n: number) => [Math.floor(n / 60) ? `${Math.floor(n / 60)} h` : '', n % 60 || n < 60 ? `${Math.round(n % 60)} m` : ''].filter(Boolean).join(' ');
/** Minutes past the expected end, or before it, that still count as on time (most people log out between 5:00 and 5:05). */
export const otAllowance = (db: DB) => (/^\d{1,3}$/.test(String(db.settings.ot_allowance ?? '')) ? Number(db.settings.ot_allowance) : 5);

/** A day's time at work in minutes: one stretch from log-in to log-out, or several when the trainee logged out and came back. */
export function stretches(rec: Row): [number, number][] {
  const a = toMinutes(rec.time_in), b = toMinutes(rec.time_out);
  if (!(b > a)) return [];
  const xs = String(rec.sessions || '').split(',').map((x) => x.split('-').map(toMinutes) as [number, number]).filter(([x, y]) => y > x);
  // Used only when they span the day's own log-in and log-out.
  return xs.length > 1 && xs[0][0] === a && xs[xs.length - 1][1] === b ? xs : [[a, b]];
}

type Hours = { from: string; to: string; stage: string };
const kept = new WeakMap<object, Map<string, Hours>>();
/** The expected hours for a trainee's batch on a date, or those a trainer set for a refresher; null when there are none that day. Worked out once per data load. */
export function expectedOn(db: DB, trainee: Row | undefined, date: string): Hours | null {
  if (onRefresher(trainee, date)) {
    setRules(db);
    const own = trainingOn(trainee, undefined, date)?.stage;
    return own?.from || own?.to ? { from: own.from, to: own.to, stage: own.name } : null;
  }
  let days = kept.get(db);
  if (!days) {
    days = new Map();
    setRules(db);
    for (const c of db.cohorts) for (const st of scheduleOf(c)) for (const d of st.days) if (!days.has(`${c.id}|${d}`)) days.set(`${c.id}|${d}`, { from: st.from, to: st.to, stage: st.name });
    kept.set(db, days);
  }
  return days.get(`${batchOn(trainee, date)}|${date}`) || null;
}

export const extensionOf = (db: DB, traineeId: number, date: string): Row | null =>
  (db.shift_extensions || []).find((x) => x.trainee_id === traineeId && x.date === date) || null;

/** over: the minutes at work past the expected end. */
export type Overtime = { trainee: Row; rec: Row; date: string; out: string; end: string; stage: string; over: number; state: 'pending' | 'approved' | 'declined'; ext: Row | null };
/** The overtime in a day's log-out, or null when it is on time (or that day has no training). */
export function overtimeOf(db: DB, rec?: Row | null): Overtime | null {
  if (!rec?.time_out) return null;
  const trainee = db.trainees.find((t) => t.id === rec.trainee_id);
  const sh = expectedOn(db, trainee, rec.date);
  if (!trainee || !sh?.to) return null;
  const out = toMinutes(rec.time_out), end = toMinutes(sh.to), allow = otAllowance(db);
  if (!(out - end > allow)) return null;
  const at = stretches(rec);
  const over = at.length ? at.reduce((n, [a, b]) => n + Math.max(0, b - Math.max(a, end)), 0) : out - end;
  const ext = extensionOf(db, trainee.id, rec.date);
  const within = (t?: string | null) => !!t && out <= toMinutes(t) + allow;
  // Logging out later than what the Lead saw asks again.
  const state = within(ext?.approved_until) ? 'approved' : within(ext?.reviewed_out) ? 'declined' : 'pending';
  return { trainee, rec, date: rec.date, out: String(rec.time_out).slice(0, 5), end: sh.to, stage: sh.stage, over, state, ext };
}

/** A log-out in these minutes (11:30 AM to 1:30 PM) on a day that goes on after them is for lunch: the last one is missing. */
const LUNCH = [690, 810];
/**
 * How many minutes before the expected end someone logged out, once that day is over. 0 when they stayed until then, when
 * there is no telling, and when a trainer set the day to Present: then it was fine.
 */
export function earlyBy(db: DB, rec?: Row | null): number {
  if (!rec || !stretches(rec).length || (rec.source === 'manual' && rec.org_status === 'Present')) return 0;
  const end = toMinutes(expectedOn(db, db.trainees.find((t) => t.id === rec.trainee_id), rec.date)?.to), out = toMinutes(rec.time_out);
  if (!(end - out > otAllowance(db)) || (out >= LUNCH[0] && out <= LUNCH[1] && end > LUNCH[1])) return 0;
  const now = nowIn();
  return rec.date < now.date || (rec.date === now.date && toMinutes(now.hm) >= end) ? end - out : 0;
}
/** A day's mark: the one saved, or Early Out for someone who came in on time and left before the end. */
export function markOf(db: DB, rec: Row): DayMark {
  const mark = savedMark(rec);
  return mark.value === 'Present' && earlyBy(db, rec) ? markNamed('Early Out') : mark;
}

/** Every log-out past the expected hours that the Lead has not decided on, newest first. */
export const pendingOvertime = (db: DB): Overtime[] =>
  db.attendance_records.map((r) => overtimeOf(db, r)).filter((x): x is Overtime => x?.state === 'pending')
    .sort((a, b) => b.date.localeCompare(a.date) || a.trainee.full_name.localeCompare(b.trainee.full_name));

/** The time a day is paid to: the log-out, or the end of the approved hours when the overtime is not approved. */
export function paidUntil(db: DB, rec: Row): string | null {
  const ot = overtimeOf(db, rec);
  if (!ot || ot.state === 'approved') return rec.time_out || null;
  const ok = ot.ext?.approved_until;
  return ok && toMinutes(ok) > toMinutes(ot.end) ? ok : ot.end;
}

export const leadName = (db: DB) => matt(db)?.name || 'the Lead';
export const decidedBy = (db: DB, ext: Row | null) => (ext?.decided_by_trainer_id ? trainerName(db, ext.decided_by_trainer_id) : leadName(db));
/** "approved by Matt", "not approved by Matt" or "not approved yet" */
export const decisionOf = (db: DB, ot: Overtime) => (ot.state === 'pending' ? 'not approved yet' : `${ot.state === 'approved' ? '' : 'not '}approved by ${decidedBy(db, ot.ext)}`);
