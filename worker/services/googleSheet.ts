/**
 * Reads the Discord attendance sheet straight from Google, with no script in the sheet.
 *
 * TrainerPulse signs in as a Google service account (its JSON key is saved in settings as google_sa_key, a
 * secret) and reads with the Sheets API, read-only. The sheet's owner or an editor shares it with the service
 * account's email as a Viewer, once. Rows go through the same importer the old script used.
 */
import type { Row, Store } from '../db.ts';
import { autoNcns, importDiscordRows, nowIn } from '../discord.ts';
import { matchTrainee, parseStamp } from '../../src/lib/attendance.ts';
import { hasName, nameWords } from '../../src/lib/names.ts';
import { isWorkday, setRules } from '../../src/lib/program.ts';
import { ownTrainings } from '../../src/lib/refreshers.ts';

export const DISCORD_SHEET_ID = '1s2919BfaxPvt3y5EeEfuxJeWpvn2Z0NVoo_tAXOfNOs';
export const DISCORD_SHEET_GID = 564695155;
const LAST_ROWS = 3000;
/** How far back every run reads the log tab again, for log-outs that came in later. */
const LOG_DAYS = 7;
/** When to look through every tab for the time stamps: now (a trainer clicked Read Now or Check Now), seldom (the 15-minute job) or never (one day's look-up). */
type Search = 'now' | 'seldom' | 'never';
/** Looking through every tab takes up to 25 more requests, half of what Cloudflare's free plan allows a run, so the job does it at most this often. */
const SEARCH_EVERY = 6 * 3600_000;
const GUESS: Record<string, RegExp> = {
  name: /^(trainee ?)?(full ?)?name$|display ?name|user ?name|member|author|discord ?name|nickname|^user$/i,
  timestamp: /time ?stamp|date ?time|^date$|^time$|logged ?at|posted|sent/i,
  text: /message|content|^text$|activity|action|remarks|^status$|log ?type|in ?\/ ?out/i,
  role: /^role$|position|designation|^type$|department|^team$/i,
  reason: /^reasons?$|^notes?$|^comments?$|^explanation$/i,
};

type Sa = { client_email: string; private_key: string };
export function parseSaKey(raw: string): Sa {
  let k: any;
  try { k = JSON.parse(raw); } catch { throw new Error('The service account key must be the JSON file Google gives you (it starts with {).'); }
  if (!k?.client_email || !k?.private_key) throw new Error('That JSON is not a service account key: it has no client_email or private_key.');
  return { client_email: String(k.client_email), private_key: String(k.private_key) };
}

const b64url = (b: ArrayBuffer | string) =>
  btoa(typeof b === 'string' ? b : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const signedIn = new Map<string, { token: string; until: number }>();
/** The robot account's Google sign-in, reused for 45 minutes (a page of screenshots asks for it many times at once). */
export async function accessToken(sa: Sa): Promise<string> {
  const who = `${sa.client_email}|${sa.private_key.slice(-90)}`;
  const kept = signedIn.get(who);
  if (kept && kept.until > Date.now()) return kept.token;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000,
  }))}`;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${b64url(sig)}`,
  });
  const out: any = await res.json().catch(() => ({}));
  if (!res.ok || !out.access_token) throw new Error(`Google refused the service account sign-in: ${out.error_description || out.error || res.status}`);
  signedIn.set(who, { token: out.access_token, until: Date.now() + 45 * 60_000 });
  return out.access_token;
}

/** Thrown when the robot's Google project has the Sheets API switched off: the sheet is then read through its export link. */
class SheetsApiOff extends Error {}
const NOT_SHARED = 'The robot account cannot open the Discord sheet yet. Add its email to the sheet as a Viewer (Share → paste the email → Viewer).';

async function gget(url: string, token: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const out: any = await res.json().catch(() => ({}));
  const msg = String(out?.error?.message || '');
  const reasons = JSON.stringify(out?.error?.details || out?.error?.errors || '');
  if (res.status === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(msg + reasons)) throw new SheetsApiOff(msg);
  if (res.status === 403 || res.status === 404) throw new Error(`${NOT_SHARED}${msg ? ` Google says: ${msg}` : ''}`);
  if (!res.ok) throw new Error(`Google Sheets: ${msg || res.status}`);
  return out;
}

