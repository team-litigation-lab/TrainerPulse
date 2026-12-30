/**
 * Five crawlers for the modules without one (settings key mod_crawl_results). Once an hour each works out what the pages
 * show, with the pages' own rules. A page says so only when something it is about is broken; Portal Sync & Settings lists
 * all of it.
 *  1. Tasks Crawler — Home, Dept. Tasks and Personal Workspaces: every open task and coming block on the calendar is
 *     somebody's who works here, a connected Google Calendar is still read, and every trainer has their photo.
 *  2. Coaching Crawler — Coaching Logs, action plans and Red Flags: what is still open has a trainer who follows it up,
 *     and is about someone who has not left. A plan from the builder opens with all its days, and they get their results.
 *  3. Survey Crawler — the trainees' survey opens and offers every batch in training; every survey that came in counts in
 *     the summary, and today's limit is far.
 *  4. Reports Crawler — every report and the yearly figures can be worked out, add up, and have what they need.
 *  5. Links Crawler — LSH Nexus and the links in Common Links open.
 */
import { activeTrainers, byId, currentStatus, eventsOn, LOG_STATUSES, missingStamps, PLAN_STATUSES, TASK_STATUSES, traineeName, trainerName, type DB } from '../../src/lib/metrics.ts';
import { spotlight } from '../../src/lib/attention.ts';
import { drillDays, openDays } from '../../src/lib/planShape.ts';
import { batchPeople, isRefresher, teamOf } from '../../src/lib/refreshers.ts';
import { REPORTS, type Section } from '../../src/lib/reports.ts';
import { payDays, rateOf } from '../../src/lib/salary.ts';
import { batchOf, everyPart, keyOf, SCALE, together } from '../../src/lib/survey.ts';
import { addDays, fmtDate, MONITORING } from '../../src/lib/util.ts';
import { METRICS, yearEndSections, yearStats } from '../../src/lib/yearEnd.ts';
import { ytdOf } from '../../src/lib/ytd.ts';
import { TABLES, todayIn, trainingZone, type Env, type Row, type Store } from '../db.ts';
import { run, turn, type CrawlResult } from './profileCrawlers.ts';
import { DAY_LIMIT, surveyForm, surveyResults } from './survey.ts';
import { cardOf, teamPhotos } from './trainerPhoto.ts';
import { say } from './trainingCrawlers.ts';

/** What a trainer keeps to themselves, and what has crawlers of its own. */
const NOT_READ = ['personal_goals', 'personal_reminders', 'trainer_coaching', 'portal_sync_logs', 'trainee_profiles', 'trainee_screenshots'];
type Data = { db: DB; calendars: Row[]; surveys: Row; documents: Row[]; today: string };

/** Everything they need, in one question to the database. */
async function read(store: Store): Promise<Data> {
  const names = TABLES.filter((t) => !NOT_READ.includes(t)), settings = await store.getSettings();
  const res = await store.db.batch<Row>([
    ...names.map((t) => store.db.prepare(`SELECT * FROM ${t} ORDER BY id`)),
    store.db.prepare('SELECT trainer_id, last_sync, last_error FROM trainer_calendars'),
    store.db.prepare('SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE id > 0 AND submitted_at > ?) AS today FROM survey_responses').bind(new Date(Date.now() - 24 * 3600_000).toISOString()),
    store.db.prepare("SELECT plan_id, json_array_length(content, '$.days') AS days FROM action_plan_documents"),
  ]);
  const db = { ...Object.fromEntries(names.map((t, i) => [t, res[i].results])), settings } as DB;
  return { db, calendars: res[names.length].results, surveys: res[names.length + 1].results[0], documents: res[names.length + 2].results, today: todayIn(trainingZone(settings)) };
}
const isDay = (x: unknown) => !Number.isNaN(Date.parse(String(x).slice(0, 10)));

