import { lit, type Store, type Row } from '../db.ts';
import { learningCurveOf } from '../../src/lib/learningCurve.ts';
import { hasName, isNameOf, onlyName } from '../../src/lib/names.ts';
import { accessToken, openSheet, pacedGet, parseSaKey } from './googleSheet.ts';

/**
 * Trainee profiles from the sheet the Lead links: every tab is read, the rows that name the trainee (first and last
 * name) are found, and each filled cell goes to a section by its column heading (or, failing that, by its tab's name).
 */
export const PROFILE_SECTIONS = [
  ['Coaching Approach', /coaching\s*approach|how\s*to\s*coach|coaching\s*(style|tips?|notes?)|approach/i],
  ['Red Flags', /red\s*flag|flag|concern|warning|issue/i],
  ['Needs Improvement', /improve|weak|development|opportunit|growth|needs|gap|coach/i],
  ['Personality', /personality|\bdope\b|bird\s*type|\b(eagle|owl|peacock|dove)\b|disc\b|mbti|16\s*p|trait|temperament|behavio|attitude|enneagram/i],
  ['Learning Curve Results', /learning\s*curve|\blc\b|curve|vark|learning\s*style|assessment|exam|test|result|score|grade|rating|%/i],
  ['Recent Work Experiences', /experience|employ|work\s*history|previous|recent\s*work|job|company|position|role|years/i],
  ['Competencies', /competenc|skill|strength|proficien|abilit|knowledge|typing|wpm/i],
] as const;
const LINK_HEAD = /^(photo|picture|pic|resume|résumé|cv)\b/i;
const NAME_HEAD = /^((va|trainee|candidate|employee|agent|new\s*hire)(['’]?s)?|((va|trainee|candidate|employee|agent|new\s*hire|full|complete)(['’]?s)?\s*(full\s*)?)?name)$/i;
const SKIP_HEAD = /^(batch|cohort|batch\s*(no\.?|number|code)|#|no\.?|updated\s+as\s+of\b.*|last\s+updated\b.*)$/i; // already in TrainerPulse, or sheet notes

export const sheetIdOf = (url: string) => /\/d\/([a-zA-Z0-9_-]{20,})/.exec(url)?.[1] || (/^[a-zA-Z0-9_-]{20,}$/.test(url.trim()) ? url.trim() : '');

export function sectionOf(heading: string, tab: string): string {
  for (const [name, re] of PROFILE_SECTIONS) if (re.test(heading)) return name;
  // the tab's name decides only for a column with no heading
  if (/^Column \d+$/.test(heading)) for (const [name, re] of PROFILE_SECTIONS) if (re.test(tab)) return name;
  return 'Other Details';
}

const BIRD = /^(eagle|owl|peacock|dove)$/i;
const looksLikeName = (cell: string) => { const x = onlyName(cell); return /^[A-Za-zÀ-ÿ'".-]+(\s+[A-Za-zÀ-ÿ'".-]+)+$/.test(x) && x !== x.toUpperCase() && !NAME_HEAD.test(x); };

/**
 * Column labels from a header that can span several rows (for example "DOPE Personality Test" over "Bird Type" over
 * "Eagle | Owl | Peacock | Dove"): every header row's text for the column, a merged group heading carried right over
 * the columns under it. The header runs from the first row with 2+ filled cells to the first row that names a person, at
 * the latest to the row of the one it is read for (`mine`).
 */
export function headerLabels(rows: string[][], h: number, nameCol: number, mine: number): { labels: string[]; end: number } {
  // A row naming the birds is always the last heading row, whatever its name column says ("VA Name" looks like a name).
  const birdRow = rows.findIndex((r, i) => i >= h && i < h + 8 && r.filter((x) => BIRD.test(x || '')).length >= 3);
  let end = birdRow >= 0 ? birdRow + 1 : h + 1;
  if (birdRow < 0) while (end < mine && end < h + 5 && !(nameCol >= 0 && looksLikeName(rows[end][nameCol] || ''))) end++;
  const block = rows.slice(h, end).map((r) => [...r]);
  const width = Math.max(...rows.slice(h, Math.min(rows.length, end + 3)).map((r) => r.length), 0);
  const low = block[block.length - 1];
  for (let i = 0; i < block.length - 1; i++) {
    const r = block[i];
    // carry right under a merged heading; stop where a heading row above starts a new group
    for (let j = 1; j < width; j++) {
      const newGroup = rows.slice(h, h + i).some((above) => (above[j] || '').trim());
      if (!r[j] && r[j - 1] && low[j] && low[j - 1] && !newGroup) r[j] = r[j - 1];
    }
  }
  const labels: string[] = [];
  for (let j = 0; j < width; j++) {
    const parts: string[] = [];
    for (const r of block) { const v = (r[j] || '').trim(); if (v && !parts.includes(v)) parts.push(v); }
    labels.push(parts.join(' · '));
  }
  return { labels, end };
}

/** The DOPE bird type: the bird the sheet highlights, else the highest percentage. A tie of two names both birds. */
export function birdOf(items: { label: string; value: string }[], marked: string[] = []): string {
  const scored = items.map((x) => ({ bird: /\b(eagle|owl|peacock|dove)\b/i.exec(x.label)?.[1] || '', pct: parseFloat(x.value) })).filter((x) => x.bird && Number.isFinite(x.pct));
  const top = Math.max(...scored.map((x) => x.pct));
  const birds = marked.length ? marked : scored.filter((x) => x.pct === top).map((x) => x.bird);
  if (!birds.length || birds.length > 2) return '';
  const name = (b: string) => b[0].toUpperCase() + b.slice(1).toLowerCase();
  const pct = birds.map((b) => scored.find((x) => x.bird.toLowerCase() === b.toLowerCase())?.pct);
  const show = (n?: number) => (n === undefined ? '' : ` (${n}%)`);
  return pct.every((n) => n === pct[0]) ? birds.map(name).join(' / ') + show(pct[0]) : birds.map((b, i) => name(b) + show(pct[i])).join(' / ');
}

/**
 * The rows of a tab that are about one person: those with their name in the column that has the names, when a heading says
 * which one it is, otherwise in any cell. Another person's row that only mentions them, or has a name like theirs, is not one.
 */
export function rowsOf(rows: string[][], fullName: string): number[] {
  const cols = [...new Set(rows.slice(0, 10).flatMap((r) => r.flatMap((x, j) => (NAME_HEAD.test(x) ? [j] : []))))];
  const where = (is: (r: string[]) => boolean) => rows.flatMap((r, i) => (is(r) ? [i] : []));
  const ways = [
    () => where((r) => cols.some((j) => isNameOf(r[j], fullName))),
    () => where((r) => cols.some((j) => hasName(r[j], fullName))),
    () => where((r) => r.some((x) => x.length < 60 && isNameOf(x, fullName))),
  ];
  for (const way of ways) { const found = way(); if (found.length) return found; }
  return [];
}

/** The profile rows of one trainee out of one tab's cells (marked: the birds the sheet highlights for them, if known). */
export function profileFromGrid(disp: any[][], tab: string, fullName: string, marked?: string[]): { section: string; label: string; value: string; tab: string }[] {
  const rows = disp.map((r) => (r || []).map((x: any) => String(x ?? '').trim()));
  const h = rows.findIndex((r) => r.filter(Boolean).length >= 2);
  if (h < 0) return [];
  const isName = (v: string) => v.length < 60 && !/^https?:/.test(v) && hasName(v, fullName);
  const mine = rowsOf(rows, fullName).filter((i) => i > h);
  if (!mine.length) return [];
  const { labels, end } = headerLabels(rows, h, rows[mine[0]].findIndex(isName), mine[0]);
  const out: { section: string; label: string; value: string; tab: string }[] = [];
  for (const r of mine.filter((i) => i >= end).map((i) => rows[i])) {
    const before = out.length;
    r.forEach((v, j) => {
      if (!v) return;
      const label = labels[j] || `Column ${j + 1}`;
      if (NAME_HEAD.test(label) || SKIP_HEAD.test(label) || isName(v)) return;
      if (LINK_HEAD.test(label)) { out.push({ section: /photo|picture|pic/i.test(label) ? '_photo' : '_resume', label, value: v, tab }); return; }
      out.push({ section: sectionOf(label, tab), label, value: v, tab });
    });
    const hasBirds = labels.some((l) => /\b(eagle|owl|peacock|dove)\b/i.test(l));
    if (hasBirds) {
      const bird = birdOf(out.slice(before), marked);
      if (bird) out.splice(before, 0, { section: 'Personality', label: 'DOPE Bird Type', value: bird, tab });
    }
  }
  return out;
}

/** A tab's cells and background colors from the sheet's web view (merged cells spread over the columns they cover). */
export function htmlGrid(html: string): { text: string[][]; bg: string[][] } {
  const bgOf = new Map<string, string>();
  for (const m of html.matchAll(/\.(s\d+)\s*\{([^}]*)\}/g)) { const c = /background-color:\s*(#[0-9a-f]{3,6})/i.exec(m[2])?.[1]; if (c) bgOf.set(m[1], c.toLowerCase()); }
  const text: string[][] = [], bg: string[][] = [];
  const taken: boolean[][] = [];
  const dec = (x: string) => x.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  const body = html.slice(html.indexOf('<tbody') >= 0 ? html.indexOf('<tbody') : 0);
  let i = -1;
  for (const tr of body.split(/<tr\b[^>]*>/).slice(1)) {
    const row = tr.split(/<\/tr>/)[0];
    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)];
    if (!cells.length) continue;
    i++;
    text[i] ||= []; bg[i] ||= []; taken[i] ||= [];
    let j = 0;
    for (const c of cells) {
      while (taken[i][j]) j++;
      const cls = /class="([^"]*)"/.exec(c[1])?.[1].split(/\s+/).find((x) => bgOf.has(x)) || '';
      const cs = Number(/colspan="(\d+)"/.exec(c[1])?.[1] || 1), rs = Number(/rowspan="(\d+)"/.exec(c[1])?.[1] || 1);
      for (let a = 0; a < rs; a++) for (let b = 0; b < cs; b++) {
        const y = i + a, x = j + b;
        text[y] ||= []; bg[y] ||= []; taken[y] ||= [];
        taken[y][x] = true; bg[y][x] = bgOf.get(cls) || '';
        text[y][x] = a === 0 && b === 0 ? dec(c[2]) : '';
      }
      j += cs;
    }
  }
  return { text, bg };
}