/** Reading through the sheet's own export link with the robot's sign-in: works even when the Sheets API is off. */
async function exportTabs(id: string, token: string): Promise<Tab[]> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/htmlview`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'follow' });
  if (!res.ok || !/html/.test(res.headers.get('content-type') || '')) return [];
  return tabsFromHtml(await res.text());
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let nextDownload = 0;
/** A download from a sheet. Google throttles quick ones (429), so they are spaced out and retried with a pause. */
export async function pacedGet(url: string, token = ''): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), nextDownload);
    nextDownload = at + 1200;
    if (at > Date.now()) await sleep(at - Date.now());
    const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {}, redirect: 'follow' });
    if ((res.status !== 429 && res.status < 500) || attempt >= 3) return res;
    await sleep(3000 * (attempt + 1));
  }
}
/** One tab as CSV. */
async function exportCsv(id: string, gid: number, token: string): Promise<Grid> {
  const res = await pacedGet(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, token);
  const type = res.headers.get('content-type') || '';
  if (res.ok && /csv/.test(type)) { const t = parseCsv(await res.text()); return { vals: t, disp: t }; }
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new Error(`${NOT_SHARED} (Google answered ${res.status}.)`);
  throw new Error(res.status === 429 ? 'Google is limiting how fast the sheet can be read (429). It will be tried again in 15 minutes.' : `Google answered ${res.status}${/html/.test(type) ? ' with a web page instead of the tab' : ''}.`);
}

/** Minutes east of UTC for a time zone at a moment. */
function offsetMin(tz: string, at: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60000);
}
/** A Sheets date-time serial (days since 1899-12-30, in the sheet's time zone) as an ISO time with offset. */
function serialToIso(serial: number, tz: string): string {
  const wall = new Date(Math.round((serial - 25569) * 864e5)); // wall-clock fields, read as UTC
  const off = offsetMin(tz, new Date(wall.getTime() - offsetMin(tz, wall) * 60000));
  const sign = off < 0 ? '-' : '+', a = Math.abs(off);
  return `${wall.toISOString().slice(0, 19)}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

type Tab = { gid: number; title: string };
/** A tab as it is shown, and for the log also the values behind its cells (its time stamps are full date-times there). */
type Grid = { vals: any[][]; disp: any[][] };
/** A tab with Name / Time In / Time Out columns: how many time stamps it has and the newest day among them. */
type Stamps = { t: Tab; g: Grid; cols: TsCols; rows: number; latest: string };

/**
 * The tabs of a sheet shared "Anyone with the link": read from the sheet's public HTML view (no key needed).
 */