export const tasksCrawler = (data: Promise<Data>) => run('Tasks Crawler', async (f, tick) => {
  const { db, calendars, today } = await data, here = new Set(activeTrainers(db).map((t) => t.id));
  const lost: string[] = [], nobody: string[] = [], unseen: string[] = [], unread: string[] = [];
  for (const t of db.tasks) {
    // What someone keeps to their own workspace is not named here, where everyone can read it.
    const what = t.personal ? `one that ${trainerName(db, t.assigned_by_id)} keeps to their own workspace` : t.title;
    tick(); if (!TASK_STATUSES.includes(t.status)) lost.push(`${what} (${t.status || 'no status'})`);
    if (t.status === 'Done') continue;
    tick(); if (t.due_date && !isDay(t.due_date)) lost.push(`${what} (due ${t.due_date})`);
    tick(); if (!here.has(t.assigned_to_id)) nobody.push(what);
  }
  for (const e of db.schedule_events) {
    if (String(e.end_datetime) < today || e.source === 'gcal') continue;
    tick(); if (!here.has(e.trainer_id) || !(e.end_datetime > e.start_datetime)) unseen.push(`${e.title} on ${fmtDate(e.start_datetime)}`);
  }
  for (const e of db.roadmap_entries) {
    if (String(e.end_date || e.start_date) < today || e.status === 'Cancelled') continue;
    tick(); if (e.facilitator_id && !here.has(e.facilitator_id)) unseen.push(`${e.headline} on ${fmtDate(e.start_date)}`);
  }
  for (const c of calendars) if (here.has(c.trainer_id)) { tick(); if (c.last_error || !(Date.now() - Date.parse(c.last_sync) < 2 * 3600_000)) unread.push(trainerName(db, c.trainer_id)); }
  // What Home and the workspaces work out by themselves: an error in it is one on the page.
  tick(); spotlight(db, 'all');
  tick(); missingStamps(db);
  for (const id of here) { tick(); eventsOn(db, today, id); currentStatus(db, id); }
  // The photos in the workspaces. A start page that does not open at all is the Links Crawler's to say.
  tick(); const team = await teamPhotos().catch(() => null);
  if (team) say(f, 'warn', 'No photo in "Meet the training team" on LSH Nexus, so their workspace shows initials', activeTrainers(db).filter((t) => { tick(); return !cardOf(team, t.name); }).map((t) => t.name));
  say(f, 'fail', 'A task whose status or due date cannot be right (edit it and choose one)', lost);
  say(f, 'warn', 'An open task of nobody who works here (give it to someone)', nobody);
  say(f, 'warn', 'Coming up, but on nobody\'s calendar: its trainer no longer works here, or it ends before it starts', unseen);
  say(f, 'warn', 'A Google Calendar that can\'t be read (its owner sees why on their workspace)', unread);
});

export const coachingCrawler = (data: Promise<Data>) => run('Coaching Crawler', async (f, tick) => {
  const { db, documents, today } = await data, here = new Set(activeTrainers(db).map((t) => t.id));
  const lost: string[] = [], nobody: string[] = [], left: string[] = [], torn: string[] = [], waiting: string[] = [];
  const look = (rows: Row[], statuses: string[], open: (status: string) => boolean, trainer: string, what: (r: Row) => string) => {
    for (const r of rows) {
      const it = `${what(r)}, ${traineeName(db, r.trainee_id)}`;
      tick(); if (!statuses.includes(r.status)) { lost.push(`${it} (${r.status || 'no status'})`); continue; }
      if (!open(r.status)) continue;
      tick(); if (!here.has(r[trainer])) nobody.push(it);
      tick(); if (byId(db.trainees, r.trainee_id)?.deployment_status === 'Dropped/Attrited') left.push(it);
    }
  };
  look(db.coaching_logs, LOG_STATUSES, (x) => x !== 'Resolved', 'trainer_id', (l) => `coaching log of ${fmtDate(l.date)}`);
  look(db.trainee_action_plans, PLAN_STATUSES, (x) => !['Draft', 'Completed'].includes(x), 'owner_trainer_id', (p) => `action plan "${p.title}"`);
  look(db.trainee_flags, LOG_STATUSES, (x) => x !== 'Resolved', 'owner_trainer_id', (x) => `red flag "${x.title}"`);
  for (const m of db.action_plan_milestones) {
    const plan = byId(db.trainee_action_plans, m.action_plan_id);
    if (m.is_completed || !['Active', 'Escalated'].includes(plan?.status)) continue;
    tick(); if (m.assigned_to !== 'trainee' && !here.has(Number(m.assigned_to))) nobody.push(`a step of the action plan "${plan!.title}", ${traineeName(db, plan!.trainee_id)}`);
  }
  for (const p of db.trainee_action_plans) {
    const days = drillDays(p), it = `${traineeName(db, p.trainee_id)}'s "${p.title}"`;
    if (!days.length) continue;
    tick(); if (documents.find((d) => d.plan_id === p.id)?.days !== days.length) torn.push(it);
    if (!['Active', 'Escalated'].includes(p.status)) continue;
    const open = openDays(p, addDays(today, -4)).length; // a weekend in between, and two training days to look at it
    tick(); if (open) waiting.push(`${it} (${open} day${open === 1 ? '' : 's'})`);
  }
  say(f, 'fail', 'With a status that none of the lists has (open it and choose one)', lost);
  say(f, 'fail', 'An action plan that does not open with all its days (build it again)', torn);
  say(f, 'warn', 'An action plan with days that have no result yet (open it and mark them)', waiting);
  say(f, 'warn', 'Still open, but its trainer no longer works here (choose another one)', nobody);
  say(f, 'warn', 'Still open for someone who has left (resolve or complete it)', left);
});

