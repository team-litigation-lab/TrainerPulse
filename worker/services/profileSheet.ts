import type { Store, Row } from '../db.ts';
import { openSheet, parseSaKey } from './googleSheet.ts';

/**
 * Trainee profiles from the sheet the Lead links: every tab is read, the rows that name the trainee (first and last
 * name) are found, and each filled cell goes to a section by its column heading (or, failing that, by its tab's name).
 */
export const PROFILE_SECTIONS = [
  ['Red Flags', /red\s*flag|flag|concern|warning|issue/i],
  ['Needs Improvement', /improve|weak|development|opportunit|growth|needs|gap|coach/i],
  ['Learning Curve Results', /learning\s*curve|\blc\b|curve|assessment|exam|test|result|score|grade|rating|%/i],
  ['Personality', /personality|disc\b|mbti|16\s*p|trait|temperament|behavio|attitude|enneagram/i],
  ['Recent Work Experiences', /experience|employ|work\s*history|previous|recent\s*work|job|company|position|role|years/i],
  ['Competencies', /competenc|skill|strength|proficien|abilit|knowledge|typing|wpm/i],
] as const;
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
      if (NAME_HEAD.test(label) || (fold(v).includes(first) && fold(v).includes(last) && v.length < 60)) return;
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

export async function traineeProfile(store: Store, traineeId: number): Promise<Row> {
  const settings = await store.getSettings();
  const url = settings.profile_sheet_url || '';
  const t = await store.get('trainees', traineeId);
  if (!t) return { linked: !!url, found: false, sections: {} };
  if (!url) return { linked: false, found: false, sections: {} };
  const { tabs, read } = await openProfileSheet(settings);
  const items: Row[] = [];
  const errors: string[] = [];
  for (const tab of tabs.slice(0, 25)) {
    try { items.push(...profileFromGrid((await read(tab)).disp, tab.title, String(t.full_name))); }
    catch (e: any) { errors.push(`${tab.title}: ${String(e?.message || e).slice(0, 120)}`); }
  }
  const sections: Record<string, Row[]> = {};
  for (const it of items) (sections[it.section] ||= []).push({ label: it.label, value: it.value, tab: it.tab });
  return { linked: true, found: items.length > 0, sections, tabs: tabs.length, errors, read_at: new Date().toISOString() };
}