async function publicTabs(id: string): Promise<Tab[]> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/htmlview`, { redirect: 'follow' });
  if (!res.ok || !/html/.test(res.headers.get('content-type') || '')) return [];
  return tabsFromHtml(await res.text());
}
function tabsFromHtml(html: string): Tab[] {
  const tabs = new Map<number, string>();
  const unq = (t: string) => t.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, "$1").replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
  for (const m of html.matchAll(/name:\s*"((?:[^"\\]|\\.)*)"[^}]*?gid:\s*"(\d+)"/g)) tabs.set(Number(m[2]), unq(m[1]));
  for (const m of html.matchAll(/id="sheet-button-(\d+)"[^>]*>(?:\s*<a[^>]*>)?([^<]+)/g)) if (!tabs.has(Number(m[1]))) tabs.set(Number(m[1]), unq(m[2]));
  return [...tabs].map(([gid, title]) => ({ gid, title }));
}

async function publicCsv(id: string, gid: number): Promise<Grid> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { redirect: 'follow' });
  if (!res.ok || !/csv/.test(res.headers.get('content-type') || '')) throw new Error('TrainerPulse cannot open the Discord sheet yet. Click "How To Connect": save the robot account key, then add its email to the sheet as a Viewer.');
  const t = parseCsv(await res.text());
  return { vals: t, disp: t };
}

/**
 * Reads the Discord sheet file and saves trainee Time Ins / Time Outs.
 * Prefers the tab that already lists a Time In and a Time Out per trainee per day (found by its column headers,
 * remembered once found); falls back to the raw Discord log tab when the file has no such tab.
 */
export async function pullDiscordSheet(store: Store, search: Search = 'seldom'): Promise<Row> {
  const r = await readSheet(store, search);
  const ncns = await autoNcns(store);
  return { ...r, ncns };
}

/** Opens the Discord sheet: its tabs and a reader for one tab (Sheets API, else the export link, else public CSV). */
type Opened = { tabs: Tab[]; read: (t: Tab) => Promise<Grid>; tz: string; logGid: number };
export async function openSheet(settings: Record<string, string>, sheetId?: string): Promise<Opened> {
  const id = sheetId || settings.discord_sheet_id || DISCORD_SHEET_ID;
  const logGid = DISCORD_SHEET_GID;
  let tz = settings.attendance_tz || 'America/New_York';
  let tabs: Tab[];
  let read: (t: Tab) => Promise<Grid>;
  if (!settings.google_sa_key) {
    tabs = await publicTabs(id);
    read = (t) => publicCsv(id, t.gid);
    if (!tabs.length) await publicCsv(id, sheetId ? 0 : logGid); // throws the "share it" message when the file is private
  } else {
    const token = await accessToken(parseSaKey(settings.google_sa_key));
    let meta: any = null;
    try { meta = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.timeZone,sheets.properties(sheetId,title)`, token); }
    catch (e) { if (!(e instanceof SheetsApiOff)) throw e; }
    if (!meta) {
      // Sheets API off in the robot's Google project: read the tabs through the export link instead.
      tabs = await exportTabs(id, token);
      read = (t) => exportCsv(id, t.gid, token);
      if (!tabs.length && !Number(settings.timesheet_gid)) await exportCsv(id, logGid, token); // "share it" when it can't open the file
    } else {
      tz = meta.properties?.timeZone || tz;
      tabs = (meta.sheets || []).map((x: any) => ({ gid: x.properties.sheetId, title: String(x.properties.title) }));
      read = async (t) => {
        const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(`'${t.title.replace(/'/g, "''")}'`)}`;
        const cells = (how: string) => gget(`${base}?valueRenderOption=${how}`, token).then((x) => x.values || []);
        const shown = cells('FORMATTED_VALUE'); // one request for a tab, two for the log
        const [vals, disp] = await Promise.all([t.gid === logGid ? cells('UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER') : shown, shown]);
        return { vals, disp };
      };
    }
  }
  // The two tabs a check reads twice (to save, then to show) are downloaded once.
  const got = new Map<number, Promise<Grid>>(), twice = [logGid, Number(settings.timesheet_gid)];
  return { tabs, tz, logGid, read: (t) => { if (!twice.includes(t.gid)) return read(t); let g = got.get(t.gid); if (!g) got.set(t.gid, g = read(t)); return g; } };
}
/** The earliest first day among the batches still in training. */
const firstDay = async (store: Store) => {
  const { trainees, cohorts } = await store.people();
  // A batch known only from its refreshers had its training long ago: their own days count, not the batch's.
  const past = (id: number) => { const all = trainees.filter((t) => t.cohort_id === id); return all.length > 0 && all.every((t) => t.refresher); };
  return [...cohorts.filter((c) => c.status !== 'Completed' && c.start_date && !past(c.id)).map((c) => String(c.start_date)), ...trainees.flatMap((t) => ownTrainings(t).map((x) => x.start))].sort()[0] || '';
};
/** The attendance day a number of days ago (YYYY-MM-DD). */
const daysAgo = (settings: Record<string, string>, n: number) =>
  new Date(Date.parse(`${nowIn(settings.attendance_tz || 'America/New_York').date}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
/**
 * Three training days ago: a time stamps tab with anything since then is in use. Days off don't count, because after a
 * long weekend or a holiday nobody has logged in for days and nothing is wrong.
 */
function inUseSince(settings: Record<string, string>): string {
  setRules({ settings } as any);
  let n = 0;
  for (let left = 3; left > 0;) if (isWorkday(daysAgo(settings, ++n))) left--;
  return daysAgo(settings, n);
}

/**
 * Read-only: every row in any tab of the Discord sheet that names a trainee (first and last name, or their Discord name)
 * on a date, with each tab's headers, so a trainer can see what the sheet says about a day. Rows with no date cell are listed
 * separately (a tab may hold the date in its title or header).
 */
export async function lookupSheet(store: Store, name: string, date: string, all = false): Promise<Row> {
  const settings = await store.getSettings();
  const opened = await openSheet(settings);
  // For a day of the last week, read the time stamps again first and save them, so a late log-in or log-out shows at once.
  let refreshed: Row | null = null;
  if (date >= daysAgo(settings, LOG_DAYS) && date <= daysAgo(settings, 0) && !all) {
    try { const r = await readSheet(store, 'never', opened); refreshed = { saved: r.saved ?? 0, tab: r.tab || settings.timesheet_tab }; await autoNcns(store); }
    catch (e: any) { refreshed = { error: String(e?.message || e).slice(0, 200) }; }
  }
  const { tabs: all0, read, logGid } = opened;
  // The tabs that carry attendance first (time stamps, the Discord log, lates and tagging), then the rest;
  // within about 25 seconds, unless every tab was asked for: Google slows down quick reads.
  const rank = (t: Tab) => t.gid === Number(settings.timesheet_gid) ? 0 : t.gid === logGid ? 1 : /attend|late|tag|stamp|pto|look-?up|legend/i.test(t.title) ? 2 : /copy of|members|notes/i.test(t.title) ? 4 : 3;
  const tabs = [...all0].sort((a, b) => rank(a) - rank(b));
  const stop = Date.now() + 25_000;
  const unchecked: string[] = [];
  if (!nameWords(name).length || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Give a trainee name and a date (YYYY-MM-DD).');
  const dayCache = new Map<string, string | null>();
  const dateOf = (x: string) => { if (!dayCache.has(x)) dayCache.set(x, dayOf(x)); return dayCache.get(x)!; };
  const { trainees } = await store.people(), who = trainees.find((t) => t.full_name === name && t.discord_name), known = new Map<string, boolean>();
  const isThem = (x: string) => { if (!known.has(x)) known.set(x, matchTrainee(x, trainees as any)?.id === who!.id); return known.get(x)!; };
  const found: Row[] = [];
  for (const t of tabs.slice(0, 40)) {
    if (!all && Date.now() > stop) { unchecked.push(t.title); continue; }
    let g: Grid;
    try { g = await read(t); } catch (e: any) { found.push({ tab: t.title, error: String(e?.message || e).slice(0, 200) }); continue; }
    const head = headerPreview(g.disp);
    const onDay: string[] = [], undated: string[] = [];
    for (const r of g.disp) {
      const cells = (r || []).map((x: any) => String(x ?? '').trim());
      if (!hasName(cells.join(' '), name) && !(who && cells.some((x) => x && x.length <= 80 && isThem(x)))) continue;
      const dates = cells.filter((x) => /\d/.test(x) && /[\/-]|\b[A-Za-z]{3}\b/.test(x) && x.length <= 40).map(dateOf).filter(Boolean);
      const line = cells.filter(Boolean).join(' | ').slice(0, 300);
      if (dates.includes(date)) { if (onDay.length < 30) onDay.push(line); }
      else if (!dates.length && undated.length < 5) undated.push(line);
    }
    // A tab whose title or header row carries the date counts its undated rows as that day.
    const tabDay = dateOf(t.title.replace(/[_.]/g, '/')) || (g.disp.slice(0, 3).flat().map((x: any) => String(x ?? '').trim()).filter((x) => /\d/.test(x) && /[\/-]/.test(x)).map(dateOf).find(Boolean) ?? null);
    if (onDay.length || (tabDay === date && undated.length)) found.push({ tab: t.title, headers: head, rows: onDay.length ? onDay : undated });
  }
  return { name, date, tabs: tabs.length, found, unchecked, refreshed };
}

async function readSheet(store: Store, search: Search, open?: Opened): Promise<Row> {
  const settings = await store.getSettings();
  const opened = open || await openSheet(settings);
  const { read, logGid, tz } = opened;
  let tabs = opened.tabs;
  // The time stamps tab lists only today's log-ins, so the log-outs (and a log-in it hasn't listed yet) come from the raw
  // Discord log tab: its last week on every run.
  const anew = settings.history_done === 'anew', again = anew || settings.history_done === 'again'; // read it all one more time (readBack in refreshers.ts)
  let logRead: Row | null = null, logError = '';
  const routine = async (): Promise<void> => {
    try {
      const g = await read(tabs.find((t) => t.gid === logGid) || { gid: logGid, title: 'Discord log' });
      logRead = await importTable(store, g.vals, g.disp, tz, sheetTz(settings, g.disp, 0), again ? await firstDay(store) : daysAgo(settings, LOG_DAYS), true, anew);
      await store.setSetting('discord_log_last', new Date().toISOString());
      if (again) await store.setSetting('history_done', '1');
    } catch (e: any) { logError = String(e?.message || e).slice(0, 300); }
    if (logError !== (settings.discord_log_error || '')) await store.setSetting('discord_log_error', logError);
  };
  // History back to each batch's first day: the log tab is read once in full (from the earliest batch start) and its
  // days are merged in. "Load History Again" repeats it.
  const history = async (): Promise<string> => {
    if (settings.history_done === '1' || again) { await routine(); return ''; }
    let note: string;
    try {
      const log = tabs.find((t) => t.gid === logGid) || { gid: logGid, title: 'Discord log' };
      const g = await read(log);
      const since = await firstDay(store);
      const r = await importTable(store, g.vals, g.disp, tz, sheetTz(settings, g.disp, 0), since);
      note = `History from the "${log.title}" tab${since ? ` since ${since}` : ''}: ${r.saved} trainee-day(s) from ${r.rows} row(s)${r.first ? `, earliest ${r.first}` : ''}; ${r.reasons} trainee-day reason(s). Status values: ${r.kinds}.${r.gaps ? ` No rows at all on: ${r.gaps}.` : ''}${r.saved ? '' : ` ${r.detail}`}`;
    } catch (e: any) { note = `History could not be read from the Discord log tab: ${e?.message || e}`; }
    await store.setSetting('history_done', '1');
    await store.setSetting('history_note', note.slice(0, 1200));
    return note;
  };

  const known = Number(settings.timesheet_gid);
  // A time stamps tab saved from its link is tried even when the tab list could not be read.
  if (known && !tabs.some((t) => t.gid === known)) tabs = [{ gid: known, title: settings.timesheet_tab || 'Time stamps' }, ...tabs];
  const manual = settings.timesheet_manual === '1' && !!known; // a tab pasted in the Connect window is the only one read
  const tab = known && (manual || settings.timesheet_tab) ? tabs.find((t) => t.gid === known) : undefined;
  const since = inUseSince(settings), today = daysAgo(settings, 0), tomorrow = daysAgo(settings, -1); // a sheet in Manila time can be a day ahead
  const recent = (day: string) => day >= since && day <= tomorrow;
  const seen: string[] = [];
  const looked: string[] = [];
  const look = async (t: Tab): Promise<Stamps | null> => {
    let g: Grid;
    try { g = await read(t); } catch (e: any) { looked.push(`${t.title}: could not be read: ${e?.message || e}`); return null; }
    looked.push(`${t.title}: ${headerPreview(g.disp) || '(empty)'}`);
    const cols = timesheetColumns(g.disp);
    if (!cols) return null;
    const { rows, latest } = timesheetRows(g.disp, cols, t.title);
    seen.push(`${t.title} (${rows.length} stamps${latest ? `, newest ${latest}` : ''})`);
    return { t, g, cols, rows: rows.length, latest };
  };
  // Saves the tab's time stamps, then the log's. The log has every log-in and log-out, so a run without the tab misses nothing.
  // The tab's times replace saved ones, so once the history is in only recent days count: a list of an old day changes nothing.
  const save = async (x: Stamps | null): Promise<Row> => {
    const r = x && await importTimesheet(store, settings, x, settings.history_done ? since : '', today);
    const note = await history();
    if (!x && logError) throw new Error(logError.startsWith(NOT_SHARED) ? logError : `Neither the "${tab?.title}" tab nor the Discord log could be read: ${logError}`);
    return { ...(r && (r.rows || !logRead) ? r : logRead || { saved: 0, rows: 0 }), candidates: seen, looked: looked.length > 1 || !x?.rows ? looked : [], history: note };
  };

  // Once the time stamps tab is known, read only it. It is in use when it has had anything in the last three training days,
  // now or at an earlier reading: it can be empty for a moment (its date is changed every morning), or not open for once.
  // Only when nobody uses it anymore is every tab looked at, because the team may have gone on in another one.
  const now = tab ? await look(tab) : null;
  if (tab && now && tab.title !== settings.timesheet_tab) await store.setSetting('timesheet_tab', tab.title);
  if (manual) {
    if (now) return save(now);
    throw new Error(`The saved time stamps tab has no Name / Time In / Time Out columns or could not be opened. Tabs found: ${looked.join(' • ').slice(0, 1500)}`);
  }
  if (tab) {
    const latest = now && recent(now.latest) ? now.latest : settings.timesheet_latest || '';
    if (latest !== (settings.timesheet_latest || '')) await store.setSetting('timesheet_latest', latest);
    if (recent(latest) || search === 'never' || (search === 'seldom' && Date.now() - Date.parse(settings.discord_search_at || '') < SEARCH_EVERY)) return save(now);
  }
  if (search === 'never') throw new Error('The time stamps tab is not known yet; click Read Now in Portal Sync & Settings once.');
  await store.setSetting('discord_search_at', new Date().toISOString()); // before it starts: a look that is cut short must not start again at the next run
  // Every tab with Name / Time In / Time Out headers and time stamps can be the one, except a plan for days ahead. The newest
  // wins, then the one with more. A known tab gives way only to one that is in use: an old copy never takes its place.
  let best: Stamps | null = null;
  for (const t of tabs.filter((x) => x !== tab && x.gid !== logGid).slice(0, 25)) {
    const x = await look(t);
    if (!x?.rows || x.latest > tomorrow || (tab && !recent(x.latest))) continue;
    if (!best || x.latest > best.latest || (x.latest === best.latest && x.rows > best.rows)) best = x;
  }
  if (best) {
    for (const [k, v] of [['timesheet_gid', String(best.t.gid)], ['timesheet_tab', best.t.title], ['timesheet_latest', best.latest]]) await store.setSetting(k, v);
    return save(best);
  }
  if (tab) return save(now);
  const found = looked.length ? ` Tabs found: ${looked.join(' • ').slice(0, 1500)}` : ' The list of tabs could not be read.';
  const log = tabs.find((t) => t.gid === logGid) || { gid: logGid, title: '' };
  let g: Grid;
  try { g = await read(log); } catch (e: any) {
    const why = String(e?.message || e);
    throw new Error(why.startsWith(NOT_SHARED) ? why : `No tab with Name / Time In / Time Out columns was found, and the Discord log tab could not be read (${why}).${found}`);
  }
  const out = await importTable(store, g.vals, g.disp, tz, sheetTz(settings, g.disp, 0));
  await store.setSetting('history_done', '1');
  return { ...out, looked };
}

// ---- The time stamps tab: one row per trainee per day with a Time In and a Time Out ----
const TS = {
  name: /^(trainee'?s? ?)?(full ?)?names?$|^trainees?$|display ?name|discord ?name|^member$|^va$|^employee$/i,
  date: /^(shift ?|work ?|log ?)?(date|day)$/i,
  in: /^(time|clock(ed)?|log(ged)?|sign(ed)?)[ _-]?in$|^in$|^log[ -]?in( time)?$|^first (stamp|log ?in)$|^start$/i,
  out: /^(time|clock(ed)?|log(ged)?|sign(ed)?)[ _-]?out$|^out$|^log[ -]?out( time)?$|^last (stamp|log ?out)$|^end$/i,
};
// Looser second pass, for headers like "VA Name", "Employee Name", "Clock-In Time", "Log In (EST)", "Punch Out".
const TS_LOOSE = {
  name: /\bnames?\b|^trainee|^agent|^employee|^member|^va\b|^staff|^user|^discord/i,
  date: /\b(date|day)\b/i,
  in: /\b(time|clock(ed)?|log(ged)?|sign(ed)?|punch(ed)?|check(ed)?)[\s_-]*in\b|^in\b|^log[\s-]?in|^first\b|^start\b/i,
  out: /\b(time|clock(ed)?|log(ged)?|sign(ed)?|punch(ed)?|check(ed)?)[\s_-]*out\b|^out\b|^log[\s-]?out|^last\b|^end\b/i,
};
type TsCols = { head: number; name: number; date: number; in: number; out: number };
export function timesheetColumns(disp: any[][]): TsCols | null {
  for (const re of [TS, TS_LOOSE]) {
    for (let r = 0; r < Math.min(30, disp.length); r++) {
      const h = (disp[r] || []).map((x: any) => String(x ?? '').trim().replace(/\s+/g, ' '));
      const f = (x: RegExp, not: number[] = []) => h.findIndex((v, i) => !not.includes(i) && x.test(v));
      const name = f(re.name), tin = f(re.in, [name]), tout = f(re.out, [name, tin]);
      const c = { head: r, name, date: f(re.date, [name, tin, tout]), in: tin, out: tout };
      if (c.name >= 0 && c.in >= 0 && c.out >= 0) return c;
    }
  }
  return null;
}
/** The first filled row of a tab (its likely headers), for Check Now to show what each tab holds. */
export function headerPreview(disp: any[][]): string {
  const row = disp.find((r) => (r || []).filter((x: any) => String(x ?? '').trim()).length >= 2) || [];
  return row.map((x: any) => String(x ?? '').trim().slice(0, 30)).filter(Boolean).slice(0, 10).join(' | ');
}
/** A date cell ("12/18/2026", "2026-12-18", "Dec 18, 2026", "Friday, December 18, 2026") as YYYY-MM-DD. */
export function dayOf(cell: string): string | null {
  const s = cell.trim();
  if (!s) return null;
  const st = parseStamp(`${s} 00:00`) || parseStamp(s);
  return st ? st.date : null;
}
/** A time cell, alone ("8:02 AM") or with its date ("12/18/2026 8:02:15"), as a stamp string parseStamp reads. */
export function stampOf(cell: string, day: string | null): string | null {
  const s = cell.trim();
  if (!s || /^[-–—]+$|^n\/?a$/i.test(s)) return null;
  if (parseStamp(s)) return s;
  return day && /^\d{1,2}:\d{2}/.test(s) ? `${day} ${s}` : null;
}

/** The trainee time stamps a time stamps tab holds, and the newest day among them. */
export function timesheetRows(disp: any[][], c: TsCols, title: string): { rows: Row[]; latest: string } {
  const rows: Row[] = [];
  // The day, when there is no date column: from the tab's name ("12.21.26") or a date written in the header row
  // ("TIME IN DATE | 12/21/26").
  const headDay = [...(disp[c.head] || []), ...(c.head > 0 ? disp[c.head - 1] || [] : [])]
    .map((x: any) => String(x ?? '').trim()).filter((x) => /\d/.test(x) && /[\/-]/.test(x)).map(dayOf).find(Boolean) || null;
  let lastDay: string | null = dayOf(title.replace(/[_.]/g, '/')) || headDay;
  // "TIME IN DATE | 12/21/26 | TIME OUT DATE | 12/22/26": an overnight shift's Time Out falls on the next day.
  const head = (disp[c.head] || []).map((x: any) => String(x ?? '').trim());
  const after = (re: RegExp) => { const i = head.findIndex((x) => re.test(x)); return i >= 0 ? dayOf(head[i + 1] || '') : null; };
  const inDay = after(/^time ?in ?date$/i), outDay = after(/^time ?out ?date$/i);
  let latest = '';
  for (let r = Math.max(c.head + 1, disp.length - LAST_ROWS); r < disp.length; r++) {
    const cell = (i: number) => (i >= 0 ? String(disp[r]?.[i] ?? '') : '');
    const name = cell(c.name).trim();
    const d = c.date >= 0 ? dayOf(cell(c.date)) : null;
    if (d) lastDay = d; // a date written once above a block of names
    const day = d || lastDay;
    if (!name) continue;
    const tin = stampOf(cell(c.in), d || inDay || day), tout = stampOf(cell(c.out), d || outDay || day);
    for (const [ts, text] of [[tin, 'time in'], [tout, 'time out']] as const) {
      if (!ts) continue;
      rows.push({ name, timestamp: ts, text });
      const day2 = parseStamp(ts)?.date || '';
      if (day2 > latest) latest = day2;
    }
  }
  return { rows, latest };
}

async function importTimesheet(store: Store, settings: Record<string, string>, x: Stamps, from: string, to: string): Promise<Row> {
  const zone = sheetTz(settings, x.g.disp, x.cols.head);
  const rows = timesheetRows(x.g.disp, x.cols, x.t.title).rows.map((r) => ({ ...r, timestamp: zoned(r.timestamp, zone) }))
    .filter((r) => { const day = parseStamp(r.timestamp, settings.attendance_tz || 'America/New_York')?.date; return !day || (day >= from && day <= to); });
  const out = await importDiscordRows(store, rows, { via: `"${x.t.title}" tab`, replaceTimes: true });
  await store.setSetting('discord_last_sync', new Date().toISOString());
  return { ...out, rows: rows.length, tab: x.t.title, sheet_tz: zone };
}

async function importTable(store: Store, vals: any[][], disp: any[][], tz: string, zone: string, since = '', routine = false, replaceTimes = false): Promise<Row> {
  if (vals.length < 2) { await store.setSetting('discord_last_sync', new Date().toISOString()); return { saved: 0, rows: 0 }; }
  const head = (disp[0] || []).map((h: any) => String(h).trim());
  const col: Record<string, number> = {};
  for (const k of Object.keys(GUESS)) { const i = head.findIndex((h) => GUESS[k].test(h)); if (i >= 0) col[k] = i; }
  if (col.name === undefined || col.timestamp === undefined) throw new Error(`Could not find the name and time stamp columns in: ${head.join(' | ').slice(0, 300)}`);
  // A log whose Timestamp column holds only the time ("12:38 PM") keeps the day in a Date column.
  const dateCol = head.findIndex((h, i) => i !== col.timestamp && /^(log ?|shift ?|work ?|entry ?)?(date|day)( today)?$/i.test(h));
  const rows: Row[] = [];
  let first = '';
  // Only trainees' rows are parsed (a large log is mostly staff); names and dates are looked up once each.
  const { trainees } = await store.people();
  const isTrainee = new Map<string, boolean>();
  const dayCache = new Map<string, string | null>();
  const dateOf = (x: string) => { if (!dayCache.has(x)) dayCache.set(x, dayOf(x)); return dayCache.get(x)!; };
  const anyRows = new Set<string>(); // every day the log has rows for, anyone
  // A history read takes every row from the given day on; an ordinary read takes the newest rows only.
  for (let r = since ? 1 : Math.max(1, vals.length - LAST_ROWS); r < vals.length; r++) {
    const name = String(disp[r]?.[col.name] ?? '').trim();
    const v = vals[r]?.[col.timestamp];
    if (!name || v === '' || v == null) continue;
    const listed = dateCol >= 0 ? dateOf(String(disp[r]?.[dateCol] ?? '')) : null;
    if (listed) { if (since && listed < since) continue; anyRows.add(listed); }
    if (!isTrainee.has(name)) isTrainee.set(name, !!matchTrainee(name, trainees as any));
    if (!isTrainee.get(name)) continue;
    const shown = String(disp[r]?.[col.timestamp] ?? v).trim();
    let timestamp: string;
    if (typeof v === 'number' && v >= 1) timestamp = serialToIso(v, tz); // a full date-time serial
    else if (parseStamp(shown)) timestamp = zoned(shown, zone);
    else {
      const day = dateCol >= 0 ? dayOf(String(disp[r]?.[dateCol] ?? '')) : null;
      const st = stampOf(shown, day);
      timestamp = st ? zoned(st, zone) : shown;
    }
    const day = parseStamp(timestamp)?.date || '';
    if (since && day && day < since) continue;
    if (day && (!first || day < first)) first = day;
    const row: Row = { name, timestamp };
    if (col.text !== undefined) row.text = String(disp[r]?.[col.text] ?? '');
    if (col.role !== undefined) row.role = String(disp[r]?.[col.role] ?? '');
    if (col.reason !== undefined) row.reason = String(disp[r]?.[col.reason] ?? '');
    rows.push(row);
  }
  let saved = 0, notTrainees = 0, unreadable = 0, reasons = 0;
  const statuses = new Map<string, number>();
  if (col.text !== undefined) for (const r of rows) { const k = String(r.text || '').trim().slice(0, 30) || '(blank)'; statuses.set(k, (statuses.get(k) || 0) + 1); }
  const skipped = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 20000) {
    const r = await importDiscordRows(store, rows.slice(i, i + 20000), { via: since ? 'history' : 'read automatically', routine, replaceTimes });
    saved += Number(r.saved) || 0; reasons += Number(r.reasons) || 0; notTrainees += Number(r.not_trainees) || 0; unreadable += Number(r.unreadable) || 0;
    for (const x of (r.skipped as { name: string; rows: number }[]) || []) skipped.set(x.name, (skipped.get(x.name) || 0) + x.rows);
  }
  await store.setSetting('discord_last_sync', new Date().toISOString());
  const used = Object.entries(col).map(([k, i]) => `${k} = "${head[i]}"`).join(', ');
  const top = [...skipped].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n]) => n).join(', ');
  const sample = rows.slice(-1).map((r) => `${r.name} | ${r.timestamp} | ${r.text ?? ''} | ${r.role ?? ''}`.slice(0, 160))[0] || '';
  const detail = `Columns: ${used}${dateCol >= 0 ? `, date = "${head[dateCol]}"` : ''} (all: ${head.join(' | ').slice(0, 200)}). ${notTrainees ? `${notTrainees} row(s) left out because their role is not trainee. ` : ''}${unreadable ? `${unreadable} unreadable time(s). ` : ''}${top ? `Names not matched to a trainee: ${top}. ` : ''}${sample ? `Last row: ${sample}.` : ''}`;
  const kinds = [...statuses].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => `${k} ${n}`).join(', ');
  // Weekdays with no rows at all in the log (nobody logged anything: likely a day off, or the log missed it).
  const gaps: string[] = [];
  if (since && anyRows.size) {
    const last = [...anyRows].sort().pop()!;
    for (let d = since; d <= last; d = new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10)) {
      const w = new Date(`${d}T12:00:00Z`).getUTCDay();
      if (w !== 0 && w !== 6 && !anyRows.has(d)) gaps.push(d);
    }
  }
  return { saved, rows: rows.length, first, detail, reasons, kinds, gaps: gaps.join(', ') };
}

