/**
 * Reads the Discord attendance sheet straight from Google, with no script in the sheet.
 *
 * TrainerPulse signs in as a Google service account (its JSON key is saved in settings as google_sa_key, a
 * secret) and reads with the Sheets API, read-only. The sheet's owner or an editor shares it with the service
 * account's email as a Viewer, once. Rows go through the same importer the old script used.
 */
import type { Row, Store } from '../db.ts';
import { importDiscordRows } from '../discord.ts';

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
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000,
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

async function gget(url: string, token: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const out: any = await res.json().catch(() => ({}));
  if (res.status === 403 || res.status === 404) throw new Error('The service account cannot open the Discord sheet yet. Share the sheet with its email as a Viewer.');
  if (!res.ok) throw new Error(`Google Sheets: ${out?.error?.message || res.status}`);
  return out;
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

/** Reads the newest rows of the Discord sheet and saves trainee Time Ins / Time Outs. */
export async function pullDiscordSheet(store: Store): Promise<Row> {
  const settings = await store.getSettings();
  const id = settings.discord_sheet_id || DISCORD_SHEET_ID;
  const gid = Number(settings.discord_sheet_gid || DISCORD_SHEET_GID);
  if (!settings.google_sa_key) {
    // No key: read the sheet the way a browser would when it is shared "Anyone with the link → Viewer".
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`, { redirect: 'follow' });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !/csv/.test(type)) throw new Error('The Discord sheet is private. An editor opens it → Share → General access: "Anyone with the link" → Viewer. TrainerPulse then reads it on its own.');
    const table = parseCsv(await res.text());
    return importTable(store, table, table, settings.attendance_tz || 'America/New_York');
  }
  const sa = parseSaKey(settings.google_sa_key);
  const token = await accessToken(sa);
  const meta = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.timeZone,sheets.properties(sheetId,title)`, token);
  const tab = (meta.sheets || []).find((x: any) => x.properties.sheetId === gid) || meta.sheets?.[0];
  if (!tab) throw new Error('The Discord sheet has no tabs.');
  const tz = meta.properties?.timeZone || settings.attendance_tz || 'America/New_York';
  const range = encodeURIComponent(`'${String(tab.properties.title).replace(/'/g, "''")}'`);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}`;
  const [raw, shown] = await Promise.all([
    gget(`${base}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, token),
    gget(`${base}?valueRenderOption=FORMATTED_VALUE`, token),
  ]);
  return importTable(store, raw.values || [], shown.values || [], tz);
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
