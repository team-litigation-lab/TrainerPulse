/**
 * The trainees' survey (its questions: src/lib/survey.ts). Anyone with its link can send answers, without signing in, and
 * read none. The trainers read how often each rating was given; names and what trainees wrote open with the Lead PIN.
 */
import { HttpError, todayIn, trainingZone, type Row, type Store } from '../db.ts';
import { answerTo, askedIn, batchCode, batchOf, everyPart, keyOf, partsFor, SCALE, type Answers, type BatchCounts, type Choice, type SurveyNews } from '../../src/lib/survey.ts';

const MAX_SIZE = 150_000; // bytes: every question answered in full, for eight trainers
/** Far more than the trainees send, and little enough that a flood fills neither the free database nor the results. */
export const DAY_LIMIT = 400;
const LIMIT = { address: 20, hour: 120, day: DAY_LIMIT };

/** What the page needs to ask: the batches, newest first, and the trainers. Nothing about any trainee. */
export async function surveyForm(store: Store): Promise<{ batches: Choice[]; trainers: Choice[] }> {
  const [batches, trainers] = await store.db.batch<Choice>([
    store.db.prepare('SELECT id, name FROM cohorts ORDER BY start_date DESC, id DESC LIMIT 12'),
    store.db.prepare('SELECT id, name FROM trainers WHERE is_active = 1 ORDER BY id'),
  ]);
  return { batches: batches.results, trainers: trainers.results };
}

const recent = new Map<string, number[]>(); // when an address sent a survey: in memory only, as nobody's address is to be kept with a survey
function countAddress(req: Request) {
  const from = Date.now() - 3600_000, who = req.headers.get('CF-Connecting-IP') || '';
  for (const [k, times] of recent) if (times[times.length - 1] < from) recent.delete(k);
  const times = (recent.get(who) || []).filter((t) => t > from);
  if (times.length >= LIMIT.address) throw tooMany();
  recent.set(who, [...times, Date.now()]);
}
const tooMany = () => new HttpError(429, 'Too many surveys are coming in right now. Your answers are still on this page: please press Submit again in an hour.');

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Checks and keeps one survey. The page gives each one an id, so one that is sent again, after a lost connection, counts once. */
export async function saveSurvey(req: Request, store: Store): Promise<void> {
  const text = Number(req.headers.get('Content-Length')) > MAX_SIZE ? '' : await req.text();
  let b: Row | null = null;
  try { if (text.length <= MAX_SIZE) b = JSON.parse(text); } catch { /* said below */ }
  const id = String(b?.id || '');
  if (!b || !/^[\w-]{20,60}$/.test(id)) throw new HttpError(400, 'This survey could not be read. Please open it again from its link.');

  const typed = line(b.other, 40), other = batchCode(typed) || typed, now = new Date(), ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();
  const [cohorts, trainers, before] = await store.db.batch<Row>([
    store.db.prepare('SELECT id, name FROM cohorts WHERE id = ? OR name = ? COLLATE NOCASE LIMIT 1').bind(Number(b.batch) || 0, other),
    store.db.prepare('SELECT id, name FROM trainers ORDER BY id'),
    store.db.prepare('SELECT COUNT(*) FILTER (WHERE sent_id = ?) AS same, COUNT(*) FILTER (WHERE submitted_at > ?) AS hour, COUNT(*) FILTER (WHERE submitted_at > ?) AS day FROM survey_responses').bind(id, ago(1), ago(24)),
  ]);
  const seen = before.results[0];
  if (seen.same) return;

  const cohort = cohorts.results[0], batch = cohort?.name || other;
  if (!batch) throw new HttpError(400, 'Please choose your batch.');
  const chosen = new Set([b.trainers].flat());
  const rated = (trainers.results as Choice[]).filter((t) => chosen.has(t.id));
  if (!rated.length) throw new HttpError(400, 'Please choose who trained you.');
  const given: Answers = { ...(b.answers && typeof b.answers === 'object' ? b.answers : {}) }, ratings: Answers = {}, comments: Answers = {};
  for (const part of partsFor(rated)) for (const q of askedIn(part, given)) {
    const answer = answerTo(q, given[keyOf(part, q)]);
    if (answer === undefined && !q.optional) throw new HttpError(400, `Please answer this one too: ${q.text} (If it is not on your page, reload the page: your answers stay.)`);
    if (answer !== undefined) (q.kind === 'write' ? comments : ratings)[keyOf(part, q)] = answer;
  }

  if (seen.hour >= LIMIT.hour || seen.day >= LIMIT.day) throw tooMany();
  countAddress(req);
  await store.db.prepare(`INSERT INTO survey_responses (sent_id, submitted_at, date, cohort_id, batch, name, ratings, comments) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sent_id) DO NOTHING`).bind(id, now.toISOString(), todayIn(trainingZone(await store.getSettings())), cohort?.id ?? null, batch, line(b.name, 80) || null, JSON.stringify(ratings), JSON.stringify(comments)).run();
}

