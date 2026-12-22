import { lit, type Store, type Row } from '../db.ts';
import { openSheet, parseSaKey } from './googleSheet.ts';

/**
 * Trainee profiles from the sheet the Lead links: every tab is read, the rows that name the trainee (first and last
 * name) are found, and each filled cell goes to a section by its column heading (or, failing that, by its tab's name).
 */
export const PROFILE_SECTIONS = [
  ['Coaching Approach', /coaching\s*approach|how\s*to\s*coach|coaching\s*(style|tips?|notes?)|approach/i],
  ['Red Flags', /red\s*flag|flag|concern|warning|issue/i],
  ['Needs Improvement', /improve|weak|development|opportunit|growth|needs|gap|coach/i],
  ['Learning Curve Results', /learning\s*curve|\blc\b|curve|assessment|exam|test|result|score|grade|rating|%/i],
  ['Personality', /personality|disc\b|mbti|16\s*p|trait|temperament|behavio|attitude|enneagram/i],
  ['Recent Work Experiences', /experience|employ|work\s*history|previous|recent\s*work|job|company|position|role|years/i],
  ['Competencies', /competenc|skill|strength|proficien|abilit|knowledge|typing|wpm/i],
] as const;
const LINK_HEAD = /^(photo|picture|pic|resume|résumé|cv)\b/i;
const NAME_HEAD = /^(trainee|name|full\s*name|trainee\s*name|candidate|employee)$/i;

const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const sheetIdOf = (url: string) => /\/d\/([a-zA-Z0-9_-]{20,})/.exec(url)?.[1] || (/^[a-zA-Z0-9_-]{20,}$/.test(url.trim()) ? url.trim() : '');

export function sectionOf(heading: string, tab: string): string {
  for (const [name, re] of PROFILE_SECTIONS) if (re.test(heading)) return name;
  for (const [name, re] of PROFILE_SECTIONS) if (re.test(tab)) return name;
  return 'Other Details';
}

/** The profile rows of one trainee out of one tab's cells: the header row is the first row with 2+ filled cells. */
export function profileFromGrid(disp: any[][], tab: string, fullName: string): { section: string; label: string; value: string; tab: string }[] {
  const parts = fold(fullName).split(/[^a-z]+/).filter(Boolean);
  const first = parts[0], last = parts[parts.length - 1];
  if (!first) return [];
  const rows = disp.map((r) => (r || []).map((x: any) => String(x ?? '').trim()));
  const h = rows.findIndex((r) => r.filter(Boolean).length >= 2);
  if (h < 0) return [];
  const head = rows[h];
  const out: { section: string; label: string; value: string; tab: string }[] = [];
  for (const r of rows.slice(h + 1)) {
    const text = fold(r.join(' '));
    if (!text.includes(first) || !text.includes(last)) continue;
    r.forEach((v, j) => {
      if (!v) return;
      const label = head[j] || `Column ${j + 1}`;
      if (NAME_HEAD.test(label) || (fold(v).includes(first) && fold(v).includes(last) && v.length < 60 && !/^https?:/.test(v))) return;
      if (LINK_HEAD.test(label)) { out.push({ section: /photo|picture|pic/i.test(label) ? '_photo' : '_resume', label, value: v, tab }); return; }
      out.push({ section: sectionOf(label, tab), label, value: v, tab });
    });
  }
  return out;
}

/** Opens the profile sheet; when it can't, says how to share it (with the robot account's email when one is saved). */
export async function openProfileSheet(settings: Record<string, string>) {
  try { return await openSheet(settings, sheetIdOf(settings.profile_sheet_url || '')); }
  catch (e: any) {
    let robot = '';
    try { robot = settings.google_sa_key ? parseSaKey(settings.google_sa_key).client_email : ''; } catch { /* no key */ }
    throw new Error(`TrainerPulse can't open the profile sheet. In Google Sheets click Share, then ${robot ? `add ${robot} as a Viewer, or ` : ''}set General access to "Anyone with the link" (Viewer).${/quota|rate|5\d\d/i.test(String(e?.message)) ? ` (${e.message})` : ''}`);
  }
}

type Item = { section: string; label: string; value: string; tab: string };
const group = (items: Item[]) => {
  const sections: Record<string, { label: string; value: string; tab: string }[]> = {};
  for (const it of items) (sections[it.section] ||= []).push({ label: it.label, value: it.value, tab: it.tab });
  return sections;
};
/** The Learning Curve figure for the tracker: a score/result cell first, else the first Learning Curve cell. */
export function learningCurveOf(sections: Record<string, { label: string; value: string }[]>): string {
  const lc = sections['Learning Curve Results'] || [];
  return (lc.find((x) => /score|result|%|rating|grade|level/i.test(x.label)) || lc[0])?.value || '';
}

/** Reads every tab of the profile sheet once and saves each trainee's profile snapshot (one row per trainee). */
export async function syncProfiles(store: Store, only?: number): Promise<Row> {
  const settings = await store.getSettings();
  if (!settings.profile_sheet_url) return { linked: false, saved: 0 };
  const { tabs, read } = await openProfileSheet(settings);
  const grids: { title: string; disp: any[][] }[] = [];
  const errors: string[] = [];
  for (const tab of tabs.slice(0, 25)) {
    try { grids.push({ title: tab.title, disp: (await read(tab)).disp }); }
    catch (e: any) { errors.push(`${tab.title}: ${String(e?.message || e).slice(0, 120)}`); }
  }
  const trainees = (await store.db.prepare('SELECT id, full_name FROM trainees').all<Row>()).results.filter((t) => only === undefined || t.id === only);
  const now = new Date().toISOString();
  const out: Record<number, Record<string, Row[]>> = {};
  const rows: string[] = [], gone: number[] = [];
  for (const t of trainees) {
    const sections = group(grids.flatMap((g) => profileFromGrid(g.disp, g.title, String(t.full_name))));
    out[t.id] = sections;
    if (Object.keys(sections).length) rows.push(`(${[t.id, learningCurveOf(sections), JSON.stringify(sections), now].map(lit).join(',')})`);
    else gone.push(t.id);
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 50) stmts.push(store.db.prepare(`INSERT INTO trainee_profiles (trainee_id, learning_curve, sections, updated_at) VALUES ${rows.slice(i, i + 50).join(',')}
    ON CONFLICT(trainee_id) DO UPDATE SET learning_curve = excluded.learning_curve, sections = excluded.sections, updated_at = excluded.updated_at`));
  // a trainee no longer in the sheet loses the old snapshot
  if (gone.length) stmts.push(store.db.prepare(`DELETE FROM trainee_profiles WHERE trainee_id IN (${gone.join(',')})`));
  if (stmts.length) await store.batch(stmts);
  await store.setSetting('profile_synced_at', now);
  return { linked: true, saved: rows.length, tabs: tabs.length, errors, out, read_at: now };
}

/** One trainee's profile, read live (and saved as their snapshot). */
export async function traineeProfile(store: Store, traineeId: number): Promise<Row> {
  const settings = await store.getSettings();
  if (!settings.profile_sheet_url) return { linked: false, found: false, sections: {} };
  const r = await syncProfiles(store, traineeId);
  const sections = r.out?.[traineeId] || {};
  return { linked: true, found: Object.keys(sections).length > 0, sections, tabs: r.tabs, errors: r.errors, read_at: r.read_at };
}
