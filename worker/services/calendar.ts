/**
 * Reads each trainer's Google Calendar through its secret iCal address (Google Calendar → Settings → the calendar →
 * Integrate calendar → "Secret address in iCal format"). No Google Cloud project or API is needed.
 *
 * Every 15 minutes (and on "Sync Now") the events from yesterday to 30 days ahead are copied into schedule_events
 * (source 'gcal'), so they show in Today's Agenda and on the Training Schedule. Timed events only; all-day events
 * are skipped. Events marked private in Google show as "Busy". The address is a secret: it is never sent to the app.
 */
import { HttpError, type Row, type Store } from '../db.ts';

const WINDOW_BACK = 1, WINDOW_AHEAD = 30, MAX_EVENTS = 400;

export function checkIcsUrl(raw: unknown): string {
  const u = String(raw ?? '').trim();
  if (!/^https:\/\/\S+$/i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u)) /* local testing only */ throw new HttpError(400, 'Paste the calendar’s secret address (it starts with https:// and ends with .ics).');
  if (/calendar\.google\.com/i.test(u) && !/\/ical\//i.test(u)) throw new HttpError(400, 'That is not the iCal address. In Google Calendar open Settings → your calendar → Integrate calendar, and copy “Secret address in iCal format”.');
  return u;
}

// ---- time helpers ----
function offsetMin(tz: string, at: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60000);
}
const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
/** Wall-clock fields (as a UTC Date) in a zone → the real moment. */
function wallToEpoch(wall: Date, tz: string): number {
  if (!tz || tz === 'UTC') return wall.getTime();
  const guess = wall.getTime() - offsetMin(tz, wall) * 60000;
  return wall.getTime() - offsetMin(tz, new Date(guess)) * 60000;
}
/** A moment → "YYYY-MM-DDTHH:MM" on the wall clock of the app's time zone. */
function localStamp(ms: number, tz: string): string {
  const d = new Date(ms + offsetMin(tz, new Date(ms)) * 60000);
  return d.toISOString().slice(0, 16);
}

type Dt = { wall: Date; tz: string; allDay: boolean; utc: boolean };
function parseDt(params: Record<string, string>, value: string, defTz: string): Dt | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const wall = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
  const allDay = params.VALUE === 'DATE' || !m[4];
  const tz = m[7] ? 'UTC' : params.TZID && validTz(params.TZID) ? params.TZID : defTz;
  return { wall, tz, allDay, utc: !!m[7] };
}
const epochOf = (d: Dt) => (d.utc ? d.wall.getTime() : wallToEpoch(d.wall, d.tz));

// ---- ICS parsing ----
type Prop = { name: string; params: Record<string, string>; value: string };
type VEvent = Prop[];
function parseIcs(text: string): { events: VEvent[]; calTz: string } {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events: VEvent[] = [];
  let cur: VEvent | null = null, depth = 0, calTz = '';
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [head, ...ps] = line.slice(0, i).split(';');
    const name = head.toUpperCase(), value = line.slice(i + 1);
    if (name === 'X-WR-TIMEZONE') calTz = value.trim();
    if (name === 'BEGIN' && value === 'VEVENT') { cur = []; depth = 0; continue; }
    if (!cur) continue;
    if (name === 'BEGIN') { depth++; continue; } // VALARM etc.
    if (name === 'END' && value === 'VEVENT') { events.push(cur); cur = null; continue; }
    if (name === 'END') { depth--; continue; }
    if (depth > 0) continue;
    const params: Record<string, string> = {};
    for (const p of ps) { const j = p.indexOf('='); if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, ''); }
    cur.push({ name, params, value });
  }
  return { events, calTz };
}
const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

