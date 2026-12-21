/**
 * Reads the Discord attendance sheet straight from Google, with no script in the sheet.
 *
 * TrainerPulse signs in as a Google service account (its JSON key is saved in settings as google_sa_key, a
 * secret) and reads with the Sheets API, read-only. The sheet's owner or an editor shares it with the service
 * account's email as a Viewer, once. Rows go through the same importer the old script used.
 */
import type { Row, Store } from '../db.ts';
import { importDiscordRows } from '../discord.ts';
import { parseStamp } from '../../src/lib/attendance.ts';

export const DISCORD_SHEET_ID = '1s2919BfaxPvt3y5EeEfuxJeWpvn2Z0NVoo_tAXOfNOs';
export const DISCORD_SHEET_GID = 564695155;
const LAST_ROWS = 3000;
const GUESS: Record<string, RegExp> = {
  name: /^(trainee ?)?(full ?)?name$|display ?name|user ?name|member|author|discord ?name|nickname|^user$/i,
  timestamp: /time ?stamp|date ?time|^date$|^time$|logged ?at|posted|sent/i,
  text: /message|content|^text$|activity|action|remarks|^status$|log ?type|in ?\/ ?out/i,
  role: /^role$|position|designation|^type$|department|^team$/i,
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

async function accessToken(sa: Sa): Promise<string> {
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
let lastExport = 0;
/** One tab as CSV. Google throttles quick downloads (429), so calls are spaced out and retried with a pause. */
async function exportCsv(id: string, gid: number, token: string): Promise<Grid> {
  for (let attempt = 0; ; attempt++) {
    const wait = lastExport + 1200 - Date.now();
    if (wait > 0) await sleep(wait);
    lastExport = Date.now();
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'follow' });
    const type = res.headers.get('content-type') || '';
    if (res.ok && /csv/.test(type)) { const t = parseCsv(await res.text()); return { vals: t, disp: t }; }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(3000 * (attempt + 1)); continue; }
    if (res.status === 401 || res.status === 403 || res.status === 404) throw new Error(`${NOT_SHARED} (Google answered ${res.status}.)`);
    throw new Error(res.status === 429 ? 'Google is limiting how fast the sheet can be read (429). It will be tried again in 15 minutes.' : `Google answered ${res.status}${/html/.test(type) ? ' with a web page instead of the tab' : ''}.`);
  }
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
type Grid = { vals: any[][]; disp: any[][] };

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
export async function pullDiscordSheet(store: Store): Promise<Row> {
  const settings = await store.getSettings();
  const id = settings.discord_sheet_id || DISCORD_SHEET_ID;
  const logGid = Number(settings.discord_sheet_gid || DISCORD_SHEET_GID);
  let tz = settings.attendance_tz || 'America/New_York';
  let tabs: Tab[];
  let read: (t: Tab) => Promise<Grid>;
  if (!settings.google_sa_key) {
    tabs = await publicTabs(id);
    read = (t) => publicCsv(id, t.gid);
    if (!tabs.length) await publicCsv(id, logGid); // throws the "share it" message when the file is private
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
      const [raw, shown] = await Promise.all([
        gget(`${base}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, token),
        gget(`${base}?valueRenderOption=FORMATTED_VALUE`, token),
      ]);
      return { vals: raw.values || [], disp: shown.values || [] };
    };
    }
  }

  // The time stamps tab: the remembered one first, then every other tab except the raw log.
  const known = Number(settings.timesheet_gid);
  // A time stamps tab saved from its link is tried even when the tab list could not be read.
  if (known && !tabs.some((t) => t.gid === known)) tabs = [{ gid: known, title: settings.timesheet_tab || 'Time stamps' }, ...tabs];
  const manual = settings.timesheet_manual === '1' && !!known; // a tab pasted in the Connect window is the only one read
  const order = manual ? tabs.filter((t) => t.gid === known) : tabs.filter((t) => t.gid !== logGid);
  // Otherwise every tab with Name / Time In / Time Out headers is a candidate; the one with the most rows wins
  // (a small legend or look-up tab can have the same headers).
  let best: { t: Tab; g: Grid; cols: TsCols; rows: number; latest: string } | null = null;
  const recent = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const seen: string[] = [];
  const looked: string[] = [];
  // Once the time stamps tab is known, read only it (a full scan is many downloads); scan again only if it stops working.
  const remembered = !manual && known && settings.timesheet_tab ? tabs.find((t) => t.gid === known) : undefined;
  if (remembered) {
    try {
      const g = await read(remembered);
      const cols = timesheetColumns(g.disp);
      const sum = cols && timesheetRows(g.disp, cols, remembered.title);
      if (cols && sum && sum.rows.length && sum.latest >= recent) return { ...(await importTimesheet(store, g.disp, cols, remembered.title)), candidates: [`${remembered.title} (newest ${sum.latest})`], looked: [] };
    } catch { /* fall through to a full scan */ }
  }
  for (const t of order.slice(0, 25)) {
    let g: Grid;
    try { g = await read(t); } catch (e: any) { looked.push(`${t.title}: could not be read: ${e?.message || e}`); continue; }
    looked.push(`${t.title}: ${headerPreview(g.disp) || '(empty)'}`);
    const cols = timesheetColumns(g.disp);
    if (!cols) continue;
    const sum = timesheetRows(g.disp, cols, t.title);
    const rows = sum.rows.length;
    seen.push(`${t.title} (${rows} stamps${sum.latest ? `, newest ${sum.latest}` : ''})`);
    if (!rows) continue;
    // The tab with the newest time stamps wins (old copies and look-up tabs lose), then the one with more.
    if (!best || sum.latest > best.latest || (sum.latest === best.latest && rows > best.rows)) best = { t, g, cols, rows, latest: sum.latest };
  }
  if (best) {
    if (best.t.gid !== known || settings.timesheet_tab !== best.t.title) {
      await store.setSetting('timesheet_gid', String(best.t.gid));
      await store.setSetting('timesheet_tab', best.t.title);
    }
    return { ...(await importTimesheet(store, best.g.disp, best.cols, best.t.title)), candidates: seen, looked };
  }
  const found = looked.length ? ` Tabs found: ${looked.join(' • ').slice(0, 1500)}` : ' The list of tabs could not be read.';
  if (manual) throw new Error(`The saved time stamps tab has no Name / Time In / Time Out columns or could not be opened.${found}`);
  if (settings.timesheet_tab) await store.setSetting('timesheet_tab', '');
  const log = tabs.find((t) => t.gid === logGid) || { gid: logGid, title: '' };
  let g: Grid;
  try { g = await read(log); } catch (e: any) { throw new Error(`No tab with Name / Time In / Time Out columns was found, and the Discord log tab could not be read (${e?.message || e}).${found}`); }
  return { ...(await importTable(store, g.vals, g.disp, tz)), looked };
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
  // The day, when there is no date column: from the tab's name ("12/21") or a date written in the header row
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

async function importTimesheet(store: Store, disp: any[][], c: TsCols, title: string): Promise<Row> {
  const { rows } = timesheetRows(disp, c, title);
  const out = await importDiscordRows(store, rows, { via: `"${title}" tab`, replaceTimes: true });
  await store.setSetting('discord_last_sync', new Date().toISOString());
  return { ...out, rows: rows.length, tab: title };
}

async function importTable(store: Store, vals: any[][], disp: any[][], tz: string): Promise<Row> {
  if (vals.length < 2) { await store.setSetting('discord_last_sync', new Date().toISOString()); return { saved: 0, rows: 0 }; }
  const head = (disp[0] || []).map((h: any) => String(h).trim());
  const col: Record<string, number> = {};
  for (const k of Object.keys(GUESS)) { const i = head.findIndex((h) => GUESS[k].test(h)); if (i >= 0) col[k] = i; }
  if (col.name === undefined || col.timestamp === undefined) throw new Error(`Could not find the name and time stamp columns in: ${head.join(' | ')}`);
  const rows: Row[] = [];
  for (let r = Math.max(1, vals.length - LAST_ROWS); r < vals.length; r++) {
    const name = String(disp[r]?.[col.name] ?? '').trim();
    const v = vals[r]?.[col.timestamp];
    if (!name || v === '' || v == null) continue;
    const row: Row = { name, timestamp: typeof v === 'number' ? serialToIso(v, tz) : String(disp[r]?.[col.timestamp] ?? v).trim() };
    if (col.text !== undefined) row.text = String(disp[r]?.[col.text] ?? '');
    if (col.role !== undefined) row.role = String(disp[r]?.[col.role] ?? '');
    rows.push(row);
  }
  const out = await importDiscordRows(store, rows, { via: 'read automatically' });
  await store.setSetting('discord_last_sync', new Date().toISOString());
  return { ...out, rows: rows.length };
}

/** RFC 4180 CSV → rows of cells. */
function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
