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
import { ends } from '../../src/lib/names.ts';
import { setRules } from '../../src/lib/program.ts';
import type { Row, Store } from '../db.ts';
import { fromPortal } from './moves.ts';
import { comesBack, newRefresher, readBack } from './refreshers.ts';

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
const low = (s: unknown) => String(s || '').trim().toLowerCase();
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
  // Someone with two accounts has the batch of the one whose training began last: that one comes first.
  const approved = users.filter((u) => u.status === 'Approved' && u.batch_id).sort((a, b) => String(b.training_start_date || '').localeCompare(String(a.training_start_date || '')));

  const tp = await store.tables(['trainers', 'cohorts', 'trainees']);
  const lead = tp.trainers.find((t) => /lead/i.test(t.role || '')) || tp.trainers[0];

  // 1. Batches: one per Portal batch ID, started on its trainees' training start date.
  const cohortOf = new Map<string, Row>(tp.cohorts.map((c) => [low(c.external_portal_id || c.name), c]));
  const stmts: (D1PreparedStatement | null)[] = [];
  let newBatches = 0;
  for (const b of new Set(approved.map((u) => low(u.batch_id)))) {
    const its = approved.filter((u) => low(u.batch_id) === b), start = its.map((u) => u.training_start_date).filter(Boolean).sort()[0] || null, c = cohortOf.get(b);
    if (c && (c.start_date || !start)) continue;
    if (c) { // the Portal has its first day now: the log-ins since then are read
      stmts.push(store.updateStmt('cohorts', c.id, { start_date: start }));
      c.start_date = start;
      await readBack(store, start, today);
      continue;
    }
    const id = String(its[0].batch_id).trim();
    cohortOf.set(b, await store.insertOnce('cohorts', { external_portal_id: id, name: id, program_track: 'LSH Training Route', start_date: start, end_date: null, status: 'Active', lead_trainer_id: lead?.id ?? null }));
    newBatches++;
  }

  // 2. Trainees: matched by Portal username, then email, then name. Of two with the same name it is the one in the same
  //    batch; "Ana Cruz", added by a trainer, is also the "Ana Maria Cruz" that the Portal has in that batch.
  const people = [...tp.trainees];
  const find = (u: Row, name: string, batch: number): Row | undefined => {
    const by = (is: (t: Row) => boolean) => people.filter(is), named = by((t) => norm(t.full_name) === norm(name));
    const alike = by((t) => t.cohort_id === batch && !t.external_portal_id && ends(t.full_name) === ends(name));
    return by((t) => low(t.external_portal_id) === low(u.username))[0] || (u.email && by((t) => low(t.email) === low(u.email)).pop())
      || named.find((t) => t.cohort_id === batch) || (alike.length === 1 ? alike[0] : named.pop());
  };
  let was: Record<string, string> = {}; // the batch the Portal had each login in the last time
  try { was = JSON.parse(settings.portal_batches || '{}') || {}; } catch { /* as if it were the first time */ }
  const done = new Set<number>();
  let added = 0;
  // VAs from an old batch, here for a refresher; who has another batch now; who has one here, but not there yet; who has one there, but left here; who has a second account there
  const back: string[] = [], moved: string[] = [], behind: string[] = [], gone: string[] = [], twice: string[] = [];
  setRules({ settings } as any);
  let came: Promise<Set<number>> | undefined; // who has logged in before today: asked once, when somebody has another batch now
  const cameBefore = async (id: number) => (await (came ??= store.db.prepare('SELECT DISTINCT trainee_id AS id FROM attendance_records WHERE time_in IS NOT NULL AND date < ?').bind(today).all<Row>().then((r) => new Set(r.results.map((x) => Number(x.id)))))).has(id);
  const now = new Date().toISOString();
  for (const u of approved) {
    const name = `${String(u.first_name).trim()} ${String(u.last_name).trim()}`.replace(/\s+/g, ' ');
    const cohort = cohortOf.get(low(u.batch_id))!;
    const t = find(u, name, cohort.id);
    if (t && done.has(t.id)) { twice.push(`${name} (${u.username}, ${cohort.name})`); continue; }
    if (!t) {
      const refresher = comesBack(cohort, today);
      const row = await store.insertOnce('trainees', { external_portal_id: u.username, cohort_id: cohort.id, full_name: name, email: u.email || null, overall_status: 'On Track', deployment_status: 'In Training', ...(refresher ? newRefresher(today) : {}) });
      if (refresher) back.push(name); else await readBack(store, cohort.start_date, today); // the log-ins since their batch began
      people.push(row);
      done.add(row.id);
      added++;
    } else {
      done.add(t.id);
      const before = was[low(u.username)] ?? was[low(t.external_portal_id)];
      const { data, note } = await fromPortal(t, cohort, tp.cohorts, today, before !== low(u.batch_id), () => cameBefore(t.id));
      if (note === 'moved') moved.push(`${name} to ${cohort.name}`); else if (note === 'left') gone.push(`${name} (${cohort.name})`); else if (note) behind.push(name);
      stmts.push(store.updateStmt('trainees', t.id, { ...(note === 'left' ? {} : { external_portal_id: u.username, email: u.email || t.email }), ...data }));
    }
  }
  await store.setSetting('portal_batches', JSON.stringify(Object.fromEntries(approved.map((u) => [low(u.username), low(u.batch_id)]))));
  await store.batch(stmts);

  // Trainees TrainerPulse tracks whose Portal account is no longer approved: listed for a trainer to set their status.
  const live = new Set(approved.map((u) => low(u.username))), portalNames = new Set(users.map((u) => low(u.username)));
  const { trainees, cohorts } = await store.people(); // with whoever has just come in
  const inactive = trainees
    .filter((t) => ['In Training', 'Refresher'].includes(t.deployment_status) && portalNames.has(low(t.external_portal_id)) && !live.has(low(t.external_portal_id)))
    .map((t) => t.full_name);

  // 3. Attendance the trainers took in the Portal, for the batches TrainerPulse tracks.
  let attendance = 0, skipped = 0, looked = look || added > 0 || newBatches > 0, problem = '';
  if (env.COURSE_KV && looked) try {
    const tracked = cohorts.filter((c) => c.external_portal_id && c.status !== 'Completed');
    const nameIndex = new Map<string, Row>();
    for (const t of trainees) nameIndex.set(`${t.cohort_id}|${norm(t.full_name)}`, t);
    const findRow = (cohortId: number, id: string, rowName: string) => {
      const exact = nameIndex.get(`${cohortId}|${norm(rowName)}`) || trainees.find((t) => t.external_portal_id && low(t.external_portal_id) === low(id));
      if (exact) return exact;
      // "Ana Cruz" is "Ana Maria Cruz", when only one in the batch has these two names
      const alike = trainees.filter((t) => t.cohort_id === cohortId && ends(rowName) && ends(t.full_name) === ends(rowName));
      return alike.length === 1 ? alike[0] : undefined;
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
               notes = COALESCE(excluded.notes, attendance_records.notes), source = excluded.source
             WHERE attendance_records.source IN ('portal', 'auto')`, // also instead of an absence that was only assumed
          ).bind(t.id, date, status, r.status, time(r.timeIn), time(r.timeOut), r.note ? String(r.note).slice(0, 500) : null));
          attendance++;
        }
      });
    }
    for (let i = 0; i < writes.length; i += 80) await store.db.batch(writes.slice(i, i + 80));
  } catch (e: any) { looked = false; problem = ` The attendance taken in the Portal could not be read: ${String(e?.message || e).slice(0, 120)}`; }

  await store.setSetting('portal_last_sync', now);
  const message = `${approved.length} trainee(s) in training on the Portal · ${added} new · ${newBatches} new batch(es)` + (back.length ? ` · back for a refresher: ${back.join(', ')}` : '') + (moved.length ? ` · moved to another batch: ${moved.join(', ')}` : '') + (behind.length ? ` · still in their last batch on the Portal: ${behind.join(', ')}` : '')
    + (gone.length ? ` · left here, but in training on the Portal: ${gone.join(', ')}` : '') + (twice.length ? ` · with a second account on the Portal, which is left out: ${twice.join(', ')}` : '')
    + (looked ? ` · ${attendance} Portal attendance day(s)` : '') + problem + (skipped ? ` · ${skipped} row(s) with no matching trainee` : '') + (inactive.length ? ` · no longer approved on the Portal: ${inactive.join(', ')}` : '');
  return { trainees: approved.length, added, batches: newBatches, attendance, skipped, inactive, message, looked };
}

