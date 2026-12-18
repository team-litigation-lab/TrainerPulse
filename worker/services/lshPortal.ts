/**
 * The LSH Training Portal (cm-training-activity.pages.dev) as TrainerPulse's source of truth for who is in training.
 *
 * Read-only. Two bindings to the Portal's own storage, same Cloudflare account:
 *   PORTAL_DB  – its logins D1 (users: approved trainees, batch IDs like B112526, training_start_date)
 *   COURSE_KV  – the courses' KV, where /attendance.html keeps each batch's day:
 *                <prefix>attendance:<batch key>:<YYYY-MM-DD> = { rows: { <id>: { name, timeIn, timeOut, status, note } } }
 * Nothing is ever written to either.
 */
import { lit, type Row, type Store } from '../db.ts';
import { statusForTimeIn } from '../../src/lib/attendance.ts';

export interface PortalEnv { PORTAL_DB?: D1Database; COURSE_KV?: KVNamespace }
export const hasLshPortal = (env: PortalEnv) => !!env.PORTAL_DB;

/** Portal course prefixes for trainings on the TrainerPulse route (Foundational, EA/PA, Case Management, Medsum, Settlement & Liens). */
const PREFIXES = ['ft:', '', 'cm:', 'md:', 'cs:'];
/** Portal logins that are trainers testing, not trainees (editable in settings: portal_ignore). */
const DEFAULT_IGNORE = 'matt,mitch,matt2,lei2';

const ORG: Record<string, string> = {
  Present: 'Present', 'Early Out - POC Approved': 'Present', 'Undertime - POC Approved': 'Present', 'Undertime - No Approval': 'Present',
  Late: 'Late', 'Late with Notif': 'Late',
  NCNS: 'Absent', 'Sick Leave': 'Absent', RL: 'Absent', EOP: 'Absent', 'Absent with Notif': 'Absent',
};
const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const batchKey = (b: string) => String(b || '').normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || '_none';
const time = (t: any) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')) ? String(t) : null);

export type PortalSyncResult = { stamps: number; trainees: number; added: number; batches: number; attendance: number; skipped: number; inactive: string[]; message: string };

