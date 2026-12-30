/**
 * The Action Plan builder: turns what a trainer picked (challenges, focus metrics, severity, practice area, notes) into a
 * whole plan with a drill for every day, the LEAP coaching script and the follow-through schedule. Fixed rules and the
 * library only: the same choices always give the same plan, and nothing about a trainee leaves the platform.
 *
 * Length: the trainer's own number of days always counts. Otherwise Muscle Memory Building makes it 21 days (three phases
 * of 7), and without it the severity decides, more for several challenges than for one.
 * One challenge gives a deep dive. Two or more are blended: every day one legal ticket with a checkpoint for each of them.
 */
import { CHALLENGES, LEAP, METRICS, PHASES, SEVERITIES, TURNS, type Challenge, type Severity } from './planLibrary';
import { AREAS, type Area, type Scenario } from './planScenarios';
import { MAX_DAYS } from './planShape';
import { isWorkday } from './program';
import { addDays, fmtDate, fmtDow } from './util';

export type PlanInput = {
  trainee: string; trainer: string; lead: string;
  challenges: string[]; metrics: string[]; severity: Severity; area: string;
  /** The trainer's own number of days, or null to work it out. */
  days: number | null;
  start: string;
  /** Count weekends and days off too. */
  every: boolean;
  notes: string;
  tips: { from: string; text: string }[];
};
/** One checkpoint. `c`: which of the plan's protocols it is for. */
export type PlanPart = { c: number; run: string[]; pass: string[] };
export type PlanDay = {
  n: number; date: string;
  /** Which of the plan's phases, from 0. */
  phase: number;
  kind: 'drill' | 'check' | 'final';
  /** Comes without notice: the trainee's copy says neither which case nor what happens. */
  cold: boolean;
  title: string; focus: string; minutes: number;
  /** Before the drill: on Day 1 the example from the coaching talk once more, and the reps of Muscle Memory Building. */
  warm: string;
  turn: string;
  ticket: { title: string; story: string; need: string; files: string; facts: string };
  parts: PlanPart[]; marks: string[]; proof: string;
  /** For the trainer only: what to prepare, what is planted, what changes. */
  key: string[];
};
export type FollowUp = { date: string; who: 'trainee' | 'trainer' | 'lead'; kind: 'session' | 'drills' | 'talk' | 'check' | 'final' | 'lead' | 'later'; text: string; days: string };
export type PlanDocument = {
  v: 1; title: string; goal: string; type: string; trainee: string; trainer: string;
  severity: string; area: string; blended: boolean; why: string; every: boolean; notes: string;
  phases: { name: string; about: string; how: string; from: number; to: number }[];
  days: PlanDay[];
  protocols: { short: string; label: string; why: string; goal: string; brief: string; rules: [string, string][]; leave: string[] }[];
  metrics: { label: string; what: string; how: string; marks: string[] }[];
  leap: { name: string; coach: string; say: string[]; ask: string[]; keep: string }[];
  before: string[]; stuck: [string, string][]; leave: string[]; talk: [string, string][];
  learns: { from: string; text: string }[];
  follow: FollowUp[];
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const SMALL = /^(a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/;
const titled = (s: string) => s.split(' ').map((w, i) => (i && SMALL.test(w) ? w : upper(w))).join(' ');

/** How many days, and why. */
export function planLength(i: Pick<PlanInput, 'challenges' | 'metrics' | 'severity' | 'days'>): { days: number; why: string } {
  if (i.days) { const days = Math.max(1, Math.min(MAX_DAYS, Math.round(i.days))); return { days, why: `${plural(days, 'day')}, set by the trainer` }; }
  if (i.metrics.includes('muscle')) return { days: 21, why: 'Muscle Memory Building: 21 days, in three phases of 7' };
  const s = SEVERITIES.find((x) => x.id === i.severity)!, n = Math.max(1, i.challenges.length), days = s.days[Math.min(3, n) - 1];
  return { days, why: `${s.id}: ${s.days[0]} to ${s.days[2]} days, ${days} for ${plural(n, 'challenge')}` };
}

/** The dates of so many days in a row, from `start` on; training days only, unless every day counts. */
export function planDates(start: string, n: number, every: boolean): string[] {
  const out: string[] = [];
  for (let d = start; out.length < n; d = addDays(d, 1)) if (every || isWorkday(d)) out.push(d);
  return out;
}

/** Three phases as equal as they can be, the first ones a day longer when it does not divide. A plan of one or two days has as many phases. */
export function phaseSplit(n: number): { p: number; from: number; to: number }[] {
  const k = Math.min(3, n), kinds = [[0], [0, 2], [0, 1, 2]][k - 1];
  let at = 1;
  return kinds.map((p, i) => { const from = at; at += Math.floor(n / k) + (i < n % k ? 1 : 0); return { p, from, to: at - 1 }; });
}

/** A text of the library with the day's case in it. */
export function fill(text: string, c: Scenario, area: Area): string {
  const last = c.who.split(' ').pop()!;
  const v: Record<string, string> = { ...c, last, bates: last.toUpperCase(), terms: area.terms, stages: area.stages };
  return text.replace(/\{(\w+)\}/g, (_, k: string, at: number) => (at === 0 || /[.?!]"? $/.test(text.slice(0, at)) ? upper(v[k]) : v[k])).replace(/\.\.(?=\s|$)/g, '.'); // "… Supply Co.."
}

export function buildPlan(i: PlanInput): PlanDocument {
  const picked = CHALLENGES.filter((c) => i.challenges.includes(c.id)).sort((a, b) => a.at - b.at);
  const metrics = METRICS.filter((m) => i.metrics.includes(m.id));
  const severity = SEVERITIES.find((x) => x.id === i.severity)!;
  const area = AREAS.find((a) => a.id === i.area)!;
  const { days: n, why } = planLength(i);
  const dates = planDates(i.start, n, i.every);
  const muscle = i.metrics.includes('muscle'), blended = picked.length > 1;
  const names = PHASES[muscle ? 'habit' : 'other'];
  const split = phaseSplit(n);
  const first = i.trainee.trim().split(/\s+/)[0] || i.trainee;

  const days = split.flatMap(({ p, from, to }, phase) => Array.from({ length: to - from + 1 }, (_, k): PlanDay => {
    const day = from + k, last = day === to;
    const kind = day === n ? 'final' : last ? 'check' : 'drill';
    const c = area.cases[(day - 1 + phase * 3) % area.cases.length];
    const f = (t: string) => fill(t, c, area);
    const cold = p === 2;
    const head = kind === 'final' ? 'Final Check: ' : kind === 'check' ? `Phase ${phase + 1} Check: ` : '';
    const turn = n === 1 ? 'Once with the card open, then once without it. The second run counts.'
      : last ? `The card stays closed until you are done.${cold ? ' It comes without notice.' : ''} ${i.trainer} scores it live.`
      : TURNS[p][stepUp(blended ? k : Math.floor(k / 2), TURNS[p].length)];
    const extra = (muscle ? 10 : 0) + (day === 1 ? 5 : 0);
    const common = {
      n: day, date: dates[day - 1], phase, kind, cold, turn,
      warm: [day === 1 ? 'Redo the example from your coaching talk once, this time by the protocol.' : '', muscle ? REPS[p] : ''].filter(Boolean).join(' '),
      ticket: { title: c.t, story: c.s, need: `${upper(c.doc)}, ${c.due}`, files: upper(c.files), facts: upper(c.facts) },
      marks: metrics.map((m) => { const goal = m.mark(p, to - from + 1); return m.day ? m.day(goal) : goal; }),
    } as const;
    if (!blended) {
      const one = picked[0], drill = one.drills[p][k % 2];
      return { ...common, title: head + titled(f(drill.t)), focus: one.short, minutes: drill.min + extra,
        parts: [{ c: 0, run: drill.run.map(f), pass: drill.pass.map(f) }],
        proof: f(drill.proof), key: [f(drill.prep)] };
    }
    const focus = picked[(day - 1) % picked.length];
    return { ...common, title: `${head}${c.t}`, focus: focus.short, minutes: Math.min(120, Math.round((15 + 7 * picked.length + extra) / 5) * 5),
      parts: picked.map((x, at) => ({ c: at, run: [f(x.sim.run), ...(x === focus ? [f(x.deep.run)] : [])], pass: [f(x.sim.pass), ...(x === focus ? [f(x.deep.pass)] : [])] })),
      proof: 'Recording or screenshots of the whole ticket, with the start and the end time',
      key: [f('Play {who}, and {other} where the ticket needs it. Give a fact only when it is asked for.'), f('Planted in the papers: {trap}.'), ...(p ? [f('Halfway through: {twist}.')] : [])] };
  }));
  // One ticket a day hides one mistake; finding it counts like every other mark.
  if (blended) for (const d of days) d.marks = ['The planted mistake found and reported', ...d.marks];

  const dayWord = i.every ? 'day' : 'training day';
  const lastDate = dates[n - 1], minutes = Math.round(days.reduce((a, d) => a + d.minutes, 0) / n / 5) * 5;
  const follow = followUp(split, dates, severity.id, i, picked, blended);
  const talks = follow.filter((x) => x.kind === 'talk' || x.kind === 'check' || x.kind === 'final').map((x) => fmtDate(x.date));
  const goal = blended ? `One cold ticket with every checkpoint passed on the first try: ${listed(picked.map((c) => c.short))}` : picked[0].goal;
  const asks = blended ? picked.slice(0, 3).map((c) => c.ask[0]) : picked[0].ask;

  return {
    v: 1, goal, why, blended, title: planTitle(picked, n), trainee: i.trainee, trainer: i.trainer, severity: severity.id, area: area.id, every: i.every, notes: i.notes.trim(),
    type: severity.id === 'Critical Risk' ? 'Remediation / At-Risk' : 'Skill Improvement',
    phases: split.map(({ p, from, to }) => ({ name: names[p][0], about: names[p][1], how: names[p][2], from, to })),
    days,
    protocols: picked.map((c) => ({ short: c.short, label: c.label, why: c.why, goal: c.goal, brief: c.brief, rules: c.rules, leave: c.banned })),
    metrics: metrics.map((m) => ({ label: m.label, what: m.what, how: m.how, marks: split.map(({ p, from, to }) => m.mark(p, to - from + 1)) })),
    before: [
      i.notes.trim() ? 'Have the example from your notes open: the ticket, the message or the recording, with its date and time.' : 'Bring one example with its date and time: a ticket, a message or a recording. An example, not an impression.',
      'Talk in private, just the two of you, camera on. Plan 20 minutes.', 'Have Day 1 ready, so that you can start right after the talk.',
    ],
    leap: [
      { ...step(0), say: [`Hi ${first}, thank you for taking the time. I would like to hear your side first.`], ask: asks, keep: `Stay silent until two seconds after the last word. Write down three key words, then say them back: "What I heard is … Is that right?"` },
      { ...step(1), say: [picked[0].hard, severity.say], ask: [], keep: 'One sentence that names the feeling and the fact is enough. No "but" after it.' },
      { ...step(2), say: [i.notes.trim() ? `This is what I saw: ${i.notes.trim()}` : 'This is one example: [date], [what happened], [what it caused].', ...picked.slice(0, 3).map((c) => c.why), `What we both work toward: ${sentence(lower(goal))}`], ask: ['Do we see this the same way?', 'What would you add?'], keep: 'Facts only: a date, a number, what happened. If you disagree, open the example together.' },
      { ...step(3), say: [
        n === 1 ? `We work on it for one ${dayWord}, ${fmtDow(dates[0])}, about ${minutes} minutes.` : `We work on it for ${n} ${dayWord}s, from ${fmtDow(dates[0])} to ${fmtDow(lastDate)}, about ${minutes} minutes a day.`,
        `My part: I prepare the case, I look at your result the same day, and we talk on ${listed(talks.slice(0, 3))}${talks.length > 3 ? ', and so on until the end' : ''}.`,
        'Your part: you do the drill every day, you send the proof before the end of the shift, and you redo a missed step the same day.'],
        ask: ['What could get in the way, and what do you need from me?', 'From 0 to 10, how sure are you that you can do this every day? What would make it one point higher?'],
        keep: `Write down what you both agreed on and send it within 30 minutes. Then start with Day 1: ${sentence(days[0].title)}` },
    ],
    stuck: [
      ['Upset or in tears', '"I can see that this is hard to hear. Which part is the hardest?" Then wait. You are back at Listen.'],
      ['Sees it differently', '"Let\'s look at the example together." Open it, and agree on one fact before you go on.'],
      ['Goes quiet', '"Take your time. You can also write it to me until the end of the shift."'],
      ['Says yes to everything', '"Tell me in your own words what you will do tomorrow, and when."'],
    ],
    leave: ['you always', 'you never', 'careless', 'attitude', 'why didn\'t you', 'everyone else can do it'],
    talk: [
      ['Listen', `"${first}, what worked since we last talked? At which step did it break?"`],
      ['Empathize', '"Doing this every day next to your normal work is a lot."'],
      ['Agree', '"The count says: __ of __ days passed, and the step missed most often is ____. Do you see it the same way?"'],
      ['Partner', '"Until our next talk, we work on this one step: ____. I will ____ by ____."'],
    ],
    learns: i.tips.slice(0, 6),
    follow,
  };
}

/** The warm-up of Muscle Memory Building, by phase. */
const REPS = ['Say and do the protocol 10 times on short prompts, with the card in view. A broken rep is repeated at once.', 'Say and do the protocol 8 times from memory, on short prompts from real cases.', '5 short prompts without notice, spread over the shift.'];
/** The first turn on the first day; once all of them were used, the harder ones again. */
const stepUp = (k: number, of: number) => (k < of ? k : 1 + ((k - 1) % (of - 1)));
const step = (k: number) => ({ name: LEAP[k].name as string, coach: LEAP[k].coach as string });
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) && !/^[A-Z]\w*[A-Z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

export function planTitle(picked: Pick<Challenge, 'short'>[], n: number): string {
  const shorts = picked.map((c) => c.short);
  const what = shorts.length <= 3 ? shorts.join(' + ') : `${shorts.slice(0, 2).join(' + ')} + ${shorts.length - 2} More`;
  return `${what}: ${n}-Day ${shorts.length > 1 ? 'Blended Plan' : 'Deep Dive'}`;
}

/** Who does what on which day. These become the plan's steps, so they show on the trainer's workspace by themselves. */
function followUp(split: { p: number; from: number; to: number }[], dates: string[], severity: string, i: PlanInput, picked: Challenge[], blended: boolean): FollowUp[] {
  const out: FollowUp[] = [], n = dates.length, on = (d: number) => dates[d - 1];
  const names = PHASES[i.metrics.includes('muscle') ? 'habit' : 'other'];
  out.push({ date: on(1), who: 'trainer', kind: 'session', text: 'LEAP coaching session, 20 minutes: the script is in the plan', days: '' });
  split.forEach(({ p, from, to }, k) => {
    const len = to - from + 1;
    const talks = Math.max(severity === 'Critical Risk' ? (len > 4 ? 2 : len > 2 ? 1 : 0) : severity === 'Moderate Gap' ? (len > 2 ? 1 : 0) : len > 4 ? 1 : 0, Math.floor(len / 7) - 1);
    for (let j = 1; j <= talks; j++) {
      const d = from - 1 + Math.ceil((j * len) / (talks + 1));
      if (d > 1 && d < to) out.push({ date: on(d), who: 'trainer', kind: 'talk', text: `Check-in, 5 minutes: go through the result${d === 2 ? ' of Day 1' : `s up to Day ${d - 1}`}`, days: '' });
    }
    out.push({ date: on(to), who: 'trainee', kind: 'drills', text: `Daily drills, ${from === to ? `Day ${from}` : `Days ${from} to ${to}`}: ${names[p][0]}`, days: `${from}-${to}` });
    if (to < n) out.push({ date: on(to), who: 'trainer', kind: 'check', text: `Phase ${k + 1} check on Day ${to}: score it live, write down every missed mark`, days: `${to}-${to}` });
  });
  out.push({ date: on(n), who: 'trainer', kind: 'final', text: `Final check on Day ${n}: ${blended ? 'one cold ticket, every checkpoint passed on the first try' : picked[0].goal}`, days: `${n}-${n}` });
  if (severity === 'Critical Risk') out.push({ date: on(n), who: 'lead', kind: 'lead', text: 'Lead review: look at the final score and decide whether to close, extend or change the plan', days: '' });
  for (const x of SEVERITIES.find((s) => s.id === severity)!.later) {
    out.push({ date: planDates(addDays(on(n), x), 1, i.every)[0], who: 'trainer', kind: 'later', text: `${x} days after the plan: one cold drill without notice, with the same pass marks`, days: '' });
  }
  return out;
}
