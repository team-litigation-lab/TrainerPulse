/** Attendance from the Discord attendance sheet: trainees' exact time stamps, merged into attendance_records. */
import { extractStamps, statusForTimeIn, type SheetRow } from '../src/lib/attendance.ts';
import { minutesLate, setRules, shiftOn, stageOn } from '../src/lib/program.ts';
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
  const ex = extractStamps(rows, trainees as any, settings.attendance_tz || 'America/New_York');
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
  // Late is measured against the batch's shift that day (Foundational 8:00; other modules as set in Training Days),
  // plus the grace minutes; a module with no hours set falls back to the department "late after" time.
  const lateAfter = settings.late_after || '';
  const grace = Number(settings.late_grace) || 0;
  setRules({ settings } as any);
  const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
  const traineeOf = new Map(trainees.map((t) => [t.id, t]));
  const statusFor = (d: { trainee_id: number; date: string; time_in?: string | null }) => {
    const sh = shiftOn(cohortOf.get(traineeOf.get(d.trainee_id)?.cohort_id), d.date);
    if (sh?.from) return minutesLate(d.time_in || '', sh.from, grace) > 0 ? 'Late' : 'Present';
    return statusForTimeIn(d.time_in || '', lateAfter);
  };
  // When times only widen, the status follows a Time In only if it is the earliest one seen.
  const ok = opts.replaceTimes ? AUTO_OK : `(${AUTO_OK}${opts.routine ? " AND attendance_records.source IS NOT 'manual'" : ''} AND (attendance_records.time_in IS NULL OR excluded.time_in <= attendance_records.time_in))`;
  const stmts: D1PreparedStatement[] = [...why];
  for (let i = 0; i < ex.days.length; i += 200) {
    const values = ex.days.slice(i, i + 200).map((d) => {
      const st = statusFor(d as any);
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
 * Counts a finished training day with no Discord time stamp as NCNS, automatically (source 'auto'), for each
 * trainee in training. A day counts only once the sheet has time stamps for someone that day (so a sheet that
 * stopped updating marks nobody), and today only after the "No time stamp by" time. A later time stamp replaces it;
 * a trainer changes it only for Sick Leave, RL, EOP or Endorsed to Client.
 * Nobody is marked before their batch is on the sheet, or for days before they joined it: see expectedOnSheet.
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
  const fed = new Set((r1.results || []).map((r: any) => String(r.date)));
  const r2 = await store.db.prepare(`SELECT trainee_id, date FROM attendance_records WHERE date >= ?`).bind(start).all();
  const have = new Set((r2.results || []).map((r: any) => `${r.trainee_id}|${r.date}`));
  setRules({ settings } as any);
  const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
  const expected = await expectedOnSheet(store, trainees, now.date);
  const rows: string[] = [];
  for (const t of active) {
    const c = cohortOf.get(t.cohort_id);
    if (!c?.start_date) continue;
    for (const d of fed) {
      if (d < c.start_date || d < start || (c.end_date && d > c.end_date)) continue;
      if (d > now.date || (d === now.date && now.hm < cutoff)) continue;
      if (have.has(`${t.id}|${d}`) || !stageOn(c, d) || !expected(t, d)) continue;
      rows.push(`(${[t.id, d, 'Absent', 'NCNS', 'auto'].map(lit).join(',')})`);
    }
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, source) VALUES ${rows.slice(i, i + 200).join(',')} ON CONFLICT(trainee_id, date) DO NOTHING`));
  }
  if (stmts.length) await store.batch(stmts);
  return rows.length;
}

/**
 * Whether the sheet should have a time stamp for a trainee on a training day: their batch has time stamps by then (one
 * that never logged in there, such as an old batch back for one course, is not on the sheet), and, for a day gone by, so
 * do they (someone who has just joined a batch did not miss its first weeks).
 */
export async function expectedOnSheet(store: Store, trainees: Row[], today: string): Promise<(t: Row, date: string) => boolean> {
  const r = await store.db.prepare('SELECT trainee_id, MIN(date) AS first FROM attendance_records WHERE time_in IS NOT NULL GROUP BY trainee_id').all<Row>();
  const first = new Map(r.results.map((x) => [Number(x.trainee_id), String(x.first)]));
  const batch = new Map<number, string>();
  for (const t of trainees) { const d = first.get(t.id); if (d && d < (batch.get(t.cohort_id) || '9')) batch.set(t.cohort_id, d); }
  return (t, date) => (batch.get(t.cohort_id) || '9') <= date && (date === today || (first.get(t.id) || '9') < date);
}

/** The date and HH:MM now in a time zone. */
export function nowIn(tz: string): { date: string; hm: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