export const surveyCrawler = (store: Store, env: Env, data: Promise<Data>) => run('Survey Crawler', async (f, tick) => {
  const { db, surveys } = await data;
  const page = await (await env.ASSETS.fetch(new Request('https://app.local/survey'))).text();
  tick(); if (!page.includes('/assets/survey-')) f.push({ level: 'fail', text: "The trainees' survey page does not open." });
  const form = await surveyForm(store);
  tick(); if (!form.trainers.length) f.push({ level: 'fail', text: 'The survey offers no trainers.' });
  // The form lists the newest batches: one with people in training has to be among them.
  const missing = db.cohorts.filter((c) => { tick(); return db.trainees.some((t) => t.cohort_id === c.id && (isRefresher(t) || t.deployment_status === 'In Training')) && !form.batches.some((b) => b.id === c.id); });
  say(f, 'fail', 'A batch that trainees can\'t choose in the survey', missing.map((c) => c.name));
  const { batches } = await surveyResults(store, null), all = together(batches), asked = new Set(everyPart(db.trainers as any).flatMap((p) => p.questions.map((q) => keyOf(p, q))));
  tick(); if (all.answers !== surveys.n) f.push({ level: 'fail', text: `Survey Summary counts ${all.answers} of the ${surveys.n} surveys.` });
  const odd = batches.flatMap((b) => Object.entries(b.counts).filter(([key, n]) => { tick(); return Object.keys(n).length !== (key === 'f.recommend' ? 2 : SCALE.length) || n.some((x) => !Number.isInteger(x)); }));
  say(f, 'fail', 'An answer that is not on the scale', odd.map(([key]) => key));
  say(f, 'warn', 'Answers to a question the survey does not have any more', Object.keys(all.counts).filter((key) => { tick(); return !asked.has(key); }));
  // A batch typed by hand counts under its code; without one it stands apart, without a name.
  const unknown = batches.filter((b) => { tick(); return !batchOf(b); }).reduce((n, b) => n + b.answers - b.form, 0);
  if (unknown) f.push({ level: 'warn', text: `${unknown} survey${unknown === 1 ? '' : 's'} with a batch TrainerPulse does not know (see Names and Comments in Survey Summary).` });
  tick(); if (surveys.today >= DAY_LIMIT * 0.75) f.push({ level: surveys.today >= DAY_LIMIT ? 'fail' : 'warn', text: `${surveys.today} surveys came in within a day; from ${DAY_LIMIT} on, no more are taken until the next day.` });
});

