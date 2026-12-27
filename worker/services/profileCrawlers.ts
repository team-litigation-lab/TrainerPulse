/**
 * Three crawlers that watch the Trainee Profiles module and record what they find (settings key crawl_results):
 *  1. Sheet Crawler — the profile sheet opens, every tab reads, headings land in a section, every trainee in
 *     training has a row, and no row is a duplicate or a name TrainerPulse doesn't know.
 *  2. Profile Crawler — every trainee in training has a saved profile, refreshed within the last two hours, and a
 *     Learning Curve the tracker can color; the last sync had no error. Their Requirements folders were read and hold
 *     DOPE, VARK and PC Specs pictures, and the saved pictures open (a few each hour, taking turns).
 *  3. App Crawler — the page and its script are served with the Profiles tab, Learning Curve column and profile
 *     window in them; each trainee's profile and photo can be built (the photo lookup must answer, a photo is optional;
 *     eight each hour, taking turns).
 * Each finding is "fail" (the module is broken for someone) or "warn" (it works, but data is missing or odd).
 */
import { isStyle } from '../../src/lib/learningCurve.ts';
import type { Env, Row, Store } from '../db.ts';
import { openProfileSheet, PROFILE_SECTIONS, profileFromGrid, sectionOf } from './profileSheet.ts';
import { photoLinks, resumesOf, screenshotImage, type ScreenshotStatus } from './requirements.ts';
import { traineePhoto } from './resumePhoto.ts';

export type Finding = { level: 'fail' | 'warn'; text: string };
export type CrawlResult = { name: string; checks: number; findings: Finding[]; ran_at: string; ms: number };

const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();

async function active(store: Store): Promise<Row[]> {
  return (await store.db.prepare("SELECT id, full_name, cohort_id FROM trainees WHERE deployment_status = 'In Training'").all<Row>()).results;
}

export async function run(name: string, fn: (f: Finding[], tick: () => void) => Promise<void>): Promise<CrawlResult> {
  const t0 = Date.now(), findings: Finding[] = [];
  let checks = 0;
  try { await fn(findings, () => { checks++; }); }
  catch (e: any) { findings.push({ level: 'fail', text: `Crawler stopped: ${String(e?.message || e).slice(0, 200)}` }); }
  return { name, checks, findings, ran_at: new Date().toISOString(), ms: Date.now() - t0 };
}

/** A few of them each hour, taking turns: each takes outside calls, and Cloudflare's free plan allows 50 in one run. */
export const turn = <T>(all: T[], n: number): T[] => { const from = all.length > n ? (Math.floor(Date.now() / 3600_000) * n) % all.length : 0; return [...all.slice(from), ...all.slice(0, from)].slice(0, n); };

export function sheetCrawler(store: Store) {
  return run('Sheet Crawler', async (f, tick) => {
    const settings = await store.getSettings();
    tick(); if (!settings.profile_sheet_url) { f.push({ level: 'fail', text: 'No profile sheet is linked.' }); return; }
    const { tabs, read } = await openProfileSheet(settings);
    tick(); if (!tabs.length) { f.push({ level: 'fail', text: 'The profile sheet has no tabs TrainerPulse can see.' }); return; }
    const people = await active(store);
    const all = (await store.db.prepare('SELECT full_name FROM trainees').all<Row>()).results.map((t) => fold(String(t.full_name)));
    const seen = new Map<string, number>();
    const unknown: string[] = [];
    const grids: { title: string; disp: any[][] }[] = [];
    for (const tab of tabs.slice(0, 25)) {
      let disp: any[][];
      tick(); try { disp = (await read(tab)).disp; } catch (e: any) { f.push({ level: 'fail', text: `Tab "${tab.title}" can't be read: ${String(e?.message || e).slice(0, 120)}` }); continue; }
      grids.push({ title: tab.title, disp });
      const rows = disp.map((r) => (r || []).map((x: any) => String(x ?? '').trim()));
      const h = rows.findIndex((r) => r.filter(Boolean).length >= 2);
      const namesTrainee = rows.some((r) => { const t = r.join(' ').toLowerCase(); return people.some((a) => { const p = String(a.full_name).toLowerCase().split(/\s+/); return t.includes(p[0]) && t.includes(p[p.length - 1]); }); });
      tick(); if (h < 0) { if (namesTrainee) f.push({ level: 'warn', text: `Tab "${tab.title}" has no heading row.` }); continue; }
      if (!namesTrainee) continue; // a tab with no trainee in it (applicants, notes) is not checked
      const head = rows[h];
      const nameCol = head.findIndex((x) => /^(trainee|name|full\s*name|trainee\s*name|candidate|employee)$/i.test(x));
      for (const label of head.filter(Boolean)) {
        tick();
        if (/^(trainee|name|full\s*name|trainee\s*name|candidate|employee|batch|last\s*updated.*|updated\s+as\s+of.*|photo|picture|pic|resume|résumé|cv)$/i.test(label)) continue;
        if (sectionOf(label, tab.title) === 'Other Details') f.push({ level: 'warn', text: `Column "${label}" (tab "${tab.title}") doesn't match a section; it shows under Other Details.` });
      }
      if (nameCol >= 0) for (const r of rows.slice(h + 1)) {
        const n = fold(r[nameCol] || ''); if (!n) continue;
        tick(); seen.set(n, (seen.get(n) || 0) + 1);
        const parts = n.split(' ');
        if (!all.some((t) => t.includes(parts[0]) && t.includes(parts[parts.length - 1]))) unknown.push(r[nameCol]);
      }
    }
    for (const [n, c] of seen) if (c > 1) f.push({ level: 'warn', text: `"${n}" has ${c} rows; their cells are all merged into one profile.` });
    if (unknown.length) f.push({ level: 'warn', text: `${unknown.length} row(s) name someone TrainerPulse doesn't have: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? '…' : ''}` });
    // every trainee in training has a row (checked with the same matching the profiles use)
    const missing = people.filter((t) => { tick(); return !grids.some((g) => profileFromGrid(g.disp, g.title, String(t.full_name)).length || g.disp.some((r) => fold((r || []).join(' ')).includes(fold(String(t.full_name)).split(' ')[0]) && fold((r || []).join(' ')).includes(fold(String(t.full_name)).split(' ').pop()!))); });
    if (missing.length) f.push({ level: 'warn', text: `No row yet for ${missing.length} trainee(s) in training: ${missing.map((t) => t.full_name).join(', ')}` });
  });
}

