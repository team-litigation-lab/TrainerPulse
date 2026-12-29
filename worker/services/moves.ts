/**
 * Leaving, coming back and moving to another batch, on the server (the rules are in src/lib/moves.ts). The history is written
 * here only, from what was saved before: one in a form left open is out of date.
 */
import { arrival } from '../../src/lib/dayMarks.ts';
import { batchOn, movesOf, TO_NEXT, TRANSFERRED, type Move } from '../../src/lib/moves.ts';
import { leftAs, leftAt, setRules, traineeStatus } from '../../src/lib/program.ts';
import { REFRESHER } from '../../src/lib/refreshers.ts';
import { addDays } from '../../src/lib/util.ts';
import type { Row, Store } from '../db.ts';
import { dropAssumed, readBack, withRefresher } from './refreshers.ts';

const text = (moves: Move[]) => (moves.length ? JSON.stringify(moves) : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What changes when someone moves from one batch to the next: in training there, and still in the last one's records, as
 * they left it. From today on, or from the new batch's first day when it had begun before anyone changed their batch.
 */
export function toNextBatch(t: Row, last: Row | undefined, next: Row | undefined, today: string, portal?: boolean): Row {
  const from = t.exit_date || addDays(today, -1);
  const back = [addDays(from, 1), [today, next?.start_date || today].sort()[0]].sort()[1];
  return {
    deployment_status: 'In Training', outcome: null, exit_type: null, exit_date: null, exit_stage: null,
    moves: text([...movesOf(t), { why: TO_NEXT, from, back, cohort: t.cohort_id, stage: t.exit_stage || leftAt(last, from), portal }]),
  };
}

/**
 * The batch the Portal has someone in, against the one they have here. It decides, unless it still has the one they were
 * moved on from here; `note` says that, or that they move on now, or that they had left here. `changed`: whether the Portal
 * had them in another batch before; when it did not, someone only had the wrong batch here, and has never been in it.
 * `came`: whether they were ever in training here.
 */
export async function fromPortal(t: Row, cohort: Row, cohorts: Row[], today: string, changed: boolean, came: () => Promise<boolean>): Promise<{ data: Row; note?: 'moved' | 'behind' | 'left' }> {
  const moves = movesOf(t), last = moves[moves.length - 1], left = last && last.cohort !== t.cohort_id ? last : undefined;
  if (t.cohort_id === cohort.id) return { data: left && !left.portal ? { moves: text([...moves.slice(0, -1), { ...left, portal: true }]) } : {} };
  if (left && left.cohort === cohort.id && !left.portal) return { data: {}, note: 'behind' };
  if (left && left.cohort === cohort.id && t.deployment_status === 'In Training') return { data: { cohort_id: cohort.id, moves: text(moves.slice(0, -1)) } }; // put back there: it was a mistake
  // Whoever left stays in the batch they left, with all that is saved about them there, until a trainer has them back.
  if (t.cohort_id && !['In Training', TRANSFERRED, REFRESHER].includes(t.deployment_status)) return { data: {}, note: 'left' };
  // Someone who was in training in the last batch, and was not only just matched by name, moves on to this one.
  const moved = t.cohort_id && (t.deployment_status === TRANSFERRED || (t.deployment_status === 'In Training' && changed && t.external_portal_id && await came()));
  return moved ? { data: { cohort_id: cohort.id, ...toNextBatch(t, cohorts.find((c) => c.id === t.cohort_id), cohort, today, true) }, note: 'moved' } : { data: { cohort_id: cohort.id } };
}

/** The mark of the day someone left on, set with it, goes when they did not leave that way after all: back to what their time stamp says, or to blank. */
async function unmark(store: Store, t: Row): Promise<void> {
  const r = await store.db.prepare("SELECT * FROM attendance_records WHERE trainee_id = ? AND date = ? AND source = 'manual' AND org_status = ?").bind(t.id, t.exit_date, t.exit_type || '').first<Row>();
  if (!r) return;
  if (!r.time_in) { await store.db.prepare('DELETE FROM attendance_records WHERE id = ?').bind(r.id).run(); return; }
  const [cohorts, settings] = await Promise.all([store.all('cohorts'), store.getSettings()]);
  setRules({ settings } as any);
  const st = arrival(settings, t, cohorts.find((c) => c.id === batchOn(t, r.date)), r.date, r.time_in);
  await store.db.prepare("UPDATE attendance_records SET status = ?, org_status = ?, source = 'discord' WHERE id = ?").bind(st, st, r.id).run();
}

/**
 * What is saved when a trainee is added or changed, however that is done. From the day someone leaves, no absence is
 * assumed; when they are back in training on a later day, the days in between go into their history. `back` is that day;
 * today when it is not given. Back by the day they left, it was a wrong click: nothing is kept of it. It also brings
 * forward the day someone in training came back. The log-ins of days they were not in training until then were not kept:
 * they are read once more. Another batch for someone who waits for it is their next one; for anyone else it only
 * corrects which batch they are in. The edit form has only the status and the deployment date, and sends what was changed
 * in it: the day someone left is then the one they were deployed on, or today, and what belonged to their status before
 * goes, unless it was changed in the form too.
 */
export async function withHistory(store: Store, before: Row | null, { moves: _sent, back, ...sent }: Row, today: string): Promise<Row> {
  const data = await withRefresher(store, before, sent, today);
  if (!before) return data;
  const was = before.deployment_status, to = data.deployment_status || was, batch = Number(data.cohort_id) || before.cohort_id, moves = movesOf(before);
  const planOf = async () => { const [cohorts, settings] = await Promise.all([store.all('cohorts'), store.getSettings()]); setRules({ settings } as any); return (id: number) => cohorts.find((c) => c.id === id); };
  if (batch !== before.cohort_id && was === TRANSFERRED) { const of = await planOf(); return { ...data, ...toNextBatch(before, of(before.cohort_id), of(batch), today) }; }
  if (batch !== before.cohort_id && moves[moves.length - 1]?.cohort === batch) data.moves = text(moves.slice(0, -1)); // back to the batch before
  if (to === REFRESHER) return data;
  const at = (k: string) => (k in data ? data[k] : before[k]) || null, same = (k: string) => at(k) === (before[k] || null);
  if (to !== 'In Training') {
    if (was !== to && same('exit_type') && same('exit_date')) {
      if (to === TRANSFERRED) Object.assign(data, { outcome: TO_NEXT, exit_type: TO_NEXT });
      else if (before.exit_type && leftAs(before.exit_type) !== to) Object.assign(data, { exit_type: null }, same('outcome') ? { outcome: null } : {});
      const on = (to === 'Deployed' && at('deployment_date')) || before.exit_date || today; // someone who had left before did so on that day
      if (was !== REFRESHER) Object.assign(data, { exit_date: on, exit_stage: leftAt((await planOf())(batch), on) });
    } else if (was === to && same('exit_date') && before.exit_date && before.exit_date === before.deployment_date && !same('deployment_date')) {
      data.exit_date = at('deployment_date') || before.exit_date; // the day they were deployed is put right
    }
    if (!data.exit_date) return data;
    if (before.exit_date && (data.exit_date !== before.exit_date || !same('exit_type'))) await unmark(store, before);
    // Gone for good before the day they were to be back in the same batch: they never were.
    const kept = moves.filter((m, i) => m.back <= data.exit_date || m.cohort !== (moves[i + 1]?.cohort ?? before.cohort_id));
    if (kept.length < moves.length) data.moves = text(kept);
    // Let go for not showing up: that day still counts.
    await dropAssumed(store, before.id, at('exit_type') === 'NCNS' ? addDays(data.exit_date, 1) : data.exit_date).run();
    return data;
  }
  const on = DATE.test(back || '') ? back : today;
  if (back || was !== to) await readBack(store, on, today);
  if (was === to) {
    const i = back ? moves.findIndex((m) => on >= m.from && on < m.back) : -1, m = moves[i];
    if (!m) return data;
    if (on > m.from) moves[i] = { ...m, back: on };
    else if (m.cohort === (moves[i + 1]?.cohort ?? before.cohort_id)) { moves.splice(i, 1); await unmark(store, { ...before, exit_date: m.from, exit_type: m.why }); }
    return { ...data, moves: text(moves) };
  }
  const from = before.exit_date || before.deployment_date, now: Row = { ...data, exit_type: null, exit_date: null, exit_stage: null };
  for (const k of ['outcome', 'deployment_date']) if (same(k)) now[k] = null;
  if (!from) return now;
  if (on > from) return { ...now, moves: text([...moves, { why: traineeStatus({ ...before, deployment_status: was === REFRESHER ? leftAs(before.exit_type) || 'Deployed' : was }), from, back: on, cohort: before.cohort_id, stage: before.exit_stage || '' }]) };
  await unmark(store, before);
  return now;
}
