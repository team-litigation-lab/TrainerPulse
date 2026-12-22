/**
 * Each trainee's scores from every training course, read-only from the courses' shared KV (COURSE_KV): the same
 * numbers the Portal's Grades Report shows. A course keeps one record per trainee under "<prefix>trainee:<name--batch>";
 * its score is the average of the graders' averages (Knowledge Checks, Practice, Surprise Tasks, Role-plays).
 * Only TrainerPulse's own trainees' records are read. Nothing is ever written to the KV.
 * A score a trainer entered (hand_score, for Litigation and anything the Portal has no score for) is never touched here.
 */
import { isRefresher } from '../../src/lib/refreshers.ts';
import { lit, type Row, type Store } from '../db.ts';

export const COURSES = [
  { id: 'ft', name: 'Foundational', prefix: 'ft:', days: 8, unit: 'lessons' },
  { id: 'md', name: 'Medsum & Demand', prefix: 'md:', days: 5 },
  { id: 'cs', name: 'Settlement & Liens', prefix: 'cs:', days: 5 },
  { id: 'cm', name: 'Case Management', prefix: 'cm:', days: 5, dayIds: [11, 12, 13, 14, 15] },
  { id: 'eapa', name: 'EA / PA', prefix: '', days: 10 },
  { id: 'pd', name: 'PD Claims', prefix: 'pd:', days: 5 },
  { id: 'ln', name: 'Lien Negotiator', prefix: 'ln:', days: 3 },
] as const;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const avg = (xs: unknown[]) => { const v = xs.filter(num); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
const words = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean);
/** A name's first and last word: what the Portal's records and TrainerPulse's trainees are matched by. */
export const ends = (s: string) => { const w = words(s); return w.length ? `${w[0]} ${w[w.length - 1]}` : ''; };

/** A course record's scores, as the Portal's program-progress summarizes it. */
export function scoreOf(rec: any, c: (typeof COURSES)[number]) {
  const dp = rec.dayProgress || {}, pp = rec.practiceProgress || {};
  const ids = 'dayIds' in c ? c.dayIds : Array.from({ length: c.days }, (_, i) => i + 1);
  const days = ids.map((id) => dp[id] || dp[String(id)] || {});
  const cf = Object.values((rec.caseFlow && rec.caseFlow.days) || {}).flatMap((x: any) => Object.values((x && x.modules) || {}))
    .map((m: any) => (m && (num(m.c) ? m.c : num(m.a) ? m.a : null))).filter(num);
  const kc = avg(days.map((p: any) => p.score));
  const practice = avg(Object.values(pp).map((v: any) => v && v.bestScore).concat(cf));
  const task = avg(Object.values(dp).map((p: any) => p && p.surpriseTaskScore));
  const roleplay = avg((rec.roleplayHistory || []).map((h: any) => h && h.score));
  return { score: avg([kc, practice, task, roleplay]), kc, practice, task, roleplay, done: days.filter((p: any) => p.done).length, total: c.days };
}

/** The days (YYYY-MM-DD) a trainee first opened a course and last worked in it, and whether they finished it, by "trainee id|course". */
export type Seen = Map<string, { first: string; last: string; done: boolean }>;

/**
 * `look`: ask each course which records there are. That is limited to 1,000 questions a day (see lshPortal.ts), so between
 * two looks the records found the last time are read again, and nothing is asked.
 */