export async function syncLshPortal(store: Store, env: PortalEnv): Promise<PortalSyncResult> {
  if (!env.PORTAL_DB) throw new Error('The Training Portal is not connected.');
  const settings = await store.getSettings();
  const ignore = new Set((settings.portal_ignore ?? DEFAULT_IGNORE).split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean));

  const users = ((await env.PORTAL_DB.prepare(
    "SELECT first_name, last_name, email, batch_id, username, status, training_start_date FROM users WHERE user_type = 'Trainee'",
  ).all()).results as Row[]).filter((u) => !ignore.has(String(u.username).toLowerCase()));
  const approved = users.filter((u) => u.status === 'Approved' && u.batch_id);

  const tp = await store.tables(['trainers', 'cohorts', 'trainees']);
  const lead = tp.trainers.find((t) => /lead/i.test(t.role || '')) || tp.trainers[0];

  // 1. Batches: one per Portal batch ID, started on its trainees' training start date.
  const cohortOf = new Map<string, Row>(tp.cohorts.map((c) => [c.external_portal_id || c.name, c]));
  let newBatches = 0;
  for (const b of [...new Set(approved.map((u) => u.batch_id as string))]) {
    if (cohortOf.has(b)) continue;
    const start = approved.filter((u) => u.batch_id === b).map((u) => u.training_start_date).filter(Boolean).sort()[0] || null;
    const c = await store.insert('cohorts', { external_portal_id: b, name: b, program_track: 'LSH Training Route', start_date: start, end_date: start, status: 'Active', lead_trainer_id: lead?.id ?? null });
    cohortOf.set(b, c);
    newBatches++;
  }

  // 2. Trainees: matched by Portal username, then email, then name.
  const byKey = new Map<string, Row>();
  for (const t of tp.trainees) {
    if (t.external_portal_id) byKey.set(`u:${String(t.external_portal_id).toLowerCase()}`, t);
    if (t.email) byKey.set(`e:${String(t.email).toLowerCase()}`, t);
    byKey.set(`n:${norm(t.full_name)}`, t);
  }
  const find = (u: Row) => byKey.get(`u:${String(u.username).toLowerCase()}`) || (u.email && byKey.get(`e:${String(u.email).toLowerCase()}`)) || byKey.get(`n:${norm(`${u.first_name} ${u.last_name}`)}`);
  let added = 0;
  const stmts: D1PreparedStatement[] = [];
  const now = new Date().toISOString();
  for (const u of approved) {
    const name = `${String(u.first_name).trim()} ${String(u.last_name).trim()}`.replace(/\s+/g, ' ');
    const cohort = cohortOf.get(u.batch_id)!;
    const t = find(u);
    if (!t) {
      const row = await store.insert('trainees', { external_portal_id: u.username, cohort_id: cohort.id, full_name: name, email: u.email || null, overall_status: 'On Track', deployment_status: 'In Training', last_synced_at: now });
      byKey.set(`n:${norm(name)}`, row);
      byKey.set(`u:${String(u.username).toLowerCase()}`, row);
      added++;
    } else {
      const s = store.updateStmt('trainees', t.id, { external_portal_id: u.username, cohort_id: cohort.id, email: u.email || t.email, last_synced_at: now });
      if (s) stmts.push(s);
    }
  }
  await store.batch(stmts);

  // Trainees TrainerPulse tracks whose Portal account is no longer approved: listed for a trainer to set their status.
  const live = new Set(approved.map((u) => String(u.username).toLowerCase()));
  const portalNames = new Set(users.map((u) => String(u.username).toLowerCase()));
  const inactive = (await store.all('trainees'))
    .filter((t) => t.deployment_status === 'In Training' && t.external_portal_id && portalNames.has(String(t.external_portal_id).toLowerCase()) && !live.has(String(t.external_portal_id).toLowerCase()))
    .map((t) => t.full_name);

  // 3. Attendance the trainers took in the Portal, for the batches TrainerPulse tracks.
  let attendance = 0, skipped = 0;
  if (env.COURSE_KV) {
    const trainees = await store.all('trainees');
    const cohorts = await store.all('cohorts');
    const tracked = cohorts.filter((c) => c.external_portal_id && c.status !== 'Completed');
    const nameIndex = new Map<string, Row>();
    for (const t of trainees) nameIndex.set(`${t.cohort_id}|${norm(t.full_name)}`, t);
    const findRow = (cohortId: number, id: string, rowName: string) => {
      const n = norm(rowName);
      const exact = nameIndex.get(`${cohortId}|${n}`) || trainees.find((t) => t.external_portal_id && String(t.external_portal_id).toLowerCase() === id.toLowerCase());
      if (exact) return exact;
      // "Oriel Canoy" vs "Oriel Gilo Canoy": same batch, first and last name match
      const parts = n.split(' ');
      return trainees.find((t) => t.cohort_id === cohortId && (() => { const p = norm(t.full_name).split(' '); return p[0] === parts[0] && p[p.length - 1] === parts[parts.length - 1]; })());
    };
    const keys: { key: string; cohort: Row }[] = [];
    for (const c of tracked) for (const pre of PREFIXES) {
      let cursor: string | undefined;
      do {
        const page = await env.COURSE_KV.list({ prefix: `${pre}attendance:${batchKey(c.external_portal_id)}:`, cursor });
        page.keys.forEach((k) => keys.push({ key: k.name, cohort: c }));
        cursor = page.list_complete ? undefined : (page as any).cursor;
      } while (cursor);
    }
    const writes: D1PreparedStatement[] = [];
    for (let i = 0; i < keys.length; i += 40) {
      const vals = await Promise.all(keys.slice(i, i + 40).map((k) => env.COURSE_KV!.get(k.key, 'json').catch(() => null) as Promise<any>));
      vals.forEach((v, j) => {
        const date = keys[i + j].key.slice(-10);
        if (!v || !v.rows || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        for (const [id, r] of Object.entries<any>(v.rows)) {
          const status = ORG[r?.status];
          if (!status) continue; // blank row: nothing taken yet
          const t = findRow(keys[i + j].cohort.id, id, r.name || '');
          if (!t) { skipped++; continue; }
          writes.push(store.db.prepare(
            `INSERT INTO attendance_records (trainee_id, date, status, org_status, time_in, time_out, notes, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'portal')
             ON CONFLICT (trainee_id, date) DO UPDATE SET status = excluded.status, org_status = excluded.org_status,
               time_in = COALESCE(excluded.time_in, attendance_records.time_in), time_out = COALESCE(excluded.time_out, attendance_records.time_out),
               notes = COALESCE(excluded.notes, attendance_records.notes)
             WHERE attendance_records.source = 'portal'`,
          ).bind(t.id, date, status, r.status, time(r.timeIn), time(r.timeOut), r.note ? String(r.note).slice(0, 500) : null));
          attendance++;
        }
      });
    }
    for (let i = 0; i < writes.length; i += 80) await store.db.batch(writes.slice(i, i + 80));
  }

  // 4. Time In / Time Out from Portal log-ins and log-outs: first log-in of the day, last log-out after it.
  const stamps = await loginStamps(store, env, settings);

  await store.setSetting('portal_last_sync', now);
  const message = `${approved.length} trainee(s) in training on the Portal · ${added} new · ${newBatches} new batch(es) · ${stamps} log-in day(s) · ${attendance} attendance sheet day(s)`
    + (skipped ? ` · ${skipped} row(s) with no matching trainee` : '') + (inactive.length ? ` · no longer approved on the Portal: ${inactive.join(', ')}` : '');
  return { stamps, trainees: approved.length, added, batches: newBatches, attendance, skipped, inactive, message };
}