export function profileCrawler(store: Store) {
  return run('Profile Crawler', async (f, tick) => {
    const settings = await store.getSettings();
    tick(); if (settings.profile_error) f.push({ level: 'fail', text: `Last profile sync failed: ${settings.profile_error}` });
    tick(); const synced = Date.parse(settings.profile_synced_at || '');
    if (!synced) f.push({ level: 'fail', text: 'Profiles have never been synced.' });
    else if (Date.now() - synced > 2 * 3600_000) f.push({ level: 'fail', text: `Profiles last synced ${Math.round((Date.now() - synced) / 3600_000)} hours ago (they sync every 15 minutes).` });
    const snaps = new Map((await store.db.prepare('SELECT trainee_id, learning_curve, sections, updated_at FROM trainee_profiles').all<Row>()).results.map((r) => [Number(r.trainee_id), r]));
    const people = await active(store);
    const noLc: string[] = [], odd: string[] = [], empty: string[] = [];
    for (const t of people) {
      const s = snaps.get(Number(t.id));
      tick(); if (!s) continue; // a missing row is the Sheet Crawler's finding
      let secs: Row = {};
      tick(); try { secs = JSON.parse(String(s.sections || '{}')); } catch { f.push({ level: 'fail', text: `${t.full_name}'s saved profile is unreadable.` }); continue; }
      const filled = PROFILE_SECTIONS.filter(([n]) => (secs[n] || []).length).length;
      tick(); if (!filled) empty.push(t.full_name);
      const lc = String(s.learning_curve || '');
      tick(); if (!lc) noLc.push(t.full_name);
      else if (!isStyle(lc) && !/\d/.test(lc) && !/high|fast|excellent|strong|quick|advanced|above|average|moderate|medium|steady|fair|on track|low|slow|poor|weak|below|struggl/i.test(lc)) odd.push(`${t.full_name} ("${lc}")`);
    }
    if (empty.length) f.push({ level: 'warn', text: `Profile is still empty for: ${empty.join(', ')}` });
    if (noLc.length && noLc.length < people.length) f.push({ level: 'warn', text: `No Learning Curve yet for: ${noLc.join(', ')}` });
    if (noLc.length && noLc.length === people.length) f.push({ level: 'warn', text: 'No trainee has a Learning Curve yet.' });
    if (odd.length) f.push({ level: 'warn', text: `Learning Curve can't be colored (use a % or High / Average / Low): ${odd.join(', ')}` });
    tick(); for (const n of (settings.profile_notes || '').split('\n').filter(Boolean)) f.push({ level: 'warn', text: n });

    // The pictures in the Requirements folders
    tick(); if (!settings.req_folder_url) { f.push({ level: 'warn', text: 'No Requirements folder is linked, so profiles have no DOPE, VARK or PC Specs pictures.' }); return; }
    let r: ScreenshotStatus | null = null; try { r = JSON.parse(settings.req_status || 'null'); } catch { /* not read yet */ }
    tick(); if (!r) { f.push({ level: 'warn', text: 'The Requirements folders have not been read yet.' }); return; }
    if (r.error) f.push({ level: 'fail', text: r.error });
    if (Date.now() - Date.parse(r.at) > 2 * 3600_000) f.push({ level: 'fail', text: `The Requirements folders were last read ${Math.round((Date.now() - Date.parse(r.at)) / 3600_000)} hours ago (they are read every 15 minutes).` });
    tick(); if (r.no_folder?.length) f.push({ level: 'warn', text: `No trainee folder shared with the robot account for: ${r.no_folder.join(', ')}` });
    tick(); if (r.no_requirements?.length) f.push({ level: 'warn', text: `No Requirements folder inside the trainee folder of: ${r.no_requirements.join(', ')}` });
    // a picture with a plain name may be the missing one
    const plain = (n: string) => (r!.unnamed?.[n] ? `; ${r!.unnamed[n]} picture(s) with a plain name` : '');
    const missing = Object.entries(r.missing || {});
    tick(); if (missing.length) f.push({ level: 'warn', text: `Not found in the Requirements folder: ${missing.map(([n, what]) => `${n} (${what.join(', ')}${plain(n)})`).join(', ')}. The file names should say DOPE, VARK or PC Specs.` });
    const shots = (await store.db.prepare("SELECT s.id, s.label, t.full_name FROM trainee_screenshots s JOIN trainees t ON t.id = s.trainee_id WHERE s.section <> '_resume' ORDER BY s.id").all<Row>()).results;
    for (const s of turn(shots, 4)) {
      tick();
      try { await (await screenshotImage(store, Number(s.id), false)).body?.cancel(); }
      catch (e: any) { f.push({ level: 'fail', text: `${s.full_name}'s ${s.label} picture does not open: ${String(e?.message || e).slice(0, 120)}` }); }
    }
  });
}

