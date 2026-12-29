/**
 * Reading time stamps from the Discord attendance sheet (trainees only), shared by the app and the Worker, and who should
 * have one on a day. What a day can be marked is in dayMarks.ts.
 */
import type { Row } from './metrics';
import { awayOn, joinedOn } from './moves';
import { hasName, nameWords } from './names';
import { scheduleOf } from './program';
import { toMinutes } from './util';

// ---- Discord sheet ------------------------------------------------------------------------------
/** One row as read from the Discord sheet: who, when (the cell exactly as written), and optionally the message and role. */
export type SheetRow = { name: string; timestamp: string; text?: string; role?: string; reason?: string };
export type Stamp = { date: string; time: string };

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Wall-clock date and time (to the second) in `tz` for an instant. */
function inZone(ms: number, tz: string): Stamp {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
}

/**
 * Reads a time stamp cell. A stamp with a zone (ISO "…Z" / "+08:00", or a Unix time) is converted to `tz`;
 * a stamp without one ("12/18/2026 8:02:15 AM", "2026-12-18 08:02:15", "Dec 18, 2026 8:02 AM") is taken as written.
 * Returns null when the cell is not a time stamp.
 */
export function parseStamp(raw: string, tz = 'America/New_York'): Stamp | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^\d{10}(\d{3})?$/.test(s)) return inZone(s.length === 10 ? Number(s) * 1000 : Number(s), tz);
  if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : inZone(ms, tz);
  }
  const time = (h: string, m: string, sec: string | undefined, ap: string | undefined): string | null => {
    let hh = Number(h);
    const mm = Number(m), ss = Number(sec || 0);
    if (mm > 59 || ss > 59) return null;
    if (ap) {
      if (hh < 1 || hh > 12) return null;
      hh = (hh % 12) + (/p/i.test(ap) ? 12 : 0);
    } else if (hh > 23) return null;
    return `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  };
  const T = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AaPp]\.?[Mm]\.?)?`;
  const date = (y: number, mo: number, d: number) => (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(mo)}-${pad(d)}` : null);
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  let m = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})[ T]${T}$`).exec(s);
  if (m) { const d = date(Number(m[1]), Number(m[2]), Number(m[3])), t = time(m[4], m[5], m[6], m[7]); return d && t ? { date: d, time: t } : null; }
  m = new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{2}|\d{4}),?\s+${T}$`).exec(s); // US month/day/year, as Google Sheets writes it
  if (m) { const d = date(year(m[3]), Number(m[1]), Number(m[2])), t = time(m[4], m[5], m[6], m[7]); return d && t ? { date: d, time: t } : null; }
  m = new RegExp(String.raw`^(?:[A-Za-z]+,?\s+)?([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})(?:\s+at)?,?\s+${T}$`).exec(s); // Dec 18, 2026 8:02 AM
  if (m && MONTHS.includes(m[1].toLowerCase())) { const d = date(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2])), t = time(m[4], m[5], m[6], m[7]); return d && t ? { date: d, time: t } : null; }
  m = new RegExp(String.raw`^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{2}|\d{4}),?\s+${T}$`).exec(s); // 18-Dec-2026 08:02
  if (m && MONTHS.includes(m[2].toLowerCase())) { const d = date(year(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1])), t = time(m[4], m[5], m[6], m[7]); return d && t ? { date: d, time: t } : null; }
  return null;
}

/** A Discord name without what stands in brackets before it or follows it: "[LSH] Ana Cruz (she) | Batch 12" is "Ana Cruz". */
const bare = (s: string) => s.replace(/^(\s*[[({][^\])}]*[\])}])+/, '').replace(/[|(\[{].*$/, '');
/** Small letters only, so that "Juan Dela Cruz | Batch 12 🎧" and "juan.delacruz" are the same. */
const squash = (s: string) => bare(String(s || '')).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, '');

const low = (s?: string | null) => String(s || '').trim().toLowerCase();
/** The numbers in a name: they are all that tells mark01 from mark02. */
const digits = (s: string) => bare(s).replace(/\D/g, '');

/**
 * Finds the trainee a Discord name belongs to: their Discord name first (set on the trainee; exactly as it is, else
 * written a little differently), then their full name, then first + last name both in the Discord name. Anyone else
 * (trainers, staff) is not a trainee: null.
 */
export function matchTrainee<T extends { id: number; full_name: string; discord_name?: string | null }>(name: string, trainees: T[]): T | null {
  const named = trainees.filter((t) => low(t.discord_name)), exact = named.find((t) => low(t.discord_name) === low(name));
  if (exact) return exact;
  const n = squash(name);
  if (!n) return null;
  const near = named.filter((t) => squash(t.discord_name!) === n && new Set([name, t.discord_name!].map(digits).filter(Boolean)).size < 2);
  if (near.length === 1) return near[0];
  const full = trainees.filter((t) => squash(t.full_name) === n);
  if (full.length === 1) return full[0];
  const both = trainees.filter((t) => nameWords(t.full_name).length > 1 && hasName(bare(name), t.full_name));
  return both.length === 1 ? both[0] : null;
}

const OUT = /\b(log(ged)?[ -]?out|logging off|sign(ed|ing)?[ -]?off|clock(ed|ing)?[ -]?out|time[ -]?out|eod|end of (shift|day)|out\b|offline|bye)/i;
const IN = /\b(log(ged)?[ -]?in|sign(ed|ing)?[ -]?in|clock(ed|ing)?[ -]?in|time[ -]?in|online|present|in\b|good (morning|afternoon|evening))/i;

/** sessions: every stretch at work ("07:55-17:04,19:46-23:47") when someone logged out and came back that day, else null. */
export type DayStamp = { trainee_id: number; date: string; time_in: string | null; time_out: string | null; sessions: string | null };
export type Extracted = {
  days: DayStamp[];
  /** Rows of trainees that were used. */
  used: number;
  /** Names that are not trainees in TrainerPulse (staff, or a trainee whose Discord name is not set yet), with row counts. */
  skipped: { name: string; rows: number }[];
  /** Rows whose time stamp could not be read. */
  unreadable: number;
  /** Rows left out because the role column says they are not trainees. */
  notTrainees: number;
  /** The sheet's Reason column per trainee-day (e.g. why a trainee was absent or late), joined. */
  reasons: { trainee_id: number; date: string; reason: string }[];
};
/** The stretches between each log-in and the log-out after it; null when there is only one. */
function sessionsOf(ins: string[], outs: string[]): string | null {
  const xs: [string, string][] = [];
  let open = '';
  const stamps = [...ins.map((t) => ({ t, out: false })), ...outs.map((t) => ({ t, out: true }))].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const { t, out } of stamps) {
    if (!out) open = open || t;
    else if (open) { xs.push([open, t]); open = ''; }
    else if (xs.length) xs[xs.length - 1][1] = t; // logged out twice: the later one counts
  }
  return xs.length > 1 ? xs.map(([a, b]) => `${a.slice(0, 5)}-${b.slice(0, 5)}`).join(',') : null;
}
const dayBefore = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
/** A Status like "Absent", "Sick Leave" or "Emergency" is a notice, not a time stamp. */
const ABSENCE = /absen|leave|sick|\bncns?\b|no call|emergenc|\b(vl|sl|el|pto)\b|holiday|day off|excused/i;

/**
 * Turns Discord sheet rows into one Time In / Time Out per trainee per day, trainees only.
 * Time In is the day's first stamp (or first "log in" message), Time Out the last "log out" message,
 * or the day's last stamp when messages don't say.
 */
export function extractStamps<T extends { id: number; full_name: string; discord_name?: string | null }>(rows: SheetRow[], trainees: T[], tz?: string): Extracted {
  const skipped = new Map<string, number>();
  const per = new Map<string, { trainee_id: number; date: string; all: string[]; ins: string[]; outs: string[] }>();
  const why = new Map<string, { trainee_id: number; date: string; reasons: string[] }>();
  let used = 0, unreadable = 0, notTrainees = 0;
  const cache = new Map<string, T | null>();
  for (const r of rows) {
    if (!r || !String(r.name || '').trim()) continue;
    if (r.role !== undefined && String(r.role).trim() && !/trainee/i.test(String(r.role))) { notTrainees++; continue; }
    const key = String(r.name).trim();
    if (!cache.has(key)) cache.set(key, matchTrainee(key, trainees));
    const t = cache.get(key);
    if (!t) { skipped.set(key, (skipped.get(key) || 0) + 1); continue; }
    const st = parseStamp(r.timestamp, tz);
    if (!st) { unreadable++; continue; }
    used++;
    const k = `${t.id}|${st.date}`;
    const text = String(r.text || '');
    const reason = String(r.reason || '').trim();
    if (reason) {
      const w = why.get(k) || { trainee_id: t.id, date: st.date, reasons: [] };
      const line = text.trim() ? `${text.trim()}: ${reason}` : reason;
      if (!w.reasons.includes(line)) w.reasons.push(line);
      why.set(k, w);
    }
    if (ABSENCE.test(text)) continue; // a notice of absence is not a log in
    const d = per.get(k) || { trainee_id: t.id, date: st.date, all: [], ins: [], outs: [] };
    d.all.push(st.time);
    if (OUT.test(text)) d.outs.push(st.time);
    else if (IN.test(text)) d.ins.push(st.time);
    per.set(k, d);
  }
  // A log-out in the small hours with no log-in before it closes the day before: kept there as 24:10, so the hours add up.
  for (const [k, d] of [...per]) {
    const first = [...d.ins].sort()[0];
    for (const o of d.outs.filter((x) => x < '05:00:00' && !(first && first < x))) {
      d.outs.splice(d.outs.indexOf(o), 1); d.all.splice(d.all.indexOf(o), 1);
      const before = per.get(`${d.trainee_id}|${dayBefore(d.date)}`), late = `${24 + Number(o.slice(0, 2))}${o.slice(2)}`;
      if (before) { before.outs.push(late); before.all.push(late); }
    }
    if (!d.all.length) per.delete(k);
  }
  const days: DayStamp[] = [...per.values()].map((d) => {
    const all = d.all.sort(), ins = d.ins.sort(), outs = d.outs.sort();
    // Someone who forgot to log in has only a log-out: that is not a very late log-in.
    const time_in = ins[0] || all.find((t) => !outs.includes(t)) || null;
    const last = all[all.length - 1];
    const time_out = outs.length ? outs[outs.length - 1] : last !== time_in && !ins.includes(last) ? last : null; // logging in once more is no log-out
    return { trainee_id: d.trainee_id, date: d.date, time_in, time_out: time_out && (!time_in || time_out > time_in) ? time_out : null, sessions: sessionsOf(ins, outs) };
  });
  const reasons = [...why.values()].map((w) => ({ trainee_id: w.trainee_id, date: w.date, reason: w.reasons.join(' · ').slice(0, 500) }));
  return { days, used, unreadable, notTrainees, reasons, skipped: [...skipped].map(([name, n]) => ({ name, rows: n })).sort((a, b) => b.rows - a.rows) };
}

/**
 * Who should have a time stamp on a date; without one the day counts as NCNS. Someone in training, on a training day of
 * their batch (no weekend, holiday or off day), once the batch is on the sheet and, for a day gone by, once they are too:
 * who has just joined a batch did not miss its first weeks, and who was away did not miss the days until they came back
 * (src/lib/moves.ts). Never a refresher (src/lib/refreshers.ts).
 * `first`: each trainee's first day with a time stamp in the batch they have now (one from before it began is of an
 * earlier batch). Who moved to it from another one is expected only after that day: nobody told TrainerPulse which day
 * they start.
 */
export function whoIsExpected(trainees: Row[], cohorts: Row[], first: Map<number, string>, today: string): (t: Row, date: string) => boolean {
  const byId = new Map(cohorts.map((c) => [c.id, c])), began = new Map<number, string>(), days = new Map<number, Set<string>>();
  for (const t of trainees) { const d = first.get(t.id); if (d && t.deployment_status !== 'Refresher' && !joinedOn(t) && d < (began.get(t.cohort_id) || '9')) began.set(t.cohort_id, d); }
  const trainingDays = (c: Row) => { let x = days.get(c.id); if (!x) days.set(c.id, x = new Set(scheduleOf(c).flatMap((s) => s.days))); return x; };
  return (t, date) => {
    const c = byId.get(t.cohort_id);
    return t.deployment_status === 'In Training' && !!c?.start_date && date >= c.start_date && !awayOn(t, date)
      && (began.get(c.id) || '9') <= date && ((date === today && !joinedOn(t)) || (first.get(t.id) || '9') < date) && trainingDays(c).has(date);
  };
}

/** When someone without a log-in counts as not coming in that day: at the time set for it, or an hour after their start when that is later. HH:MM. */
export function noShowAt(settings: Row, from?: string): string {
  const set = /^\d{2}:\d{2}$/.test(settings.no_stamp_after || '') ? settings.no_stamp_after : '10:00', hour = toMinutes(from) + 60; // NaN without a start
  return hour > toMinutes(set) ? `${pad(Math.floor(hour / 60))}:${pad(hour % 60)}` : set;
}

/** Status for a day with a Time In: Late after the "late after" time (HH:MM, optional), else Present. */
export const statusForTimeIn = (timeIn: string, lateAfter?: string) =>
  lateAfter && /^\d{2}:\d{2}$/.test(lateAfter) && timeIn.slice(0, 5) > lateAfter ? 'Late' : 'Present';

/** "08:02:15" → "8:02:15 AM"; "24:10" (a log-out after midnight) → "12:10 AM (next day)" */
export function fmtClock(t?: string | null): string {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(t || ''));
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]}${m[3] ? `:${m[3]}` : ''} ${h % 24 < 12 ? 'AM' : 'PM'}${h > 23 ? ' (next day)' : ''}`;
}
