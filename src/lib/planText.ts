/**
 * An action plan as headings, texts, lists and tables. The screen, the printed page and the Word file are all made from
 * this, so they always say the same. There are two copies: the trainer's has everything; the trainee's has neither the
 * coaching script nor the answers, and does not say what comes without notice. The message for Discord is sent when its day
 * starts, so it has the case of a drill without notice too, but then not the protocol.
 */
import type { PlanDay, PlanDocument, PlanPart } from './planBuilder';
import { fmtDow, fmtFull } from './util';

export type Copy = 'trainee' | 'trainer';
/** A plain text, or one with a bold beginning. */
export type Line = string | [string, string];
export type Block =
  | { k: 'title'; text: string; sub: string }
  | { k: 'h'; level: 1 | 2 | 3; text: string; tag?: string }
  | { k: 'p'; text: Line; tone?: 'quiet' | 'say' | 'key' }
  | { k: 'list'; mark: 'dot' | 'num' | 'box'; items: Line[] }
  | { k: 'facts'; rows: [string, string][] }
  /** `cols`: the widths in percent. */
  | { k: 'table'; head: string[]; cols: number[]; rows: string[][] };

const h = (level: 1 | 2 | 3, text: string, tag?: string): Block => ({ k: 'h', level, text, tag });
const p = (text: Line, tone?: 'quiet' | 'say' | 'key'): Block => ({ k: 'p', text, tone });
const list = (mark: 'dot' | 'num' | 'box', items: Line[]): Block => ({ k: 'list', mark, items });
const quoted = (xs: string[]) => xs.map((x) => `"${x}"`).join(', ');
export const span = (a: number, b: number) => (a === b ? `Day ${a}` : `Days ${a}–${b}`);
export const planEnd = (d: PlanDocument) => d.days[d.days.length - 1].date;
export const dayCount = (d: PlanDocument) => `${d.days.length} ${d.every ? '' : 'training '}${d.days.length === 1 ? 'day' : 'days'}`;

/** "25 min", or "20 to 35 min" when the days differ. */
export const minutesText = (days: PlanDay[]) => { const m = days.map((x) => x.minutes), a = Math.min(...m), b = Math.max(...m); return `${a === b ? a : `${a} to ${b}`} min`; };

/** What passing, repeating and missing a day means: the same for every plan. */
export const DAY_RULES: [string, string][] = [
  ['Pass.', 'Every mark of the day is met.'],
  ['Redo.', 'One mark or more is missed. Repeat that step the same day, or first thing on the next one.'],
  ['Missed.', 'The day was not done. Make it up on the next day, together with that day\'s drill. The end date stays.'],
  ['Two Redo days in a row.', 'Go back one step: the protocol card is open again until one day is passed.'],
  ['A phase check not passed.', 'The missed step is the first rep of every day in the next phase.'],
  ['The final check not passed.', 'The trainer decides the same day: a few more days on the missed step, or a new plan.'],
];

/** What a trainee sees of a day: without notice means without a title, a case or steps. */
export const dayTitle = (x: PlanDay, copy: Copy) => (copy === 'trainee' && x.cold ? `${x.kind === 'final' ? 'Final Check' : x.kind === 'check' ? `Phase ${x.phase + 1} Check` : 'Cold Drill'}: Without Notice` : x.title);

export function dayBlocks(d: PlanDocument, x: PlanDay, copy: Copy | 'message'): Block[] {
  const out: Block[] = [], hidden = copy === 'trainee' && x.cold, card = !(copy === 'message' && x.cold), of = (q: PlanPart) => d.protocols[q.c];
  if (x.warm) out.push(p(['Warm-Up.', x.warm]));
  if (hidden) {
    const leave = x.parts.some((q) => of(q).leave.length);
    for (const q of x.parts) out.push(p([d.blended ? `${of(q).short}: Core Competency Protocol.` : 'Core Competency Protocol.', of(q).brief]));
    out.push(p('Your trainer brings the case during the shift, without notice. Work from memory; the marks for this case are read out when it starts.'));
    out.push(p(['Passed When', '']), list('box', ['Every step of the protocol in order, from memory', ...(leave ? ['0 words from the list of words to leave out'] : []), ...x.marks]));
    return out;
  }
  out.push(p([d.blended ? 'The Ticket.' : 'The Case.', x.ticket.story]), { k: 'facts', rows: [['Needed', x.ticket.need], ['In the File', x.ticket.files], ['Key Facts', x.ticket.facts]] });
  x.parts.forEach((q, k) => {
    if (d.blended) out.push(h(3, `Checkpoint ${k + 1}: ${of(q).short}`, of(q).short === x.focus ? 'In Focus Today' : ''));
    if (card) out.push(p(['Core Competency Protocol.', of(q).brief]));
    if (card && of(q).leave.length) out.push(p(['Leave Out:', quoted(of(q).leave)], 'quiet'));
    out.push(list('num', q.run), p(['Passed When', '']), list('box', d.blended ? q.pass : [...q.pass, ...x.marks]));
  });
  if (d.blended) out.push(h(3, 'The Whole Ticket Is Passed When'), list('box', ['Every checkpoint above is passed', ...x.marks]));
  out.push(p(['Today\'s Turn.', x.turn]), p(['Proof to Send Before the End of the Shift.', x.proof]));
  if (copy === 'trainer') out.push(p(['For the Trainer Only.', x.key.join(' ')], 'key'));
  return out;
}

