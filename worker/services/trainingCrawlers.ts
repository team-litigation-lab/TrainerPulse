/**
 * Three crawlers that watch the parts of TrainerPulse that fill themselves in. They run with the attendance crawlers, once
 * an hour and right after a sync, so they see what it made of the Portal's records (`seen`; without it, those checks wait):
 *  1. Refreshers Crawler — a VA back for a training is followed from the day they opened its course on the Portal, not
 *     from a day that has not come yet, and nobody is counted absent by TrainerPulse itself.
 *  2. Calendar Crawler — every batch with people in training has training days, moved to where the Portal shows the batch;
 *     it is on the Trainer Calendar today, not in two trainings at once, and its plan is not over yet.
 *  3. Tracker Crawler — the Portal and its scores were read in the last hour; everyone shows on the Tracker, with scores
 *     from 0 to 5, one for each training that is over, no two names that the Portal's records can't tell apart, and nobody
 *     left waiting for their next batch.
 */
import type { DB } from '../../src/lib/metrics.ts';
import { TRANSFERRED } from '../../src/lib/moves.ts';
import { isWorkday, scheduleOf, setRules, stageOn, tracksOf } from '../../src/lib/program.ts';
import { isRefresher, onRefresher, ownTrainings, planOf } from '../../src/lib/refreshers.ts';
import { five, progressOf, scoreOf, stampsOf, TRAININGS } from '../../src/lib/scorecard.ts';
import { trainingDays } from '../../src/lib/trainingDays.ts';
import { addDays, fmtDate } from '../../src/lib/util.ts';
import { todayIn, trainingZone, type Env, type Row, type Store } from '../db.ts';
import { ends } from '../../src/lib/names.ts';
import type { Seen } from './courseScores.ts';
import { hasLshPortal } from './lshPortal.ts';
import { run, type CrawlResult, type Finding } from './profileCrawlers.ts';
import { nextTrack } from './tracks.ts';

/** Names in a sentence: the first few, and how many more. */
export const list = (xs: string[], n = 6) => `${xs.slice(0, n).join(', ')}${xs.length > n ? ` and ${xs.length - n} more` : ''}`;
/** One finding for all it concerns; none when that is nobody. */
export const say = (f: Finding[], level: Finding['level'], text: string, about: string[]) => { if (about.length) f.push({ level, text: `${text}: ${list(about)}` }); };
const inTraining = (db: DB, c: Row) => db.trainees.filter((t) => t.cohort_id === c.id && t.deployment_status === 'In Training');

export const refresherCrawler = (data: Promise<DB>, seen?: Seen) => run('Refreshers Crawler', async (f, tick) => {
  const db = await data, today = todayIn(trainingZone(db.settings));
  const ahead: string[] = [], late: string[] = [], missed: string[] = [], absent: string[] = [];
  for (const t of db.trainees.filter(isRefresher)) {
    const { since = '', taken } = planOf(t);
    for (const x of TRAININGS) {
      const on = taken[x.id], at = seen?.get(`${t.id}|${x.id}`), who = `${t.full_name}, ${x.name}`;
      tick(); if (on?.start && ((on.by === 'portal' && on.start > today) || (on.last || '') > today)) ahead.push(`${who} (${fmtDate([on.start, on.last || ''].sort().pop())})`);
      if (!at) continue;
      tick(); if (!on && [at.first, at.last].some((d) => d >= since && d <= today)) missed.push(who);
      tick(); if (on?.start && on.by === 'portal' && on.start <= today && at.first >= since && at.first < on.start) late.push(`${who} (opened ${fmtDate(at.first)}, followed from ${fmtDate(on.start)})`);
    }
    for (const a of db.attendance_records) if (a.trainee_id === t.id && onRefresher(t, a.date)) { tick(); if (a.source === 'auto') absent.push(`${t.full_name} on ${fmtDate(a.date)}`); }
  }
  say(f, 'fail', 'A refresher\'s training is on a day that has not come yet', ahead);
  say(f, 'fail', 'Opened on the Portal by a refresher, but not followed', missed);
  say(f, 'fail', 'A refresher\'s training starts later here than on the Portal', late);
  say(f, 'fail', 'A refresher was counted absent by TrainerPulse itself', absent);
});