/**
 * The answers trainees gave on the Google Form, before this survey: a list of { date, batch, name, ratings, comments }.
 * Names and comments open with the Lead PIN only, like those of this survey. Whoever sends the list again replaces all of
 * them; an empty one takes them out. Their ids are below zero, which keeps them out of the count of new surveys.
 */
export async function keepFormAnswers(store: Store, list: unknown): Promise<{ answers: number }> {
  const trainers = (await store.db.prepare('SELECT id, name FROM trainers').all<Choice>()).results;
  const asked = new Map(everyPart(trainers).flatMap((part) => part.questions.map((q) => [keyOf(part, q), q] as const)));
  const rating = ([key, n]: [string, unknown]) => { const q = asked.get(key); return q && q.kind !== 'write' && answerTo(q, n) !== undefined; };
  const comment = ([key, text]: [string, unknown]) => asked.get(key)?.kind === 'write' && typeof text === 'string' && text.length <= 10_000;
  if (!Array.isArray(list) || list.length > 1000) throw new HttpError(400, 'Send the answers as a list, 1,000 at most.');
  const rows = list.map((a: Row | null, i) => {
    const ratings = Object.entries(a?.ratings || {}), comments = Object.entries(a?.comments || {});
    if (!/^20\d\d-[01]\d-[0-3]\d$/.test(a?.date) || !ratings.length || !ratings.every(rating) || !comments.every(comment)) throw new HttpError(400, `Answer ${i + 1} has no date, or something that is not in the survey.`);
    return { id: -1 - i, date: a!.date, batch: batchCode(String(a!.batch || '')), name: line(a!.name, 80) || null, ratings: JSON.stringify(a!.ratings), comments: JSON.stringify(Object.fromEntries(comments)) };
  });
  await store.db.batch([
    store.db.prepare('DELETE FROM survey_responses WHERE id < 0'),
    store.db.prepare(`INSERT INTO survey_responses (id, sent_id, submitted_at, date, batch, name, ratings, comments)
      SELECT value ->> 'id', 'form:' || (value ->> 'id'), value ->> 'date', value ->> 'date', value ->> 'batch', value ->> 'name', value ->> 'ratings', value ->> 'comments' FROM json_each(?)`).bind(JSON.stringify(rows)),
  ]);
  return { answers: rows.length };
}

// Every survey with its batch: the one that was chosen, or the one with the name that was typed, also when it was added later.
const SURVEYS = `survey_responses s LEFT JOIN cohorts c ON c.id = COALESCE(s.cohort_id, (SELECT id FROM cohorts WHERE name = s.batch COLLATE NOCASE))`;
/** A batch that TrainerPulse does not have is only named when it is a batch's code: anything else may be what someone wrote. */
const nameOf = (r: Row): string => (r.cohort_id ? r.batch : batchCode(r.batch));

