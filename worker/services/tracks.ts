/**
 * Which training a batch is really on, read from the Portal: when most of a batch works in a course, that training starts
 * on the calendar that day, and the one before it runs until then. What was seen stays (cohorts.tracks), so nothing jumps
 * back when a trainee is away. A start set by hand in Training Days is never moved.
 *
 * Litigation is not on the Portal (it is still taught from the deck): it follows Foundational and runs until the batch
 * starts the next course. A time stamp on those days means the trainee is in Litigation.
 */
import { isWorkday, LITIGATION, overridesOf, scheduleOf, setRules, tracksOf, type Stage, type StageKey } from '../../src/lib/program.ts';
import type { Row, Store } from '../db.ts';
import type { Seen } from './courseScores.ts';

/** The training to move, and the day it started, if the Portal shows another day than the batch's calendar. */
export function nextTrack(c: Row, team: Row[], seen: Seen, today: string): { stage: Stage; date: string } | null {
  const stages = scheduleOf(c).filter((s) => s.days.length);
  const at = stages.reduce((n, s, i) => (s.start <= today ? i : n), -1);
  if (at < 0 || !team.length) return null;
  const most = Math.floor(team.length / 2) + 1;
  const days = (course: string, what: 'first' | 'last') => team.map((t) => seen.get(`${t.id}|${course}`)?.[what] || '').filter(Boolean).sort();
  const follows = (s?: Stage) => !!s && s.by === 'plan' && s.course !== LITIGATION;
  const now = stages[at], next = stages[at + 1];
  // They opened a course later than planned: until then it was still the training before it. Looks back over trainings
  // planned for by now that nobody opened, to the last one with a known start.
  for (let i = at; i > 0 && follows(stages[i]); i--) {
    const opened = days(stages[i].course, 'first')[most - 1];
    if (!opened) continue;
    if (opened > stages[i].start && opened <= today) return { stage: stages[i], date: opened };
    break;
  }
  // They already work in the next one's course, at least half way through this one.
  const half = now.days[Math.ceil(now.days.length / 2)];
  if (follows(next) && overridesOf(c)[now.key]?.days === undefined && half && today >= half && days(next.course, 'last').filter((d) => d === today).length >= most) {
    const opened = days(next.course, 'first')[most - 1] || '';
    return { stage: next, date: opened >= half && opened <= today ? opened : today };
  }
  return null;
}

/** Moves the batches' trainings to the days the Portal shows; returns what it moved, for the sync log. */
export async function followTracks(store: Store, seen: Seen, today: string): Promise<string[]> {
  const [cohorts, trainees, settings] = await Promise.all([store.all('cohorts'), store.all('trainees'), store.getSettings()]);
  setRules({ settings } as any);
  if (!isWorkday(today)) return [];
  const moved: string[] = [];
  for (const c of cohorts) {
    if (c.status === 'Completed' || !c.start_date || c.start_date > today) continue;
    const to = nextTrack(c, trainees.filter((t) => t.cohort_id === c.id && t.deployment_status === 'In Training'), seen, today);
    if (!to) continue;
    const tracks: Partial<Record<StageKey, string>> = { ...tracksOf(c), [to.stage.key]: to.date };
    await store.db.prepare('UPDATE cohorts SET tracks = ? WHERE id = ?').bind(JSON.stringify(tracks), c.id).run();
    moved.push(`${c.name} started ${to.stage.name} on ${to.date}.`);
  }
  return moved;
}
