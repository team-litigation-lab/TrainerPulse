/**
 * The LSH Training Portal (cm-training-activity.pages.dev) as TrainerPulse's source of truth for who is in training.
 *
 * Read-only. Two bindings to the Portal's own storage, same Cloudflare account:
 *   PORTAL_DB  – its logins D1 (users: approved trainees, batch IDs like B112526, training_start_date)
 *   COURSE_KV  – the courses' KV, where /attendance.html keeps each batch's day:
 *                <prefix>attendance:<batch key>:<YYYY-MM-DD> = { rows: { <id>: { name, timeIn, timeOut, status, note } } }
 * Nothing is ever written to either.
 *
 * Cloudflare's free plan answers "which records are there" (a KV list) 1,000 times a day for the whole account, the Portal's
 * own pages included. So TrainerPulse asks once an hour (`look`), when a trainer clicks Sync Portal, and when someone new
 * comes in; the course records it knows are read on every sync (courseScores.ts).
 */
import { setRules } from '../../src/lib/program.ts';
import type { Row, Store } from '../db.ts';
import { fromPortal } from './moves.ts';
import { comesBack, newRefresher } from './refreshers.ts';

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

export type PortalSyncResult = { trainees: number; added: number; batches: number; attendance: number; skipped: number; inactive: string[]; message: string; looked: boolean };

export async function syncLshPortal(store: Store, env: PortalEnv, look = true, today = new Date().toISOString().slice(0, 10)): Promise<PortalSyncResult> {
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
    const c = await store.insert('cohorts', { external_portal_id: b, name: b, program_track: 'LSH Training Route', start_date: start, end_date: null, status: 'Active', lead_trainer_id: lead?.id ?? null });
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
  const back: string[] = [], moved: string[] = [], behind: string[] = []; // VAs from an old batch, here for a refresher; who has another batch now; who has one here, but not there yet
  setRules({ settings } as any);
  let came: Promise<Set<number>> | undefined; // who has logged in before today: asked once, when somebody has another batch now
  const cameBefore = async (id: number) => (await (came ??= store.db.prepare('SELECT DISTINCT trainee_id AS id FROM attendance_records WHERE time_in IS NOT NULL AND date < ?').bind(today).all<Row>().then((r) => new Set(r.results.map((x) => Number(x.id)))))).has(id);
  const stmts: D1PreparedStatement[] = [];
  const now = new Date().toISOString();
  for (const u of approved) {
    const name = `${String(u.first_name).trim()} ${String(u.last_name).trim()}`.replace(/\s+/g, ' ');
    const cohort = cohortOf.get(u.batch_id)!;
    const t = find(u);
    if (!t) {
      const refresher = comesBack(cohort, today);
      const row = await store.insert('trainees', { external_portal_id: u.username, cohort_id: cohort.id, full_name: name, email: u.email || null, overall_status: 'On Track', deployment_status: 'In Training', last_synced_at: now, ...(refresher ? newRefresher(today) : {}) });
      if (refresher) back.push(name);
      byKey.set(`n:${norm(name)}`, row);
      byKey.set(`u:${String(u.username).toLowerCase()}`, row);
      added++;
    } else {
      const { data, note } = await fromPortal(t, cohort, tp.cohorts, today, () => cameBefore(t.id));
      if (note === 'moved') moved.push(`${name} to ${cohort.name}`); else if (note) behind.push(name);
      const s = store.updateStmt('trainees', t.id, { external_portal_id: u.username, email: u.email || t.email, last_synced_at: now, ...data });
      if (s) stmts.push(s);
    }
  }
  await store.batch(stmts);

  // Trainees TrainerPulse tracks whose Portal account is no longer approved: listed for a trainer to set their status.
  const live = new Set(approved.map((u) => String(u.username).toLowerCase()));
  const portalNames = new Set(users.map((u) => String(u.username).toLowerCase()));
  const { trainees, cohorts } = await store.people(); // with whoever has just come in
  const inactive = trainees
    .filter((t) => ['In Training', 'Refresher'].includes(t.deployment_status) && t.external_portal_id && portalNames.has(String(t.external_portal_id).toLowerCase()) && !live.has(String(t.external_portal_id).toLowerCase()))
    .map((t) => t.full_name);

  // 3. Attendance the trainers took in the Portal, for the batches TrainerPulse tracks.
  let attendance = 0, skipped = 0, looked = look || added > 0 || newBatches > 0, problem = '';
  if (env.COURSE_KV && looked) try {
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
    for (const pre of PREFIXES) { // one question for all the batches
      const days = `${pre}attendance:`;
      let cursor: string | undefined;
      do {
        const page = await env.COURSE_KV.list({ prefix: days, cursor });
        for (const { name } of page.keys) {
          const cohort = tracked.find((c) => name.startsWith(`${days}${batchKey(c.external_portal_id)}:`));
          if (cohort) keys.push({ key: name, cohort });
        }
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
  } catch (e: any) { looked = false; problem = ` The attendance taken in the Portal could not be read: ${String(e?.message || e).slice(0, 120)}`; }

  await store.setSetting('portal_last_sync', now);
  const message = `${approved.length} trainee(s) in training on the Portal · ${added} new · ${newBatches} new batch(es)` + (back.length ? ` · back for a refresher: ${back.join(', ')}` : '') + (moved.length ? ` · moved to another batch: ${moved.join(', ')}` : '') + (behind.length ? ` · still in their last batch on the Portal: ${behind.join(', ')}` : '')
    + (looked ? ` · ${attendance} Portal attendance day(s)` : '') + problem + (skipped ? ` · ${skipped} row(s) with no matching trainee` : '') + (inactive.length ? ` · no longer approved on the Portal: ${inactive.join(', ')}` : '');
  return { trainees: approved.length, added, batches: newBatches, attendance, skipped, inactive, message, looked };
}