export function leapBlocks(d: PlanDocument): Block[] {
  const out: Block[] = [p('Private, camera on, about 20 minutes. Say it in your own words; the order of the four steps is what counts.', 'quiet'), h(3, 'Before the Talk'), list('dot', d.before)];
  d.leap.forEach((x, k) => {
    out.push(h(3, `${k + 1}. ${x.name}: ${x.coach}`));
    for (const s of x.say) out.push(p(`"${s}"`, 'say'));
    if (x.ask.length) out.push(p(['Ask', '']), list('dot', x.ask));
    out.push(p(['Keep in Mind.', x.keep], 'quiet'));
  });
  if (d.learns.length) out.push(h(3, `How ${d.trainee.trim().split(/\s+/)[0]} Learns Best`), list('dot', d.learns.map((x): Line => [`${x.from}.`, x.text])));
  out.push(h(3, 'When It Gets Hard'), list('dot', d.stuck.map(([a, b]): Line => [`${a}:`, b])), p(['Words to Leave Out:', quoted(d.leave)], 'quiet'));
  out.push(h(3, 'The Five-Minute Check-In'), list('num', d.talk.map(([a, b]): Line => [`${a}.`, b])));
  return out;
}

export const protocolBlocks = (d: PlanDocument): Block[] => d.protocols.flatMap((x) => [
  h(3, x.label), p(x.why), list('num', x.rules.map(([a, b]): Line => [`${a}.`, b])), ...(x.leave.length ? [p(['Words to Leave Out:', quoted(x.leave)])] : []), p(['Goal:', x.goal]),
]);

export const metricTable = (d: PlanDocument): Block => ({ k: 'table', head: ['Focus Metric', 'How It Is Counted', ...d.phases.map((_, k) => `Phase ${k + 1}`)], cols: [18, 28, ...d.phases.map(() => 54 / d.phases.length)], rows: d.metrics.map((m) => [m.label, m.how, ...m.marks]) });
export const phaseTable = (d: PlanDocument): Block => ({ k: 'table', head: ['Phase', 'Days', 'What Happens', 'Conditions'], cols: [22, 24, 28, 26], rows: d.phases.map((x, k) => [`${k + 1}. ${x.name}`, `${span(x.from, x.to)}: ${fmtDow(d.days[x.from - 1].date)}${x.to > x.from ? ` to ${fmtDow(d.days[x.to - 1].date)}` : ''}`, x.about, x.how]) });
const WHO = { trainee: 'Trainee', trainer: 'Trainer', lead: 'Lead' };
export const followTable = (d: PlanDocument, copy: Copy): Block => ({ k: 'table', head: ['Date', 'Who', 'What'], cols: [20, 14, 66], rows: d.follow.filter((x) => copy === 'trainer' || (x.kind !== 'later' && x.kind !== 'lead')).map((x) => [fmtDow(x.date), WHO[x.who], copy === 'trainee' && x.kind === 'session' ? 'Coaching talk with your trainer, 20 minutes' : x.text]) });

/** Without notice, every day reads the same for the trainee: said once, with all the days it is for. */
function coldPhase(d: PlanDocument, k: number): Block[] {
  const of = d.days.filter((y) => y.phase === k), last = of[of.length - 1];
  return [h(2, of.length > 1 ? 'Every Day of This Phase: Without Notice' : `Day ${last.n}: ${dayTitle(last, 'trainee')}`, minutesText(of)), ...dayBlocks(d, of[0], 'trainee'),
    ...(of.length > 1 ? [p(['The Days.', `${of.map((y) => fmtDow(y.date)).join(' · ')}. The last one is the ${last.kind === 'final' ? 'final check' : 'phase check'}, scored live.`])] : [])];
}