/**
 * For every trainer: how often each rating was given, by batch and by the month it was sent in. No name and nothing anyone
 * wrote. `last` is the newest survey in them, `fresh` how many this trainer has not seen before.
 */
export async function surveyResults(store: Store, trainer: number | null): Promise<{ batches: BatchCounts[]; last: number; fresh: number }> {
  const [all, fresh] = await store.db.batch<Row>([
    store.db.prepare(`SELECT s.id, c.id AS cohort_id, COALESCE(c.name, s.batch) AS batch, substr(s.date, 1, 7) AS month, s.ratings FROM ${SURVEYS} ORDER BY s.id`),
    newOnes(store, trainer),
  ]);
  const rows = all.results, batches = new Map<string, BatchCounts>();
  for (const r of rows) {
    const key = `${r.month} ${batchOf(r as BatchCounts)}`;
    if (!batches.has(key)) batches.set(key, { cohort_id: r.cohort_id, batch: nameOf(r), month: r.month, answers: 0, form: 0, counts: {} });
    const b = batches.get(key)!;
    b.answers++;
    if (r.id < 0) b.form++;
    for (const [key, n] of Object.entries<number>(JSON.parse(r.ratings))) {
      const yesno = key === 'f.recommend';
      (b.counts[key] ||= (yesno ? [0, 0] : SCALE.map(() => 0)))[yesno ? n : n - 1]++;
    }
  }
  return { batches: [...batches.values()], last: Math.max(0, rows[rows.length - 1]?.id ?? 0), fresh: newsOf(fresh.results).n };
}

// The menu counts the new ones, and a pop-up says that they came in: for each trainer, those since they last had Survey
// Summary open. The devices that only entered the team password have one count together.
const seenKey = (trainer: number | null) => `survey_seen_${trainer ?? 0}`;
export const newOnes = (store: Store, trainer: number | null) =>
  store.db.prepare(`SELECT c.id AS cohort_id, COALESCE(c.name, s.batch) AS batch, COUNT(*) AS n, MAX(s.id) AS last, MAX(s.submitted_at) AS at FROM ${SURVEYS}
    WHERE s.id > COALESCE((SELECT CAST(value AS INTEGER) FROM system_settings WHERE key = ?), 0) GROUP BY 1, 2 ORDER BY last DESC`).bind(seenKey(trainer));
/** What the page may know of the new ones: from which batches, the newest first, and which survey was the last one, and when. */
export function newsOf(found: Row[]): { n: number; news: SurveyNews } {
  const batches = new Map<string, SurveyNews['batches'][number]>();
  for (const r of found) {
    const key = batchOf(r as BatchCounts), b = batches.get(key);
    if (b) b.n += r.n; else batches.set(key, { id: r.cohort_id, name: nameOf(r), n: r.n });
  }
  return { n: found.reduce((n, r) => n + r.n, 0), news: { last: found[0]?.last ?? 0, at: found[0]?.at ?? '', batches: [...batches.values()] } };
}
/** This trainer's page has shown every survey up to this one. */
export async function saw(store: Store, trainer: number | null, last: unknown): Promise<void> {
  if (!Number.isSafeInteger(last) || Number(last) < 1) throw new HttpError(400, 'Say which survey was the last one.');
  await store.setSetting(seenKey(trainer), String(last));
}

/** Every survey as it was sent, those of the Google Form too: only with the Lead PIN (see worker/index.ts). */
export const surveyAnswers = async (store: Store): Promise<Row[]> =>
  (await store.db.prepare(`SELECT s.id, s.submitted_at, s.date, c.id AS cohort_id, COALESCE(c.name, s.batch) AS batch, s.name, s.ratings, s.comments FROM ${SURVEYS} ORDER BY s.date DESC, abs(s.id) DESC`).all<Row>()).results;

/** Takes out a survey for good, such as one that was only sent to try the page. */
export const deleteSurvey = (store: Store, id: number) => store.db.prepare('DELETE FROM survey_responses WHERE id = ?').bind(id).run();