// ---- Time zones: the sheet writes wall-clock times (its headers say PST); TrainerPulse keeps them in attendance_tz ----
const ZONES: [RegExp, string][] = [
  [/\b(PST|PDT|PT|pacific)\b/i, 'America/Los_Angeles'], [/\b(EST|EDT|ET|eastern)\b/i, 'America/New_York'],
  [/\b(CST|CDT|CT|central)\b/i, 'America/Chicago'], [/\b(MST|MDT|MT|mountain)\b/i, 'America/Denver'], [/\b(PHT|PHST|manila)\b/i, 'Asia/Manila'],
];
/** The time zone a tab's times are written in: the one chosen in the Connect window, else one its headers name, else Pacific. */
export function sheetTz(settings: Record<string, string>, disp: any[][], head: number): string {
  if (settings.sheet_tz) return settings.sheet_tz;
  const text = [disp[head], disp[head - 1], disp[0]].map((r) => (r || []).join(' ')).join(' ');
  return ZONES.find(([re]) => re.test(text))?.[1] || 'America/Los_Angeles';
}
/** "2026-12-21 04:56" written in Pacific time → "2026-12-21T04:56:00-08:00", which parseStamp turns into attendance_tz. */
export function zoned(ts: string, zone: string): string {
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(ts) || /^\d{10}(\d{3})?$/.test(ts)) return ts;
  const st = parseStamp(ts);
  if (!st) return ts;
  const wall = Date.parse(`${st.date}T${st.time}Z`);
  const off = offsetMin(zone, new Date(wall - offsetMin(zone, new Date(wall)) * 60000));
  const sign = off < 0 ? '-' : '+', a = Math.abs(off);
  return `${st.date}T${st.time}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

/** RFC 4180 CSV → rows of cells. Slices plain cells instead of building them a character at a time (large logs). */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  const n = text.length;
  let i = 0, row: string[] = [];
  while (i < n) {
    let cell: string;
    if (text.charCodeAt(i) === 34) { // "quoted"
      let j = i + 1, buf = '';
      for (;;) {
        const q = text.indexOf('"', j);
        if (q < 0) { buf += text.slice(j); i = n; break; }
        buf += text.slice(j, q);
        if (text.charCodeAt(q + 1) === 34) { buf += '"'; j = q + 2; continue; }
        i = q + 1; break;
      }
      cell = buf;
    } else {
      let j = i;
      while (j < n) { const c = text.charCodeAt(j); if (c === 44 || c === 10 || c === 13) break; j++; }
      cell = text.slice(i, j); i = j;
    }
    row.push(cell);
    const c = text.charCodeAt(i);
    if (c === 44) { i++; if (i === n) row.push(''); continue; }
    if (c === 13 && text.charCodeAt(i + 1) === 10) i += 2; else if (c === 10 || c === 13) i++;
    out.push(row); row = [];
  }
  if (row.length) out.push(row);
  return out;
}
