/**
 * Refreshers on the server (the rules are in src/lib/refreshers.ts): who comes in from the Portal as one, what a changed
 * status means for them, and which training they take, from what they do on the Portal or from what a trainer sets.
 */
import { scheduleOf, setRules } from '../../src/lib/program.ts';
import { isRefresher, ownTrainings, planOf, planText, REFRESHER, type Taken } from '../../src/lib/refreshers.ts';
import { TRAININGS } from '../../src/lib/scorecard.ts';
import { addDays } from '../../src/lib/util.ts';
import { HttpError, lit, type Row, type Store } from '../db.ts';
import type { Seen } from './courseScores.ts';

/** The last training day of a batch; blank when it has no days. */
const routeEnd = (c?: Row) => scheduleOf(c && { ...c, tracks: null }).map((s) => s.end).sort().pop() || '';
/** Whoever comes in for a batch whose training is over is a VA back for a refresher. */
export function comesBack(c: Row | undefined, today: string): boolean {
  const end = routeEnd(c);
  return !!c && (c.status === 'Completed' || (!!end && end < today));
}
/** Someone in such a batch who was never in its training here: no time stamp from before it was over. `first`: their first one. */
const onlyBack = (c: Row | undefined, first: string | undefined, today: string) => comesBack(c, today) && (!first || (!!routeEnd(c) && first > routeEnd(c)));
/** Someone TrainerPulse never had in training: what they did on the Portal in the last two weeks is already the refresher. */
export const newRefresher = (today: string) => ({ deployment_status: REFRESHER, refresher: planText({ since: addDays(today, -14), taken: {} }) });
export const dropAssumed = (store: Store, id: number, since: string) => store.db.prepare("DELETE FROM attendance_records WHERE trainee_id = ? AND source = 'auto' AND date >= ?").bind(id, since);
/** For them, the log-ins the sheet gave are of their client work. Those of a training are read again once it is followed; what a trainer marked stays. */
const dropRead = (store: Store, id: number) => store.db.prepare("DELETE FROM attendance_records WHERE trainee_id = ? AND source IN ('auto', 'discord')").bind(id);

/** Upgrading: those who came in from an old batch as In Training, and never logged in for its training, are on a refresher; nothing was theirs to track. */
export async function markRefreshers(store: Store, today: string): Promise<void> {
  const [{ trainees, cohorts }, settings] = await Promise.all([store.people(), store.getSettings()]);
  setRules({ settings } as any);
  const first = new Map((await store.db.prepare('SELECT trainee_id, MIN(date) AS first FROM attendance_records WHERE time_in IS NOT NULL GROUP BY trainee_id').all<Row>()).results.map((r) => [r.trainee_id, String(r.first)]));
  const stmts: D1PreparedStatement[] = [];
  for (const t of trainees) {
    if (t.deployment_status !== 'In Training' || !onlyBack(cohorts.find((c) => c.id === t.cohort_id), first.get(t.id), today)) continue;
    stmts.push(store.updateStmt('trainees', t.id, newRefresher(today))!, dropRead(store, t.id));
  }
  if (stmts.length) await store.batch(stmts);
}

/** Upgrading from 18: it counted the Portal's days in another time zone, so an afternoon in a course was the next day's. The next sync puts them right. */
export async function checkDays(store: Store): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  for (const t of (await store.all('trainees')).filter((x) => x.refresher)) {
    const plan = planOf(t);
    for (const x of Object.values(plan.taken)) if (x.last) x.check = true;
    stmts.push(store.updateStmt('trainees', t.id, { refresher: planText(plan) })!);
  }
  if (stmts.length) await store.batch(stmts);
}

/**
 * What is saved when a trainee is added or changed, however that is done. A refresher starts with nothing followed, and
 * absences that were only assumed since their last log-in go. How their first training ended stays when the refresher
 * ends; `until` is the day it did. What they take is never in a form, so one left open does not put an older plan back.
 */
export async function withRefresher(store: Store, before: Row | null, { refresher: _sent, ...data }: Row, today: string): Promise<Row> {
  const to = data.deployment_status;
  if (!to || to === before?.deployment_status) return data;
  if (to === REFRESHER) {
    if (!before) return { ...data, ...newRefresher(today) };
    // It ended by a wrong click, or they are back within two weeks: it goes on as it was.
    const was = planOf(before);
    if (was.until && was.until >= addDays(today, -14)) return { ...data, refresher: planText({ ...was, until: undefined }) };
    const [cohorts, settings, stamps] = await Promise.all([store.all('cohorts'), store.getSettings(),
      store.db.prepare('SELECT MIN(date) AS first, MAX(date) AS last FROM attendance_records WHERE trainee_id = ? AND time_in IS NOT NULL').bind(before.id).first<Row>()]);
    setRules({ settings } as any);
    if (onlyBack(cohorts.find((c) => c.id === (data.cohort_id || before.cohort_id)), stamps?.first, today)) { await dropRead(store, before.id).run(); return { ...data, ...newRefresher(today) }; }
    const last = stamps?.last;
    const since = [today, [addDays(today, -14), last ? addDays(last, 1) : ''].sort()[1]].sort()[0];
    await dropAssumed(store, before.id, since).run();
    return { ...data, refresher: planText({ since, taken: {} }) };
  }
  if (to === 'In Training') return { ...data, refresher: null };
  if (!isRefresher(before)) return data;
  const plan = planOf(before), { exit_date, exit_stage: _at, ...rest } = data;
  return { ...rest, refresher: planText({ ...plan, until: exit_date && exit_date >= (plan.since || '') ? exit_date : today }) };
}

