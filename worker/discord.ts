/** Attendance from the Discord attendance sheet: trainees' exact time stamps, merged into attendance_records. */
import { extractStamps, statusForTimeIn, whoIsExpected, type SheetRow } from '../src/lib/attendance.ts';
import { minutesLate, setRules } from '../src/lib/program.ts';
import { countsOn, onRefresher, trainingOn } from '../src/lib/refreshers.ts';
import { HttpError, lit, type Row, type Store } from './db.ts';

const MAX_ROWS = 20000;
/** A day's status follows its time stamps unless a trainer set Sick Leave, RL, EOP (or another absence) by hand; an automatic NCNS gives way. */
const AUTO_OK = `(attendance_records.source = 'auto' OR attendance_records.org_status IS NULL OR attendance_records.org_status IN ('', 'Present', 'Late'))`;

/**
 * Reads sheet rows, keeps trainees only, and saves one Time In / Time Out per trainee per day.
 * routine: a read the app does on its own (the log's last week, every run): it adds no line to the sync log, and the
 * reasons and statuses trainers set in the app stay.
 */
export async function importDiscordRows(store: Store, input: unknown, opts: { dryRun?: boolean; via: string; replaceTimes?: boolean; routine?: boolean }): Promise<Row> {
  if (!Array.isArray(input)) throw new HttpError(400, 'Send rows: [{ name, timestamp, text?, role? }]');
  if (input.length > MAX_ROWS) throw new HttpError(400, `Too many rows (${input.length}); send at most ${MAX_ROWS} at a time.`);
  const rows: SheetRow[] = input.map((r: any) => ({
    name: String(r?.name ?? '').slice(0, 120),
    timestamp: String(r?.timestamp ?? '').slice(0, 60),
    text: r?.text == null ? undefined : String(r.text).slice(0, 300),
    role: r?.role == null ? undefined : String(r.role).slice(0, 80),
    reason: r?.reason == null ? undefined : String(r.reason).slice(0, 300),
  }));
  const [settings, trainees, cohorts] = await Promise.all([store.getSettings(), store.all('trainees'), store.all('cohorts')]);
  setRules({ settings } as any);
  const ex = extractStamps(rows, trainees as any, settings.attendance_tz || 'America/New_York');
  // Only days in training: VAs log in there for their work too (a refresher not followed yet, or someone endorsed).
  const traineeOf = new Map(trainees.map((t) => [t.id, t]));
  const counts = (d: { trainee_id: number; date: string }) => countsOn(traineeOf.get(d.trainee_id)!, d.date);
  ex.days = ex.days.filter(counts);
  ex.reasons = ex.reasons.filter(counts);
  const summary = { reasons: ex.reasons.length, days: ex.days.length, used: ex.used, unreadable: ex.unreadable, not_trainees: ex.notTrainees, skipped: ex.skipped.slice(0, 50), skipped_names: ex.skipped.length };
  if (opts.dryRun || (!ex.days.length && !ex.reasons.length)) return { ...summary, saved: 0 };
  // The sheet's reasons (why a trainee was out or late), kept per trainee-day for the attendance cell's card.
  const why: D1PreparedStatement[] = [];
  for (let i = 0; i < ex.reasons.length; i += 200) {
    why.push(store.db.prepare(`INSERT INTO attendance_reasons (trainee_id, date, reason) VALUES ${ex.reasons.slice(i, i + 200).map((x) => `(${[x.trainee_id, x.date, x.reason].map(lit).join(',')})`).join(',')}
      ON CONFLICT(trainee_id, date) DO ${opts.routine ? 'NOTHING' : 'UPDATE SET reason = excluded.reason'}`));
  }
  if (!ex.days.length) { await store.batch(why); return { ...summary, saved: 0 }; }

  // One statement per 200 days: a new day gets its status from the Time In; an existing day keeps the status a
  // trainer set, and its times widen to the earliest Time In and latest Time Out seen.
  const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
  // When times only widen, the status follows a Time In only if it is the earliest one seen.
  const ok = opts.replaceTimes ? AUTO_OK : `(${AUTO_OK}${opts.routine ? " AND attendance_records.source IS NOT 'manual'" : ''} AND (attendance_records.time_in IS NULL OR excluded.time_in <= attendance_records.time_in))`;
  const stmts: D1PreparedStatement[] = [...why];
  for (let i = 0; i < ex.days.length; i += 200) {
    const values = ex.days.slice(i, i + 200).map((d) => {
      const t = traineeOf.get(d.trainee_id)!, st = arrival(settings, t, cohortOf.get(t.cohort_id), d.date, d.time_in || '');
      return `(${[d.trainee_id, d.date, st, st, d.time_in, d.time_out, d.sessions, 'discord'].map(lit).join(',')})`;
    });
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, time_in, time_out, sessions, source) VALUES ${values.join(',')}
      ON CONFLICT(trainee_id, date) DO UPDATE SET ${opts.replaceTimes ? `
        time_in = COALESCE(excluded.time_in, attendance_records.time_in),
        time_out = COALESCE(excluded.time_out, attendance_records.time_out),` : `
        time_in = CASE WHEN attendance_records.time_in IS NULL OR excluded.time_in < attendance_records.time_in THEN excluded.time_in ELSE attendance_records.time_in END,
        time_out = CASE WHEN attendance_records.time_out IS NULL OR excluded.time_out > attendance_records.time_out THEN excluded.time_out ELSE attendance_records.time_out END,`}
        sessions = COALESCE(excluded.sessions, attendance_records.sessions),
        status = CASE WHEN ${ok} THEN excluded.status ELSE attendance_records.status END,
        org_status = CASE WHEN ${ok} THEN excluded.org_status ELSE attendance_records.org_status END,
        source = CASE WHEN attendance_records.source = 'auto' THEN 'discord' ELSE attendance_records.source END`));
  }
  const first = ex.days.reduce((m, d) => (d.date < m ? d.date : m), ex.days[0].date);
  if (!settings.discord_since || first < settings.discord_since) stmts.push(store.settingStmt('discord_since', first));
  stmts.push(store.settingStmt('discord_last_import', new Date().toISOString()));
  if (!opts.routine) stmts.push(store.insertStmt('portal_sync_logs', {
    direction: 'inbound', entity_type: 'Attendance', records_processed: ex.days.length, status: ex.unreadable ? 'partial' : 'success', synced_at: new Date().toISOString(),
    message: `Discord sheet (${opts.via}): ${ex.days.length} trainee-day time stamp(s) from ${ex.used} row(s)` +
      (ex.skipped.length ? `; ${ex.skipped.length} non-trainee name(s) skipped` : '') + (ex.unreadable ? `; ${ex.unreadable} unreadable time stamp(s)` : ''),
  }));
  await store.batch(stmts);
  return { ...summary, saved: ex.days.length };
}

/**
 * Counts a finished training day with no Discord time stamp as NCNS, automatically (source 'auto'), for each trainee who
 * should have one: see expectedOnSheet. A day counts only once the sheet has time stamps for someone that day (so a sheet
 * that stopped updating marks nobody), and today only after the "No time stamp by" time. A later time stamp replaces it;
 * a trainer changes it only for Sick Leave, RL, EOP or Endorsed to Client.
 */
export async function autoNcns(store: Store): Promise<number> {
  const settings = await store.getSettings();
  if (!settings.discord_since) return 0;
  const tz = settings.attendance_tz || 'America/New_York';
  const now = nowIn(tz);
  const cutoff = /^\d{2}:\d{2}$/.test(settings.no_stamp_after || '') ? settings.no_stamp_after : '10:00';
  const [trainees, cohorts] = await Promise.all([store.all('trainees'), store.all('cohorts')]);
  const active = trainees.filter((t) => t.deployment_status === 'In Training');
  if (!active.length) return 0;
  const from = cohorts.reduce((m, c) => (c.start_date && c.start_date < m ? c.start_date : m), now.date);
  const start = from > settings.discord_since ? from : settings.discord_since;
  const r1 = await store.db.prepare(`SELECT DISTINCT date FROM attendance_records WHERE source = 'discord' AND time_in IS NOT NULL AND date >= ?`).bind(start).all();
  const fed = (r1.results || []).map((r: any) => String(r.date)).filter((d) => d < now.date || (d === now.date && now.hm >= cutoff));
  const r2 = await store.db.prepare(`SELECT trainee_id, date FROM attendance_records WHERE date >= ?`).bind(start).all();
  const have = new Set((r2.results || []).map((r: any) => `${r.trainee_id}|${r.date}`));
  setRules({ settings } as any);
  const expected = await expectedOnSheet(store, trainees, cohorts, now.date);
  const rows: string[] = [];
  for (const t of active) for (const d of fed) {
    if (!have.has(`${t.id}|${d}`) && expected(t, d)) rows.push(`(${[t.id, d, 'Absent', 'NCNS', 'auto'].map(lit).join(',')})`);
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, source) VALUES ${rows.slice(i, i + 200).join(',')} ON CONFLICT(trainee_id, date) DO NOTHING`));
  }
  if (stmts.length) await store.batch(stmts);
  return rows.length;
}