/** Local date and HH:MM of a Portal UTC time ("2026-12-14 21:10:29") in the attendance time zone. */
function local(utc: string, tz: string): { date: string; hm: string } {
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

async function loginStamps(store: Store, env: PortalEnv, settings: Record<string, string>): Promise<number> {
  const tz = settings.attendance_tz || 'America/New_York';
  const [trainees, cohorts] = [await store.all('trainees'), await store.all('cohorts')];
  const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
  const tracked = trainees.filter((t) => t.deployment_status === 'In Training' && t.external_portal_id);
  if (!tracked.length) return 0;
  const byUser = new Map(tracked.map((t) => [String(t.external_portal_id).toLowerCase(), t]));
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const names = [...byUser.keys()];
  const events: Row[] = [];
  for (let i = 0; i < names.length; i += 80) {
    const part = names.slice(i, i + 80);
    events.push(...((await env.PORTAL_DB!.prepare(
      `SELECT lower(actor_username) AS u, action, created_at FROM activity_log WHERE action IN ('login','logout') AND created_at >= ? AND lower(actor_username) IN (${part.map(() => '?').join(',')}) ORDER BY created_at`,
    ).bind(since, ...part).all()).results as Row[]));
  }
  const days = new Map<string, { trainee_id: number; date: string; time_in: string | null; time_out: string | null }>();
  for (const e of events) {
    const t = byUser.get(e.u);
    if (!t) continue;
    const { date, hm } = local(e.created_at, tz);
    const c = cohortOf.get(t.cohort_id);
    if (c?.start_date && date < c.start_date) continue;
    const k = `${t.id}|${date}`;
    const d = days.get(k) || { trainee_id: t.id, date, time_in: null, time_out: null };
    if (e.action === 'login' && (!d.time_in || hm < d.time_in)) d.time_in = hm;
    if (e.action === 'logout' && (!d.time_out || hm > d.time_out)) d.time_out = hm;
    days.set(k, d);
  }
  const list = [...days.values()].filter((d) => d.time_in).map((d) => ({ ...d, time_out: d.time_out && d.time_out > d.time_in! ? d.time_out : null }));
  if (!list.length) return 0;
  const lateAfter = settings.late_after || '';
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < list.length; i += 150) {
    const values = list.slice(i, i + 150).map((d) => {
      const st = statusForTimeIn(d.time_in || '', lateAfter);
      return `(${[d.trainee_id, d.date, st, st, d.time_in, d.time_out, 'portal'].map(lit).join(',')})`;
    });
    // a new day gets its status from the Time In; a day a trainer already marked keeps its status, and only its times widen
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, time_in, time_out, source) VALUES ${values.join(',')}
      ON CONFLICT(trainee_id, date) DO UPDATE SET
        time_in = CASE WHEN attendance_records.time_in IS NULL OR excluded.time_in < attendance_records.time_in THEN excluded.time_in ELSE attendance_records.time_in END,
        time_out = CASE WHEN excluded.time_out IS NOT NULL AND (attendance_records.time_out IS NULL OR excluded.time_out > attendance_records.time_out) THEN excluded.time_out ELSE attendance_records.time_out END`));
  }
  // the "no time stamp → set a status" alerts start from the first day with log-ins
  const first = list.reduce((m, d) => (d.date < m ? d.date : m), list[0].date);
  if (!settings.discord_since || first < settings.discord_since) stmts.push(store.settingStmt('discord_since', first));
  stmts.push(store.settingStmt('stamps_source', 'portal'));
  stmts.push(store.settingStmt('discord_last_sync', new Date().toISOString()));
  await store.batch(stmts);
  return list.length;
}
