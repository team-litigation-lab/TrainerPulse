/**
 * What needs attention, marked resolved or brought back; the rules are in src/lib/attention.ts. What can be settled is
 * settled: the red flag or the coaching log is Resolved, an escalated plan is Active again, At Risk goes back to On Track.
 * Each is kept with who did it, what they wrote and what was there before.
 */
import { fmtFull } from '../../src/lib/util.ts';
import { HttpError, todayIn, trainingZone, type Row, type Store } from '../db.ts';

/**
 * What a reason is about, whether it is still open (`news`: something came up that nobody has marked yet), and what resolving
 * it changes: the state first. `at`: when; `said`: who marked it, and on which day, for a flag without a note.
 */
const RULES: Record<string, { table: string; open: (r: Row, news: boolean) => boolean; set?: (r: Row, at: string, note: string, said: string) => Row }> = {
  flag: { table: 'trainee_flags', open: (r) => r.status !== 'Resolved', set: (r, at, note, said) => ({ status: 'Resolved', resolution_notes: [r.resolution_notes, note].filter(Boolean).join('\n') || said, resolved_at: at }) },
  followup: { table: 'coaching_logs', open: (r) => r.status !== 'Resolved', set: () => ({ status: 'Resolved' }) },
  calibration: { table: 'coaching_logs', open: (r) => !!r.needs_calibration, set: () => ({ needs_calibration: 0 }) },
  plan: { table: 'trainee_action_plans', open: (r, news) => r.status === 'Escalated' || (r.status === 'Active' && news), set: (r) => (r.status === 'Escalated' ? { status: 'Active' } : {}) },
  status: { table: 'trainees', open: (r) => r.overall_status === 'At Risk', set: () => ({ overall_status: 'On Track' }) },
  score: { table: 'trainees', open: (_, news) => news },
  absences: { table: 'trainees', open: (_, news) => news },
};

/** Gives back the rows that changed, by table. */
export async function markResolved(store: Store, b: Row, by: number | null): Promise<Record<string, Row[]>> {
  const kind = String(b.kind), rule = Object.hasOwn(RULES, kind) ? RULES[kind] : null, trainee = Number(b.trainee_id) || 0, own = rule?.table === 'trainees', ref = own ? 0 : Number(b.ref_id) || 0;
  const causes: string[] = Array.isArray(b.causes) ? b.causes.map(String) : [], note = String(b.note ?? '').trim().slice(0, 1000);
  if (!rule || causes.length > 500 || causes.some((c) => c.length > 60)) throw new HttpError(400, 'Open the list again and choose what is resolved.');
  const row = await store.get(rule.table, own ? trainee : ref);
  if (!row || (!own && row.trainee_id !== trainee)) throw new HttpError(404, 'This is not there any more.');
  const last = await store.db.prepare('SELECT causes FROM attention_resolved WHERE trainee_id = ? AND kind = ? AND ref_id = ?').bind(trainee, kind, ref).first<Row>(), known = JSON.parse(last?.causes || '[]');
  if (!rule.open(row, causes.some((c) => !known.includes(c)))) throw new HttpError(409, 'Somebody has resolved this already.');
  const at = new Date().toISOString(), who = by ? (await store.get('trainers', by))?.name : '';
  const now = rule.set?.(row, at, note, `Marked resolved${who ? ` by ${who}` : ''} on ${fmtFull(todayIn(trainingZone(await store.getSettings())))}`) || {};
  const was = Object.fromEntries(Object.keys(now).map((k) => [k, row[k] ?? null])), change = store.updateStmt(rule.table, row.id, now);
  const keep = store.db.prepare(`INSERT INTO attention_resolved (trainee_id, kind, ref_id, causes, note, undo, resolved_by, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(trainee_id, kind, ref_id) DO UPDATE SET causes = excluded.causes, note = excluded.note, undo = excluded.undo, resolved_by = excluded.resolved_by, resolved_at = excluded.resolved_at RETURNING *`)
    .bind(trainee, kind, ref, JSON.stringify(causes), note || null, change ? JSON.stringify({ was, now }) : null, by, at);
  const [kept, changed] = await store.db.batch<Row>(change ? [keep, change] : [keep]);
  return { attention_resolved: kept.results, ...(changed ? { [rule.table]: changed.results } : {}) };
}

/** Takes it back. What somebody has changed since then stays as it is. */
export async function bringBack(store: Store, id: number): Promise<void> {
  const kept = await store.get('attention_resolved', id);
  if (!kept) throw new HttpError(404, 'Somebody has brought this back already.');
  const { was = {}, now = {} }: { was?: Row; now?: Row } = JSON.parse(kept.undo || '{}'), at = kept.ref_id || kept.trainee_id, [state] = Object.keys(now), table = RULES[kept.kind]?.table;
  const row = state && table ? await store.get(table, at) : null, same = (k: string) => (row?.[k] ?? null) === (now[k] ?? null);
  await store.batch([
    row && same(state) ? store.updateStmt(table, at, Object.fromEntries(Object.entries(was).filter(([k]) => same(k)))) : null,
    store.db.prepare('DELETE FROM attention_resolved WHERE id = ?').bind(id),
  ]);
}