export async function syncCourseScores(store: Store, kv: KVNamespace, tz = 'America/New_York', look = true): Promise<{ saved: number; reads: number; seen: Seen; problem: string }> {
  const seen: Seen = new Map();
  let known: Record<string, string[]> = {}, asked = false, problem = '';
  try { known = JSON.parse((await store.getSettings()).course_keys || '{}') || {}; } catch { /* looked for again */ }
  const dayOf = (at: unknown) => { const t = new Date(String(at || '')); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-CA', { timeZone: tz }); };
  const { trainees, cohorts } = await store.people();
  const live = new Set(cohorts.filter((c) => c.status !== 'Completed').map((c) => c.id));
  const mine = trainees.filter((t) => live.has(t.cohort_id) || isRefresher(t));
  const byEnds = new Map<string, Row[]>();
  for (const t of mine) { const k = ends(t.full_name); byEnds.set(k, [...(byEnds.get(k) || []), t]); }
  const batchOf = new Map(cohorts.map((c) => [c.id, String(c.external_portal_id || c.name || '').toLowerCase()]));
  let reads = 0;
  const rows: string[] = [];
  const find = async (prefix: string): Promise<string[]> => {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      reads++;
      const page = await kv.list({ prefix, cursor, limit: 1000 });
      page.keys.forEach((k) => keys.push(k.name));
      cursor = page.list_complete ? undefined : (page as any).cursor;
    } while (cursor && reads < 60);
    // "oriel-gilo-canoy--B112526": the name part, matched by first and last name to a TrainerPulse trainee.
    return keys.filter((k) => byEnds.has(ends(k.slice(prefix.length).split('--')[0].replace(/-/g, ' ')))).slice(0, 120);
  };
  for (const c of COURSES) {
    if (look || !Array.isArray(known[c.id])) {
      // no answer (the day's questions are used up): the records known so far are still read
      try { known[c.id] = await find(`${c.prefix}trainee:`); asked = true; }
      catch (e: any) { problem = String(e?.message || e).slice(0, 120); if (!Array.isArray(known[c.id])) continue; }
    }
    const wanted = known[c.id];
    reads += wanted.length;
    const recs = await Promise.all(wanted.map((k) => kv.get(k, 'json').catch(() => null) as Promise<any>));
    const best = new Map<number, { s: ReturnType<typeof scoreOf>; sameBatch: boolean; rec: any }>();
    for (const rec of recs) {
      if (!rec || typeof rec !== 'object' || rec.archived || rec.rejected) continue;
      const name = String(rec.name || [rec.firstName, rec.lastName].filter(Boolean).join(' '));
      const cands = byEnds.get(ends(name)) || [];
      const batch = String(rec.batch || '').toLowerCase();
      const t = cands.find((x) => batch && batchOf.get(x.cohort_id) === batch) || (cands.length === 1 ? cands[0] : null);
      if (!t) continue;
      const s = scoreOf(rec, c);
      const sameBatch = !!batch && batchOf.get(t.cohort_id) === batch;
      const was = best.get(t.id);
      // the record from the trainee's own batch wins, then the one with more done
      if (!was || (sameBatch && !was.sameBatch) || (sameBatch === was.sameBatch && s.done > was.s.done)) best.set(t.id, { s, sameBatch, rec });
    }
    const now = new Date().toISOString();
    for (const [id, { s, rec }] of best) {
      rows.push(`(${[id, c.id, s.score, s.kc, s.practice, s.task, s.roleplay, s.done, s.total, now].map(lit).join(',')})`);
      seen.set(`${id}|${c.id}`, { first: dayOf(rec.registeredAt), last: dayOf(rec.lastActive), done: s.total > 0 && s.done >= s.total });
    }
  }
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    stmts.push(store.db.prepare(`INSERT INTO course_scores (trainee_id, course, score, kc, practice, task, roleplay, done, total, updated_at) VALUES ${rows.slice(i, i + 100).join(',')}
      ON CONFLICT(trainee_id, course) DO UPDATE SET score = excluded.score, kc = excluded.kc, practice = excluded.practice, task = excluded.task,
      roleplay = excluded.roleplay, done = excluded.done, total = excluded.total, updated_at = excluded.updated_at`));
  }
  if (stmts.length) await store.batch(stmts);
  if (asked) await store.setSetting('course_keys', JSON.stringify(known));
  return { saved: rows.length, reads, seen, problem };
}