type Inst = { uid: string; start: number; end: number; title: string; notes: string };
const DAY = 864e5;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** All timed instances of the events between from and to (ms), with recurring events expanded. */
export function instancesFromIcs(text: string, from: number, to: number, appTz: string): Inst[] {
  const { events, calTz } = parseIcs(text);
  const defTz = calTz && validTz(calTz) ? calTz : appTz;
  const out = new Map<string, Inst>();
  const overrides: { uid: string; rid: number; ev: VEvent }[] = [];
  const get = (ev: VEvent, n: string) => ev.find((p) => p.name === n);

  const describe = (ev: VEvent) => {
    const priv = /PRIVATE|CONFIDENTIAL/i.test(get(ev, 'CLASS')?.value || '');
    return { title: priv ? 'Busy' : unescape(get(ev, 'SUMMARY')?.value || '(No title)').slice(0, 200), notes: priv ? '' : unescape(get(ev, 'LOCATION')?.value || '').slice(0, 200) };
  };
  for (const ev of events) {
    const uid = get(ev, 'UID')?.value || '';
    const rid = get(ev, 'RECURRENCE-ID');
    if (rid) { const d = parseDt(rid.params, rid.value, defTz); if (d) overrides.push({ uid, rid: epochOf(d), ev }); continue; }
    if (/CANCELLED/i.test(get(ev, 'STATUS')?.value || '')) continue;
    const ds = get(ev, 'DTSTART'); if (!ds) continue;
    const start = parseDt(ds.params, ds.value, defTz); if (!start || start.allDay) continue;
    const de = get(ev, 'DTEND');
    const endDt = de ? parseDt(de.params, de.value, defTz) : null;
    const s0 = epochOf(start);
    const dur = endDt ? Math.max(0, epochOf(endDt) - s0) : 3600000;
    const { title, notes } = describe(ev);
    const ex = new Set(ev.filter((p) => p.name === 'EXDATE').flatMap((p) => p.value.split(',').map((v) => parseDt(p.params, v, defTz)).filter(Boolean).map((d) => epochOf(d!))));
    const add = (st: number) => { if (st + dur >= from && st <= to && !ex.has(st)) out.set(`${uid}|${st}`, { uid, start: st, end: st + dur, title, notes }); };
    const rr = get(ev, 'RRULE')?.value;
    if (!rr) { add(s0); continue; }
    const r = Object.fromEntries(rr.split(';').map((kv) => kv.split('=')).map(([k, v]) => [k.toUpperCase(), v]));
    const interval = Math.max(1, Number(r.INTERVAL) || 1);
    const count = Number(r.COUNT) || Infinity;
    const until = r.UNTIL ? (() => { const u = parseDt({}, r.UNTIL, start.tz); return u ? (u.allDay ? epochOf(u) + DAY : epochOf(u)) : Infinity; })() : Infinity;
    const byDay = (r.BYDAY || '').split(',').map((x: string) => WD.indexOf(x.replace(/^[+-]?\d+/, ''))).filter((x: number) => x >= 0);
    // Step on the wall clock in the event's own zone so 9:00 stays 9:00 across daylight saving.
    const w0 = start.wall.getTime();
    const at = (wallMs: number) => (start.utc ? wallMs : wallToEpoch(new Date(wallMs), start.tz));
    // One that has run for years starts at its last round before these days: from its first day it would take too long.
    const round = (r.FREQ === 'DAILY' ? 1 : r.FREQ === 'WEEKLY' ? 7 : 0) * interval * DAY;
    const first = round && count === Infinity ? Math.max(0, Math.floor((from - dur - s0) / round) - 1) : 0;
    let n = 0;
    for (let k = first; k < first + 2000 && n < count; k++) {
      let wall: number[] = [];
      if (r.FREQ === 'DAILY') wall = [w0 + k * interval * DAY];
      else if (r.FREQ === 'WEEKLY') {
        const weekStart = w0 - new Date(w0).getUTCDay() * DAY + k * interval * 7 * DAY;
        const days = byDay.length ? byDay : [new Date(w0).getUTCDay()];
        wall = days.sort((a: number, b: number) => a - b).map((d: number) => weekStart + d * DAY).filter((x: number) => x >= w0);
      } else if (r.FREQ === 'MONTHLY') {
        // On a date (the 15th, or -1 for the last day), or on a weekday (2TU is the second Tuesday, -1FR the last Friday).
        const d = new Date(w0), y = d.getUTCFullYear(), mo = d.getUTCMonth() + k * interval, clock = w0 - Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
        const all = [...Array(new Date(Date.UTC(y, mo + 1, 0)).getUTCDate())].map((_, i) => i + 1);
        const onDay = (x: string) => {
          const [, nth, day] = /^([+-]?\d+)?([A-Z]{2})$/.exec(x) || [], n = Number(nth), days = all.filter((i) => new Date(Date.UTC(y, mo, i)).getUTCDay() === WD.indexOf(day));
          return n ? days.slice(n > 0 ? n - 1 : n).slice(0, 1) : days;
        };
        const dates = (r.BYMONTHDAY || '').split(',').map(Number).filter(Boolean).map((x: number) => (x < 0 ? all.length + 1 + x : x));
        const on: number[] = r.BYDAY ? r.BYDAY.split(',').flatMap(onDay).filter((x: number) => !dates.length || dates.includes(x)) : dates.length ? dates : [d.getUTCDate()];
        wall = on.filter((x) => all.includes(x)).sort((a, b) => a - b).map((x) => Date.UTC(y, mo, x) + clock).filter((x) => x >= w0);
      }
      else if (r.FREQ === 'YEARLY') { const d = new Date(w0); d.setUTCFullYear(d.getUTCFullYear() + k * interval); wall = [d.getTime()]; }
      else { add(s0); break; }
      let past = false;
      for (const w of wall) {
        const st = at(w);
        if (st > until || n >= count) { past = true; break; }
        n++;
        if (st > to) { past = true; break; }
        add(st);
      }
      if (past) break;
    }
  }
  // Moved or cancelled single instances of a recurring event.
  for (const o of overrides) {
    for (const [k, v] of out) if (v.uid === o.uid && v.start === o.rid) out.delete(k);
    if (/CANCELLED/i.test(get(o.ev, 'STATUS')?.value || '')) continue;
    const ds = get(o.ev, 'DTSTART'); const de = get(o.ev, 'DTEND');
    const s = ds && parseDt(ds.params, ds.value, defTz); if (!s || s.allDay) continue;
    const e = de && parseDt(de.params, de.value, defTz);
    const st = epochOf(s), en = e ? epochOf(e) : st + 3600000;
    if (en >= from && st <= to) out.set(`${o.uid}|${st}`, { uid: o.uid, start: st, end: en, ...describe(o.ev) });
  }
  return [...out.values()].sort((a, b) => a.start - b.start).slice(0, MAX_EVENTS);
}