/** How green a color is: 255 for pure green, 0 for white and gray, below 0 for red or yellow. */
const greenness = (hex: string) => {
  const h = hex.replace('#', ''); const f = h.length === 3 ? h.split('').map((x) => x + x).join('') : h;
  const [r, g, b] = [0, 2, 4].map((k) => parseInt(f.slice(k, k + 2), 16));
  return f.length === 6 ? g - Math.max(r, b) : 0;
};
/** Who the sheet highlights as which bird: the greenest cell(s) under Eagle / Owl / Peacock / Dove on each person's row. */
export function markedBirds(html: string): (fullName: string) => string[] | undefined {
  const { text, bg } = htmlGrid(html);
  let cols: [number, string][] = [];
  for (const r of text) { const c = r.map((x, j) => [j, x] as [number, string]).filter(([, x]) => BIRD.test(x || '')); if (c.length >= 3) { cols = c; break; } }
  return (fullName) => {
    const [i] = rowsOf(text.map((r) => Array.from(r || [], (x) => x || '')), fullName);
    if (i === undefined) return undefined;
    const green = cols.map(([j]) => greenness(bg[i]?.[j] || ''));
    const top = Math.max(...green);
    const hits = top >= 15 ? cols.filter((_, k) => green[k] > top * 0.6) : [];
    return hits.length < cols.length ? hits.map(([, bird]) => bird) : []; // a row that is green all over marks nobody
  };
}
async function birdMarks(settings: Record<string, string>, gid: number): Promise<((n: string) => string[] | undefined) | undefined> {
  try {
    const token = settings.google_sa_key ? await accessToken(parseSaKey(settings.google_sa_key)) : '';
    const res = await pacedGet(`https://docs.google.com/spreadsheets/d/${sheetIdOf(settings.profile_sheet_url || '')}/htmlview/sheet?headers=false&gid=${gid}`, token);
    if (!res.ok) return undefined;
    const html = await res.text();
    return htmlGrid(html).text.some((r) => r.filter((x) => BIRD.test(x || '')).length >= 3) ? markedBirds(html) : undefined;
  } catch { return undefined; }
}