export function appCrawler(store: Store, env: Env) {
  return run('App Crawler', async (f, tick) => {
    const page = await env.ASSETS.fetch(new Request('https://app.local/'));
    tick(); if (!page.ok) { f.push({ level: 'fail', text: `The app page is not served (${page.status}).` }); return; }
    const html = await page.text();
    const js = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    tick(); if (!js) { f.push({ level: 'fail', text: "The app page has no script." }); return; }
    const code = await (await env.ASSETS.fetch(new Request(`https://app.local${js}`))).text();
    for (const [what, needle] of [['Profiles tab', 'Trainee Profiles'], ['Learning Curve column', 'Learning Curve'], ['Trainee Profile button', 'Trainee Profile'], ['Coaching Approach panel', 'Coaching Approach'], ['Requirements Folder link', 'Requirements Folder'], ['PC Specs section', 'PC Specs and Setup']]) {
      tick(); if (!code.includes(needle)) f.push({ level: 'fail', text: `The ${what} is missing from the app.` });
    }
    const settings = await store.getSettings();
    const people = await active(store), looked = turn(people, 8);
    const [profiles, resumes] = (await store.db.batch<Row>([store.db.prepare('SELECT trainee_id, sections FROM trainee_profiles'), resumesOf(store, null)])).map((r) => r.results);
    const snaps = new Map(profiles.map((r) => [Number(r.trainee_id), r]));
    let photos = 0;
    for (const t of looked) {
      let secs: Row = {}; try { secs = JSON.parse(String(snaps.get(Number(t.id))?.sections || '{}')); } catch { /* the Profile Crawler reports it */ }
      tick();
      try {
        const img = await traineePhoto(settings, String(t.full_name), photoLinks(secs, resumes, Number(t.id)));
        if (img) {
          photos++;
          const ok = (img.type === 'image/jpeg' && img.bytes[0] === 0xff && img.bytes[1] === 0xd8) || (img.type === 'image/png' && img.bytes[0] === 0x89) || /^image\//.test(img.type);
          if (!ok) f.push({ level: 'fail', text: `${t.full_name}'s photo is not a valid image.` });
        }
        if ((secs._resume?.[0]?.value || secs._photo?.[0]?.value) && !img) f.push({ level: 'warn', text: `${t.full_name} has a Resume/Photo link but no photo could be taken from it (is it shared with the robot account?).` });
      } catch (e: any) { f.push({ level: 'fail', text: `Photo lookup failed for ${t.full_name}: ${String(e?.message || e).slice(0, 120)}` }); }
    }
    tick(); if (looked.length && !photos) f.push({ level: 'warn', text: `${looked.length < people.length ? `None of the ${looked.length} trainees looked at this hour` : 'No trainee'} has a photo yet (share the resumes with the robot account, or add a Resume column).` });
  });
}

/** Runs the three crawlers one after another (or only one of them, by number) and saves their results. */
export async function runProfileCrawlers(store: Store, env: Env, only?: number): Promise<CrawlResult[]> {
  const crawlers = [() => sheetCrawler(store), () => profileCrawler(store), () => appCrawler(store, env)];
  const fresh = new Map<number, CrawlResult>();
  for (const [i, crawl] of crawlers.entries()) if (only === undefined || only === i) fresh.set(i, await crawl());
  let saved: CrawlResult[] = [];
  if (fresh.size < crawlers.length) try { saved = JSON.parse((await store.getSettings()).crawl_results || '[]'); } catch { /* none yet */ }
  const names = ['Sheet Crawler', 'Profile Crawler', 'App Crawler'];
  const results = names.map((n, i) => fresh.get(i) || saved.find((r) => r.name === n)).filter((r): r is CrawlResult => !!r);
  await store.setSetting('crawl_results', JSON.stringify(results));
  return results;
}
