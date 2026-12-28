/**
 * Three crawlers that watch the Attendance module (settings key att_crawl_results, with those of trainingCrawlers.ts). They
 * run every hour in the background; a page shows a line only when something it is about fails, and Portal Sync & Settings
 * lists them all.
 *  1. Discord Sheet Crawler — the Discord sheet opens, its log tab is there, the pull ran in the last hour without an
 *     error, and on a training day past the no-stamp cutoff someone has stamped in.
 *  2. Records Crawler — for the last 14 days: every trainee in training has a record on each training day the sheet
 *     has stamps for (else the automatic NCNS missed them); no automatic NCNS on a day off; a log-out for every past
 *     log-in; Time Out after Time In; nothing on a day that has not come yet;
 *     Present/Late matches the shift start; times fall in working hours (a time zone slip shows up here).
 *  3. App Crawler — the app serves the Attendance Sheet with its Export to Sheets, Attendance Report, Check the Sheet,
 *     Expected Hours, overtime approval, statuses and color key, and the Refreshers, Trainer Calendar and Tracker.
 */
import type { Env, Row, Store } from '../db.ts';
import type { Seen } from './courseScores.ts';
import { openSheet } from './googleSheet.ts';
import { run, type CrawlResult } from './profileCrawlers.ts';
import { PORTAL_WORK } from './refreshers.ts';
import { list, trainingCrawlers } from './trainingCrawlers.ts';
import { expectedOnSheet, nowIn } from '../discord.ts';
import { arrival } from '../../src/lib/dayMarks.ts';
import { batchOn } from '../../src/lib/moves.ts';
import { setRules, stageOn } from '../../src/lib/program.ts';
import { trainingOn } from '../../src/lib/refreshers.ts';
import { fmtDate } from '../../src/lib/util.ts';

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mins = (hm: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

export function discordCrawler(store: Store) {
  return run('Discord Sheet Crawler', async (f, tick) => {
    const settings = await store.getSettings();
    tick(); if (settings.discord_error) f.push({ level: 'fail', text: `Last Discord pull failed: ${settings.discord_error}` });
    tick(); if (settings.discord_log_error) f.push({ level: 'fail', text: `Log-outs could not be read from the log tab: ${settings.discord_log_error}` });
    const last = Date.parse(settings.discord_last_sync || '');
    tick(); if (!last) f.push({ level: 'fail', text: 'The Discord sheet has never been read.' });
    else if (Date.now() - last > 60 * 60_000) f.push({ level: 'fail', text: `The Discord sheet was last read ${Math.round((Date.now() - last) / 60_000)} minutes ago (it's read every 15 minutes).` });
    const { tabs, read, logGid } = await openSheet(settings);
    tick(); if (!tabs.length) { f.push({ level: 'fail', text: 'The Discord sheet has no tabs TrainerPulse can see.' }); return; }
    const log = tabs.find((t) => t.gid === logGid);
    tick(); if (!log) f.push({ level: 'fail', text: `The log tab (gid ${logGid}) is missing from the Discord sheet; history and stamps can't be read.` });
    else {
      tick();
      try {
        const g = await read(log);
        const head = (g.disp[0] || []).map((x: any) => String(x ?? '').toLowerCase());
        for (const need of ['username', 'status', 'timestamp']) { tick(); if (!head.some((h) => h.includes(need))) f.push({ level: 'fail', text: `The log tab has no "${need}" column (headings: ${head.filter(Boolean).join(', ')}).` }); }
        tick(); if (!head.some((h) => /date/.test(h))) f.push({ level: 'warn', text: 'The log tab has no date column; old days can only be dated from the timestamp.' });
      } catch (e: any) { f.push({ level: 'fail', text: `The log tab can't be read: ${String(e?.message || e).slice(0, 150)}` }); }
    }
    // today: past the cutoff on a training day, someone in training should have stamped
    const tz = settings.attendance_tz || 'America/New_York';
    const now = nowIn(tz);
    const cutoff = /^\d{2}:\d{2}$/.test(settings.no_stamp_after || '') ? settings.no_stamp_after : '10:00';
    setRules({ settings } as any);
    const { cohorts } = await store.people();
    const training = cohorts.filter((c) => c.start_date && c.start_date <= now.date && (!c.end_date || c.end_date >= now.date) && stageOn(c, now.date));
    tick();
    if (training.length && now.hm >= cutoff) {
      const r = await store.db.prepare(`SELECT COUNT(*) AS n FROM attendance_records a JOIN trainees t ON t.id = a.trainee_id WHERE a.date = ? AND a.source = 'discord' AND a.time_in IS NOT NULL AND t.deployment_status = 'In Training'`).bind(now.date).first<Row>();
      if (!Number(r?.n)) f.push({ level: 'warn', text: `Today is a training day for ${training.map((c) => c.name).join(', ')}, it's past ${cutoff}, and no trainee has a Discord stamp yet. Check the sheet is updating.` });
    }
  });
}

export function recordsCrawler(store: Store) {
  return run('Records Crawler', async (f, tick) => {
    const settings = await store.getSettings();
    const tz = settings.attendance_tz || 'America/New_York';
    const now = nowIn(tz);
    const cutoff = /^\d{2}:\d{2}$/.test(settings.no_stamp_after || '') ? settings.no_stamp_after : '10:00';
    setRules({ settings } as any);
    const from = [addDays(now.date, -14), settings.discord_since || ''].sort().pop()!;
    const { trainees, cohorts } = await store.people();
    const cohortOf = new Map(cohorts.map((c) => [c.id, c]));
    const recs = (await store.db.prepare('SELECT * FROM attendance_records WHERE date >= ?').bind(from).all<Row>()).results;
    const byKey = new Map(recs.map((r) => [`${r.trainee_id}|${r.date}`, r]));
    const fed = new Set(recs.filter((r) => r.source === 'discord' && r.time_in).map((r) => String(r.date)));
    const name = (id: number) => String(trainees.find((t) => t.id === id)?.full_name || `#${id}`);
    const expected = await expectedOnSheet(store, trainees, cohorts, now.date);
    const missing: string[] = [], quiet = new Set<string>();
    for (const t of trainees.filter((x) => x.deployment_status === 'In Training')) {
      for (let d = from; d <= now.date; d = addDays(d, 1)) {
        if (!expected(t, d) || (d === now.date && now.hm < cutoff)) continue;
        tick();
        if (!fed.has(d)) { quiet.add(d); continue; }
        if (!byKey.has(`${t.id}|${d}`)) missing.push(`${t.full_name} on ${fmtDate(d)}`);
      }
    }
    if (missing.length) f.push({ level: 'fail', text: `No record on a training day (the automatic NCNS missed it): ${list(missing)}` });
    if (quiet.size) f.push({ level: 'warn', text: `Training day(s) with no Discord stamps from anyone, so nobody was marked: ${list([...quiet].sort().map((d) => fmtDate(d)))}` });
    const offAuto: string[] = [], backwards: string[] = [], wrongStatus: string[] = [], oddHours: string[] = [], noTimes: string[] = [], noOut: string[] = [];
    for (const r of recs) {
      const t = trainees.find((x) => x.id === r.trainee_id);
      const c = cohortOf.get(batchOn(t, r.date)), at = trainingOn(t, c, r.date);
      tick(); if (r.source === 'auto' && !stageOn(c, r.date)) offAuto.push(`${name(r.trainee_id)} on ${fmtDate(r.date)}`);
      tick(); if (r.time_in && r.time_out && mins(r.time_out) < mins(r.time_in)) backwards.push(`${name(r.trainee_id)} on ${fmtDate(r.date)}`);
      // A time zone slip moves the whole day; a late log-out after a normal log-in is overtime, which the Lead decides on.
      const first = r.time_in || r.time_out;
      tick(); if (first && (mins(first) < 300 || mins(first) > 23 * 60)) oddHours.push(`${name(r.trainee_id)} on ${fmtDate(r.date)} at ${String(first).slice(0, 5)}`);
      tick(); if (r.time_in && !r.time_out && r.date < now.date && ['In Training', 'Refresher'].includes(t?.deployment_status) && at) noOut.push(`${name(r.trainee_id)} on ${fmtDate(r.date)}`);
      if (r.source === 'discord' && (r.status === 'Present' || r.status === 'Late')) {
        tick(); if (!r.time_in) { noTimes.push(`${name(r.trainee_id)} on ${fmtDate(r.date)}`); continue; }
        const should = t ? arrival(settings, t, c, r.date, r.time_in) : '';
        tick(); if (should && should !== r.status) wrongStatus.push(`${name(r.trainee_id)} on ${fmtDate(r.date)} (${r.status}, in at ${String(r.time_in).slice(0, 5)}${at?.stage.from ? `, shift ${at.stage.from}` : ''})`);
      }
    }
    // A day that has not come yet: marked by a trainer it is a click to undo; TrainerPulse itself never should.
    const ahead = (own: boolean) => recs.filter((r) => r.date > now.date && own === (['auto', 'discord'].includes(r.source) || String(r.notes || '').startsWith(PORTAL_WORK))).map((r) => `${name(r.trainee_id)} on ${fmtDate(r.date)} (${r.org_status || r.status})`);
    tick(); if (ahead(true).length) f.push({ level: 'fail', text: `TrainerPulse marked a day that has not come yet: ${list(ahead(true))}` });
    tick(); if (ahead(false).length) f.push({ level: 'warn', text: `Marked ahead of time (probably an accidental click; open the day and click Clear): ${list(ahead(false))}` });
    if (offAuto.length) f.push({ level: 'fail', text: `Automatic NCNS on a day off: ${list(offAuto)}` });
    if (noOut.length) f.push({ level: 'warn', text: `Logged in but no log-out: ${list(noOut)}` });
    if (backwards.length) f.push({ level: 'warn', text: `Time Out before Time In: ${list(backwards)}` });
    if (wrongStatus.length) f.push({ level: 'warn', text: `Present/Late doesn't match the shift start: ${list(wrongStatus)}` });
    if (oddHours.length) f.push({ level: 'warn', text: `Times outside 5 AM–11 PM (${tz}), maybe a time zone slip: ${list(oddHours)}` });
    if (noTimes.length) f.push({ level: 'warn', text: `Present/Late from Discord with no Time In: ${list(noTimes)}` });
  });
}

export function attendanceAppCrawler(env: Env) {
  return run('App Crawler', async (f, tick) => {
    const page = await env.ASSETS.fetch(new Request('https://app.local/'));
    tick(); if (!page.ok) { f.push({ level: 'fail', text: `The app page is not served (${page.status}).` }); return; }
    const js = /src="(\/assets\/[^"]+\.js)"/.exec(await page.text())?.[1];
    tick(); if (!js) { f.push({ level: 'fail', text: 'The app page has no script.' }); return; }
    const code = await (await env.ASSETS.fetch(new Request(`https://app.local${js}`))).text();
    for (const [what, needle] of [['Attendance Sheet page', 'Attendance Sheet'], ['Export to Sheets button', 'Export to Sheets'], ['Attendance Report', 'Attendance Summary'], ['Check the Sheet button', 'Check the Sheet'], ['Expected Hours', 'Expected Hours'], ['overtime approval', 'Overtime To Approve'], ['color key', 'Color key'], ['list of statuses', 'From This Day On'], ['Holidays & Off Days', 'Holidays & Off Days'],
      ['Training Days window', 'Reset to Standard'], ['Refreshers section', 'Not tracked yet. It starts by itself'], ['Trainer Calendar', 'training days fill in by themselves'], ['Trainee Tracker', 'Attendance Matrix'], ['Survey Summary', 'Copy Survey Link']]) {
      tick(); if (!code.includes(needle)) f.push({ level: 'fail', text: `The ${what} is missing from the app.` });
    }
    const survey = await (await env.ASSETS.fetch(new Request('https://app.local/survey'))).text();
    tick(); if (!survey.includes('/assets/survey-')) f.push({ level: 'fail', text: "The trainees' survey page does not open." });
  });
}

/** `seen`: what the sync just before read on the Portal. */
export async function runAttendanceCrawlers(store: Store, env: Env, seen?: Seen): Promise<CrawlResult[]> {
  const results = [await discordCrawler(store), await recordsCrawler(store), await attendanceAppCrawler(env), ...await trainingCrawlers(store, env, seen)];
  await store.setSetting('att_crawl_results', JSON.stringify(results));
  return results;
}