/** A category from the event title, so calendar events colour like the ones typed in. */
export function categoryOf(title: string): string {
  if (/manage|leadership|mgmt|director|exec/i.test(title)) return 'Management Meeting';
  if (/meeting|huddle|sync|stand-?up|1:1|one on one|townhall|town hall|team/i.test(title)) return 'Team Meeting';
  if (/train|module|session|class|orientation|onboard|facilitat|mock|nesting|batch|lesson|course|coaching|workshop|demo/i.test(title)) return 'Training / Facilitation';
  return 'Admin / Grading';
}

/** Takes away the copies of a trainer's Google events that end at this time or later. What was over before it stays, in their hours. */
export const dropFrom = (store: Store, trainerId: number, from: number, tz: string) =>
  store.db.prepare("DELETE FROM schedule_events WHERE trainer_id = ? AND source = 'gcal' AND end_datetime >= ?").bind(trainerId, localStamp(from, tz));

/** Copies one trainer's calendar into schedule_events; records when and how it went. */
export async function syncCalendar(store: Store, trainerId: number, appTz: string, known?: Row): Promise<Row> {
  const row = known || await store.db.prepare('SELECT * FROM trainer_calendars WHERE trainer_id = ?').bind(trainerId).first<Row>();
  if (!row) throw new HttpError(404, 'No calendar connected.');
  const now = Math.floor(Date.now() / 60000) * 60000, from = now - WINDOW_BACK * DAY, to = now + WINDOW_AHEAD * DAY; // to the minute, as the saved times are
  try {
    const res = await fetch(row.ics_url, { redirect: 'follow', headers: { Accept: 'text/calendar' } });
    const text = res.ok ? await res.text() : '';
    if (!res.ok || !/BEGIN:VCALENDAR/.test(text)) throw new Error(res.status === 404 ? 'Google no longer accepts this address (it may have been reset). Copy the secret address again.' : `The calendar could not be read (${res.status}). Check the secret address.`);
    const list = instancesFromIcs(text, from, to, appTz);
    const stmts = [dropFrom(store, trainerId, from, appTz)];
    for (const e of list) {
      stmts.push(store.db.prepare("INSERT INTO schedule_events (trainer_id, title, category, start_datetime, end_datetime, notes, source) VALUES (?, ?, ?, ?, ?, ?, 'gcal')")
        .bind(trainerId, e.title, categoryOf(e.title), localStamp(e.start, appTz), localStamp(e.end, appTz), e.notes ? `Google Calendar · ${e.notes}` : 'Google Calendar'));
    }
    stmts.push(store.db.prepare('UPDATE trainer_calendars SET last_sync = ?, last_error = NULL, events = ? WHERE trainer_id = ?').bind(new Date().toISOString(), list.length, trainerId));
    await store.batch(stmts);
    return { ok: true, events: list.length };
  } catch (e: any) {
    await store.db.prepare('UPDATE trainer_calendars SET last_error = ? WHERE trainer_id = ?').bind(String(e?.message || e).slice(0, 300), trainerId).run();
    throw new HttpError(400, String(e?.message || e));
  }
}

export async function syncAllCalendars(store: Store, appTz: string) {
  const rows = (await store.db.prepare('SELECT c.* FROM trainer_calendars c JOIN trainers t ON t.id = c.trainer_id WHERE t.is_active = 1').all<Row>()).results;
  for (const r of rows) await syncCalendar(store, Number(r.trainer_id), appTz, r).catch(() => {});
}

/** What the app may see about calendars: never the address. */
export async function calendarStatus(store: Store): Promise<Row[]> {
  return (await store.db.prepare('SELECT trainer_id, last_sync, last_error, events FROM trainer_calendars').all<Row>()).results;
}