/**
 * Each read of the Discord sheet goes back a week. When a day before that has to be read (again), the next one goes back
 * to the first day of all. `anew`: the times it finds take the place of the saved ones, which are of another time zone.
 */
export async function readBack(store: Store, day: string | undefined, today: string, anew = false): Promise<void> {
  const done = (await store.getSettings()).history_done;
  if (anew ? done : done === '1' && day && day < addDays(today, -6)) await store.setSetting('history_done', anew ? 'anew' : 'again');
}

const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A trainer sets which trainings a refresher takes, and when: { eapa: { start, days, from, to } }. A blank start: not followed, even when they open its course. */
export async function setTrainings(store: Store, id: number, sent: Row, today: string): Promise<Row> {
  const t = await store.get('trainees', id);
  if (!isRefresher(t)) throw new HttpError(400, 'Only a refresher has training days of their own.');
  const plan = planOf(t), finished = new Set((await store.db.prepare('SELECT course FROM course_scores WHERE trainee_id = ? AND total > 0 AND done >= total').bind(id).all<Row>()).results.map((r) => r.course));
  for (const x of TRAININGS) {
    const was = plan.taken[x.id], { start = '', days, from, to } = (sent?.[x.id] || {}) as Row;
    if (!start) { if (was) plan.taken[x.id] = { start: '', by: 'hand' }; continue; }
    if (!DATE.test(start) || [from, to].some((v) => v && !TIME.test(v)) || (days && !(Number(days) >= 1 && Number(days) <= 60))) throw new HttpError(400, `Check the dates and hours of ${x.name}.`);
    if (from && to && to <= from) throw new HttpError(400, `${x.name}: the end must be after the start.`);
    // Another first day keeps what the Portal showed since; for a course they had finished before it, that says nothing.
    const { last, done, again, check } = (was?.start && !(was.last && was.last < start) ? was : { again: finished.has(x.id) || undefined }) as Taken;
    plan.taken[x.id] = { start, by: was?.start === start ? was.by : 'hand', days: Number(days) || undefined, from: from || undefined, to: to || undefined, last, done, again, check };
  }
  const starts = Object.values(plan.taken).map((x) => x.start).filter(Boolean).sort();
  if (starts[0] && starts[0] < (plan.since || today)) plan.since = starts[0];
  await readBack(store, starts[0], today);
  return await store.update('trainees', id, { refresher: planText(plan) });
}

/** How the note of a day marked for work on the Portal begins. */
export const PORTAL_WORK = 'Worked in the';
/**
 * After each Portal sync: a refresher who opened a course since they came back takes that training from that day, and a day
 * they work in it is a day they came in, unless something else is known about it. What a trainer set stays. Returns what
 * started and ended, for the sync log.
 */
export async function followRefreshers(store: Store, seen: Seen, today: string): Promise<string[]> {
  const notes: string[] = [], began: string[] = [], present: string[] = [], stmts: D1PreparedStatement[] = [];
  for (const t of (await store.people()).trainees.filter(isRefresher)) {
    const plan = planOf(t), before = planText(plan), worked = new Map<string, string[]>(), checked = new Set<string>();
    plan.since ||= today;
    for (const x of TRAININGS) {
      const at = seen.get(`${t.id}|${x.id}`), on = plan.taken[x.id];
      if (!at) continue;
      if (!on) {
        const start = [at.first, at.last].find((d) => d >= plan.since! && d <= today);
        if (!start) continue;
        plan.taken[x.id] = { start, by: 'portal', last: at.last, ...(at.done && at.first < plan.since ? { again: true } : {}) };
        worked.set(x.id, [start, at.last]);
        began.push(start);
        notes.push(`${t.full_name} started ${x.name} on ${start} (refresher).`);
      } else if (on.start && on.check) {
        const was = on.start;
        if (on.by === 'portal') on.start = at.first >= plan.since ? at.first : [was, at.last].sort()[0];
        on.last = at.last >= on.start ? at.last : undefined;
        on.check = undefined;
        checked.add(x.id);
        worked.set(x.id, on.by === 'portal' ? [on.start, at.last] : [at.last]);
        if (on.start !== was) { began.push(on.start); notes.push(`${t.full_name} started ${x.name} on ${on.start}, not on ${was} (refresher).`); }
      } else if (on.start && at.last >= on.start) { on.last = at.last; worked.set(x.id, [at.last]); }
      const now = plan.taken[x.id];
      if (at.done && now.last && !now.done && !now.again) { now.done = true; notes.push(`${t.full_name} finished ${x.name} on ${now.last} (refresher).`); }
    }
    const after = planText(plan);
    if (after === before) { for (const [k, ds] of worked) worked.set(k, ds.filter((d) => d === today)); }
    else stmts.push(store.updateStmt('trainees', t.id, { refresher: after })!);
    for (const x of ownTrainings({ ...t, refresher: after })) {
      const note = `${PORTAL_WORK} ${x.name} course on the Portal`;
      // Days marked that were none: after the last one they worked, or none of the training.
      if (checked.has(x.course)) stmts.push(store.db.prepare(`DELETE FROM attendance_records WHERE trainee_id = ? AND source = 'portal' AND notes = ? AND (date > ? OR date NOT IN (${x.days.map(lit).join(',')}))`).bind(t.id, note, plan.taken[x.course].last || ''));
      for (const d of new Set(worked.get(x.course))) if (x.days.includes(d)) present.push(`(${[t.id, d, 'Present', 'Present', 'portal', note].map(lit).join(',')})`);
    }
  }
  if (present.length) stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, org_status, source, notes) VALUES ${present.join(',')} ON CONFLICT(trainee_id, date) DO NOTHING`));
  if (stmts.length) await store.batch(stmts);
  await readBack(store, began.sort()[0], today);
  return notes;
}