/** The whole plan, for paper and for Word. */
export function planBlocks(d: PlanDocument, copy: Copy): Block[] {
  const mine = copy === 'trainer';
  const marks = (x: PlanDay) => (mine || !x.cold ? x.parts.reduce((a, q) => a + q.pass.length, 0) + x.marks.length : 0);
  return [
    { k: 'title', text: d.title, sub: `Action Plan for ${d.trainee} · ${mine ? 'Trainer Copy: do not hand out' : 'Trainee Copy'}` },
    { k: 'facts', rows: [
      ['Trainee', d.trainee], ['Trainer', d.trainer], ['Practice Area', d.area],
      ['Dates', `${fmtFull(d.days[0].date)}${d.days.length > 1 ? ` to ${fmtFull(planEnd(d))}` : ''}, ${dayCount(d)}`],
      ['Time a Day', minutesText(d.days).replace('min', 'minutes')],
      ...(mine ? [['Severity', d.severity], ['Length', d.why]] as [string, string][] : []),
      ['Goal', d.goal],
    ] },
    ...(mine && d.notes ? [p(['Trainer\'s Notes.', d.notes])] : []),
    h(1, 'The Plan at a Glance'), phaseTable(d), ...(d.metrics.length ? [metricTable(d)] : []),
    h(2, 'What Counts as Passed'), list('dot', DAY_RULES),
    h(1, d.protocols.length > 1 ? 'Core Competency Protocols' : 'Core Competency Protocol'), ...protocolBlocks(d),
    ...(mine ? [h(1, 'LEAP Coaching Script'), ...leapBlocks(d)] : []),
    ...d.phases.flatMap((x, k) => [h(1, `Phase ${k + 1}: ${x.name}`, span(x.from, x.to)), p(`${x.about} ${x.how}.`, 'quiet'),
      ...(!mine && d.days[x.from - 1].cold ? coldPhase(d, k) : d.days.filter((y) => y.phase === k).flatMap((y) => [h(2, `Day ${y.n}: ${dayTitle(y, copy)}`, `${fmtDow(y.date)} · ${y.minutes} min`), ...dayBlocks(d, y, copy)]))]),
    h(1, 'Follow-Through Schedule'), followTable(d, copy), ...(mine ? [] : [p('After the plan your trainer checks once more, without notice.', 'quiet')]),
    h(1, 'Daily Score Sheet'),
    { k: 'table', head: ['Day', 'Date', 'Drill', 'Marks Met', 'Pass / Redo / Missed', 'Initials'], cols: [7, 16, 35, 13, 17, 12], rows: d.days.map((y) => [String(y.n), fmtDow(y.date), dayTitle(y, copy), marks(y) ? `__ of ${marks(y)}` : '__ of __', '', '']) },
    p('Trainee: ______________________________     Trainer: ______________________________     Date: ______________'),
  ];
}

const plain = (x: Line) => (typeof x === 'string' ? x : `**${x[0]}**${x[1] ? ` ${x[1]}` : ''}`);
/** Discord takes 2,000 characters in one message; the rest is for the line that numbers them. */
const MESSAGE = 1900;
/** One day as messages for Discord: one, or several that are split between two checkpoints. */
export function dayMessages(d: PlanDocument, x: PlanDay): string[] {
  const parts: string[][] = [[]], add = (...lines: string[]) => parts[parts.length - 1].push(...lines);
  for (const b of dayBlocks(d, x, 'message')) {
    if (b.k === 'h') { parts.push([]); add('', `__**${b.text}**__${b.tag ? ` (${b.tag})` : ''}`); }
    else if (b.k === 'p') add(plain(b.text));
    else if (b.k === 'facts') add(...b.rows.map(([a, t]) => `- **${a}:** ${t}`));
    else if (b.k === 'list') add(...b.items.map((t, k) => `${b.mark === 'num' ? `${k + 1}.` : b.mark === 'box' ? '☐' : '-'} ${plain(t)}`));
  }
  const out: string[] = [''], size = (xs: string[]) => xs.reduce((a, t) => a + t.length + 1, 0);
  const fits = (n: number) => out[out.length - 1].length + n <= MESSAGE;
  for (const lines of parts) {
    if (!fits(size(lines)) && out[out.length - 1]) out.push('');
    // A checkpoint that is too long by itself is split between two lines.
    for (const line of lines) { if (!fits(line.length + 1)) out.push(''); if (line || out[out.length - 1]) out[out.length - 1] += `${line}\n`; }
  }
  const head = (k: number) => (k ? `**Day ${x.n}, part ${k + 1} of ${out.length}**` : `**Day ${x.n} of ${d.days.length} · ${fmtDow(x.date)} · ${x.minutes} min**\n**${x.title}**`);
  return out.map((t, k) => `${head(k)}\n${t.trimEnd()}`);
}