/** Whether the sheet should have a time stamp for a trainee on a date: whoIsExpected, from the saved time stamps. */
export async function expectedOnSheet(store: Store, trainees: Row[], cohorts: Row[], today: string): Promise<(t: Row, date: string) => boolean> {
  const r = await store.db.prepare('SELECT trainee_id, MIN(date) AS first FROM attendance_records WHERE time_in IS NOT NULL GROUP BY trainee_id').all<Row>();
  return whoIsExpected(trainees, cohorts, new Map(r.results.map((x) => [Number(x.trainee_id), String(x.first)])), today);
}

/**
 * Present or Late, for a log-in: against the start of the training that day (the batch's hours, as set in Training Days)
 * plus the grace minutes; on a day without hours, against the department's "late after" time. A refresher is late only
 * against hours a trainer set for them.
 */
export function arrival(settings: Row, t: Row, c: Row | undefined, date: string, timeIn: string): string {
  const from = trainingOn(t, c, date)?.stage.from;
  if (from) return minutesLate(timeIn, from, Number(settings.late_grace) || 0) > 0 ? 'Late' : 'Present';
  return onRefresher(t, date) ? 'Present' : statusForTimeIn(timeIn, settings.late_after || '');
}

/** The date and HH:MM now in a time zone. */
export function nowIn(tz: string): { date: string; hm: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
