/**
 * Pictures from each trainee's Requirements folder in Google Drive (DOPE, VARK, PC Specs, HS Running, MS License),
 * read-only with the robot account: the linked folder → … → "LSH Trainee folder – B112526 First Last" → Requirements.
 * Every folder shared with the robot that is named after a batch in training is read too, so the next batch needs no link.
 *
 * Only those and other test results are taken: by the file's name or, for a test with a plain name ("Screenshot 12.png"),
 * by the words Google itself reads in the picture. IDs, clearances, contracts and other papers in the folder are never
 * saved, listed or served, and the folders of people who are not in training are never opened. Trainees upload these
 * files themselves, so a file only ever leaves this Worker as a plain picture.
 */
import { hasName, nameWords } from '../../src/lib/names.ts';
import { HttpError, lit, type Row, type Store } from '../db.ts';
import { accessToken, parseSaKey } from './googleSheet.ts';
import { ACTIVE } from './profileSheet.ts';

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const DRIVES = 'supportsAllDrives=true&includeItemsFromAllDrives=true';
type File = { id: string; name: string; mimeType: string; parents?: string[]; modifiedTime?: string };

export const folderIdOf = (link: string) => /\/folders\/([\w-]{10,})/.exec(link)?.[1] || /[?&]id=([\w-]{10,})/.exec(link)?.[1] || (/^[\w-]{20,}$/.test(link.trim()) ? link.trim() : '');

/** A file name as plain words: "VARKResult_Maria.png" → "VARK Result Maria png". */
export const words = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim();

/** IDs, clearances, health, money and contract papers, in English or Spanish: never shown, whatever else the name says. */
const PRIVATE = /\bids?\b|identification|identidad|\bdni\b|cedula|passport|pasaporte|licen[cs]|clearance|antecedentes|\bnbi\b|police|barangay|\bbrgy\b|\bsss\b|\btin\b|\bbir\b|\brtn\b|phil ?health|pag ?ibig|\bhdmf\b|\bumid\b|\bprc\b|\bvoter|birth|nacimiento|marriage|\bpsa\b|\bnso\b|diploma|transcript|\btor\b|certificate|contract|contrato|agreement|\bnda\b|\boffer\b|\bbank|account|pay ?(slip|roll)|medical|\bdrug|x ?ray|\bneuro|psychiatr|fit to work|health|vaccin|signature|utility|\bbills?\b|address/i;
/** "MS License" is the trainee's Microsoft license, not an ID. */
const MS_LICENSE = /\b(?:ms|microsoft|windows|office|outlook|[mo] ?365)(?: (?:ms|office|365|20\d\d|1[01]|home|pro|professional|business|basic|standard|student|apps?|word|excel|outlook|teams|windows|product))* licen[cs]es?\b/i;
export const isPrivatePaper = (name: string) => PRIVATE.test(words(name).replace(MS_LICENSE, ' '));

type Test = { section: string; label: string };
const DOPE: Test = { section: 'Personality', label: 'DOPE Personality Test' };
const VARK: Test = { section: 'Learning Curve Results', label: 'VARK Learning Style Test' };
const BOTH: Test = { section: 'Personality', label: 'DOPE and VARK Tests' };
const SETUP = 'PC Specs and Setup';
/** Which test or setup picture a file name says it is, if any. */
export function testOf(name: string): Test | null {
  if (isPrivatePaper(name)) return null;
  const w = words(name);
  const dope = /\bdope|\bbird (type|test|personality|result)|\b(eagle|owl|peacock|dove)\b/i.test(w), vark = /\bvark|learning (style|type)/i.test(w);
  if (dope || vark) return dope && vark ? BOTH : dope ? DOPE : VARK;
  if (/personalit|\bmbti\b|\bdisc\b|enneagram|temperament/i.test(w)) return { section: 'Personality', label: 'Personality Test' };
  if (/\btyping|\bwpm\b/i.test(w)) return { section: 'Competencies', label: 'Typing Test' };
  if (/\b(skills?|english|grammar|aptitude|cognitive|logic|logical|excel|computer) (test|exam|assessment|result|score)/i.test(w)) return { section: 'Competencies', label: 'Skills Test' };
  if (/\bspecs?\b|\bspecifications?\b|\b(pc|laptop|computer|desktop|system|device) info(rmation)?\b|\bdxdiag\b/i.test(w)) return { section: SETUP, label: 'PC Specs' };
  if (/\bspeed ?test|\binternet speed/i.test(w)) return { section: SETUP, label: 'Internet Speed Test' };
  if (/\bhub ?staff\b|\bhs (running|tracker|timer|app)\b|^hs( \d+)? (png|jpe?g|webp|heic|pdf)$/i.test(w)) return { section: SETUP, label: 'HS Running' };
  if (MS_LICENSE.test(w)) return { section: SETUP, label: 'MS License' };
  return null;
}
const isResume = (name: string) => /\bresume|\bcv\b|curriculum|hoja de vida/i.test(words(name)) && !isPrivatePaper(name);