export const calendarCrawler = (data: Promise<DB>, seen?: Seen) => run('Calendar Crawler', async (f, tick) => {
  const db = await data, today = todayIn(trainingZone(db.settings)), shown = new Set(trainingDays(db, today, today).map((d) => d.c.id)), stamps = stampsOf(db);
  const none: string[] = [], ahead: string[] = [], behind: string[] = [], gone: string[] = [], twice: string[] = [], over: string[] = [], closed: string[] = [], off: string[] = [];
  for (const c of db.cohorts) {
    const team = inTraining(db, c), left = `${c.name} (${team.length} in training)`;
    if (!team.length) continue;
    tick(); if (c.status === 'Completed') { closed.push(left); continue; }
    const days = scheduleOf(c).flatMap((s) => s.days).sort();
    tick(); if (!days.length) { none.push(left); continue; }
    for (const date of Object.values(tracksOf(c))) { tick(); if (date! > today) ahead.push(`${c.name} (${fmtDate(date)})`); }
    const move = seen && days[0] <= today && isWorkday(today) ? nextTrack(c, team, seen, today) : null;
    tick(); if (move) behind.push(`${c.name}, ${move.stage.name} since ${fmtDate(move.date)}`);
    tick(); if (stageOn(c, today) && !shown.has(c.id)) gone.push(c.name);
    const again = [...new Set(days.filter((d, i) => d === days[i - 1]))];
    tick(); if (again.length) twice.push(`${c.name} on ${list(again.map((d) => fmtDate(d)), 3)}`);
    tick(); if (days[days.length - 1] < today) over.push(`${left}, last day ${fmtDate(days[days.length - 1])}`);
    for (let d = [addDays(today, -14), days[0]].sort()[1]; d <= today; d = addDays(d, 1)) {
      const came = days.includes(d) ? 0 : team.filter((t) => stamps.get(t.id)?.has(d)).length;
      tick(); if (came * 2 > team.length) off.push(`${c.name} on ${fmtDate(d)} (${came} of ${team.length} came in)`);
    }
  }
  say(f, 'fail', 'No training days yet, so the Trainer Calendar is empty (set them in Attendance, Training Days)', none);
  say(f, 'fail', 'A training was moved to a day that has not come yet', ahead);
  say(f, 'fail', 'The calendar did not follow the Portal', behind);
  say(f, 'fail', 'Missing from the Trainer Calendar today', gone);
  say(f, 'warn', 'Two trainings on the same day (change one in Attendance, Training Days)', twice);
  say(f, 'warn', 'The training days are over, but trainees are still In Training', over);
  say(f, 'warn', 'The batch is Completed, but trainees are still In Training', closed);
  say(f, 'warn', 'Most of the batch came in on a day without training (if it was one, change Training Days or Holidays & Off Days)', off);
});

export const trackerCrawler = (data: Promise<DB>, env: Env) => run('Tracker Crawler', async (f, tick) => {
  const db = await data, today = todayIn(trainingZone(db.settings)), stamps = stampsOf(db), scores = db.course_scores as Row[];
  const old = (at: string) => !(Date.now() - Date.parse(at) < 60 * 60_000), when = (at: string) => (Date.parse(at) ? `last read ${Math.round((Date.now() - Date.parse(at)) / 60_000)} minutes ago` : 'never read');
  if (hasLshPortal(env)) {
    const read = db.settings.portal_last_sync || '', saved = scores.map((x) => String(x.updated_at || '')).sort().pop() || '';
    tick(); if (old(read)) f.push({ level: 'fail', text: `The Training Portal was ${when(read)} (it is read every 15 minutes).` });
    tick(); if (env.COURSE_KV && saved && old(saved)) f.push({ level: 'fail', text: `The scores on the Portal were ${when(saved)} (they are read every 15 minutes).` });
  }
  const lost: string[] = [], odd: string[] = [], missing: string[] = [], waiting: string[] = [], names = new Map<string, string[]>();
  for (const t of db.trainees) {
    const c = db.cohorts.find((x) => x.id === t.cohort_id), active = isRefresher(t) || t.deployment_status === 'In Training';
    tick(); if (!c) { lost.push(t.full_name); continue; }
    for (const x of scores) {
      const training = x.trainee_id === t.id && TRAININGS.find((y) => y.id === x.course);
      if (!training) continue;
      const off = [x.score, x.hand_score].find((v) => v !== null && v !== undefined && !(v >= 0 && v <= 100));
      tick(); if (off !== undefined) odd.push(`${t.full_name}, ${training.name} (${five(Number(off))} of 5)`);
      tick(); if (Number(x.done) > Number(x.total)) odd.push(`${t.full_name}, ${training.name} (${x.done} of ${x.total} done)`);
    }
    tick(); if (t.deployment_status === TRANSFERRED && String(t.exit_date || '') < today) waiting.push(`${t.full_name}, ${c.name}`);
    if (!active) continue;
    names.set(ends(t.full_name), [...(names.get(ends(t.full_name)) || []), t.full_name]);
    const stages = isRefresher(t) ? ownTrainings(t) : scheduleOf(c);
    const without = TRAININGS.filter((x) => { tick(); const at = progressOf(stages, stamps.get(t.id), x.id, today); return at?.over && at.stamped && !scoreOf(db, t.id, x.id); });
    if (without.length) missing.push(`${t.full_name} (${without.map((x) => x.short).join(', ')})`);
  }
  say(f, 'fail', 'Not on the Tracker, as their batch is missing (edit them and choose one)', lost);
  say(f, 'fail', 'A score that cannot be right', odd);
  say(f, 'warn', 'The training is over, but there is no score yet', missing);
  say(f, 'warn', 'Transferred to the next batch, but still in the old one on the Portal (change their batch there; TrainerPulse follows)', waiting);
  say(f, 'warn', 'The same first and last name twice, so their Portal scores can be mixed up', [...names.values()].filter((x) => { tick(); return x.length > 1; }).map((x) => x.join(' and ')));
});

export async function trainingCrawlers(store: Store, env: Env, seen?: Seen): Promise<CrawlResult[]> {
  // One reading for all three. The rules (days off, hours) are the same for every schedule worked out from it.
  const data = (async () => {
    const db = { ...(await store.tables(['trainees', 'cohorts', 'attendance_records', 'course_scores'])), settings: await store.getSettings() } as unknown as DB;
    setRules(db);
    return db;
  })();
  return [await refresherCrawler(data, seen), await calendarCrawler(data, seen), await trackerCrawler(data, env)];
}
