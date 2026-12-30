/**
 * The trainees' survey: its questions, for the page trainees open (src/survey), the server, which checks and counts the
 * answers (worker/services/survey.ts), and the results (src/pages/SurveySummary.tsx).
 *
 * An answer is kept under the ids of its part and its question: "m.style" is about the materials, "t3.clear" about
 * trainer 3. The words of a question can change at any time; a question that asks something else needs an id of its own.
 */
export const SCALE = ['Poor', 'Average', 'Good', 'Excellent'] as const; // kept as 1 to 4
export const MAX_TEXT = 2000;

/** rate: one of SCALE. yesno: 1 or 0. write: in their own words. `ifNo`: only asked when that question got a No. */
export type Question = { id: string; kind: 'rate' | 'yesno' | 'write'; text: string; optional?: boolean; ifNo?: string };
export type Part = { id: string; title: string; intro: string; questions: Question[] };
export type Answers = Record<string, number | string>;
export type Choice = { id: number; name: string };

const rate = (id: string, text: string): Question => ({ id, kind: 'rate', text });
const write = (id: string, text: string, more: Partial<Question> = {}): Question => ({ id, kind: 'write', text, ...more });

/** Asked about every trainer, each on a page of their own. */
export const TRAINER: Part = {
  id: 't', title: 'Trainers', intro: 'Please rate the following aspects of your trainer.',
  questions: [
    rate('engaging', 'Did the trainer sound engaging in discussing the topics?'),
    rate('knows', 'Was the trainer knowledgeable about the topics presented?'),
    rate('explains', 'Was the trainer able to explain the topics thoroughly?'),
    rate('examples', 'Did the trainer provide any examples or demos?'),
    rate('clear', 'Was the trainer able to communicate clearly?'),
    rate('tools', 'Was the trainer able to use and navigate the tools and apps proficiently?'),
    rate('responsive', 'Was the trainer responsive to any questions asked?'),
    rate('improve', 'Did the trainer provide feedback for improvement?'),
    rate('overall', 'Overall rating for the trainer'),
    write('useful', 'What is the most useful information you got from the trainer?'),
    write('advice', 'Do you have any suggestions or feedback for the trainer?'),
  ],
};
export const MATERIALS: Part = {
  id: 'm', title: 'Training Materials', intro: 'Please rate the following aspects of the training materials.',
  questions: [
    rate('style', 'Style of the presentation: Were the training materials visually appealing?'),
    rate('easy', 'Content of the presentation: Were the training materials easy to understand?'),
    rate('informative', 'Quality of the content: Was it informative?'),
    rate('organized', 'Was the presentation well organized?'),
    rate('time', "Was the amount of time allotted for each topic's discussion appropriate?"),
    rate('upskill', 'Were you able to learn from the "Free Upskill" additional training resources?'),
    rate('objectives', 'Were the training objectives met?'),
    rate('overall', 'Overall rating for the training materials'),
  ],
};
export const NEXUS: Part = {
  id: 'n', title: 'LSH Nexus Platform', intro: 'Please rate the platform you trained on.',
  questions: [
    rate('learn', 'Were you able to learn from the LSH Nexus platform?'),
    rate('find', 'Was it easy to sign in and find your way around?'),
    rate('lessons', 'Were the lessons and activities clear and easy to follow?'),
    rate('practice', 'Did the Knowledge Checks and simulators help you practice what you learned?'),
    rate('progress', 'Was it easy to see your progress, scores and feedback?'),
    rate('smooth', 'Did the platform run smoothly, without errors or slow pages?'),
    rate('overall', 'Overall rating for the LSH Nexus platform'),
    write('wish', 'What should we add, fix or improve on LSH Nexus?', { optional: true }),
  ],
};
export const FEEDBACK: Part = {
  id: 'f', title: 'Your Feedback Matters', intro: 'Your opinion is important to us.',
  questions: [
    write('team', 'Are there any areas where the training team could improve?'),
    { id: 'recommend', kind: 'yesno', text: 'Would you recommend this training to others?' },
    write('why', "Why wouldn't you recommend this training?", { ifNo: 'recommend' }),
    write('future', 'Do you have any feedback or recommendations for future training batches?'),
  ],
};

const about = (who: string) => TRAINER.questions.map((q) => ({ ...q, text: q.text.replace('the trainer', who) }));
const named = (t: Choice): Part => ({ id: `t${t.id}`, title: t.name, intro: `Please rate the following aspects of ${t.name} as your trainer.`, questions: about(t.name) });
/** Everything someone is asked: a page for each of their trainers, then the rest. */
export const partsFor = (trainers: Choice[]): Part[] => [...trainers.map(named), MATERIALS, NEXUS, FEEDBACK];

