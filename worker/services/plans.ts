/**
 * Plans from the Action Plan builder. The page makes the whole plan from what the trainer picked and sends it; here it is
 * looked at and saved in one go: its row, its steps and its document. The lists have only the days' dates, titles and
 * results; the document, with every drill in full, is asked for when somebody opens the plan.
 */
import { matt, type DB } from '../../src/lib/metrics.ts';
import { drillDays, planProblem, planRow, planSteps } from '../../src/lib/planShape.ts';
import { fmtDow } from '../../src/lib/util.ts';
import { HttpError, todayIn, trainingZone, type Row, type Store } from '../db.ts';

/** D1 keeps up to 2 MB in one field. The biggest plan there can be has less than half of this. */
const BIGGEST = 1_600_000;
const NEWEST = '(SELECT MAX(id) FROM trainee_action_plans)'; // in a batch nobody else writes in between

export async function assignPlan(store: Store, b: Row): Promise<Row> {
  const text = String(b.document || '');
  let d: any = null;
  if (text.length <= BIGGEST) try { d = JSON.parse(text); } catch { /* not a plan: said below */ }
  const problem = planProblem(d);
  if (problem) throw new HttpError(400, problem);
  const [who, trainers, log] = await store.db.batch<Row>([
    store.db.prepare('SELECT id FROM trainees WHERE id = ?').bind(Number(b.trainee_id) || 0),
    store.db.prepare('SELECT id, role, is_active FROM trainers ORDER BY id'),
    store.db.prepare('SELECT id FROM coaching_logs WHERE id = ?').bind(Number(b.source_coaching_log_id) || 0),
  ]);
  const owner = trainers.results.find((t) => t.id === Number(b.owner_trainer_id));
  if (!who.results.length) throw new HttpError(400, 'Choose the trainee first.');
  if (!owner) throw new HttpError(400, 'Choose the trainer first.');
  const steps = planSteps(d, owner.id, matt({ trainers: trainers.results.filter((t) => t.is_active) } as unknown as DB)?.id);
  const at = (k: string) => `json_extract(value, '$.${k}')`;
  const [plan, made] = await store.db.batch<Row>([
    store.insertStmt('trainee_action_plans', { ...planRow(d), trainee_id: who.results[0].id, owner_trainer_id: owner.id, source_coaching_log_id: log.results[0]?.id ?? null }),
    store.db.prepare(`INSERT INTO action_plan_milestones (action_plan_id, step_description, assigned_to, due_date, days)
      SELECT ${NEWEST}, ${['step_description', 'assigned_to', 'due_date', 'days'].map(at).join(', ')} FROM json_each(?) ORDER BY key RETURNING *`).bind(JSON.stringify(steps)),
    store.db.prepare(`INSERT INTO action_plan_documents (plan_id, content) VALUES (${NEWEST}, ?)`).bind(text),
  ]);
  return { plan: plan.results[0], milestones: made.results };
}

/** The whole plan, as it was assigned. */
export async function planDocument(store: Store, id: number): Promise<string> {
  const row = await store.db.prepare('SELECT content FROM action_plan_documents WHERE plan_id = ?').bind(id).first<Row>();
  if (!row) throw new HttpError(404, 'This plan has no daily drills: it was written by hand.');
  return row.content;
}

/**
 * A day's result, or none again. The plan's own steps follow it: "Days 1 to 7" is done when each of these days has a
 * result, a check on one day when that day was held. Taking a result back opens them again.
 */
export async function setDay(store: Store, id: number, b: Row): Promise<Row> {
  const n = Number(b.n), r = String(b.r ?? '?');
  if (!['', 'pass', 'redo', 'missed'].includes(r)) throw new HttpError(400, 'A day is Pass, Redo or Missed.');
  const day = drillDays(await store.get('trainee_action_plans', id))[n - 1];
  if (!day) throw new HttpError(404, 'This plan has no such day.');
  if (r && day.d > todayIn(trainingZone(await store.getSettings()))) throw new HttpError(400, `Day ${n} is on ${fmtDow(day.d)}. It can have a result from then on.`);
  const from = 'CAST(m.days AS INTEGER)', to = "CAST(substr(m.days, instr(m.days, '-') + 1) AS INTEGER)";
  const its = `m.action_plan_id = ? AND m.days LIKE '%-%' AND ? BETWEEN ${from} AND ${to}`;
  const step = (set: string, where: string) => `UPDATE action_plan_milestones SET ${set} WHERE id IN (SELECT m.id FROM action_plan_milestones m WHERE ${where})`;
  const [plan, , , steps] = await store.db.batch<Row>([
    store.db.prepare('UPDATE trainee_action_plans SET drill_days = json_set(drill_days, ?, ?) WHERE id = ? RETURNING *').bind(`$[${n - 1}].r`, r, id),
    store.db.prepare(step('is_completed = 1, completed_at = ?', `${its} AND NOT COALESCE(m.is_completed, 0) AND NOT EXISTS (
      SELECT 1 FROM trainee_action_plans p, json_each(p.drill_days) j WHERE p.id = m.action_plan_id AND j.key + 1 BETWEEN ${from} AND ${to}
        AND (json_extract(j.value, '$.r') = '' OR (json_extract(j.value, '$.r') = 'missed' AND ${from} = ${to})))`)).bind(new Date().toISOString(), id, n),
    store.db.prepare(step('is_completed = 0, completed_at = NULL', `${its} AND m.is_completed AND (? = '' OR (? = 'missed' AND ${from} = ${to}))`)).bind(id, n, r, r),
    store.db.prepare('SELECT * FROM action_plan_milestones WHERE action_plan_id = ? ORDER BY id').bind(id),
  ]);
  return { plan: plan.results[0], milestones: steps.results };
}