export const reportsCrawler = (data: Promise<Data>) => run('Reports Crawler', async (f, tick) => {
  const { db, today } = await data, year = Number(today.slice(0, 4)), odd: string[] = [];
  const isOdd = (x: unknown) => x === undefined || (typeof x === 'number' && !Number.isFinite(x));
  const make = (name: string, fn: () => void) => { tick(); try { fn(); } catch (e: any) { f.push({ level: 'fail', text: `${name} can't be worked out: ${String(e?.message || e).slice(0, 150)}` }); } };
  const look = (sections: Section[]) => { for (const s of sections) for (const row of s.rows) { tick(); if (row.length !== s.columns.length || row.some(isOdd)) { odd.push(s.name); break; } } };
  for (const r of REPORTS) make(`The report ${r.name}`, () => look(r.build({ db, from: addDays(today, -31), to: today, cohortId: 'all' })));
  for (const y of [year, year - 1]) make(`The Year-End Report ${y}`, () => look(yearEndSections(db, y, (id) => trainerName(db, id))));
  make('YTD Analytics', () => {
    const d = ytdOf(db, 'all', { from: `${year}-01-01`, to: today });
    for (const [name, rows] of [['YTD Cohorts', d.cohortRows], ['YTD Trainer Utilization', d.trainerRows], ['YTD Programs', d.programRows]] as [string, Row[]][]) for (const row of rows) { tick(); if (Object.values(row).some(isOdd)) { odd.push(name); break; } }
    tick(); if (d.kpis.retention < 0 || d.kpis.retention > 100 || d.deployed.length + d.dropped.length > d.trainees.length) odd.push('YTD key figures');
  });
  say(f, 'fail', 'A figure that cannot be right', odd);
  const off = { entered: [] as string[], records: [] as string[] };
  for (const y of [year - 1, year]) yearStats(db, y).quarters.forEach((q, i) => {
    if (q.source === 'none') return;
    const parts = METRICS.slice(1).reduce((n, m) => n + q[m.key], 0);
    tick(); if (parts !== q.endorsed) off[q.source].push(`Q${i + 1} ${y} (${q.endorsed} endorsed to training, ${parts} outcomes)`);
  });
  say(f, 'fail', 'Trainees whose outcome is on none of the Year-End Report\'s lines', off.records);
  say(f, 'warn', 'Figures entered in the Year-End Report that don\'t add up', off.entered);
  say(f, 'warn', 'In no year\'s report, as the batch has no start date', db.cohorts.filter((c) => { tick(); return !c.start_date && teamOf(db, c).length; }).map((c) => c.name));
  say(f, 'warn', 'Deployed more than 90 days ago, and "Retained 90 days?" is still open (edit the trainee)', batchPeople(db).filter((t) => { tick(); return !t.past && !isRefresher(byId(db.trainees, t.id)) && t.deployment_status === 'Deployed' && t.deployment_date && t.retained_90_days === null && addDays(t.deployment_date, 90) < today; }).map((t) => t.full_name));
  tick(); if (!rateOf(db)) f.push({ level: 'warn', text: 'No training rate is set yet, so every salary is 0 (Salary To Date on Attendance; it takes the Lead PIN).' });
  say(f, 'warn', 'A day with more than 16 paid hours', payDays(db, addDays(today, -31), today).filter((d) => { tick(); return d.hours > 16; }).map((d) => `${d.trainee.full_name} on ${fmtDate(d.date)}`));
});

/** The answer an address gives, without going where it leads on to: one call to the outside each. 0 when there is none. */
const answer = async (url: string) => {
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (r.status < 400) { await r.body?.cancel(); return r.status; }
    // Cloudflare lets no Worker ask another one of the same account, such as a course's: that says nothing about the link.
    return /error code: 1042/.test((await r.text()).slice(0, 300)) ? 200 : r.status;
  } catch { return 0; }
};
const LINKS = 5; // an hour, taking turns; and as many of those that did not open

/** What did not open is looked at again every time, until it does (settings key dead_links: address → its answer, and how often). */
export const linksCrawler = (store: Store, data: Promise<Data>) => run('Links Crawler', async (f, tick) => {
  const { db } = await data, nexus = await answer(MONITORING);
  tick(); if (!nexus || nexus >= 500) f.push({ level: 'warn', text: `LSH Nexus did not open (${nexus || 'no answer'}); Open in Portal leads there.` });
  const isAddress = (r: Row) => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(r.url || '');
  say(f, 'fail', 'No web address', db.resources.filter((r) => { tick(); return !isAddress(r); }).map((r) => r.title));
  let before: Record<string, [number, number]> = {}; try { before = JSON.parse(db.settings.dead_links || '{}'); } catch { /* none kept */ }
  const links = db.resources.filter(isAddress), bad = links.filter((r) => r.url in before), dead = Object.fromEntries(bad.map((r) => [r.url, before[r.url]]));
  await Promise.all([...turn(bad, LINKS), ...turn(links.filter((r) => !(r.url in before)), LINKS)].map(async (r) => {
    const got = await answer(r.url); tick();
    // Signed out, a private file or a site that turns robots away answers with a "no" too: only these say that nothing is there.
    if (!got || got === 404 || got === 410 || got >= 500) dead[r.url] = [got, (before[r.url]?.[1] || 0) + 1]; else delete dead[r.url];
  }));
  await store.setSetting('dead_links', JSON.stringify(dead));
  // A site may be down for a moment: that is said only when it still is the next time.
  say(f, 'fail', 'A link that does not open', links.filter((r) => r.url in dead && ([404, 410].includes(dead[r.url][0]) || dead[r.url][1] > 1)).map((r) => `${r.title} (${dead[r.url][0] || 'no answer'})`));
});

export async function runModuleCrawlers(store: Store, env: Env): Promise<CrawlResult[]> {
  const data = read(store);
  const results = [await tasksCrawler(data), await coachingCrawler(data), await surveyCrawler(store, env, data), await reportsCrawler(data), await linksCrawler(store, data)];
  await store.setSetting('mod_crawl_results', JSON.stringify(results));
  return results;
}
