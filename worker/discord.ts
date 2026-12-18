/** Attendance from the Discord attendance sheet: trainees' exact time stamps, merged into attendance_records. */
import { extractStamps, statusForTimeIn, type SheetRow } from '../src/lib/attendance.ts';
import { minutesLate, offDaysOf, setOffDays, shiftOn } from '../src/lib/program.ts';
import { HttpError, lit, type Row, type Store } from './db.ts';

const MAX_ROWS = 20000;

/** Reads sheet rows, keeps trainees only, and saves one Time In / Time Out per trainee per day. */
export async function importDiscordRows(store: Store, input: unknown, opts: { dryRun?: boolean; via: string; replaceTimes?: boolean }): Promise<Row> {
  if (!Array.isArray(input)) throw new HttpError(400, 'Send rows: [{ name, timestamp, text?, role? }]');
  if (input.length > MAX_ROWS) throw new HttpError(400, `Too many rows (${input.length}); send at most ${MAX_ROWS} at a time.`);
  const rows: SheetRow[] = input.map((r: any) => ({
    name: String(r?.name ?? '').slice(0, 120),
    timestamp: String(r?.timestamp ?? '').slice(0, 60),
    text: r?.text == null ? undefined : String(r.text).slice(0, 300),
    role: r?.role == null ? undefined : String(r.role).slice(0, 80),
  }));
  const [settings, trainees, cohorts] = await Promise.all([store.getSettings(), store.all('trainees'), store.all('cohorts')]);
  const ex = extractStamps(rows, trainees as any, settings.attendance_tz || 'America/New_York');
  const summary = { days: ex.days.length, used: ex.used, unreadable: ex.unreadable, not_trainees: ex.notTrainees, skipped: ex.skipped.slice(0, 50), skipped_names: ex.skipped.length };
  if (opts.dryRun || !ex.days.length) return { ...summary, saved: 0 };

  // One statement per 200 days: a new day gets its status from the Time In; an existing day keeps the status a
  // trainer set, and its times widen to the earliest Time In and latest Time Out seen.
  // Late is measured against the batch's shift that day (Foundational 8:00; other modules as set in Training Days),
  // plus the grace minutes; a module with no hours set falls back to the department "late after" time.
  const lateAfter = settings.late_after || '';
  const grace = Number(settings.late_grace) || 0;
  setOffDays(offDaysOf({ settings } as any));
  const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
  const traineeOf = new Map(trainees.map((t) => [t.id, t]));
  const statusFor = (d: { trainee_id: number; date: string; time_in?: string | null }) => {
    const sh = shiftOn(cohortOf.get(traineeOf.get(d.trainee_id)?.cohort_id), d.date);
    if (sh?.from) return minutesLate(d.time_in || '', sh.from, grace) > 0 ? 'Late' : 'Present';
    return statusForTimeIn(d.time_in || '', lateAfter);
  };
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < ex.days.length; i += 200) {
    const values = ex.days.slice(i, i + 200).map((d) => {
      const st = statusFor(d as any);
      return `(${[d.trainee_id, d.date, st, st, d.time_in, d.time_out, 'discord'].map(lit).join(',')})`;
    });
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, time_in, time_out, source) VALUES ${values.join(',')}
      ON CONFLICT(trainee_id, date) DO UPDATE SET ${opts.replaceTimes ? `
        time_in = COALESCE(excluded.time_in, attendance_records.time_in),
        time_out = COALESCE(excluded.time_out, attendance_records.time_out),
        status = CASE WHEN attendance_records.org_status IS NULL OR attendance_records.org_status IN ('', 'Present', 'Late') THEN excluded.status ELSE attendance_records.status END,
        org_status = CASE WHEN attendance_records.org_status IS NULL OR attendance_records.org_status IN ('', 'Present', 'Late') THEN excluded.org_status ELSE attendance_records.org_status END` : `
        time_in = CASE WHEN attendance_records.time_in IS NULL OR excluded.time_in < attendance_records.time_in THEN excluded.time_in ELSE attendance_records.time_in END,
        time_out = CASE WHEN excluded.time_out IS NOT NULL AND (attendance_records.time_out IS NULL OR excluded.time_out > attendance_records.time_out) THEN excluded.time_out ELSE attendance_records.time_out END`}`));
  }
  const first = ex.days.reduce((m, d) => (d.date < m ? d.date : m), ex.days[0].date);
  if (!settings.discord_since || first < settings.discord_since) stmts.push(store.settingStmt('discord_since', first));
  stmts.push(store.settingStmt('discord_last_import', new Date().toISOString()));
  stmts.push(store.insertStmt('portal_sync_logs', {
    direction: 'inbound', entity_type: 'Attendance', records_processed: ex.days.length, status: ex.unreadable ? 'partial' : 'success', synced_at: new Date().toISOString(),
    message: `Discord sheet (${opts.via}): ${ex.days.length} trainee-day time stamp(s) from ${ex.used} row(s)` +
      (ex.skipped.length ? `; ${ex.skipped.length} non-trainee name(s) skipped` : '') + (ex.unreadable ? `; ${ex.unreadable} unreadable time stamp(s)` : ''),
  }));
  await store.batch(stmts);
  return { ...summary, saved: ex.days.length };
}