/** Opens the profile sheet; when it can't, says how to share it (with the robot account's email when one is saved). */
export async function openProfileSheet(settings: Record<string, string>) {
  try { return await openSheet(settings, sheetIdOf(settings.profile_sheet_url || '')); }
  catch (e: any) {
    let robot = '';
    try { robot = settings.google_sa_key ? parseSaKey(settings.google_sa_key).client_email : ''; } catch { /* no key */ }
    throw new Error(`TrainerPulse can't open the profile sheet. ${robot ? `In Google Sheets click Share and add ${robot} as a Viewer.` : 'Save the robot account key first (Attendance → How To Connect), then share the sheet with it as a Viewer.'}${/quota|rate|limit|429|5\d\d/i.test(String(e?.message)) ? ` (${e.message})` : ''}`);
  }
}

type Item = { section: string; label: string; value: string; tab: string };
const group = (items: Item[]) => {
  const sections: Record<string, { label: string; value: string; tab: string }[]> = {};
  for (const it of items) (sections[it.section] ||= []).push({ label: it.label, value: it.value, tab: it.tab });
  return sections;
};
/** Only trainees still in training have a profile; one who leaves training loses it at the next sync. */
export const ACTIVE = "deployment_status = 'In Training'";

/** Reads every tab of the profile sheet once and saves each trainee's profile snapshot (one row per trainee). */
export async function syncProfiles(store: Store, only?: number): Promise<Row> {
  const settings = await store.getSettings();
  if (!settings.profile_sheet_url) return { linked: false, saved: 0 };
  // Trainees no longer in training (deployed, dropped, resigned…) lose their saved profile, even if the sheet can't be read.
  await store.db.prepare(`DELETE FROM trainee_profiles WHERE trainee_id NOT IN (SELECT id FROM trainees WHERE ${ACTIVE})`).run();
  const { tabs, read } = await openProfileSheet(settings);
  const grids: { title: string; disp: any[][]; marks?: (n: string) => string[] | undefined; unread?: boolean }[] = [];
  const errors: string[] = [], notes: string[] = [];
  for (const tab of tabs.slice(0, 25)) {
    try {
      const disp = (await read(tab)).disp;
      // A DOPE tab marks each person's bird by color, which only the sheet's web view shows.
      const birds = disp.slice(0, 8).some((r: any[]) => (r || []).filter((x) => BIRD.test(String(x ?? '').trim())).length >= 3);
      const marks = birds ? await birdMarks(settings, tab.gid) : undefined;
      if (birds && !marks) notes.push(`Tab "${tab.title}": the green bird highlights could not be read at the last sync, so the bird types saved before were kept.`);
      grids.push({ title: tab.title, disp, marks, unread: birds && !marks });
    }
    catch (e: any) { errors.push(`${tab.title}: ${String(e?.message || e).slice(0, 120)}`); }
  }
  const all = (await store.db.prepare(`SELECT id, full_name, ${ACTIVE} AS active FROM trainees`).all<Row>()).results;
  const trainees = all.filter((t) => t.active && (only === undefined || t.id === only));
  const before = new Map(grids.some((g) => g.unread) ? (await store.db.prepare('SELECT trainee_id, sections FROM trainee_profiles').all<Row>()).results.map((r) => [Number(r.trainee_id), String(r.sections || '{}')]) : []);
  /** One tab's items for a trainee; when its highlights could not be read, with the bird type saved last time. */
  const itemsOf = (g: (typeof grids)[number], t: Row): Item[] => {
    const items = profileFromGrid(g.disp, g.title, String(t.full_name), g.marks?.(String(t.full_name)));
    if (!g.unread || !items.length) return items;
    let old: Item | undefined;
    try { old = JSON.parse(before.get(Number(t.id)) || '{}').Personality?.find((x: Item) => x.label === 'DOPE Bird Type' && x.tab === g.title); } catch { /* none saved */ }
    return old ? [{ ...old, section: 'Personality' }, ...items.filter((x) => x.label !== 'DOPE Bird Type')] : items;
  };
  const now = new Date().toISOString();
  const out: Record<number, Record<string, Row[]>> = {};
  const rows: string[] = [], gone: number[] = [];
  for (const t of trainees) {
    const sections = group(grids.flatMap((g) => itemsOf(g, t)));
    out[t.id] = sections;
    if (Object.keys(sections).length) rows.push(`(${[t.id, learningCurveOf(sections), JSON.stringify(sections), now].map(lit).join(',')})`);
    else gone.push(t.id);
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 50) stmts.push(store.db.prepare(`INSERT INTO trainee_profiles (trainee_id, learning_curve, sections, updated_at) VALUES ${rows.slice(i, i + 50).join(',')}
    ON CONFLICT(trainee_id) DO UPDATE SET learning_curve = excluded.learning_curve, sections = excluded.sections, updated_at = excluded.updated_at`));
  // a trainee no longer in the sheet loses the old snapshot
  if (gone.length && !errors.length) stmts.push(store.db.prepare(`DELETE FROM trainee_profiles WHERE trainee_id IN (${gone.join(',')})`));
  if (stmts.length) await store.batch(stmts);
  await store.batch([store.settingStmt('profile_synced_at', now), store.settingStmt('profile_notes', notes.join('\n'))]);
  return { linked: true, saved: rows.length, tabs: tabs.length, errors, notes, out, read_at: now };
}

/** One trainee's profile, read live (and saved as their snapshot). */
export async function traineeProfile(store: Store, traineeId: number): Promise<Row> {
  const settings = await store.getSettings();
  if (!settings.profile_sheet_url) return { linked: false, found: false, sections: {} };
  const r = await syncProfiles(store, traineeId);
  const sections = r.out?.[traineeId] || {};
  return { linked: true, found: Object.keys(sections).length > 0, sections, tabs: r.tabs, errors: r.errors, read_at: r.read_at };
}