// Before this survey there was a Google Form. Trainees could rate the training team there without naming anyone, and what
// they wrote could be about several trainers at once.
export const WHOLE_TEAM: Choice = { id: 0, name: 'Whole Team' };
const TEAM: Part = { ...named(WHOLE_TEAM), questions: about('the training team') };
const SEVERAL: Part = { ...TRAINER, questions: about('the trainers').filter((q) => q.kind === 'write') };
/** Everything a survey can have an answer to, also one from the Google Form. */
export const everyPart = (trainers: Choice[]): Part[] => [...trainers.map(named), TEAM, SEVERAL, MATERIALS, NEXUS, FEEDBACK];
/** What these surveys have answers to. */
export function partsIn(surveys: Answers[], trainers: Choice[]): Part[] {
  const ids = new Set(surveys.flatMap((answers) => Object.keys(answers).map((key) => key.split('.')[0])));
  return everyPart(trainers).filter((part) => ids.has(part.id));
}

export const keyOf = (part: Part, q: Question) => `${part.id}.${q.id}`;
/** The questions of a part that these answers lead to. */
export const askedIn = (part: Part, answers: Answers) => part.questions.filter((q) => !q.ifNo || answers[`${part.id}.${q.ifNo}`] === 0);
/** The answer to a question as it is kept, or undefined when there is none. */
export function answerTo(q: Question, given: unknown): number | string | undefined {
  if (q.kind === 'write') return (typeof given === 'string' && given.trim().slice(0, MAX_TEXT)) || undefined;
  const known = q.kind === 'rate' ? SCALE.map((_, i) => i + 1) : [0, 1];
  return known.find((n) => n === given);
}
/** Whether what someone wrote only says that they have nothing to say, such as "N/A" or "None so far". */
export const saysNothing = (text: string) => /^((n ?a|no|none|nothing|not applicable)( (so far|for now|at all|comments?|feedback|suggestions?))?)?$/i.test(text.replace(/[\s.,:;!*/_()~-]+/g, ' ').trim());
/** The questions of a part that still need an answer. */
export const missingIn = (part: Part, answers: Answers) => askedIn(part, answers).filter((q) => !q.optional && answerTo(q, answers[keyOf(part, q)]) === undefined);

/** How often each answer was given, by question: [Poor, Average, Good, Excellent], or [No, Yes]. */
export type Counts = Record<string, number[]>;
/** What one batch sent in one month, such as 2026-12; `form` of the answers are from the Google Form. */
export type BatchCounts = { cohort_id: number | null; batch: string; month: string; answers: number; form: number; counts: Counts };
/** The code of a batch in what someone typed: b071125, "Batch 071125" and 7/11/2025 are all B071125. Anything else is '', as it could be a name. */
export function batchCode(typed: string): string {
  const t = typed.trim().replace(/^batch\b\W*/i, ''), day = /^B?\W*(\d{6})$/i.exec(t)?.[1] ?? /^(\d{1,2})[/.-](\d{1,2})[/.-](?:20)?(\d{2})$/.exec(t)?.slice(1).map((x) => x.padStart(2, '0')).join('');
  return day ? `B${day}` : '';
}
/** What tells batches apart: the number TrainerPulse has for one, or its code when it is from before TrainerPulse. */
export const batchOf = (b: { cohort_id: number | null; batch: string }) => (b.cohort_id ? String(b.cohort_id) : batchCode(b.batch));
/** The surveys a trainer has not seen yet: the last one, when it came in, and how many there are of each batch (no name: a batch that is not known). */
export type SurveyNews = { last: number; at: string; batches: { id: number | null; name: string; n: number }[] };
/** Several of them counted as one. */
export function together(batches: BatchCounts[]): { answers: number; counts: Counts } {
  const counts: Counts = {};
  for (const b of batches) for (const [key, n] of Object.entries(b.counts)) counts[key] = n.map((x, i) => x + (counts[key]?.[i] || 0));
  return { answers: batches.reduce((n, b) => n + b.answers, 0), counts };
}
/** The average of a rating question, from 1 (Poor) to 4 (Excellent); null without answers. */
export function averageOf(...counts: (number[] | undefined)[]): number | null {
  let n = 0, all = 0;
  for (const c of counts) c?.forEach((x, i) => { n += x; all += x * (i + 1); });
  return n ? all / n : null;
}