const get = (url: string, token: string) => fetch(url, { headers: { Authorization: `Bearer ${token}` } });

async function list(q: string, token: string): Promise<File[]> {
  const out: File[] = [];
  for (let page = '', n = 0; n < 5; n++) {
    const r = await get(`${API}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType,parents,modifiedTime)&pageSize=1000&${DRIVES}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, token);
    const j = await r.json<any>().catch(() => ({}));
    if (!r.ok) throw new Error(`Google Drive answered ${r.status}${j?.error?.message ? `: ${String(j.error.message).slice(0, 160)}` : ''}`);
    out.push(...(j.files || []));
    page = j.nextPageToken || '';
    if (!page) break;
  }
  return out;
}

/** The robot's sign-in, and whether Google answers a question about several folders at once properly (unknown at first). */
type Drive = { token: string; several?: boolean };
/**
 * What is directly inside these folders. Google sometimes answers a question about several folders at once with
 * nothing, or without saying which folder a file is in; the folders are then asked about one at a time.
 */
async function inside(d: Drive, ids: string[], more = ''): Promise<File[]> {
  const out: File[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const some = ids.slice(i, i + 40);
    if (some.length > 1 && d.several !== false) {
      const got = await list(`trashed = false and (${some.map((id) => `'${id}' in parents`).join(' or ')})${more}`, d.token);
      if (got.length && got.every((f) => f.parents?.length)) { d.several = true; out.push(...got); continue; }
      if (!got.length && d.several) continue; // really empty
    }
    const each: File[] = [];
    for (let k = 0; k < some.length; k += 6) each.push(...(await Promise.all(some.slice(k, k + 6).map(async (id) => (await list(`trashed = false and '${id}' in parents${more}`, d.token)).map((f) => ({ ...f, parents: [id] }))))).flat());
    if (each.length && some.length > 1 && !d.several) d.several = false;
    out.push(...each);
  }
  return out;
}

/** A batch's code as folder names have it: "B112526". */
const codeOf = (x: unknown) => (/\b[a-z]{0,3}\d{5,8}\b/i.exec(String(x || ''))?.[0] || '').toUpperCase();
/** Does the name have nothing in it but these words, a batch's code and what such folders are usually called? */
const onlyHas = (name: string, own: string[]) => nameWords(name.toUpperCase().replace(codeOf(name), ' ')).every((w) => own.includes(w) || /^(the|of|for|in|lsh|new|batch|class|folders?|trainees?|training|hires?)$/.test(w));

const PICTURE = /^image\/(?!svg)/;
const PAPER = /^application\/pdf$|google-apps\.document$|wordprocessingml\.document$|^application\/msword$/;

export type ScreenshotStatus = { at: string; folders?: string[]; error?: string; people?: number; shown?: number; pictures?: number; no_folder?: string[]; no_requirements?: string[]; missing?: Record<string, string[]>; unnamed?: Record<string, number> };

/** Finds each trainee-in-training's test and setup pictures and saves which files they are (not the pictures themselves). */
export async function syncScreenshots(store: Store): Promise<ScreenshotStatus> {
  const settings = await store.getSettings();
  // A trainee who leaves training loses them, even when Drive can't be read.
  await store.db.prepare(`DELETE FROM trainee_screenshots WHERE trainee_id NOT IN (SELECT id FROM trainees WHERE ${ACTIVE})`).run();
  const done = async (s: Omit<ScreenshotStatus, 'at'>) => { const status = { at: new Date().toISOString(), ...s }; await store.setSetting('req_status', JSON.stringify(status)); return status; };
  const root = folderIdOf(settings.req_folder_url || '');
  if (!root) { await store.db.prepare('DELETE FROM trainee_screenshots').run(); await store.setSetting('req_status', ''); return { at: new Date().toISOString() }; }
  if (!settings.google_sa_key) return done({ error: 'Save the robot account key first (Attendance → How To Connect).' });
  try {
    const sa = parseSaKey(settings.google_sa_key), token = await accessToken(sa), d: Drive = { token };
    const r = await get(`${API}/${root}?fields=id,name,mimeType&supportsAllDrives=true`, token);
    if (r.status === 404 || r.status === 403) {
      const why = String((await r.json<any>().catch(() => ({})))?.error?.message || '');
      await store.db.prepare('DELETE FROM trainee_screenshots').run(); // no longer shared with TrainerPulse
      return done({ error: `TrainerPulse can't open the folder yet. In Google Drive, share it as a Viewer with ${sa.client_email}.${/disabled|has not been used/i.test(why) ? ' (The Google Drive API is off in the robot\'s Google project.)' : ''}` });
    }
    if (!r.ok) throw new Error(`Google Drive answered ${r.status}`);
    const top = await r.json<File>();
    if (top.mimeType !== FOLDER) return done({ error: 'That link is a file, not a folder.' });

    const people = (await store.db.prepare(`SELECT id, full_name, (SELECT name || ' ' || COALESCE(external_portal_id, '') FROM cohorts c WHERE c.id = cohort_id) AS batch FROM trainees WHERE ${ACTIVE} ORDER BY id`).all<Row>()).results;
    // 1. Each trainee's own folder: named after their batch and shared with the robot, wherever it is in Drive, or down
    //    from the linked folder and the shared batch folders. Another person's folder is not opened.
    const codes = [...new Set(people.map((t) => codeOf(t.batch)).filter(Boolean))].slice(0, 12);
    const named = codes.length ? await list(`trashed = false and mimeType = '${FOLDER}' and (${codes.map((c) => `name contains '${c}'`).join(' or ')})`, token) : [];
    const batches = named.filter((f) => f.id !== root && onlyHas(f.name, []));
    const theirs = new Map<string, { who: number; name: string; right: boolean }>(); // right: the folder's name has the trainee's batch in it
    const ownerIn = (f: File) => {
      const same = people.filter((t) => hasName(f.name, t.full_name)), code = codeOf(f.name);
      const who = same.find((t) => code && codeOf(t.batch) === code) || same[0];
      return who && { who: Number(who.id), name: String(who.full_name), right: !!code && codeOf(who.batch) === code };
    };
    // (their other folders are named after them too: "B112526 - First Last - Typing Tests")
    for (const f of named) { const own = ownerIn(f); if (own && (/trainee\s*folder/i.test(f.name) || onlyHas(f.name, nameWords(own.name)))) theirs.set(f.id, own); }
    const allFound = () => people.every((t) => [...theirs.values()].some((x) => x.right && x.who === Number(t.id)));
    let level = [root, ...batches.map((f) => f.id)];
    const seen = new Set(level);
    for (let depth = 0; depth < 4 && level.length && !allFound(); depth++) {
      const next: string[] = [];
      for (const f of await inside(d, level, ` and mimeType = '${FOLDER}'`)) {
        const own = ownerIn(f);
        if (own) theirs.set(f.id, own);
        else if (!/trainee\s*folder\s*[-–—]/i.test(f.name) && !seen.has(f.id)) { seen.add(f.id); next.push(f.id); }
      }
      level = next.slice(0, 160);
    }
    // someone who was in an earlier batch too: only the folder of the batch they are in now
    const ownerOf = new Map([...theirs].filter(([, x]) => x.right || ![...theirs.values()].some((y) => y.who === x.who && y.right)).map(([id, x]) => [id, x.who]));
    // 2. Their Requirements folders, and the folders in those (never one named as an ID or another private paper).
    const reqs = new Map<string, { who: number; name: string }>();
    const parentOf = (f: File, of: Map<string, unknown>) => f.parents?.find((p) => of.has(p)) || '';
    // where folders can only be asked about one at a time, one question by name takes fewer calls (Cloudflare allows 50 a run)
    const subs = await (d.several === false ? list(`trashed = false and mimeType = '${FOLDER}' and name contains 'Requirement'`, token) : inside(d, [...ownerOf.keys()], ` and mimeType = '${FOLDER}'`));
    for (const f of subs) { const who = ownerOf.get(parentOf(f, ownerOf)); if (who && /requirement/i.test(f.name)) reqs.set(f.id, { who, name: '' }); }
    // Each folder is one call of the 50 that Cloudflare allows a run: too many of them would stop the rest of the job.
    const oneByOne = (n: number) => { if (d.several === false && n > 20) throw new Error('Google answers for one folder at a time just now, and there are too many of them for one run. The pictures found before are still shown'); };
    oneByOne(reqs.size);
    const found: (File & { who: number; full: string })[] = [];
    const deeper = new Map<string, { who: number; name: string }>();
    for (const f of await inside(d, [...reqs.keys()])) {
      const at = reqs.get(parentOf(f, reqs));
      if (!at) continue;
      if (f.mimeType === FOLDER) { if (!isPrivatePaper(f.name)) deeper.set(f.id, { who: at.who, name: f.name }); }
      else found.push({ ...f, who: at.who, full: f.name });
    }
    oneByOne(reqs.size + deeper.size);
    for (const f of await inside(d, [...deeper.keys()])) { const at = deeper.get(parentOf(f, deeper)); if (at && f.mimeType !== FOLDER) found.push({ ...f, who: at.who, full: `${at.name} ${f.name}` }); }
    // 3. Which of the files are test results or setup pictures.
    const keep: { who: number; file: File; test: Test }[] = [];
    const plain: typeof found = [];
    for (const f of found) {
      const pic = PICTURE.test(f.mimeType);
      if ((!pic && !PAPER.test(f.mimeType)) || isPrivatePaper(f.full)) continue;
      const test = testOf(f.full);
      if (test) keep.push({ who: f.who, file: f, test });
      else if (isResume(f.full)) keep.push({ who: f.who, file: f, test: { section: '_resume', label: 'Resume' } }); // only for the trainee's photo
      else if (pic) plain.push(f);
    }
    const unnamed: Record<string, number> = {};
    if (plain.length) {
      // Pictures whose names don't say: ask Google which of them have the tests' own words in them.
      const holders = [...new Set(plain.flatMap((f) => f.parents || []))].slice(0, 40);
      const images = ` and mimeType contains 'image/' and `;
      const having = (text: string) => (d.several === false ? list(`trashed = false${images}${text}`, token) : inside(d, holders, images + text)).then((x) => new Set(x.map((f) => f.id)), () => new Set<string>());
      const [vark, dope] = await Promise.all([
        having("(fullText contains 'VARK' or fullText contains 'kinesthetic')"),
        having("fullText contains 'peacock' and (fullText contains 'dove' or fullText contains 'owl' or fullText contains 'eagle')"),
      ]);
      for (const f of plain) {
        const test = dope.has(f.id) && vark.has(f.id) ? BOTH : dope.has(f.id) ? DOPE : vark.has(f.id) ? VARK : null;
        if (test) keep.push({ who: f.who, file: f, test });
        else { const n = String(people.find((t) => Number(t.id) === f.who)?.full_name || ''); unnamed[n] = (unnamed[n] || 0) + 1; }
      }
    }
    // 4. Save them: at most twelve per trainee, the newest first.
    const count = new Map<number, number>();
    const rows = keep.sort((a, b) => String(b.file.modifiedTime).localeCompare(String(a.file.modifiedTime))).filter((k) => { const n = (count.get(k.who) || 0) + 1; count.set(k.who, n); return n <= 12; });
    const stmts: D1PreparedStatement[] = [store.db.prepare(rows.length ? `DELETE FROM trainee_screenshots WHERE trainee_id || ':' || file_id NOT IN (${rows.map((k) => lit(`${k.who}:${k.file.id}`)).join(',')})` : 'DELETE FROM trainee_screenshots')];
    if (rows.length) stmts.push(store.db.prepare(`INSERT INTO trainee_screenshots (trainee_id, file_id, section, label, mime, modified_at) VALUES ${rows.map((k) => `(${[k.who, k.file.id, k.test.section, k.test.label, k.file.mimeType, k.file.modifiedTime || ''].map(lit).join(',')})`).join(',')}
      ON CONFLICT(trainee_id, file_id) DO UPDATE SET section = excluded.section, label = excluded.label, mime = excluded.mime, modified_at = excluded.modified_at`));
    await store.batch(stmts);
    const names = (keepIf: (id: number) => boolean) => people.filter((t) => keepIf(Number(t.id))).map((t) => String(t.full_name));
    const hasFolder = new Set(ownerOf.values()), hasReq = new Set([...reqs.values()].map((x) => x.who)), pictures = rows.filter((k) => k.test.section !== '_resume');
    // the pictures every trainee should have
    const missing: Record<string, string[]> = {};
    for (const t of people.filter((x) => hasReq.has(Number(x.id)))) {
      const mine = pictures.filter((k) => k.who === Number(t.id)).map((k) => k.test.label).join(' ');
      const not = ['DOPE', 'VARK', 'PC Specs'].filter((x) => !mine.includes(x));
      if (not.length) missing[String(t.full_name)] = not;
    }
    return done({
      folders: [...new Set([top.name, ...batches.map((f) => f.name)])], people: people.length, shown: new Set(pictures.map((k) => k.who)).size, pictures: pictures.length,
      no_folder: names((id) => !hasFolder.has(id)), no_requirements: names((id) => hasFolder.has(id) && !hasReq.has(id)), missing, unnamed,
    });
  } catch (e: any) { return done({ error: `The Requirements folders could not be read: ${String(e?.message || e).slice(0, 200)}` }); }
}

/** The newest resume in the Requirements folder of one trainee, or of each (null). */
export const resumesOf = (store: Store, traineeId: number | null) =>
  store.db.prepare("SELECT trainee_id, file_id FROM trainee_screenshots WHERE section = '_resume' AND trainee_id = COALESCE(?, trainee_id) ORDER BY modified_at").bind(traineeId);
/** Where a trainee's photo comes from: the links in the profile sheet, else the resume in their Requirements folder. */
export function photoLinks(sections: Row, resumes: Row[], traineeId: number): { photo: string; resume: string } {
  const mine = resumes.filter((r) => Number(r.trainee_id) === traineeId).pop();
  return { photo: String(sections._photo?.[0]?.value || ''), resume: String(sections._resume?.[0]?.value || '') || (mine ? `https://drive.google.com/file/d/${mine.file_id}` : '') };
}

const SAFE = /^image\/(png|jpe?g|gif|webp)$/;
/** One saved screenshot as a picture: Drive's own light preview, or (full) the original when a browser can show it. */
export async function screenshotImage(store: Store, id: number, full: boolean): Promise<Response> {
  const row = await store.db.prepare(`SELECT s.file_id, s.mime FROM trainee_screenshots s JOIN trainees t ON t.id = s.trainee_id WHERE s.id = ? AND s.section <> '_resume' AND t.${ACTIVE}`).bind(id).first<Row>();
  if (!row) throw new HttpError(404, 'No such screenshot.');
  const token = await accessToken(parseSaKey((await store.getSettings()).google_sa_key || ''));
  const original = SAFE.test(String(row.mime)) ? `${API}/${row.file_id}?alt=media&supportsAllDrives=true` : '';
  const sources = full && original ? [original] : [];
  if (!sources.length) {
    const meta = await get(`${API}/${row.file_id}?fields=thumbnailLink,trashed&supportsAllDrives=true`, token);
    const m = meta.ok ? await meta.json<any>() : {};
    if (!meta.ok || m.trashed) throw new HttpError(404, 'This screenshot is no longer in the Requirements folder.');
    const link = String(m.thumbnailLink || '').replace(/=s\d+(?=$|&|-)/, full ? '=s2000' : '=s900');
    // the robot's sign-in only ever goes to Google
    if (/^https:\/\/([\w-]+\.)*(googleusercontent|google)\.com\//.test(link)) sources.push(link, `${link}#open`); // #open: some preview links work only without a sign-in
    if (original) sources.push(original);
  }
  for (const url of sources) {
    const r = await (url.endsWith('#open') ? fetch(url.slice(0, -5)) : get(url, token));
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (r.ok && SAFE.test(type)) return new Response(r.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
    await r.body?.cancel();
  }
  throw new HttpError(404, 'Google Drive has no preview of this file.');
}
