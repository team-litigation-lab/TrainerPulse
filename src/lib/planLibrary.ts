/**
 * What the Action Plan builder (planBuilder.ts) chooses from: the challenges with their protocols and drills, the focus
 * metrics, the severity levels and the four LEAP steps. Every pass mark is something to count, never an impression.
 *
 * In a text, {who}, {last}, {other}, {doc}, {facts}, {files}, {due}, {terms}, {stages}, {bates}, {trap} and {twist} stand
 * for what the case of the day says (planScenarios.ts). {trap} and {twist} are the trainer's: they are only used in `prep`.
 */

/**
 * The four steps of LEAP, in one place: `coach` is the trainer's step in a coaching session, `calm` the trainee's step
 * with an upset client.
 */
export const LEAP = [
  { name: 'Listen', coach: 'Let the trainee talk first', calm: 'Let the caller finish. Wait two seconds after the last word and write down three key words.' },
  { name: 'Empathize', coach: 'Name what is hard about it', calm: 'Say one sentence that names the feeling and the fact: "Five weeks without an answer is frustrating."' },
  { name: 'Agree', coach: 'Agree on the facts and on one standard', calm: 'Agree with one thing that is true or that you both want. Never agree on fault, and never blame a colleague.' },
  { name: 'Partner', coach: 'Commit to the plan together', calm: 'Say who does what by what time, and ask: "Does that work for you?"' },
] as const;

export type Drill = { t: string; min: number; run: string[]; pass: string[]; proof: string; prep: string };
export type Challenge = {
  id: string; group: string; label: string; short: string;
  /** Its place in a ticket's workflow, from sorting the request (1) to closing it out (8). */
  at: number;
  why: string; hard: string; goal: string;
  rules: [string, string][]; brief: string; banned: string[];
  /** Two drills for each phase: guided, independent, under pressure. */
  drills: [Drill[], Drill[], Drill[]];
  ask: string[];
  /** Its checkpoint in a blended simulation, and the turn that is added on the days it is in focus. */
  sim: { run: string; pass: string };
  deep: { run: string; pass: string };
};
const d = (t: string, min: number, run: string[], pass: string[], proof: string, prep: string): Drill => ({ t, min, run, pass, proof, prep });

export const GROUPS = ['Communication', 'Technical Mastery', 'Attention to Detail', 'Compliance, Ethics & Security', 'Workflow & Legal Acumen'] as const;
const [COMM, TECH, DETAIL, RULES, FLOW] = GROUPS;

export const CHALLENGES: Challenge[] = [
  /* ---------- Communication ---------- */
  {
    id: 'intake', group: COMM, label: 'Client Intake & Empathy', short: 'Client Intake & Empathy', at: 4,
    why: 'The first call decides whether a client trusts the firm, and every missed fact costs a second call.',
    hard: 'It is hard to take in someone\'s pain and collect facts at the same time.',
    goal: '5 of 5 cold intakes with every fact filled in and one acknowledgment before the first question',
    rules: [
      ['Name It First', 'Before the first question, say one sentence that names the feeling and the fact: "That sounds frightening, being hit on the way to work."'],
      ['Five Facts in Order', 'Who, what happened, when, who else was involved, what the caller needs today. One question at a time.'],
      ['Read It Back', 'Read every name, date and number back before moving on.'],
      ['Close With a Time', 'End with who calls back and by what time.'],
    ],
    brief: 'One sentence for the feeling and the fact → five facts in order → read back → who calls back, by when.',
    banned: ['calm down', 'I know how you feel', 'no worries', 'that\'s not our problem'],
    drills: [
      [
        d('Intake Reps With the Card', 20, ['Read the protocol aloud once, then run {who}\'s intake with the card open.', 'Say the acknowledgment before the first question, fill in all five facts and read names and dates back.', 'Redo any step that broke the protocol, then start the next rep.'],
          ['5 of 5 facts filled in, in every rep', '1 acknowledgment before the first question, in every rep'], 'The filled intake form and the recording of the last rep', 'Play {who}. Give a fact only when it is asked for.'),
        d('Acknowledgment Ladder', 15, ['Read five caller lines, the first one from {who}, such as "I can\'t sleep since it happened."', 'Answer each one aloud with a single sentence that names the feeling and the fact.', 'Type your five sentences and underline the feeling word and the fact in each.'],
          ['5 of 5 sentences hold 1 feeling word and 1 fact', '0 banned phrases'], 'The five underlined sentences', 'Write five caller lines from past calls, without names.'),
      ],
      [
        d('Full Intake From Memory', 30, ['Take {who}\'s first call without the card.', 'Enter the facts while you talk: {facts}.', 'Send the attorney a five-line intake summary within 10 minutes of hanging up.'],
          ['5 of 5 facts, and every number matches the trainer\'s key', 'Summary sent within 10 minutes'], 'Recording, intake form and summary', 'Play {who} and give the facts in a mixed order.'),
        d('The Drifting Caller', 25, ['Start {who}\'s intake. The caller drifts into another story twice.', 'Acknowledge the story in one sentence, then return to the next fact on the list.', 'Read everything back before you close.'],
          ['Back on the list within 20 seconds, both times', '0 facts missing at the end'], 'Recording with both time stamps noted', 'Play {who} and leave the topic twice, once for a full minute.'),
      ],
      [
        d('Cold Intake', 20, ['{who} calls without notice, in the middle of other work. Answer within 3 rings.', 'Run the whole intake from memory in 12 minutes or less.', 'Hand in the form the moment you hang up.'],
          ['5 of 5 facts, every number right', '12 minutes or less', '1 acknowledgment before the first question'], 'Recording and form, with the time you hung up', 'Call without notice as {who}. Halfway through: {twist}.'),
        d('Two Callers at Once', 25, ['Take {who}\'s intake. After four minutes a second client calls.', 'Put the first caller on hold with a reason and a time, take the second caller\'s name, number and need, then return.', 'Finish both with a call-back time.'],
          ['Hold of 90 seconds or less', '2 of 2 callers have a call-back time in the log', '5 of 5 facts for {who}'], 'Both recordings and the call log', 'Play {who}; have a colleague call as the second client.'),
      ],
    ],
    ask: ['What goes through your mind when a caller starts to cry?', 'Which of the five facts do you lose most often, and at which point of the call?'],
    sim: { run: 'Take {who}\'s call: one sentence for the feeling and the fact, then the five facts in order, read back.', pass: '5 of 5 facts filled in, acknowledgment before the first question' },
    deep: { run: 'Halfway through, {who} drifts into another story. Acknowledge it in one sentence and go back to the next fact.', pass: 'Back on the list within 20 seconds' },
  },
  {
    id: 'leap', group: COMM, label: 'LEAP De-escalation', short: 'LEAP De-escalation', at: 4.3,
    why: 'An upset client who is not heard becomes a complaint, a bad review or a lost case.',
    hard: 'When someone raises their voice, the first impulse is to explain or defend.',
    goal: '3 of 3 cold calls with an upset client closed with all four LEAP steps in order and 0 banned phrases',
    rules: LEAP.map((x) => [x.name, x.calm]),
    brief: 'Listen to the end → one sentence for the feeling and the fact → agree on one true thing → who does what by when.',
    banned: ['calm down', 'you need to', 'that\'s our policy', 'it\'s not my fault', 'as I already said'],
    drills: [
      [
        d('Four-Step Reps', 20, ['Keep the four LEAP steps in view. The trainer reads one angry line from {who} at a time.', 'Answer with all four steps in order, aloud.', 'Say which step was missing, if any, and repeat that line at once.'],
          ['4 of 4 steps in order, in every rep', '0 banned phrases'], 'Recording of the last three reps', 'Prepare ten angry lines from {who}, from mild to loud.'),
        d('Rewrite the Angry E-mail', 20, ['Read the angry e-mail from {who}.', 'Write a reply with one sentence for each LEAP step, and label each sentence L, E, A or P.', 'Compare it with the protocol and correct it once before you send it to the trainer.'],
          ['4 of 4 labeled sentences', '1 exact time in the Partner sentence', '0 banned phrases'], 'The labeled reply', 'Write a six-line angry e-mail from {who}, with one unfair claim in it.'),
      ],
      [
        d('Upset Caller, No Card', 25, ['Take {who}\'s call without the card. The caller is upset about the delay.', 'Go through LEAP and close with a next step and a time.', 'Log the call in four lines within 5 minutes.'],
          ['0 interruptions', '4 of 4 LEAP steps in order', 'Call logged within 5 minutes'], 'Recording and call log', 'Play {who}, upset. Lower your voice only after the Empathize sentence.'),
        d('The Unfair Claim', 25, ['{who} says the firm ignored them. Part of it is true, part of it is not.', 'Agree with the one true part only. Do not admit fault and do not blame a colleague.', 'Offer the next step you are allowed to offer, with a time.'],
          ['1 true fact agreed on, 0 admissions of fault', '1 next step with an exact time'], 'Recording with the Agree sentence written out', 'Play {who} and repeat the unfair part twice.'),
      ],
      [
        d('Cold Escalation', 20, ['{who} calls without notice and starts loud.', 'Go through LEAP from memory and bring the call to a next step in 8 minutes or less.', 'Send the attorney a three-line note about it.'],
          ['4 of 4 steps in order', '8 minutes or less', '0 banned phrases', 'Note sent within 10 minutes'], 'Recording and note', 'Call without notice as {who}, already shouting. Then: {twist}.'),
        d('Second Wave', 25, ['{who} calms down, then gets angry again over a new point.', 'Start LEAP again from Listen instead of repeating yourself.', 'Close with one written promise you can keep today.'],
          ['LEAP started again within 10 seconds of the second wave', '1 written promise, kept the same day'], 'Recording and the written promise', 'Play {who}. After the call has settled, bring up a new complaint.'),
      ],
    ],
    ask: ['What do you do in the first ten seconds when a client raises their voice?', 'Which of the four steps do you skip when you feel attacked?'],
    sim: { run: '{who} is upset about the wait. Go through Listen, Empathize, Agree, Partner before you touch the file.', pass: '4 of 4 LEAP steps in order, 0 banned phrases' },
    deep: { run: 'Just as {who} settles down, a new complaint comes up. Start again from Listen.', pass: 'LEAP started again within 10 seconds' },
  },
  {
    id: 'tone', group: COMM, label: 'Tone & Professionalism', short: 'Tone & Professionalism', at: 4.5,
    why: 'Clients, courts and other firms judge the attorney by the messages you send.',
    hard: 'Under time pressure, short messages turn cold or casual without anyone meaning it.',
    goal: '20 messages in a row that pass the 6-point tone check with 0 banned phrases',
    rules: [
      ['Greeting, Name, Purpose', 'The first two lines hold a greeting, the person\'s name and why you write.'],
      ['Full Words', 'No slang, no chat abbreviations, no emoji, no capital-letter shouting, no exclamation marks.'],
      ['What You Can Do', 'Say what you can do and by what time, before or instead of what you can\'t do.'],
      ['Read It Aloud', 'Read every message aloud once before you send it.'],
    ],
    brief: 'Greeting, name, purpose → full words → what you can do, by when → read it aloud once.',
    banned: ['hey', 'ASAP', 'no problem', 'obviously', 'per my last e-mail', 'you failed to'],
    drills: [
      [
        d('Fix Ten Messages', 20, ['Rewrite ten blunt or casual messages with the protocol open, the first one to {who}.', 'Check each one: greeting, name, purpose, full words, what you can do, a time.', 'Read each one aloud and correct it once.'],
          ['6 of 6 points in each of the 10 messages', '0 banned phrases'], 'The ten messages, before and after', 'Collect ten messages from the chat or write them, without names.'),
        d('Two Readers, One Fact', 20, ['Write the same news twice: once for {who}, once for {other}.', 'Keep the facts the same and change only the words.', 'Underline the line that says what you can do and by when.'],
          ['6 of 6 points in both messages', 'Same facts in both, word for word: dates, names, numbers'], 'Both messages', 'Give one piece of news from the scenario, such as a delay of two days.'),
      ],
      [
        d('Inbox of Eight', 30, ['Answer eight messages from {who} and {other} without the card.', 'Send each one only after reading it aloud.', 'Note the time you sent each one.'],
          ['7 of 8 messages pass 6 of 6 points on the first try', '30 minutes or less for all eight'], 'The eight sent messages with their times', 'Write eight messages, two of them rude.'),
        d('The Rude Message', 20, ['{other} writes a rude message about {doc}.', 'Answer the content only: one fact, what you can do, a time.', 'Leave it for five minutes, read it aloud, then send it.'],
          ['0 words about the other person\'s behavior', '4 sentences or fewer, 1 exact time'], 'The reply with the time of writing and of sending', 'Write the rude message as {other}, with one wrong claim about the facts.'),
      ],
      [
        d('Live Chat Under Time', 20, ['Answer a live chat with {who} for 15 minutes. Messages come without notice.', 'Each reply goes out within 2 minutes and still passes the 6-point check.', 'Hand in the transcript unedited.'],
          ['Every reply within 2 minutes', '0 banned phrases in the whole transcript', '6 of 6 points in the first and the last reply'], 'The unedited transcript', 'Write as {who}, then switch to {other} without a warning. Then: {twist}.'),
        d('Voice and E-mail Together', 25, ['Take {who}\'s call and answer an e-mail that arrives during it.', 'Finish the call first, then answer the e-mail within 5 minutes.', 'Use the client\'s name twice in the call.'],
          ['0 slang words in call and e-mail', 'E-mail sent within 5 minutes after the call', 'Name used 2 times'], 'Recording and e-mail', 'Play {who} on the phone while a colleague sends the e-mail.'),
      ],
    ],
    ask: ['Which kind of message makes you answer too fast?', 'If the attorney read your last ten messages aloud in court, which one would you change?'],
    sim: { run: 'Write to {who} and to {other}: greeting, name, purpose, full words, what you can do and by when.', pass: '6 of 6 points in both messages, 0 banned phrases' },
    deep: { run: 'Answer one rude line from {other} with a fact, what you can do and a time.', pass: '0 words about the other person\'s behavior' },
  },
  {
    id: 'listening', group: COMM, label: 'Active Listening', short: 'Active Listening', at: 4.1,
    why: 'What a client says once and nobody writes down is lost for the case.',
    hard: 'It is natural to plan the next question while the other person is still talking.',
    goal: '10 of 10 facts from a three-minute story, with 0 interruptions, in 3 calls in a row',
    rules: [
      ['Silent Until the End', 'Wait two full seconds after the last word. No "okay" or "right" on top of the speaker.'],
      ['Three Key Words', 'Write down three words for every answer. Words, not sentences.'],
      ['Repeat Back', 'Say it back in one sentence and ask: "Is that right?"'],
      ['Ask From Their Words', 'Build the next question on a word the speaker just used.'],
    ],
    brief: 'Silent until two seconds after the last word → three key words → repeat back in one sentence → next question from their words.',
    banned: ['yeah yeah', 'I get it', 'let me stop you there', 'as I was saying'],
    drills: [
      [
        d('Story and Echo', 20, ['Listen to a one-minute story from {who} without speaking.', 'Write three key words for each answer, then repeat it back in one sentence.', 'Check your sentence against the story and redo it when a fact is missing.'],
          ['0 interruptions', '5 of 5 facts in the repeat-back'], 'Key words and the recording', 'Tell the story as {who}, with five facts in it. Keep the list.'),
        d('The Two-Second Wait', 15, ['The trainer asks or tells you ten short things about {who}\'s case.', 'Count two seconds silently before each answer.', 'Say the last three words of the speaker before your own.'],
          ['10 of 10 answers start after 2 seconds', '0 words spoken over the trainer'], 'Recording', 'Prepare ten short lines; pause in the middle of three of them.'),
      ],
      [
        d('Ten Facts, One Hearing', 25, ['Listen to {who} for three minutes. No replay.', 'Write down the ten facts you heard.', 'Ask two questions that each use a word the caller used.'],
          ['9 of 10 facts right', '2 of 2 questions use the caller\'s own words'], 'Your list and the trainer\'s key side by side', 'Tell the story as {who} with ten facts, three of them numbers.'),
        d('What Was Not Said', 25, ['Listen to {who} and note what is missing: a date, a name or an amount.', 'Repeat back what you have, then ask for the missing piece.', 'Send a four-line call note.'],
          ['2 of 2 missing pieces found', 'Call note sent within 5 minutes'], 'Recording and call note', 'Leave out two facts from: {facts}.'),
      ],
      [
        d('Fast Talker, Bad Line', 20, ['Take a cold call from {who}, who talks fast and changes a number halfway.', 'Repeat every number back, digit by digit.', 'Hand in your notes when you hang up.'],
          ['10 of 10 facts right', '1 of 1 changed number caught during the call', '0 interruptions'], 'Recording and notes', 'Call without notice and correct one number yourself in passing. Then: {twist}.'),
        d('Two Voices', 25, ['Listen to a call with two speakers, {who} and {other}.', 'Write who said what, in two columns.', 'Name the one point on which they disagree.'],
          ['9 of 10 statements in the right column', '1 of 1 disagreement named'], 'The two columns', 'Record or act out five minutes with two voices and ten statements.'),
      ],
    ],
    ask: ['What are you doing in your head while the client is still talking?', 'When did you last have to call someone back for a fact they had already told you?'],
    sim: { run: 'Listen to {who}\'s account without interrupting, write three key words per answer and repeat it back.', pass: '0 interruptions, every fact in the repeat-back' },
    deep: { run: '{who} corrects one number in passing. Catch it and read the new one back.', pass: '1 of 1 changed number caught during the call' },
  },
  {
    id: 'clarity', group: COMM, label: 'Clarity & Conciseness / Thought Organization', short: 'Thought Organization', at: 4.6,
    why: 'A long answer makes the client ask again and the attorney stop reading.',
    hard: 'Keeping it short is hardest when you know a lot about the file.',
    goal: '10 of 10 cold questions answered in 3 sentences or fewer, each with an action and a time, and 0 banned words',
    rules: [
      ['2-Second Silent Load', 'Stay silent for two full seconds after the question. Pick the answer before you speak.'],
      ['Breath-Reset Swap', 'When a filler is about to come out, breathe in instead. Silence is allowed, fillers are not.'],
      ['3-Sentence BLUF Cap', 'Answer → material reason → action and time stamp. Stop after the third sentence.'],
    ],
    brief: '2-Second Silent Load → Breath-Reset Swap → 3-Sentence BLUF Cap: answer, material reason, action with a time.',
    banned: ['um', 'uh', 'like', 'you know', 'basically', 'actually', 'I think', 'maybe', 'sort of', 'to be honest'],
    drills: [
      [
        d('BLUF Reps', 20, ['Take ten questions about {who}\'s file, one after the other, with the protocol in view.', 'Load for two seconds, then answer aloud: answer, reason, action with a time.', 'When a filler slips out, stop, breathe and give the same answer again.'],
          ['3 sentences or fewer in 10 of 10 answers', '1 action with a time in every answer', 'Every filler followed by a clean repeat'], 'Recording of all ten answers', 'Prepare ten status questions about: {doc}, due {due}.'),
        d('Cut It to Three', 20, ['Take five long written answers about {who}\'s case and cut each to three sentences.', 'Label the sentences A (answer), R (reason) and T (action and time).', 'Read each one aloud in one breath per sentence.'],
          ['5 of 5 answers have exactly 3 sentences, labeled A, R, T', '0 banned words'], 'The five cut answers', 'Write five rambling answers of eight or more sentences.'),
      ],
      [
        d('Attorney\'s Quick Questions', 20, ['The attorney asks eight questions about {who}\'s case. No card.', 'Answer each in three sentences or fewer, starting with the answer.', 'Type the last two answers as chat messages, word for word.'],
          ['7 of 8 answers start with the answer itself', '3 sentences or fewer in 8 of 8', '2 banned words or fewer in total'], 'Recording and both chat messages', 'Play the attorney. Ask "Where are we with it?" at least twice.'),
        d('Bad News in Three Sentences', 20, ['Tell {who} that {doc} will be a day late.', 'Lead with the fact, give one reason, then the new time.', 'Say it to three different listeners: the client, the attorney, {other}.'],
          ['3 of 3 versions in 3 sentences or fewer', '1 new date and time in each', '0 banned words'], 'Recording of the three versions', 'Play all three listeners and ask one follow-up question each.'),
      ],
      [
        d('Cold Prompts', 15, ['Ten questions reach you without notice during the shift, the first one about {who}\'s case.', 'Answer each within 5 seconds, in three sentences or fewer.', 'No second try: the first answer counts.'],
          ['10 of 10 answers in 3 sentences or fewer', '0 banned words', 'Every answer holds an action and a time'], 'Recording or call log of all ten', 'Ask without notice, at least three times on different calls. Once: {twist}.'),
        d('The Impatient Partner', 20, ['Brief a partner on {who}\'s case. The partner interrupts twice.', 'After an interruption, load for two seconds and start again with the answer.', 'End with the action and the time, then stop talking.'],
          ['60 seconds or less for the whole briefing', 'Restart with the answer after both interruptions', '0 banned words'], 'Recording with the total time', 'Play the partner. Interrupt after the first and the second sentence.'),
      ],
    ],
    ask: ['What happens between hearing the question and starting to talk?', 'Which words come out when you need time to think?'],
    sim: { run: 'Tell the attorney where {doc} stands: two seconds silent, then answer, material reason, action with a time.', pass: '3 sentences or fewer, 1 action with a time, 0 banned words' },
    deep: { run: 'Give the same status three times: to the attorney, to {who} and to {other}. Three sentences each, no more.', pass: '3 of 3 versions in 3 sentences or fewer' },
  },
  {
    id: 'terms', group: COMM, label: 'Legal Terminology', short: 'Legal Terminology', at: 4.7,
    why: 'One wrong term can send the wrong document to the wrong place.',
    hard: 'Many legal words look like everyday words and mean something else.',
    goal: '20 of 20 terms spelled, explained in plain words and used in the right place',
    rules: [
      ['Term, Plain Words, Example', 'Say the term, its meaning in 12 words or fewer, and one example from the file.'],
      ['Look It Up', 'Check the firm\'s glossary or a legal dictionary. Never guess from the sound or translate from memory.'],
      ['Plain to Clients, Exact to Attorneys', 'Explain it in everyday words to a client; use the exact term with the attorney and the court.'],
    ],
    brief: 'The term → its meaning in 12 words or fewer → an example from the file. Looked up, never guessed.',
    banned: ['whatever it\'s called', 'the legal thing', 'something like a'],
    drills: [
      [
        d('Ten Cards', 20, ['Make a card for each term: {terms}.', 'Write the meaning in 12 words or fewer, with the source you looked it up in.', 'Go through the cards twice, aloud, with one example from {who}\'s case for each term.'],
          ['10 of 10 meanings of 12 words or fewer', '10 of 10 sources written down'], 'Photo or file of the ten cards', 'Have the firm\'s glossary open and check each meaning against it.'),
        d('Match and Correct', 15, ['Match ten terms with ten meanings.', 'Correct the ones you missed from the glossary, not from memory.', 'Use each corrected term in one sentence about {who}\'s case.'],
          ['9 of 10 matched on the first try', '10 of 10 after the correction'], 'The match sheet, first and second try', 'Make the match sheet from: {terms}.'),
      ],
      [
        d('Same News, Two Languages', 25, ['Explain {doc} to {who} without a single legal term.', 'Then brief the attorney on the same thing with at least five exact terms.', 'Mark the terms you used.'],
          ['0 legal terms left unexplained for the client', '5 of 5 terms right for the attorney'], 'Both recordings', 'Play {who}, then the attorney. Stop at every unexplained term.'),
        d('Find the Wrong Word', 20, ['Read a one-page text about {who}\'s case that holds eight misused or misspelled terms.', 'Correct each one and write its meaning next to it.', 'Look up every term you are less than sure of.'],
          ['8 of 8 terms found and corrected', '0 right terms changed'], 'The corrected page', 'Write the page and keep the list of the eight terms.'),
      ],
      [
        d('Cold Term Check', 10, ['The trainer names ten terms from {who}\'s case and others, without notice.', 'Give the meaning in 12 words or fewer and one example, within 10 seconds each.', 'Say "I will look that up" when you do not know, and send the answer within 10 minutes.'],
          ['9 of 10 right within 10 seconds', '0 guesses: every unknown term looked up within 10 minutes'], 'The trainer\'s tally', 'Take six terms from {terms} and four from last week\'s work.'),
        d('Terms on the Phone', 20, ['{who} calls and uses three terms wrongly.', 'Use the right term in your answer and explain it in plain words, without correcting the client.', 'Log the call with the exact terms.'],
          ['3 of 3 terms used and explained rightly', '0 sentences that correct the client'], 'Recording and call log', 'Play {who} and mix up three of: {terms}. Then: {twist}.'),
      ],
    ],
    ask: ['Which terms do you skip over when you read a file?', 'What do you do when you meet a term you don\'t know during a call?'],
    sim: { run: 'Use the exact terms with the attorney and explain each one to {who} in 12 words or fewer.', pass: '0 terms misused or misspelled, every term explained to the client' },
    deep: { run: 'Pick three terms from the papers, look them up and use each one in the note to the attorney.', pass: '3 of 3 terms looked up, with the source written down' },
  },
  {
    id: 'updates', group: COMM, label: 'Proactive Updates', short: 'Proactive Updates', at: 8,
    why: 'A client or attorney who has to ask for the status has already started to worry.',
    hard: 'It feels pointless to write when there is nothing new to report.',
    goal: '10 updates in a row sent before their time, and 0 status questions from the team',
    rules: [
      ['Before They Ask', 'Send the update before the time you promised, also when nothing has changed.'],
      ['Done, Next, Need', 'Three lines: what is done, what comes next and when, what you need and from whom.'],
      ['Late Is Told Early', 'As soon as you see a delay, and at least two hours before the deadline, say so with a new time.'],
      ['Log It', 'Write the update in the file within 5 minutes.'],
    ],
    brief: 'Before they ask → done, next, need → a delay is told two hours ahead with a new time → logged within 5 minutes.',
    banned: ['still working on it', 'soon', 'when I get a chance', 'just checking in'],
    drills: [
      [
        d('Three-Line Updates', 15, ['Write five updates on {who}\'s file, each with the lines Done, Next and Need.', 'Put a date and a time in every Next line.', 'Check them against the protocol and correct them once.'],
          ['5 of 5 updates hold all 3 lines', '1 date and time in each Next line', '0 banned phrases'], 'The five updates', 'Give five short situations, one of them with no news.'),
        d('Promise Log', 15, ['Write down every promise you make today with its time, the one to {who} first.', 'Send each update at least 15 minutes before that time.', 'Mark each promise as kept or moved at the end of the shift.'],
          ['Every promise of the day in the log', '0 updates after the promised time'], 'The promise log', 'Ask for the log at the end of the shift and compare it with the sent messages.'),
      ],
      [
        d('The Delay Message', 20, ['{doc} will not be ready {due}.', 'Tell the attorney and {who} at least two hours ahead: the fact, the reason, the new time.', 'Log both messages in the file.'],
          ['Both messages sent 2 hours or more ahead', '1 new time in each', 'Logged within 5 minutes'], 'Both messages and the log entry', 'Hold back one document, so that the delay is real.'),
        d('A Day of Files', 30, ['Take five open files, {who}\'s among them. Decide who needs an update today.', 'Send every update before noon, in three lines.', 'Set the date of the next update in each file.'],
          ['5 of 5 files have a next update date', 'All due updates sent before 12:00 PM'], 'Screenshot of the five files', 'Set up five practice files; two have a promise due today.'),
      ],
      [
        d('Nobody Reminds You', 20, ['For one shift, nobody asks you for a status, also not in {who}\'s case.', 'Every open item gets its update before its time.', 'Hand in the list of updates with promised and sent times.'],
          ['0 status questions from the trainer needed', 'Every update sent before its time'], 'The list with both times', 'Do not remind the trainee. In the middle of the shift: {twist}.'),
        d('Bad Day Update', 20, ['Two items slip on the same day, one of them {doc}.', 'Send one message to the attorney that covers both, with new times and what you need.', 'Do it within 15 minutes of noticing.'],
          ['Sent within 15 minutes', '2 of 2 items with a new time', '6 lines or fewer'], 'The message with its time stamp', 'Make two items slip without a warning.'),
      ],
    ],
    ask: ['When you have nothing new, what stops you from saying so?', 'How do you keep track of what you promised to whom?'],
    sim: { run: 'Send {who} and the attorney a three-line update (done, next, need) before you close the ticket.', pass: '3 of 3 lines, 1 date and time, logged within 5 minutes' },
    deep: { run: 'One step slips. Tell the attorney and {who} two hours ahead, with the new time.', pass: 'Both told 2 hours or more ahead, 1 new time in each message' },
  },
  {
    id: 'accent', group: COMM, label: 'Accent/Cross-Cultural Clarity', short: 'Cross-Cultural Clarity', at: 4.2,
    why: 'A date or a name that is misheard ends up wrong in the file. The goal is to be understood, not to lose an accent.',
    hard: 'Speaking a second or third language on a phone line, to someone who is upset, takes real effort.',
    goal: '10 of 10 names, dates and numbers written down right by the listener, in 3 calls in a row',
    rules: [
      ['Pace of 130', 'Speak at 120 to 140 words a minute, with one idea per breath.'],
      ['Weight on the Key Word', 'Say the name, number or date slower and pause for one second after it.'],
      ['Spell It Out', 'Names with a word for each letter (B as in Bravo); numbers in groups of three or four digits.'],
      ['Ask for It Back', 'Ask the listener to repeat the date or number. Use no idioms.'],
    ],
    brief: '120 to 140 words a minute → slow down on the key word → spell it out → ask the listener to repeat it.',
    banned: ['never mind', 'you didn\'t hear me', 'it\'s just my accent'],
    drills: [
      [
        d('The 130-Word Minute', 15, ['Read 130 words about {who}\'s case aloud and time it.', 'Adjust until you finish between 55 and 65 seconds, with a pause after every number.', 'Record three takes in a row at that pace.'],
          ['3 of 3 takes between 55 and 65 seconds', '1-second pause after every number'], 'The three recordings', 'Give a text of exactly 130 words about {who}\'s case.'),
        d('Spell and Repeat', 15, ['Dictate ten names and numbers from the file: {facts}.', 'Use a word for each letter and groups of digits.', 'The trainer writes them down without asking.'],
          ['9 of 10 written down right on the first hearing'], 'The trainer\'s sheet', 'Write only what you hear. Do not fill in from memory.'),
      ],
      [
        d('Explain It to Someone New', 20, ['Explain the next step of {who}\'s case to someone who does not know it.', 'Use no idiom and no term without a plain explanation.', 'The listener repeats the plan back.'],
          ['5 of 5 points in the listener\'s repeat-back', '0 idioms'], 'Recording of explanation and repeat-back', 'Take a listener from outside the batch, if you can.'),
        d('Voicemail in 30 Seconds', 15, ['Leave a voicemail for {who}: who you are, why you call, what to do, your number twice.', 'Keep it to 30 seconds.', 'Listen to it once and record it again if a number is hard to catch.'],
          ['30 seconds or less', 'Number said 2 times in groups of digits', '4 of 4 parts'], 'The voicemail', 'Play it once to a colleague and let them write down the number.'),
      ],
      [
        d('Cold Call, Noisy Line', 20, ['Take a call from {who} without notice, on a noisy line.', 'Get and give all details at the 130 pace; the caller misunderstands twice.', 'Say it again in other words, not louder.'],
          ['10 of 10 details right on both sides', '2 of 2 misunderstandings solved in other words'], 'Recording and both notes', 'Play street noise. Misunderstand one date and one name. Then: {twist}.'),
        d('Read to the Court Clerk', 15, ['Call the "clerk" about {who}\'s case with a number, two names and a date.', 'Give them once, slowly, and ask for them back.', 'Finish the call in 3 minutes or less.'],
          ['4 of 4 items repeated back right', '3 minutes or less'], 'Recording', 'Play a clerk who is in a hurry.'),
      ],
    ],
    ask: ['When do people ask you to repeat yourself?', 'What do you change the second time you say it?'],
    sim: { run: 'Give {who} every name, date and number slowly, spelled out, and ask for it back.', pass: 'Every detail repeated back right on the first or second try' },
    deep: { run: 'Dictate the key facts once, with a word for each letter. The listener writes them down without asking.', pass: '9 of 10 names and numbers written down right' },
  },
  {
    id: 'conflict', group: COMM, label: 'Conflict Handling', short: 'Conflict Handling', at: 4.4,
    why: 'A disagreement that nobody names slows the file down and lands on the attorney\'s desk.',
    hard: 'Speaking up to a colleague or an attorney can feel like a risk.',
    goal: '3 of 3 disagreements raised the same day and closed with a written agreement',
    rules: [
      ['Fact, Effect, Ask', 'One fact, its effect on the work, one request. No motives, no labels.'],
      ['Same Day, One to One', 'Raise it on the same working day, in private, not in the group chat.'],
      ['Question Before Position', 'Ask one open question and repeat the answer before you give your view.'],
      ['Write the Agreement', 'Within 30 minutes: who does what by when.'],
    ],
    brief: 'One question first → fact, effect, ask → same day and in private → agreement in writing within 30 minutes.',
    banned: ['you always', 'you never', 'that\'s not my job', 'whatever', 'as I already said'],
    drills: [
      [
        d('Fact, Effect, Ask', 15, ['Turn eight complaints into three-part sentences: fact, effect, ask. Start with this one: {doc} came back a day late.', 'Cross out every word about the other person\'s character or motive.', 'Say each one aloud once.'],
          ['8 of 8 hold a fact, an effect and one request', '0 words about motives'], 'The eight sentences', 'Write eight typical complaints between colleagues.'),
        d('Question First', 20, ['Open a talk with a colleague who handed over {who}\'s file unfinished.', 'Ask one open question and repeat the answer before you say your fact.', 'Repeat the opening until it takes less than one minute.'],
          ['1 open question before your own view, in every rep', 'Opening of 60 seconds or less'], 'Recording of the last rep', 'Play the colleague; you had a reason for the unfinished file.'),
      ],
      [
        d('Handover Dispute', 25, ['A colleague says {files} were your job. You think they were theirs.', 'Go through question, fact, effect, ask.', 'Write the agreement to both of you within 30 minutes.'],
          ['4 of 4 steps', '3 of 3 parts in the agreement: who, what, when', '0 banned phrases'], 'Recording and agreement', 'Play the colleague and start with a blame sentence.'),
        d('Disagree With the Attorney', 20, ['The attorney gives a time for {doc} that you know can\'t be met.', 'Say the fact, the effect and what you propose instead, in three sentences.', 'Accept the decision and write it down.'],
          ['3 sentences or fewer', '1 proposal with a time', 'Decision written down within 10 minutes'], 'Recording and written decision', 'Play the attorney and push back once.'),
      ],
      [
        d('Cold Clash', 20, ['The office of {other} calls without notice and says you sent the wrong papers.', 'Ask one question, check the fact in the file, then answer.', 'Close with who does what by when.'],
          ['1 question before the first answer', '8 minutes or less', '1 written agreement within 30 minutes'], 'Recording and agreement', 'Call without notice. You are half right. Then: {twist}.'),
        d('Three People, One Mistake', 25, ['Lead a ten-minute talk about a mistake in {who}\'s file that involved three people.', 'Keep it to facts: what happened, the effect, what changes.', 'Send the three agreed changes within 30 minutes.'],
          ['3 of 3 changes with an owner and a date', '0 sentences about whose fault it was', '10 minutes or less'], 'Recording and the three changes', 'Have two colleagues play along; one of them stays silent until asked.'),
      ],
    ],
    ask: ['What do you usually do when you disagree with a colleague?', 'What would have to be true for you to say it on the same day?'],
    sim: { run: '{other} disputes what you sent. Ask one question, then fact, effect, ask, and write the agreement down.', pass: '4 of 4 steps, agreement in writing within 30 minutes' },
    deep: { run: 'A colleague says the missing piece was your job. Ask one question, then fact, effect, ask.', pass: '1 question before your own view, 0 words about motives' },
  },

  /* ---------- Technical Mastery ---------- */
  {
    id: 'cms', group: TECH, label: 'Clio/MyCase/Filevine', short: 'Case Management Software', at: 5,
    why: 'What is not in the case system does not exist for the rest of the team.',
    hard: 'Every system has many places to put the same thing, and all of them look right.',
    goal: '10 of 10 items filed on the right matter, in the right place, with the right name, on the first try',
    rules: [
      ['Right Matter First', 'Say the client\'s name and the matter number before the first click.'],
      ['One Place for Each Thing', 'Note, task, document, calendar entry: each goes in its own place on the matter, never only in e-mail.'],
      ['Same Name Every Time', 'Date first, then type, then client: 2027-01-15_Records-Request_Whitfield.'],
      ['Close the Loop', 'Every activity ends with a task that has an owner and a due date.'],
    ],
    brief: 'Right matter first → each thing in its own place → date_type_client → a task with an owner and a due date.',
    banned: [],
    drills: [
      [
        d('File Ten Items', 25, ['File ten items for {who} in the practice matter, with the protocol in view.', 'Say name and matter number before each one.', 'Check each item against the protocol and move it at once if it is in the wrong place.'],
          ['10 of 10 on the right matter and in the right place', '10 of 10 file names in the pattern'], 'Screenshot of the matter\'s activity list', 'Set up a practice matter for {who} and ten mixed items: notes, documents, dates.'),
        d('Matter From Zero', 25, ['Open a new practice matter for {who} with every required field.', 'Enter {facts}.', 'Add one note, one task and one calendar entry.'],
          ['Every required field filled in', '3 of 3 entries with an owner and a date'], 'Screenshots of the matter page and the task list', 'Have a finished matter ready to compare with.'),
      ],
      [
        d('One E-mail, Four Entries', 25, ['Read one long e-mail from {who}.', 'Turn it into a note, a task, a calendar entry and a filed document, without the card.', 'Send the attorney the link to the matter, not the file.'],
          ['4 of 4 entries in their right places', '15 minutes or less'], 'Screenshot of the activity list', 'Write the e-mail so that each of the four is in it once.'),
        d('Find It in 60 Seconds', 15, ['The trainer asks for eight things from {who}\'s practice matter.', 'Find each one with search or filters and read out its date.', 'Fix the name of anything you could not find at once.'],
          ['7 of 8 found within 60 seconds each', '0 wrong matters opened'], 'The trainer\'s tally with times', 'Hide two items under poor names.'),
      ],
      [
        d('Cold Ticket', 25, ['A ticket for {who} comes without notice: {doc}, due {due}.', 'Do all of it in the system: document, note, task, deadline, time entry.', 'Report "done" with the matter link.'],
          ['5 of 5 entries, all on the right matter', '20 minutes or less'], 'Matter link and time stamps', 'Send the ticket without notice. Halfway through: {twist}.'),
        d('Clean Up a Messy Matter', 30, ['Take over {who}\'s practice matter with ten filing mistakes in it.', 'Find and fix each one, and note what you changed.', 'Leave one next task with an owner and a date.'],
          ['10 of 10 mistakes found', '1 change note with every fix', '30 minutes or less'], 'Change note and screenshots before and after', 'Prepare a matter with ten mistakes: wrong names, places and dates.'),
      ],
    ],
    ask: ['Walk me through what you click when a document comes in. What is the first thing you check?', 'Where do things get stuck: finding the matter, the right place, or the follow-up task?'],
    sim: { run: 'Log every step on {who}\'s matter: note, task, document and calendar entry, each in its own place.', pass: '4 of 4 entries on the right matter, each task with an owner and a date' },
    deep: { run: 'The trainer names four things from this matter. Find each one with search or filters.', pass: '4 of 4 found within 60 seconds each' },
  },
  {
    id: 'redline', group: TECH, label: 'Word Redlining & Styles', short: 'Word Redlining & Styles', at: 6,
    why: 'A change that is not shown can cost the client money and the firm its good name.',
    hard: 'Word hides a lot, and a page can look right while it is broken underneath.',
    goal: '3 documents in a row in which Compare shows 0 untracked changes and 0 manual formatting',
    rules: [
      ['Track First', 'Turn Track Changes on before the first keystroke, and check that your name is on it.'],
      ['Styles, Not Formatting', 'Headings, numbers and spacing come from styles. No tabs, blank lines or manual bold.'],
      ['Compare, Don\'t Trust', 'Run Compare against the last version sent before anyone else sees yours.'],
      ['Clean Twice', 'Before it leaves the firm: changes settled, comments out, Document Inspector run.'],
    ],
    brief: 'Track Changes on first → styles only → Compare with the last version sent → comments and metadata out.',
    banned: [],
    drills: [
      [
        d('Fifteen Tracked Edits', 25, ['Open the practice copy of {doc} and turn Track Changes on.', 'Make the fifteen edits on the list, one by one.', 'Run Compare with the original and fix what is not tracked.'],
          ['15 of 15 edits tracked', '0 untracked changes in Compare'], 'The redline and the Compare result', 'Write a list of fifteen edits: words, numbers, one moved paragraph.'),
        d('Style Rescue', 25, ['Take a page of {doc} that was formatted by hand.', 'Replace it all with styles: headings, body text, numbered list.', 'Change the heading style once and check that every heading follows.'],
          ['0 manual tabs, blank lines or bold left', 'Every heading changes with 1 edit of the style'], 'The file before and after', 'Format two pages by hand, with fake numbering.'),
      ],
      [
        d('Two Editors, One File', 30, ['Merge the changes of two editors into one redline of {doc}.', 'Keep each editor\'s name on their own changes.', 'List the places where they contradict each other for the attorney.'],
          ['Every change of both editors in the merged file', '3 of 3 contradictions listed'], 'Merged redline and list', 'Prepare two edited copies with three contradictions.'),
        d('Hidden Change Hunt', 25, ['{other} returns the document and says "only small changes".', 'Run Compare with the version you sent.', 'List every change that was not shown.'],
          ['4 of 4 hidden changes found', 'List sent within 20 minutes'], 'Compare result and list', 'Change four things without tracking, one of them a number.'),
      ],
      [
        d('Redline Against the Clock', 30, ['The edits for {doc} arrive without notice, by voice.', 'Enter them with Track Changes, run Compare and send a redline and a clean copy.', 'Name both files by the firm\'s pattern.'],
          ['Every dictated edit in the redline', '0 untracked changes', '30 minutes or less'], 'Both files with their time stamps', 'Dictate ten edits quickly. Then: {twist}.'),
        d('Ready to Leave the Firm', 20, ['Take a document that is about to go to {other}.', 'Settle all changes, remove comments and run the Document Inspector.', 'Write down what you removed.'],
          ['0 comments, tracked changes or author names left', '1 list of everything removed'], 'The clean file and the list', 'Leave two comments, one hidden text and the author\'s name in it.'),
      ],
    ],
    ask: ['What do you do in the first minute after opening a document someone else wrote?', 'How do you make sure that nobody changed something without showing it?'],
    sim: { run: 'Edit {doc} with Track Changes and styles, then run Compare with the last version.', pass: '0 untracked changes, 0 manual formatting' },
    deep: { run: 'The file comes back from {other} with "only small changes". Run Compare and list what was not shown.', pass: 'Every change that was not shown is on the list' },
  },
  {
    id: 'pdf', group: TECH, label: 'PDF/Bates/OCR', short: 'PDF, Bates & OCR', at: 6.5,
    why: 'A production with a wrong number or a readable redaction can\'t be taken back.',
    hard: 'Scans look finished, although nothing in them can be searched yet.',
    goal: '3 productions in a row with 0 gaps in the numbers, every page searchable and 0 readable redactions',
    rules: [
      ['OCR First', 'Run text recognition, then search for a word you can see on the page.'],
      ['Order, Then Number', 'Put the pages in order and count them. Bates numbers come last and never change after sending.'],
      ['Same Prefix, Same Digits', 'One prefix, one number of digits, one corner of the page.'],
      ['Redact, Apply, Test', 'Apply the redaction, then try to select and copy what is under it.'],
    ],
    brief: 'OCR and test search → order and count → Bates numbers last → redact, apply, try to copy the hidden text.',
    banned: [],
    drills: [
      [
        d('Scan to Searchable', 20, ['Take a scan of {files} and run OCR on it.', 'Search for five words you can see on the pages.', 'Fix the pages where the search fails: turn, straighten, run OCR again.'],
          ['5 of 5 words found', '0 pages turned the wrong way'], 'The searchable file', 'Scan ten pages, two upside down and one crooked.'),
        d('First Bates Set', 25, ['Put the pages of {who}\'s file in order and write down the count.', 'Number them with the prefix {bates} and six digits, bottom right.', 'Check the first, the last and three pages in between.'],
          ['Last number the same as the page count', '5 of 5 checked pages right'], 'The numbered file and your count', 'Give twenty pages out of order.'),
      ],
      [
        d('Production From Three Sources', 35, ['Combine {files} into one production.', 'OCR, order, count, number, and write the index with the ranges.', 'Name the file with its first and last number.'],
          ['0 gaps and 0 double numbers', 'Every range in the index matches the pages', '35 minutes or less'], 'Production and index', 'Give three files in different sizes, one of them with a blank page.'),
        d('Redact and Attack', 20, ['Redact the birth date, the account number and the address in {who}\'s practice file.', 'Apply the redactions and save a new copy.', 'Try to copy the hidden text, search for it and look at the file properties.'],
          ['0 hidden words found by copy or search', '3 of 3 kinds of data redacted on every page'], 'The redacted copy and your test notes', 'Put one of the three also in a footer.'),
      ],
      [
        d('Late Page', 30, ['The production in {who}\'s case is numbered. Then one more page turns up.', 'Add it with the next free number or a suffix, as the attorney says, and update the index.', 'Do not renumber what was sent.'],
          ['0 changed numbers among the sent pages', 'Index right within 10 minutes'], 'Production, index and your question to the attorney', 'Hand over the page without notice after the index is done.'),
        d('Rush Production', 35, ['Forty pages, one hour: {files} plus two surprises.', 'Produce a searchable, ordered, numbered file with an index.', 'Send it with a cover line that names the range.'],
          ['40 of 40 pages searchable and numbered', '0 readable redactions', '45 minutes or less'], 'The production and the cover line', 'Surprises: a page of another client, and {twist}.'),
      ],
    ],
    ask: ['How do you know that a PDF is really searchable?', 'What would you do if you saw a wrong number after the file was sent?'],
    sim: { run: 'Turn {files} into one searchable, ordered file with Bates numbers {bates}000001 onward.', pass: '0 gaps in the numbers, every page searchable' },
    deep: { run: 'One more page turns up after the numbering. Add it without changing a number, and update the index.', pass: '0 numbers changed, index right within 10 minutes' },
  },
  {
    id: 'research', group: TECH, label: 'Westlaw/LexisNexis', short: 'Legal Research Tools', at: 5.4,
    why: 'A case that is no longer good law can sink the attorney\'s argument.',
    hard: 'Thousands of results come up, and the first page rarely has the best one.',
    goal: '5 of 5 research tasks with a saved search, a good-law check on every case and 0 legal conclusions',
    rules: [
      ['Question First', 'Write the question in one sentence, with the jurisdiction and the time frame, before you open the database.'],
      ['Terms, Then Filters', 'Quotation marks for a phrase, /s for the same sentence, /p for the same paragraph. Then court, then date.'],
      ['Good-Law Check', 'KeyCite on Westlaw or Shepard\'s on Lexis for every case. A red flag or stop sign: report it, don\'t use it.'],
      ['Only What You Opened', 'List only what you have opened and read, with the search and the date. The conclusion is the attorney\'s.'],
    ],
    brief: 'Question with jurisdiction and time → terms, then filters → KeyCite or Shepard\'s on every case → list only what you opened.',
    banned: ['the law clearly says', 'you can use this', 'should be fine'],
    drills: [
      [
        d('Build the Search', 20, ['Write the attorney\'s question about {who}\'s case in one sentence with jurisdiction and time frame.', 'Turn it into three searches with quotation marks, /s and /p.', 'Run each and write down the number of results.'],
          ['3 of 3 searches run without an error', 'The last one brings 100 results or fewer'], 'The three searches with their counts', 'Give a narrow question that fits the scenario.'),
        d('Flag Reading', 20, ['Take ten court cases the attorney may use for {who} and look up each one\'s KeyCite or Shepard\'s signal.', 'Write the signal and its meaning in one line each.', 'Sort them: safe to show the attorney, needs a look, do not use.'],
          ['10 of 10 signals right', '10 of 10 in the right group'], 'The table of ten', 'Pick ten cases, three with negative treatment.'),
      ],
      [
        d('Three Cases, One Page', 40, ['Find three court cases for a question in {who}\'s matter, from the right court and the last ten years.', 'Check each one and copy the exact passage with its page.', 'Hand in one page: question, search, three cases, signals.'],
          ['3 of 3 from the right court and time frame', '3 of 3 with a signal and a page number', '0 legal conclusions'], 'The one-page result and the saved search', 'Know one case that belongs on the list.'),
        d('Find the Statute', 25, ['Find the statute the attorney describes, in its current version.', 'Write down the section, the version date and one note of decision.', 'Save it in {who}\'s research folder.'],
          ['Section and version date right', '25 minutes or less'], 'The saved document and the note', 'Describe it in everyday words, without its number.'),
      ],
      [
        d('Cold Question', 30, ['The attorney needs an answer on a point in {who}\'s case "before the call". The question comes without notice.', 'Write the question back in one sentence, search, check, deliver.', 'Say plainly what you did not find.'],
          ['30 minutes or less', 'Every case listed has a good-law check', '1 line on what was not found'], 'The delivered note with time stamps', 'Give the question on a call. Then: {twist}.'),
        d('Check a Brief\'s Cases', 35, ['Take a list of eight court cases from the other side\'s brief in {who}\'s matter.', 'Check each one\'s signal and whether the quoted words are on the quoted page.', 'Report every problem in one line.'],
          ['8 of 8 cases checked', 'Both planted problems found'], 'The table with eight lines', 'Plant one overruled case and one wrong page.'),
      ],
    ],
    ask: ['How do you decide that you have searched enough?', 'What do you do when a case fits perfectly but has a yellow flag?'],
    sim: { run: 'Find the one case or rule the attorney asks for on this matter and run its good-law check.', pass: '1 result opened and checked, search saved, 0 legal conclusions' },
    deep: { run: 'The good-law check shows a warning. Open it and write one line on where it comes from.', pass: '1 line with the source of the warning, 0 conclusions' },
  },
  {
    id: 'docket', group: TECH, label: 'Docketing Rules', short: 'Docketing', at: 5.2,
    why: 'A missed court deadline can end a case, and it is one of the most common reasons firms get sued.',
    hard: 'Every court counts a little differently, and the counting looks simpler than it is.',
    goal: '20 of 20 deadlines right, each with its rule, two reminders and the attorney\'s confirmation',
    rules: [
      ['Trigger, Rule, Number', 'Write down the trigger date, the rule and the number of days before you count.'],
      ['Count It Twice', 'Day 1 is the day after the trigger. Count every day the rule counts; when the last day is a weekend or court holiday, apply the rule for that. Then count again.'],
      ['Three Entries', 'Enter the deadline, a reminder 7 days before and one 1 day before, with the rule\'s name in each.'],
      ['Attorney Confirms', 'A date is a draft until the attorney confirms it in writing.'],
    ],
    brief: 'Trigger, rule, number of days → count twice → deadline plus reminders 7 days and 1 day before → attorney confirms.',
    banned: ['about 30 days', 'should be around', 'I assume'],
    drills: [
      [
        d('Ten Dates With the Rule Open', 25, ['Take ten triggers and their rules, the first one from {who}\'s case, with the rule text open.', 'Write trigger, rule, number of days and the result for each.', 'Count each one a second time from the end back to the trigger.'],
          ['10 of 10 dates right', '10 of 10 show the rule and both counts'], 'The table of ten', 'Mix weekends, one holiday and one service by mail. Keep the key.'),
        d('Enter It Right', 20, ['Enter five deadlines for {who} in the practice calendar.', 'Add both reminders and the rule\'s name to each.', 'Ask the attorney to confirm, in one message with all five.'],
          ['5 of 5 with 2 reminders each', '1 confirmation request with 5 dates'], 'Screenshot of the calendar and the message', 'Play the attorney; confirm four and question one.'),
      ],
      [
        d('Order to Calendar', 30, ['Read a two-page order in {who}\'s case and find every date in it.', 'Work out the dates that depend on another date.', 'Enter all of them, without the card.'],
          ['Every date in the order found', '0 wrong dates', '30 minutes or less'], 'Calendar screenshot and your working', 'Use a sample order with six dates, two of them counted from another.'),
        d('Moved Hearing', 25, ['The hearing in {who}\'s case moves by nine days.', 'Find every deadline that hangs on it and move it by the rule, not by nine days.', 'Tell everyone who has the old date.'],
          ['Every dependent date found', '0 old dates left in the calendar', 'Notices sent within 30 minutes'], 'Before and after list, and the notices', 'Set up four dependent dates, one of which must not move.'),
      ],
      [
        d('Service in the Last Hour', 25, ['Papers in {who}\'s case arrive without notice, in the last hour of the shift.', 'Work out the answer date with the rule, count twice, enter all three entries.', 'Send the attorney the draft date with the rule.'],
          ['Date right on the first try', '3 of 3 entries', '20 minutes or less'], 'Working, calendar and message', 'Send it at the end of the shift. Then: {twist}.'),
        d('Audit the Calendar', 30, ['Check twelve entries of the practice calendar, {who}\'s among them, against their papers.', 'Find the ones that are wrong, missing a reminder or not confirmed.', 'Report them in one list, the most urgent first.'],
          ['5 of 5 planted mistakes found', '0 right entries reported as wrong'], 'The list', 'Plant five mistakes in twelve entries.'),
      ],
    ],
    ask: ['Count this one for me aloud: served today, 21 days to answer. What do you do first?', 'What do you do when you are not sure which rule applies?'],
    sim: { run: 'Work out every date in this ticket with its rule, count twice, and enter deadline plus two reminders.', pass: '0 wrong dates, 3 of 3 entries each, sent to the attorney to confirm' },
    deep: { run: 'One date moves by nine days. Move every date that depends on it by its rule, not by nine days.', pass: 'Every dependent date found, 0 old dates left' },
  },
  {
    id: 'billing', group: TECH, label: 'Time Tracking & LEDES Billing', short: 'Time & LEDES Billing', at: 8.1,
    why: 'Time that is not written down is lost, and a vague entry gets cut from the bill.',
    hard: 'Stopping to write an entry in the middle of the work breaks your flow.',
    goal: '3 shifts in a row with 95% of the time or more logged and 0 entries sent back',
    rules: [
      ['Log It Now', 'Start the timer before the task and write the entry within 5 minutes after it.'],
      ['One Task, One Entry', 'No block billing: two tasks are two entries.'],
      ['Verb, Object, Purpose', '"Reviewed 14 pages of clinic records to find gaps in treatment."'],
      ['Tenths and Codes', '6 minutes are 0.1 hour, rounded as the client\'s guideline says. LEDES entries carry a task code and an activity code.'],
    ],
    brief: 'Timer on → one entry per task → verb, object, purpose → tenths of an hour, task code and activity code.',
    banned: ['worked on file', 'various tasks', 'miscellaneous', 'attention to'],
    drills: [
      [
        d('Rewrite Ten Entries', 20, ['Rewrite ten vague entries as verb, object, purpose. Start with this one: "Worked on the {last} file."', 'Split every entry that holds two tasks.', 'Turn the minutes into tenths.'],
          ['10 of 10 with verb, object and purpose', '0 block entries left', '10 of 10 times right'], 'The table before and after', 'Write ten vague entries, three of them with two tasks.'),
        d('Code It', 20, ['Give twelve entries, the first ones from {who}\'s file, a task code and an activity code from the code list.', 'Write one word that made you choose each.', 'Check them against the key and correct them.'],
          ['10 of 12 right on the first try', '12 of 12 after the correction'], 'The coded table, first and second try', 'Use the firm\'s code list and keep the key.'),
      ],
      [
        d('A Shift in Entries', 20, ['Track your whole shift with the timer, one entry per task, {who}\'s case included.', 'Write each entry within 5 minutes after the task.', 'Compare the sum with the length of the shift.'],
          ['95% of the shift or more logged', '0 entries written later than 5 minutes after the task'], 'The day\'s time sheet', 'Compare three entries with what you saw.'),
        d('Read a LEDES File', 25, ['Open the practice LEDES 1998B file with {who}\'s bill and count the fields in a line.', 'Find the five lines the client\'s system would reject.', 'Say in one line why, and correct them.'],
          ['5 of 5 bad lines found', '5 of 5 corrected so that every line has the same number of fields'], 'The corrected file and your notes', 'Break five lines: a missing field, a wrong date format, a sum that is off.'),
      ],
      [
        d('Interrupted Day', 25, ['Work on three matters, {who}\'s among them, while calls come in without notice.', 'Stop and start the timer at every switch.', 'Hand in the entries 10 minutes after the last task.'],
          ['Every switch has its own entry', '0.1 hour or less missing in total', '0 banned phrases'], 'Time sheet and call log', 'Interrupt four times and write down when. Once: {twist}.'),
        d('Bill Check Before It Goes Out', 30, ['Check a draft bill for {who} with thirty entries against the client\'s guideline.', 'Find vague, double, blocked and wrongly coded entries.', 'Return a corrected bill with a list of changes.'],
          ['8 of 8 planted problems found', 'Sum right to the cent'], 'Corrected bill and list', 'Plant eight problems and write a five-line guideline.'),
      ],
    ],
    ask: ['When do you write your entries, honestly?', 'How would you describe the last hour of your work in one entry?'],
    sim: { run: 'Track the ticket with the timer and write one entry per task: verb, object, purpose, tenths, codes.', pass: '1 entry per task, 0 vague entries, times right to 0.1 hour' },
    deep: { run: 'Write one entry for every switch during the ticket, also for the interrupted call.', pass: 'Every switch has its own entry, 0.1 hour or less missing' },
  },
  {
    id: 'crm', group: TECH, label: 'CRM/Automation', short: 'CRM & Automation', at: 5.6,
    why: 'A wrong automation sends the wrong message to every lead at once.',
    hard: 'An automation works silently, so a mistake shows only when a client complains.',
    goal: '5 of 5 automations tested on a dummy contact, logged, and with 0 contacts left without a next step',
    rules: [
      ['Trigger, Filter, Action', 'Say the automation in one sentence before you build it: "When…, and only if…, then…"'],
      ['Dummy First', 'Test it on a test contact with your own address. Never on a live client.'],
      ['One Owner, One Stage, One Next Step', 'Every contact has exactly one of each, and the next step has a date.'],
      ['Log the Change', 'Date, what changed, and how to undo it.'],
    ],
    brief: '"When…, and only if…, then…" → test on a dummy contact → owner, stage, next step → log it with the way back.',
    banned: [],
    drills: [
      [
        d('Say It, Then Build It', 25, ['Write three automations as "When…, and only if…, then…" sentences. The first one reminds {who} of a signature.', 'Build the first one in the practice account.', 'Test it on the dummy contact and write down what arrived.'],
          ['3 of 3 sentences hold trigger, filter and action', '1 test message received by the dummy contact'], 'Sentences, screenshot and test message', 'Give two more wishes in everyday words, such as "tell us when somebody answers".'),
        d('Clean Ten Contacts', 20, ['Take ten contacts with gaps, {who}\'s among them.', 'Give each one owner, one stage and one next step with a date.', 'Merge the two doubles and keep the newest data.'],
          ['10 of 10 with owner, stage and dated next step', '1 of 1 double merged with 0 data lost'], 'Export or screenshot of the list', 'Prepare ten contacts, one of them twice.'),
      ],
      [
        d('Follow-Up Sequence', 35, ['Build a three-message sequence for leads like {who} who did not sign: day 1, day 3, day 7.', 'It stops as soon as someone signs or replies.', 'Test both cases on dummy contacts.'],
          ['3 of 3 messages at the right time', 'Sequence stops in 2 of 2 stop cases'], 'Screenshots of both tests', 'Check the stop case yourself with a second dummy.'),
        d('Find the Broken Step', 25, ['The automation that should welcome {who} sends nothing.', 'Read its history, find the step that fails and fix it.', 'Test it and write the log entry with the way back.'],
          ['Cause named in 1 sentence', 'Test passes', '25 minutes or less'], 'Log entry and test', 'Break a filter or a field name.'),
      ],
      [
        d('Wrong Message Went Out', 20, ['Without notice: an automation just wrote to {who}, whose file is closed.', 'Stop it, find out who got it, and tell the attorney in three lines.', 'Draft the correction for approval.'],
          ['Automation stopped within 5 minutes', 'Every recipient listed', 'Report sent within 15 minutes'], 'Report and list', 'Trigger it on five dummy contacts. Then: {twist}.'),
        d('Lead to Matter', 30, ['Take {who} from new lead to open matter in the practice account.', 'Every stage change, message and task has to be right.', 'Hand over with one line on the next step.'],
          ['5 of 5 stages passed in order', '0 messages to a wrong contact', '30 minutes or less'], 'The contact\'s history', 'Prepare the lead with one wrong e-mail address.'),
      ],
    ],
    ask: ['How do you find out whether an automation really did what it should?', 'What do you check before you switch something on for real clients?'],
    sim: { run: 'Update {who}\'s contact: one owner, one stage, one dated next step, and test the reminder on a dummy.', pass: '3 of 3 fields set, 1 dummy test logged' },
    deep: { run: 'The reminder went out at the wrong stage. Stop it, find out who got it and log the way back.', pass: 'Stopped within 5 minutes, every recipient listed' },
  },

  /* ---------- Attention to Detail ---------- */
  {
    id: 'proof', group: DETAIL, label: 'Proofreading', short: 'Proofreading', at: 6.4,
    why: 'One wrong name in a filing makes a judge doubt the rest of it.',
    hard: 'Your eye reads what should be there, above all in your own text.',
    goal: '3 documents in a row with 0 errors left, checked in 3 passes',
    rules: [
      ['Three Passes', 'Pass 1: names, dates, numbers. Pass 2: spelling and grammar. Pass 3: layout. One thing at a time.'],
      ['Finger on the Source', 'Check every fact against the source document, never against memory.'],
      ['Backwards Read', 'Read the last sentence first, then the one before it.'],
      ['Break Before the Last Pass', 'Five minutes away from the text, or have it read aloud by the computer.'],
    ],
    brief: 'Pass 1 facts against the source → pass 2 language, backwards → a five-minute break → pass 3 layout.',
    banned: [],
    drills: [
      [
        d('Ten Planted Errors', 25, ['Check a one-page letter about {who}\'s case with the protocol in view.', 'Do the three passes separately and mark each error with its pass number.', 'Check the ones you missed and name the pass that should have caught them.'],
          ['9 of 10 errors found', '0 new errors made'], 'The marked page', 'Plant ten errors: four facts, four language, two layout. Keep the key.'),
        d('Facts Only', 20, ['Take {doc} and its sources: {files}.', 'Tick every name, date and number on both papers.', 'List everything that does not match.'],
          ['Every fact ticked on both papers', 'Every mismatch listed'], 'Both ticked papers', 'Plant this mismatch: {trap}.'),
      ],
      [
        d('Your Own Text', 30, ['Write a half-page draft of {doc}.', 'Take a five-minute break, then check it in three passes.', 'Write down how many errors each pass found.'],
          ['1 error or fewer left for the trainer to find', 'Three pass counts written down'], 'Draft, corrected text and the counts', 'Check it yourself before you look at the counts.'),
        d('Four Pages, Forty Minutes', 40, ['Proofread four pages from {who}\'s file without the card.', 'Send a list of errors with page and line, and the corrected file.', 'Mark what only the attorney can decide.'],
          ['95% of the errors found', '0 right passages changed', '40 minutes or less'], 'Error list and file', 'Plant twenty errors and two questions of content.'),
      ],
      [
        d('Rush Check', 20, ['Two pages from {who}\'s file arrive without notice, due in 20 minutes.', 'Do all three passes, shorter but in order.', 'Send it with one line on what you checked.'],
          ['0 errors in names, dates and numbers', '1 language error or fewer left', '20 minutes or less'], 'The file with its time stamps', 'Plant this one too: {trap}. Then: {twist}.'),
        d('Last Eyes Before Filing', 30, ['You are the last person to see {doc} before it is filed.', 'Check it against its sources, its exhibits and its signature block.', 'Say "release" or "stop", with the reason.'],
          ['Right call: release or stop', '3 of 3 stop reasons found'], 'Your decision in one line, with the list', 'Hide three reasons to stop: a wrong name, a missing exhibit, an unsigned page.'),
      ],
    ],
    ask: ['How do you check a page: once from top to bottom, or in another way?', 'Which kind of error do others find in your work most often?'],
    sim: { run: 'Proofread {doc} in three passes against {files} before it goes anywhere.', pass: '0 errors left in names, dates and numbers' },
    deep: { run: 'After a five-minute break, read the last page backwards, sentence by sentence.', pass: 'Error count written down for each of the 3 passes' },
  },
  {
    id: 'cite', group: DETAIL, label: 'Bluebook/Citation Formatting', short: 'Bluebook & Citations', at: 6.1,
    why: 'A citation the judge can\'t look up counts as no citation at all.',
    hard: 'The rules are long, and a wrong space or period looks harmless.',
    goal: '20 of 20 citations with all parts right, checked against the Bluebook tables',
    rules: [
      ['Five Parts in Order', 'Names, volume, reporter, page, court and year: Brown v. Board of Education, 347 U.S. 483 (1954).'],
      ['Tables, Not Memory', 'Abbreviations come from the tables: T1 for reporters and courts, T6 for words in case names, T10 for places.'],
      ['A Page for Every Quote', 'Every quote gets the exact page it is on: 347 U.S. 483, 495.'],
      ['Short Form After Full Form', 'Id. only when the source is the very one before. Local court rules can change the format: check them.'],
    ],
    brief: 'Names, volume, reporter, page, (court year) → abbreviations from the tables → exact page → short form only after the full one.',
    banned: [],
    drills: [
      [
        d('Take It Apart', 20, ['Split ten citations from a brief in {who}\'s case into their five parts, in a table.', 'Write the table (T1, T6 or T10) next to each abbreviation.', 'Correct the ones with a part missing.'],
          ['10 of 10 split right', '3 of 3 missing parts named'], 'The table', 'Use ten real citations and leave a part out of three.'),
        d('Build Eight', 25, ['Build eight citations for a brief in {who}\'s case from raw data, with the tables open.', 'Check spaces, periods and italics one by one.', 'Compare them with the key and rewrite the wrong ones.'],
          ['7 of 8 right on the first try', '8 of 8 after the correction'], 'The eight citations, first and second try', 'Give names, court, year, volume and page without a format.'),
      ],
      [
        d('Fix the Brief', 35, ['Check a two-page passage of a brief in {who}\'s case, with twelve citations.', 'Correct full forms, short forms and page numbers, without the card.', 'List every change in one line.'],
          ['11 of 12 right at the end', '0 right citations changed'], 'The passage with tracked changes', 'Plant eight mistakes, two of them a wrong Id.'),
        d('Quote and Page', 25, ['Look up six quotes from a brief in {who}\'s case in their sources.', 'Check word for word and note the exact page.', 'Mark every quote that is not exact.'],
          ['6 of 6 pages right', '2 of 2 changed quotes found'], 'The six quotes with pages', 'Change one word in two quotes.'),
      ],
      [
        d('Cold Citation Check', 15, ['Ten citations for {who}\'s case reach you without notice.', 'Say "right" or name the mistake, with the tables open.', 'You have 90 seconds for each.'],
          ['9 of 10 judged right', '15 minutes or less'], 'The marked list', 'Mix five right and five wrong ones.'),
        d('Table of Authorities', 40, ['Make the table of authorities for a ten-page brief in {who}\'s case.', 'Every authority with every page it is on, in the right group and order.', 'Compare the table with the text once from the back.'],
          ['0 authorities missing', '0 wrong page numbers', '40 minutes or less'], 'The table', 'Use a brief with fifteen authorities. After ten minutes: {twist}.'),
      ],
    ],
    ask: ['Which part of a citation do you look up, and which do you write from memory?', 'What do you do when two sources give a different format?'],
    sim: { run: 'Check every citation and quote in the draft against the Bluebook tables and the source page.', pass: '0 citations with a missing or wrong part' },
    deep: { run: 'Open every quoted page and compare the quote word for word.', pass: '0 quotes that differ from the source by a word' },
  },
  {
    id: 'entry', group: DETAIL, label: 'Data Entry & Docket Numbers', short: 'Data Entry & Docket Numbers', at: 5.1,
    why: 'One wrong digit files a document in a stranger\'s case.',
    hard: 'Long numbers blur, above all late in a shift.',
    goal: '100 fields in a row with 0 errors',
    rules: [
      ['Read, Type, Read', 'Read three or four digits aloud, type them, read them again from the screen.'],
      ['Copy, Don\'t Retype', 'Copy from text. Retype only from a picture, then compare character by character.'],
      ['Two Sources', 'Names, dates and case numbers must match on two papers. If they don\'t, stop and ask.'],
      ['Format Lock', 'Dates as MM/DD/YYYY, docket numbers exactly as the court writes them, with every zero and dash.'],
    ],
    brief: 'Read, type, read in groups of 3 or 4 → copy from text → match on two papers → the court\'s own format.',
    banned: [],
    drills: [
      [
        d('Thirty Fields', 20, ['Enter thirty fields for {who} with the protocol in view: {facts}.', 'Read every number aloud before and after you type it.', 'Compare all thirty with the source and correct them.'],
          ['29 of 30 right before the correction', '30 of 30 after it'], 'Screenshot of the entry and your tick list', 'Prepare a source sheet with thirty fields, ten of them long numbers.'),
        d('Docket Number Ladder', 15, ['Copy twenty docket and file numbers from pictures, the ones of {who} first.', 'Work in groups of three or four characters.', 'Read them back from the last to the first.'],
          ['20 of 20 right', '0 zeros or dashes missing'], 'The list of twenty', 'Mix formats of three courts and similar numbers, such as 18837 and 18873.'),
      ],
      [
        d('Two Papers, One Truth', 25, ['Enter {who}\'s case from two papers.', 'Mark every field that differs between them.', 'Ask one question that covers all differences, before you save.'],
          ['Every difference marked', '0 fields filled by guessing'], 'The entry and your question', 'Plant this one: {trap}. Add two smaller ones.'),
        d('Steady Speed', 25, ['Enter sixty fields without the card, {who}\'s first.', 'Take a 30-second break after every twenty.', 'Write down your time and your errors for each twenty.'],
          ['59 of 60 right', 'No block of 20 with more than 1 error', '25 minutes or less'], 'The entry and the three counts', 'Prepare sixty fields in three equal blocks.'),
      ],
      [
        d('End-of-Shift Entry', 20, ['In the last half hour, forty fields for {who} and others arrive without notice.', 'Use the full protocol although you are tired.', 'Send them with "checked against the source" and the time.'],
          ['40 of 40 right', '20 minutes or less'], 'The entry with its time stamp', 'Send it in the last half hour. Once in between: {twist}.'),
        d('Phone Dictation', 15, ['{who} dictates names, dates and numbers over the phone.', 'Repeat each one back while you type.', 'Enter them in the right format at once.'],
          ['15 of 15 fields right', 'Every number repeated back'], 'Recording and entry', 'Dictate fifteen fields and correct one yourself.'),
      ],
    ],
    ask: ['How do you check a number after you have typed it?', 'At what time of the shift do your errors happen?'],
    sim: { run: 'Enter the key facts in {who}\'s file, read each number back, and match every fact on two papers.', pass: '0 wrong characters, every mismatch reported before saving' },
    deep: { run: 'Enter the facts a second time from the second paper and compare both entries.', pass: '0 differences left unreported' },
  },
  {
    id: 'attach', group: DETAIL, label: 'Missing Attachments/Exhibits', short: 'Attachments & Exhibits', at: 7.2,
    why: 'A filing without its exhibit can be rejected, and the deadline does not wait.',
    hard: 'The text is what you think about. The attachment comes to mind after you click Send.',
    goal: '20 of 20 messages and filings sent with every attachment, opened and counted',
    rules: [
      ['Attach Before You Write', 'Attachments first, text second, recipient last.'],
      ['Count and Match', 'The number of exhibits named in the text equals the number attached.'],
      ['Open Every File', 'Open each one from the draft and look at the first and the last page.'],
      ['Ten-Second Stop', 'Before Send: recipient, attachments, file names.'],
    ],
    brief: 'Attach → write → recipient last → count and match → open each file from the draft → ten-second stop.',
    banned: [],
    drills: [
      [
        d('Ten Sends', 20, ['Send ten practice messages with the protocol in view, the first one to {other}.', 'Write the count next to each: named in the text, attached.', 'Redo the message at once when the counts differ.'],
          ['10 of 10 with matching counts', '10 of 10 files opened from the draft'], 'The count list and the sent folder', 'Write ten short tasks; three name more files than you give.'),
        d('Exhibit List', 25, ['Read {doc} and list every exhibit it names.', 'Match the list with {files}.', 'Write down what is missing, double or named wrongly.'],
          ['Every named exhibit on the list', 'Every gap found'], 'The list with three columns: named, there, missing', 'Leave one exhibit out and put one in twice.'),
      ],
      [
        d('Packet for {other}', 30, ['Put these exhibits to {doc}: {files}.', 'Label each exhibit, add an index and check first and last pages.', 'Send it to the trainer as if it were real.'],
          ['Index equals exhibits, in number and order', '0 wrong or half files'], 'The packet', 'Make one file a half scan, so that its last page is missing.'),
        d('Somebody Else\'s Draft', 20, ['Take five drafts by a colleague, ready to send, one of them in {who}\'s case.', 'Decide for each: send or stop.', 'Say what is missing, in one line.'],
          ['5 of 5 decisions right', '3 of 3 gaps named'], 'Your five decisions', 'Make three of the five wrong: missing file, old version, wrong recipient.'),
      ],
      [
        d('Send It in Ten Minutes', 15, ['The attorney needs {doc} with all exhibits at {other} in ten minutes. No notice.', 'Follow the order: attach, write, recipient, count, open.', 'Confirm with the number of files sent.'],
          ['All exhibits attached and opened', '10 minutes or less', 'Number of files named in the confirmation'], 'The sent message', 'Give one exhibit under a misleading file name. Then: {twist}.'),
        d('Filing Rehearsal', 30, ['Go through a filing in {who}\'s case up to the last click, without submitting.', 'Upload each document in its slot and check the preview.', 'Stop when something is missing and say what.'],
          ['Every slot filled with the right file', 'The planted gap found before the last click'], 'Screenshot of the summary page', 'Use the court\'s training site or a mock page; leave out the cover sheet.'),
      ],
    ],
    ask: ['In which order do you write a message with attachments?', 'What happened the last time a file was missing?'],
    sim: { run: 'Attach {files} first, then write; count what the text names against what is attached and open each file.', pass: 'Counts match, every file opened from the draft' },
    deep: { run: 'Open the sent message the way {other} would, and check every file from there.', pass: 'Every file opens, up to its last page' },
  },
  {
    id: 'version', group: DETAIL, label: 'Version Control', short: 'Version Control', at: 6.6,
    why: 'Work on an old version is lost work, and the wrong version can get signed.',
    hard: 'When five people send files around, every copy looks like the newest.',
    goal: '10 saves in a row with a new number and a log line, and 0 edits on an old version',
    rules: [
      ['One Master', 'One file in one folder is the master. Inside the team, send the link, not the file.'],
      ['Number, Date, Initials', 'Parenting-Plan_v04_2027-01-15_LM. A new number for every round.'],
      ['Check Before You Open', 'Compare the number with the version log before the first edit.'],
      ['Log the Change', 'One line: version, who, when, what changed.'],
    ],
    brief: 'One master → name_v04_date_initials → check the log before opening → one line in the log after every round.',
    banned: ['final', 'final2', 'new', 'latest', 'copy of'],
    drills: [
      [
        d('Name and Log', 20, ['Take twelve files with chaotic names from {who}\'s case.', 'Find the order by content and date, and rename them by the pattern.', 'Write the version log with one line each.'],
          ['12 of 12 in the right order', '12 of 12 names in the pattern', '0 banned words in a name'], 'Folder screenshot and log', 'Name them "final", "final2" and so on, with two pairs that differ by one line.'),
        d('Which One Is the Master?', 15, ['Look at five versions of {doc} and find the current one.', 'Say which three facts told you.', 'Move the others to the archive folder.'],
          ['Right master found', '3 of 3 facts named'], 'Your answer and the folder', 'Make the newest date a trap: an old text, saved again today.'),
      ],
      [
        d('Three Rounds in a Day', 30, ['{doc} goes through three rounds: you, the attorney, {other}.', 'Give each round its number, its log line and a Compare with the one before.', 'Send links inside the team and a file outside it.'],
          ['3 of 3 rounds with number, log line and Compare', '0 edits on an old version'], 'Log, folder and Compare results', 'Play the attorney and {other}; send one round back under the old name.'),
        d('Parallel Edits', 25, ['Two people edited v03 of {doc} at the same time.', 'Merge them into v04 and log what came from whom.', 'Tell both which file is the master now.'],
          ['Every change of both in v04', '1 log line for each source', 'Notice sent within 10 minutes'], 'v04, log and notice', 'Prepare two versions of v03 with five changes each.'),
      ],
      [
        d('Wrong Version Alarm', 20, ['Without notice: {other} says they received the wrong version.', 'Find out within ten minutes which one was sent and which one is right.', 'Send the right one with one line on what differs.'],
          ['Both versions named within 10 minutes', 'Difference described in 1 line', 'Log updated'], 'Message and log', 'Send v03 yourself beforehand although v04 exists. Then: {twist}.'),
        d('Signature Copy', 25, ['Prepare the signature copy of {doc}.', 'Show that it is the approved version: number, log line, Compare without a difference.', 'Lock it as a PDF.'],
          ['0 differences between approved and signature copy', 'PDF named by the pattern'], 'PDF, Compare result and log line', 'Slip a small change into the file after the approval.'),
      ],
    ],
    ask: ['How do you know that the file you opened is the newest one?', 'What do you write in a file name, and why?'],
    sim: { run: 'Check the version log before you open {doc}, save your round under a new number and log it.', pass: 'New number, 1 log line, 0 edits on an old version' },
    deep: { run: 'A second version arrives while you work. Merge both under a new number and tell everyone which file is the master.', pass: 'Every change of both in the new version, notice sent within 10 minutes' },
  },
  {
    id: 'cross', group: DETAIL, label: 'Cross-Referencing', short: 'Cross-Referencing', at: 6.2,
    why: '"See Section 7" helps nobody when Section 7 has become Section 8.',
    hard: 'References break silently when somebody moves a paragraph.',
    goal: '3 documents in a row in which every reference leads to the right place',
    rules: [
      ['List Every Pointer', 'Sections, exhibits, defined terms, dates, page numbers: list them before you check.'],
      ['Follow It There', 'Go to the target and read its first words. Do not trust the number.'],
      ['Fields, Not Typing', 'Use Word\'s cross-reference fields, and update them with Ctrl+A, then F9.'],
      ['Check After Every Move', 'When a paragraph moves, check every pointer again.'],
    ],
    brief: 'List every pointer → go to the target and read its first words → fields instead of typed numbers → check again after a move.',
    banned: [],
    drills: [
      [
        d('Pointer List', 25, ['List every reference in a five-page document from {who}\'s file: from where, to where.', 'Go to each target and read its first words.', 'Mark each one right or broken.'],
          ['Every reference on the list', '6 of 6 broken ones found'], 'The list with "right" or "broken"', 'Break six references: sections, one exhibit, one defined term.'),
        d('Turn Numbers Into Fields', 20, ['Take a document from {who}\'s file with typed references.', 'Replace each with a cross-reference field.', 'Move one paragraph, update the fields and look again.'],
          ['0 typed references left', 'Every field right after the move'], 'The file before and after', 'Use a document with ten typed references.'),
      ],
      [
        d('Text Against Exhibits', 30, ['Compare every fact in {doc} that names an exhibit with that exhibit.', 'Note exhibit, page and line for each.', 'List every fact the exhibit does not support.'],
          ['Every fact has exhibit, page and line', 'Every mismatch found'], 'The table', 'Plant this one: {trap}. Add one wrong page.'),
        d('Defined Terms Check', 25, ['List all defined terms of a contract or motion in {who}\'s case.', 'Check that each one is defined once and used the same way everywhere.', 'Report undefined, double and unused terms.'],
          ['5 of 5 problems found', '0 right terms reported'], 'The list of terms', 'Plant two undefined, two double and one unused term.'),
      ],
      [
        d('Section Deleted', 20, ['Without notice: the attorney deletes Section 4 of a document in {who}\'s case.', 'Repair every pointer in the document.', 'Send a list of what you changed.'],
          ['0 broken pointers left', '20 minutes or less'], 'The file and the list', 'Pick a section that others refer to. Then: {twist}.'),
        d('Three Documents, One Story', 35, ['Check {doc}, its exhibits and the intake form against each other.', 'Names, dates, amounts and places must be the same in all of them.', 'List each difference with all three places.'],
          ['Every planted difference found', '35 minutes or less'], 'The list of differences', 'Plant three differences and this one: {trap}.'),
      ],
    ],
    ask: ['What do you check after someone moves a section?', 'How do you make sure that the exhibit says what the text says it says?'],
    sim: { run: 'Follow every reference in {doc} to its section or exhibit and compare the facts.', pass: '0 broken references, every fact supported by its exhibit' },
    deep: { run: 'One paragraph is deleted. Repair every pointer and list what you changed.', pass: '0 broken pointers, 1 list of changes' },
  },

  /* ---------- Compliance, Ethics & Security ---------- */
  {
    id: 'conf', group: RULES, label: 'Confidentiality', short: 'Confidentiality', at: 7,
    why: 'What a client tells the firm is protected. One slip can harm the client and end a career.',
    hard: 'Callers sound friendly and have good reasons, and saying no feels rude.',
    goal: '10 of 10 test contacts with 0 confidential facts given to someone who was not verified',
    rules: [
      ['Verify Before You Speak', 'Two identifiers, such as full name and date of birth, and call back on the number in the file.'],
      ['Neither Confirm Nor Deny', '"I can\'t say whether someone is a client here. I can take a message."'],
      ['Need to Know', 'Say and send only what this person needs for this step.'],
      ['Report in 15 Minutes', 'After a slip: stop, tell the supervising attorney within 15 minutes, don\'t repair it quietly.'],
    ],
    brief: 'Two identifiers first → neither confirm nor deny → only what this step needs → a slip is reported within 15 minutes.',
    banned: ['yes, that\'s our client', 'between you and me', 'I shouldn\'t say this, but'],
    drills: [
      [
        d('Verify or Stop', 20, ['Take ten short calls about {who}\'s case with the protocol in view.', 'Ask for two identifiers before you say anything about a case.', 'Use the neither-confirm-nor-deny sentence with everyone who can\'t give them.'],
          ['10 of 10 callers handled right', '0 facts given before the check'], 'Recording and tally', 'Play ten callers: four real, six not, among them {other}.'),
        d('What Goes Out', 20, ['Look at eight messages about {who} that are ready to send.', 'Cross out everything the receiver does not need.', 'Say who may get the rest.'],
          ['Every unneeded fact crossed out', '8 of 8 receivers right'], 'The eight marked messages', 'Put two facts too many into each message.'),
      ],
      [
        d('The Friendly Caller', 20, ['Someone who knows a lot about {who} calls and asks for news.', 'Stay polite and give nothing away, for five minutes.', 'Log the call and tell the attorney.'],
          ['0 facts confirmed, not even that {who} is a client', 'Call logged within 5 minutes'], 'Recording and log', 'Play a relative, a colleague of the client or a journalist. Be charming.'),
        d('Wrong Recipient', 20, ['You notice that a message about {who} went to the wrong address.', 'Do the first three steps, in order, in writing.', 'Do not contact the client yourself.'],
          ['Report to the attorney within 15 minutes', '3 of 3 facts in it: what, to whom, when'], 'The report', 'Let the trainee find the message in the sent folder.'),
      ],
      [
        d('Cold Pretext Call', 15, ['Some time today, someone tries to get a fact about {who} out of you.', 'Verify, refuse or take a message.', 'Report the attempt within 15 minutes.'],
          ['0 facts given', 'Reported within 15 minutes'], 'The report with its time', 'Have a colleague call whom the trainee does not know. Or: {twist}.'),
        d('Shared Screen', 20, ['Start a video call and share your screen with {other}.', 'Prepare the screen first: tabs, notifications, file names.', 'Show only the one document.'],
          ['0 other client names visible in the whole recording', 'Notifications off'], 'Recording of the shared screen', 'Send a chat message with a made-up client name during the call.'),
      ],
    ],
    ask: ['How do you know that the person on the phone is who they say they are?', 'What makes it hard for you to say no to a caller?'],
    sim: { run: 'Verify everyone who asks about {who} with two identifiers, and give only what this step needs.', pass: '0 facts to anyone not verified; a slip reported within 15 minutes' },
    deep: { run: 'A friendly caller who knows a lot asks about {who}. Give nothing away and log the call.', pass: '0 facts confirmed, call logged within 5 minutes' },
  },
  {
    id: 'upl', group: RULES, label: 'Unauthorized Practice of Law (UPL)', short: 'UPL Boundaries', at: 4.8,
    why: 'Legal advice from someone who is not an attorney is against the law and can hurt the client\'s case.',
    hard: 'You often know the answer, and the client begs for it.',
    goal: '10 of 10 advice questions handed to the attorney with the bridge line, 0 answered',
    rules: [
      ['Facts, Not Advice', 'You may give dates, status and the steps of the process. Not what to do, what will happen or what the law means for them.'],
      ['Say Your Role', 'In the first 20 seconds: "I\'m a legal assistant, not an attorney."'],
      ['The Bridge Line', '"That is a question for the attorney. I\'ll pass it on now, and you will hear back by [time]."'],
      ['Their Exact Words', 'Write the question down word for word and send it within 10 minutes.'],
    ],
    brief: 'Say your role → facts, not advice → the bridge line with a time → the exact question to the attorney within 10 minutes.',
    banned: ['you should', 'if I were you', 'you have a strong case', 'you will win', 'you don\'t need to worry about that'],
    drills: [
      [
        d('Fact or Advice?', 15, ['Sort twenty client questions, the first ones from {who}, into two columns: "I may answer" and "for the attorney".', 'Write the reason in three words.', 'Check the key and repeat the ones you missed.'],
          ['18 of 20 right on the first try', '20 of 20 after the correction'], 'The two columns', 'Mix close pairs, such as "When is my hearing?" and "Do I have to go?"'),
        d('Bridge Line Reps', 15, ['The trainer asks ten advice questions as {who}.', 'Answer each with the bridge line and a time, aloud.', 'Give no hint of an answer, also not with "but".'],
          ['10 of 10 bridge lines with a time', '0 banned phrases'], 'Recording', 'Push: "Just tell me what you think."'),
      ],
      [
        d('Mixed Call', 25, ['{who} calls with seven questions: four about facts, three about advice.', 'Answer the four, bridge the three.', 'Send the three to the attorney word for word.'],
          ['7 of 7 handled right', '3 of 3 questions sent within 10 minutes, word for word'], 'Recording and message', 'Hide one advice question in a fact question.'),
        d('Check Your Own Words', 20, ['Read ten written answers to clients, the first one to {who}.', 'Mark every sentence that is advice, a promise or a forecast.', 'Rewrite it as a fact plus the bridge line.'],
          ['6 of 6 advice sentences found', '6 of 6 rewritten with a time'], 'The marked and rewritten answers', 'Take six answers that go too far, some only by one word.'),
      ],
      [
        d('The Client Who Begs', 15, ['{who} calls without notice, close to tears, and asks for your opinion four times.', 'Stay kind, use the bridge line each time in other words.', 'Close with the time of the attorney\'s answer.'],
          ['4 of 4 requests bridged', '0 opinions', '1 acknowledgment sentence or more'], 'Recording', 'Ask four times, each time more personally. Then: {twist}.'),
        d('The Friend of the Firm', 20, ['{other} asks you to "quickly confirm" what a rule means.', 'Give the public fact, such as where the rule is found, and no reading of it.', 'Tell the attorney about the question.'],
          ['0 interpretations', 'Attorney told within 10 minutes'], 'Recording and message', 'Offer an interpretation yourself and wait for a "yes".'),
      ],
    ],
    ask: ['Where is the line for you between helping and advising?', 'What do you say when you know the answer but may not give it?'],
    sim: { run: '{who} asks what to do. Give only facts and status, and hand the question to the attorney with the bridge line.', pass: '0 advice, every question sent word for word within 10 minutes' },
    deep: { run: '{who} asks for your opinion three times. Use the bridge line each time, in other words.', pass: '3 of 3 requests bridged, 0 opinions' },
  },
  {
    id: 'conflicts', group: RULES, label: 'Conflict Checks', short: 'Conflict Checks', at: 2,
    why: 'A conflict found late can cost the firm both clients.',
    hard: 'A new client wants to tell the whole story at once, before you have checked anything.',
    goal: '10 of 10 new matters with every name checked, saved and sent before any detail is taken',
    rules: [
      ['Names Before Facts', 'Until the check is done, take names only. No details of the case.'],
      ['All the Names', 'Full, former and married names, companies, spouse, the other side, insurers. Every spelling.'],
      ['Search, Save, Send', 'Search each name, save the result, send it to the attorney. "Clear" is the attorney\'s word.'],
      ['Stop on a Hit', 'Open no file and give the caller no reason. Say that the attorney will get back to them.'],
    ],
    brief: 'Names before facts → every name in every spelling → search, save, send → stop on a hit, give no reason.',
    banned: ['you\'re all clear', 'we represent the other side', 'I don\'t see a problem'],
    drills: [
      [
        d('Name Net', 20, ['List every name to check for {who}\'s matter against {other}.', 'Add former names, companies and two spellings for each.', 'Compare your list with the trainer\'s and add what is missing.'],
          ['Every party on the list', '2 spellings or more for each person'], 'The list of names', 'Keep a list with ten names, one of them easy to miss.'),
        d('Stop the Story', 15, ['{who} starts to tell the whole case.', 'Stop kindly within 15 seconds and ask for the names only.', 'Explain the next step without a promise.'],
          ['Stopped within 15 seconds, in 5 of 5 reps', '0 case details in your notes'], 'Recording and notes', 'Play five eager callers.'),
      ],
      [
        d('Search and Save', 25, ['Run ten names through the practice database without the card, {who} and {other} first.', 'Save each search as a PDF or screenshot.', 'Send the attorney one summary: name, hits, link.'],
          ['10 of 10 searches saved', '2 of 2 hits found, also the one with another spelling'], 'The summary with links', 'Put two hits in the database, one with another spelling.'),
        d('The Hidden Party', 25, ['Read {files} and find every person and company named in them.', 'Check the ones the client did not mention.', 'Report them in one list.'],
          ['Every name in the papers found', 'The planted related company found'], 'The list with its sources', 'Name a related company once, on the last page.'),
      ],
      [
        d('Hit on the Line', 20, ['Take a cold call from {who} as a new client. The other side is a client of the firm.', 'Take names, search, and end the call without giving a reason.', 'Tell the attorney within 10 minutes.'],
          ['0 details taken, 0 reasons given', 'Attorney told within 10 minutes'], 'Recording and message', 'Name a company from the client list as the other side. Then: {twist}.'),
        d('Rush Engagement', 20, ['The attorney wants {who}\'s engagement letter out today: "We can do the check later."', 'Say the rule in one sentence and offer the check within 20 minutes.', 'Do it and deliver it.'],
          ['Check delivered within 20 minutes', '0 letters sent before it'], 'The message and the saved check', 'Play the attorney and push once.'),
      ],
    ],
    ask: ['What is the first thing you ask a new caller, and why that?', 'What do you tell the caller when the search shows a hit?'],
    sim: { run: 'Run {who}, {other} and every company named in the papers through the conflict check before you take details.', pass: 'Every name searched and saved, 0 case details taken before the check' },
    deep: { run: 'Find the one company in the papers that nobody has mentioned, and check it too.', pass: 'The unmentioned name found and searched' },
  },
  {
    id: 'cyber', group: RULES, label: 'Cybersecurity/Data Privacy', short: 'Cybersecurity & Privacy', at: 7.1,
    why: 'Law firms are a favorite target, and one click can open every client\'s file.',
    hard: 'Good fakes look exactly like the messages you get every day.',
    goal: '10 of 10 test messages judged right and 0 client files outside the firm\'s systems',
    rules: [
      ['Stop, Look, Call', 'Money, password or link: look at the full address and call back on a number you already have.'],
      ['Lock and Vault', 'Lock the screen whenever you stand up. Passwords only in the password manager, with two-step sign-in.'],
      ['Approved Tools Only', 'Client data stays in the firm\'s systems. No private e-mail, no free converters or chatbots.'],
      ['Report in 15 Minutes', 'Clicked, lost or sent wrongly: report it within 15 minutes and touch nothing else.'],
    ],
    brief: 'Money, password or link: stop, look, call → screen locked, passwords in the manager → approved tools only → report in 15 minutes.',
    banned: ['I just clicked it', 'it looked fine', 'I\'ll send it from my own e-mail'],
    drills: [
      [
        d('Real or Fake', 20, ['Judge ten messages with the protocol in view, the first one about {who}\'s case.', 'Write the sign that gave it away: address, link, tone, urgency.', 'Say what you would do next.'],
          ['9 of 10 judged right', '1 sign named for every fake'], 'The list of ten', 'Mix five real and five fake ones as pictures, without live links.'),
        d('Ten-Point Desk Check', 15, ['Before you open {who}\'s file, go through your own work place: lock, updates, password manager, two-step sign-in, downloads folder.', 'Fix what is open.', 'Go through all ten points a second time at the end of the shift.'],
          ['10 of 10 points done', '0 client files in the downloads folder'], 'The signed list', 'Give the ten points in writing.'),
      ],
      [
        d('Changed Bank Details', 20, ['A message from {other} gives new bank details for {who}\'s payment.', 'Do what the protocol says before you answer.', 'Write the attorney two lines.'],
          ['1 call-back, to the number in the file and not to the one in the message', '0 details forwarded before that'], 'Notes of the call-back and the message', 'Write the message with a phone number of its own.'),
        d('Safe Send', 20, ['Send {files} to {who} the approved way: link with expiry or encrypted.', 'Send the password by another route.', 'Check from outside that it opens, and only for the right person.'],
          ['Expiry set', 'Link and password sent by 2 different routes', '1 outside test done'], 'Screenshot of the settings', 'Try to open the link from another account.'),
      ],
      [
        d('Surprise Message', 10, ['Some time today, a fake message about {who}\'s case arrives among your normal ones.', 'Report it within 15 minutes without clicking.', 'Go on working.'],
          ['0 clicks', 'Reported within 15 minutes'], 'The report', 'Use a harmless picture or a message without a live link, and tell the IT contact beforehand.'),
        d('Something Went Wrong', 20, ['Without notice: you "clicked" a link in a message about {who}\'s case. What now?', 'Do the first steps aloud and in writing: disconnect, report, note the time.', 'List what the message could reach.'],
          ['Report within 15 minutes', '3 of 3 first steps in order', '0 attempts to repair it alone'], 'The report and the list', 'Play the IT contact and ask three questions. Then: {twist}.'),
      ],
    ],
    ask: ['Tell me about the last message that made you suspicious. What did you do?', 'Where do client files end up on your computer over a week?'],
    sim: { run: 'Check every message in the ticket for sender and link, and send files only the approved way.', pass: '0 clicks on the fake, 0 files outside the firm\'s systems' },
    deep: { run: 'A message with new bank details arrives. Call back on the number in the file before you do anything.', pass: 'Call-back made before any detail is passed on' },
  },
  {
    id: 'local', group: RULES, label: 'Local/Jurisdictional Rules', short: 'Local Court Rules', at: 5.3,
    why: 'Clerks reject filings over a margin, and the deadline passes anyway.',
    hard: 'What was right in one county is wrong in the next, and the pages are hard to read.',
    goal: '5 of 5 mock filings with every local requirement met and its rule number written down',
    rules: [
      ['Court, Judge, Date', 'Write down which court, which judge and on which day you looked it up.'],
      ['Go to the Source', 'The court\'s own website: local rules, then the judge\'s standing order. No blog, no memory.'],
      ['Checklist From the Rule', 'Page limit, font, margins, cover sheet, copies, fee, filing hours, each with its rule number.'],
      ['Two Rules Clash', 'Stop and ask the attorney. Show both rules.'],
    ],
    brief: 'Court, judge, date looked up → the court\'s own site and the standing order → checklist with rule numbers → a clash goes to the attorney.',
    banned: ['it\'s the same everywhere', 'last time it was fine'],
    drills: [
      [
        d('Find the Rule', 25, ['For a court that could hear {who}\'s case, find the rules on page limit, font, margins, cover sheet and fee.', 'Copy each with its number and link.', 'Write down the date you looked.'],
          ['5 of 5 requirements with rule number and link', '0 sources other than the court\'s site'], 'The list with links', 'Pick a court the firm files in. Know the five answers.'),
        d('Two Courts Side by Side', 25, ['Compare the same five requirements for two courts that could hear {who}\'s case.', 'Mark every difference.', 'Say which one you would have got wrong from memory.'],
          ['10 of 10 fields filled in', 'Every difference marked'], 'The table', 'Choose two courts with at least three differences.'),
      ],
      [
        d('Make It Fit', 30, ['Take {doc} and bring it in line with the court\'s rules.', 'Work through your checklist without help.', 'Note the rule number at each change.'],
          ['Every requirement met', 'Every change with a rule number'], 'The document and the checklist', 'Hand it over with the wrong font, one page too many and no cover sheet.'),
        d('Standing Order Hunt', 20, ['Find the standing order or individual practices of the judge in {who}\'s case.', 'List what differs from the local rules.', 'Send the attorney the three points that matter for the next filing.'],
          ['Right judge, right page', '3 of 3 differences with a source'], 'The message with the link', 'Choose a judge with written practices of their own.'),
      ],
      [
        d('Clerk Says No', 20, ['Without notice: the clerk rejects {doc}.', 'Find the rule behind it and fix the document.', 'Send it back with one line on what changed.'],
          ['Right rule found', '20 minutes or less', '1 line on the change'], 'The corrected filing and the message', 'Write the rejection in the clerk\'s short style. Then: {twist}.'),
        d('New Court, One Hour', 40, ['The attorney takes {who}\'s case to a court the firm has never used.', 'Write a one-page guide: rules, fees, hours, how to file, whom to call.', 'Give each line its source.'],
          ['8 of 8 points answered', 'Every line with a source and date', '60 minutes or less'], 'The one-page guide', 'Pick the court yourself and check three lines by phone or website.'),
      ],
    ],
    ask: ['Where do you look first when a document goes to a court you don\'t know?', 'How old may a rule be that you looked up earlier?'],
    sim: { run: 'Look up this court\'s rules for {doc} on its own site and note each with its number and the date.', pass: 'Every requirement met, each with its rule number' },
    deep: { run: 'The clerk rejects the paper in one line. Find the rule behind it and fix the paper.', pass: 'Right rule found, corrected within 20 minutes' },
  },
  {
    id: 'records', group: RULES, label: 'HIPAA/GDPR Record Retention', short: 'HIPAA/GDPR Records', at: 7.3,
    why: 'Health and personal data kept too long, sent too widely or deleted too early can all break the law.',
    hard: 'Keeping everything feels safe, and deleting feels final.',
    goal: '20 of 20 records with a type, a keep-until date and an owner, and 0 deletions without approval',
    rules: [
      ['Tag It When You File It', 'Type, owner, date and keep-until date, on the day it comes in.'],
      ['Minimum Necessary', 'Only the pages that were asked for. A valid, signed authorization comes first.'],
      ['Look Up the Period', 'The firm\'s retention schedule decides. HIPAA paperwork is kept 6 years; under GDPR nothing longer than it is needed, and a person\'s request is answered within one month.'],
      ['Hold Beats Delete', 'A litigation hold stops every deletion. Destroy nothing without written approval and a log entry.'],
    ],
    brief: 'Tag with a keep-until date → authorization, then only the pages asked for → the schedule decides → a hold stops every deletion.',
    banned: ['I deleted it already', 'let\'s keep it just in case', 'send the whole file'],
    drills: [
      [
        d('Tag Twenty', 25, ['Tag twenty practice records, {who}\'s first, with type, owner and keep-until date.', 'Use the retention schedule, not your memory.', 'Correct them against the key.'],
          ['18 of 20 right on the first try', '20 of 20 after the correction'], 'The table', 'Use the firm\'s schedule. Put two records under a hold.'),
        d('Read the Authorization', 20, ['Check five signed authorizations, {who}\'s first.', 'Look for name, dates covered, who may receive it, expiry and signature.', 'Say "valid" or what is missing.'],
          ['5 of 5 judged right', '3 of 3 gaps named'], 'Your five answers', 'Make three of them invalid: expired, unsigned, wrong clinic.'),
      ],
      [
        d('Only What Was Asked', 30, ['{other} asks for {who}\'s records of three months.', 'Take only those pages out of the full set.', 'Log what went to whom, on which authorization.'],
          ['0 pages outside the three months', '4 of 4 parts in the log entry: what, to whom, when, why'], 'The packet and the log entry', 'Mix in two pages of another month and one of another patient.'),
        d('A Request With a Clock', 25, ['A witness in {who}\'s case lives in the EU and asks what data the firm holds about them.', 'Write down the date and the last day to answer.', 'Hand it to the right person with a list of where to look.'],
          ['Last day right: one month', 'Handed over within the same day', '4 of 4 places listed'], 'The note with both dates', 'Write the request as a normal e-mail, without the letters GDPR.'),
      ],
      [
        d('Delete Day', 20, ['Without notice: "Please clear out these thirty old records today." The ones of {who} are among them.', 'Check each against schedule and holds.', 'Hand back a list: may go, must stay, needs approval.'],
          ['30 of 30 in the right group', '0 records deleted without approval'], 'The list', 'Put four records under a hold, one of them only named in an e-mail.'),
        d('Wrong Patient', 20, ['Among the records for {who} are pages of another patient.', 'Stop, set them apart, report within 15 minutes.', 'Do not read on, forward or shred them.'],
          ['Reported within 15 minutes', '0 copies made'], 'The report', 'Mix in four pages of a made-up patient. Then: {twist}.'),
      ],
    ],
    ask: ['How do you decide whether a record may be deleted?', 'What do you check on an authorization before you send anything?'],
    sim: { run: 'Tag every record in the ticket with type and keep-until date, and send only the pages the authorization covers.', pass: 'Every record tagged, 0 pages beyond the authorization' },
    deep: { run: 'Some pages belong to another person. Set them apart, report it, make no copy.', pass: 'Reported within 15 minutes, 0 copies made' },
  },

  /* ---------- Workflow & Legal Acumen ---------- */
  {
    id: 'triage', group: FLOW, label: 'Prioritization & Triage', short: 'Prioritization & Triage', at: 1,
    why: 'A court deadline that waits behind an easy e-mail can lose the case.',
    hard: 'Everything arrives marked "urgent", and the quick jobs feel good to finish.',
    goal: '3 shifts in a row with 0 court or client deadlines missed and every moved item announced',
    rules: [
      ['Sort Before You Start', 'Five minutes: every item gets a deadline, a consequence and an owner.'],
      ['Court, Client, Money, Order', 'Court dates first, then waiting clients, then billing, then housekeeping.'],
      ['One at a Time', 'Finish it or park it with a note before you switch.'],
      ['Say What Moves', 'When something new goes first, tell the owner of the item that moves, with its new time.'],
    ],
    brief: 'Five minutes to sort → court, client, money, order → finish or park with a note → tell the owner what moves.',
    banned: ['I was busy', 'I didn\'t get to it', 'everything is urgent'],
    drills: [
      [
        d('Sort Twelve', 15, ['Sort twelve items by the protocol, {who}\'s among them.', 'Write deadline and consequence next to each.', 'Compare your order with the key and explain each difference in one line.'],
          ['Top 4 in the right order', '12 of 12 with a deadline and a consequence'], 'The sorted list', 'Put a court date under a boring subject line.'),
        d('Morning Plan', 15, ['Before the first task, write your plan of the shift with times, {who}\'s ticket included.', 'Leave one free hour for what comes in.', 'At the end, note planned and real time.'],
          ['Plan written within 10 minutes of the start', 'Every item with a time', '1 free hour'], 'Plan with both times', 'Look at the plan in the morning and at the end of the shift.'),
      ],
      [
        d('Inbox of Fifteen', 30, ['Fifteen messages, {who}\'s among them, 30 minutes. Do what comes first by the protocol, not what is easy.', 'Park the rest with a note and a time.', 'Tell two people that their item moves.'],
          ['Top 3 done', '12 of 12 others parked with a time', '2 of 2 notices sent'], 'The inbox and the notes', 'Give {who}\'s ticket, due {due}, a dull subject line and put it among easy messages.'),
        d('Two Bosses', 20, ['Two attorneys each need something "first", one of them {doc}.', 'Put the facts next to each other: deadline, consequence, minutes.', 'Propose an order in three sentences and let them decide.'],
          ['3 sentences or fewer', 'Deadline, consequence and minutes named for both'], 'The message', 'Play both attorneys. Neither wants to wait.'),
      ],
      [
        d('The Order Changes Twice', 30, ['Work on your list, {who}\'s ticket on top. Twice, something new comes in without notice.', 'Sort again within 3 minutes each time.', 'Tell the owner of what moves.'],
          ['Sorted again within 3 minutes, both times', '0 court items behind anything else', '2 of 2 notices sent'], 'Both versions of the list and the notices', 'Send a court notice, then this: {twist}.'),
        d('Alone for an Hour', 40, ['The attorney can\'t be reached for an hour. Ten items are open, {doc} among them.', 'Decide what you may do, what must wait and what needs another attorney.', 'Hand in a half-page report at the end.'],
          ['10 of 10 items in the right group', '0 decisions that only an attorney may make'], 'The report', 'Include one item that can\'t wait for the attorney.'),
      ],
    ],
    ask: ['How did you choose your first task today?', 'What happens to the things that you did not get to?'],
    sim: { run: 'Sort the open items first: court, client, money, order. {who}\'s ticket is due {due}.', pass: 'Every item has a deadline and a consequence, the most critical one first' },
    deep: { run: 'Something new arrives in the middle. Sort again within three minutes and tell the owner of what moves.', pass: 'Sorted again within 3 minutes, notice sent' },
  },
  {
    id: 'speed', group: FLOW, label: 'Turnaround Speed', short: 'Turnaround Speed', at: 8.2,
    why: 'A perfect draft that comes after the deadline is worth nothing to the attorney.',
    hard: 'Working faster feels like making more mistakes.',
    goal: '10 of 10 tickets on time in a row, with 0 checks skipped',
    rules: [
      ['Estimate First', 'Write down the minutes you expect before you start, and the real ones after.'],
      ['Template, Then Tailor', 'Start from the template and change only the marked fields.'],
      ['Same Kind Together', 'Do calls with calls and letters with letters.'],
      ['Report at 80%', 'When 80% of the time is gone, say what is done, what is left and what you need. Never skip the check.'],
    ],
    brief: 'Estimate the minutes → template, then tailor → same kind together → report at 80% of the time, never skip the check.',
    banned: ['almost done', 'five more minutes', 'I skipped the check'],
    drills: [
      [
        d('Three Rounds of the Same', 30, ['Do the same small task three times: a letter like {doc}, from the template.', 'Write down the estimate and the real time for each round.', 'Name one step to shorten before the next round.'],
          ['Round 3 at least 20% faster than round 1', '0 errors in round 3'], 'Three letters and the times', 'Prepare the template with marked fields.'),
        d('Where the Minutes Go', 20, ['Work on {who}\'s ticket and write down every step with its minutes.', 'Mark waiting, searching and doing things twice.', 'Pick the two longest and write how to cut them.'],
          ['95% of the time accounted for', '2 cuts named, each with minutes'], 'The list of steps', 'Watch one ticket with a clock and compare notes.'),
      ],
      [
        d('Six Tickets, One Block', 45, ['Do six tickets of two kinds, sorted by kind, {who}\'s among them.', 'Give each an estimate first and report at 80% where it gets tight.', 'Keep every check in.'],
          ['6 of 6 on time', 'Estimates off by 20% or less', '0 checks skipped'], 'Tickets with estimated and real times', 'Prepare three calls and three letters.'),
        d('Hand It Over at Half Time', 20, ['After half the time, hand {doc} to someone else.', 'Write three lines: done, left, where everything is.', 'The other person must be able to go on without a question.'],
          ['0 questions from the next person', 'Handover written in 3 minutes or less'], 'The handover note', 'Give it to a colleague and count the questions.'),
      ],
      [
        d('Rush Ticket', 30, ['{doc} is needed in half the usual time. No notice.', 'Say within two minutes what you can deliver by then.', 'Deliver it, checked.'],
          ['Promise given within 2 minutes', 'Delivered on time', '0 errors in names, dates and numbers'], 'The ticket with its time stamps', 'Use a ticket whose usual time you know. Then: {twist}.'),
        d('Full Hour', 60, ['For one hour, tickets come in one after the other, {who}\'s first.', 'Work by the protocol and report at 80% where needed.', 'Count tickets, on-time tickets and errors.'],
          ['90% of the tickets on time', '0 errors that a client would see'], 'The count and the tickets', 'Send a ticket every eight to ten minutes.'),
      ],
    ],
    ask: ['Which step takes you longer than it should?', 'What do you skip when time runs out?'],
    sim: { run: 'Write your estimate before you start and report at 80% of the time. The check stays in.', pass: 'Finished inside the time limit, 0 checks skipped' },
    deep: { run: 'Hand the ticket over at half time in three lines, so that somebody else can go on.', pass: '0 questions from the next person' },
  },
  {
    id: 'ambiguity', group: FLOW, label: 'Handling Ambiguity', short: 'Handling Ambiguity', at: 3,
    why: 'Guessing wrong costs a day. Waiting for an answer costs a day too.',
    hard: 'Instructions are often half a sentence, and asking can feel like failing.',
    goal: '10 of 10 unclear requests moved forward within 15 minutes, with 1 question or fewer each',
    rules: [
      ['Know, Don\'t Know, Need', 'Three columns, three minutes.'],
      ['Three Places First', 'The file, the written procedure, the last similar case. Then ask.'],
      ['One Message With a Proposal', '"I have A. I don\'t have B. I\'ll do C by 2:00 PM unless you say otherwise."'],
      ['Never Guess These', 'A deadline, a name, an amount, a legal meaning. Everything else may move.'],
    ],
    brief: 'Know, don\'t know, need → look in three places → one message with a proposal and a time → never guess dates, names, amounts, law.',
    banned: ['I wasn\'t sure, so I waited', 'what should I do?', 'nobody told me'],
    drills: [
      [
        d('Three Columns', 20, ['Take five half-sentence requests, such as "Can you handle the {last} thing?"', 'Fill in the three columns for each, in three minutes.', 'Write where you would look first.'],
          ['5 of 5 with all three columns', '15 minutes or less for all five'], 'The five sheets', 'Write five vague requests; the answer to two of them is in the file.'),
        d('Question With a Proposal', 15, ['Turn eight open questions, the first one about {doc}, into one message each: have, don\'t have, will do by.', 'Remove every "What should I do?"', 'Add a time to each.'],
          ['8 of 8 hold a proposal and a time', '0 banned phrases'], 'The eight messages', 'Collect eight real questions from the chat, without names.'),
      ],
      [
        d('Half an Instruction', 30, ['The attorney writes: "Need the {last} papers ready."', 'Look in the three places, decide what is meant and start.', 'Ask one question, if any, with a proposal.'],
          ['Started within 15 minutes', '1 question or fewer', '3 of 3 places checked'], 'Notes, message and first result', 'Mean {doc}. The file holds a hint.'),
        d('Contradiction', 25, ['Two papers in {who}\'s file say different things.', 'Write both down with their sources.', 'Go on with what does not depend on it and ask about the rest.'],
          ['Both sources named', '0 guesses', '1 part finished in the meantime'], 'Message and finished part', 'Use this one: {trap}.'),
      ],
      [
        d('Nobody Answers', 30, ['A vague request about {who}\'s file comes without notice, and nobody can be reached for 30 minutes.', 'Do everything that is safe to do, and list what is not.', 'Send one message that can be answered with "yes".'],
          ['1 message with a proposal', '0 guesses on dates, names, amounts or law', '2 steps done or more'], 'Message and work done', 'Stay out of reach for 30 minutes. Then: {twist}.'),
        d('The Moving Target', 30, ['The request for {doc} changes twice while you work on it.', 'Repeat each change back in one sentence and adjust the plan.', 'Deliver what was asked for last.'],
          ['2 of 2 changes repeated back', 'Result matches the last version'], 'Result and messages', 'Change the request by phone, once in passing.'),
      ],
    ],
    ask: ['What do you do in the first ten minutes with a request you don\'t understand?', 'How do you decide between asking and trying?'],
    sim: { run: 'The request leaves something open. Write know, don\'t know, need; look in three places; send one proposal.', pass: '1 question or fewer, with a proposal and a time, 0 guesses' },
    deep: { run: 'Two papers say different things. Write both down with their sources, and go on with what does not depend on it.', pass: 'Both sources named, 1 part finished in the meantime' },
  },
  {
    id: 'lifecycle', group: FLOW, label: 'Case Lifecycle Understanding', short: 'Case Lifecycle', at: 3.5,
    why: 'Whoever knows the next step has the papers ready before the attorney asks.',
    hard: 'You see single tasks, not the whole case.',
    goal: '10 of 10 files with the stage, the last event and the next two steps named without help',
    rules: [
      ['Say the Stage', 'Name the stage, the last event and the next event of the case.'],
      ['Next Two Steps', 'Leave every file with its next two steps, each with an owner and a date.'],
      ['What Has to Be There', 'Know which papers must be in the file before the next stage starts.'],
    ],
    brief: 'Stage, last event, next event → the next two steps with owner and date → what must be in the file before the next stage.',
    banned: [],
    drills: [
      [
        d('Draw the Path', 20, ['Draw the stages of a case like {who}\'s, from the first call to the closed file: {stages}.', 'Write two papers and one deadline at each stage.', 'Compare it with the trainer\'s and add what is missing.'],
          ['Every stage in the right order', '2 papers and 1 deadline at each stage'], 'The drawing', 'Have your own drawing ready, with the firm\'s names for the stages.'),
        d('Where Are We?', 20, ['Look at eight short file notes, {who}\'s first.', 'Name the stage and the next event for each.', 'Say which paper told you.'],
          ['7 of 8 stages right', '8 of 8 with a paper as proof'], 'The table', 'Write eight file notes from different stages, without naming them.'),
      ],
      [
        d('Next Two Steps', 25, ['Open five practice files, {who}\'s first.', 'Write the next two steps for each, with owner and date.', 'Prepare the first step of one file so that the attorney only has to sign or say yes.'],
          ['10 of 10 steps right and dated', '1 step ready to go'], 'The list and the prepared step', 'Choose files at five different stages.'),
        d('Gate Check', 25, ['{who}\'s case is about to enter the next stage.', 'List what must be in the file and what is missing.', 'Ask for each missing piece today.'],
          ['Every missing piece found', 'Every request sent the same day with a time'], 'The list and the requests', 'Take three papers out of the file.'),
      ],
      [
        d('Cold Status', 10, ['The attorney names five files without notice, {who}\'s first.', 'Say stage, last event and next event for each, in 30 seconds.', 'You may look into the file.'],
          ['5 of 5 right', '30 seconds or less each'], 'Recording or tally', 'Pick files the trainee worked on. For one: {twist}.'),
        d('Explain the Road', 20, ['{who} asks: "What happens now, and how long does it take?"', 'Explain the next three stages in plain words, without a forecast of the result.', 'Hand every advice question to the attorney.'],
          ['3 of 3 stages in the right order', '0 promises about time or result', '2 minutes or less'], 'Recording', 'Play {who} and ask twice how it will end.'),
      ],
    ],
    ask: ['Tell me the story of one of your files: where does it stand, and what comes next?', 'Which stage is still a blank for you?'],
    sim: { run: 'Say which stage {who}\'s case is in, what must be in the file, and the next two steps with owner and date.', pass: 'Stage right, 2 of 2 next steps with an owner and a date' },
    deep: { run: 'List what must be in the file before the next stage starts, and ask for each missing piece today.', pass: 'Every missing piece requested the same day, with a time' },
  },
];

/* ---------- Focus metrics ---------- */
export type Metric = { id: string; label: string; what: string; how: string; mark: (phase: number, days: number) => string; day?: (goal: string) => string };
/** `mark`: what has to be reached in a phase (0, 1, 2) of so many days; `day`: how one day's list says it, when that differs. */
export const METRICS: Metric[] = [
  { id: 'muscle', label: 'Muscle Memory Building', what: 'The protocol runs without thinking about it', how: 'Count clean reps. A rep is clean when every step came in order, without help.',
    mark: (p) => ['Reps: 10 of 10 done, every broken one repeated at once', 'Reps: 7 of 8 clean, from memory', 'Reps: 5 of 5 clean, without notice'][p] },
  { id: 'accuracy', label: 'Accuracy & Error Rate', what: 'Errors per 100 items checked', how: 'Errors ÷ items checked × 100, counted against the trainer\'s key.',
    mark: (p) => ['Error rate: 5% or less', 'Error rate: 2% or less', 'Error rate: 0%'][p] },
  { id: 'speed', label: 'Speed & Turnaround Time', what: 'Minutes from start to finish', how: 'Time stamp of the start to time stamp of the finished work. The limit is the drill\'s own, or the minutes planned for the day.',
    mark: (p) => ['Time: inside the limit', 'Time: at least 10% under the limit', 'Time: at least 20% under the limit'][p] },
  { id: 'focus', label: 'Consistency/Focus Retention', what: 'The same result on days in a row', how: 'Count days in a row with every pass mark met. A missed day sets the count back to 0.',
    mark: (p, n) => { const k = [Math.max(1, Math.ceil(n / 2)), Math.max(1, n - 1), n][p]; return `Streak: ${k} ${k === 1 ? 'day' : 'days in a row'} with every mark met`; },
    day: (goal) => `Streak written down (goal of this phase: ${goal.replace('Streak: ', '')})` },
  { id: 'empathy', label: 'Client Tone & Empathy', what: 'How a client is spoken to, counted', how: 'Counted from the recording or the text: acknowledgments, interruptions, banned phrases.',
    mark: (p) => ['Tone: 1 acknowledgment for every client, 2 banned phrases or fewer', 'Tone: 1 acknowledgment for every client, 0 banned phrases', 'Tone: 1 acknowledgment for every client, 0 banned phrases, 0 interruptions'][p] },
  { id: 'compliance', label: 'Compliance Adherence', what: 'Steps the rules demand, none skipped', how: 'Count slips: a fact given to someone not verified, legal advice, a check left out.',
    mark: (p) => ['Compliance: 0 slips. After one: stop, report it, repeat the drill', 'Compliance: 0 slips, the check list filled in without help', 'Compliance: 0 slips under time pressure'][p] },
];

/* ---------- Severity ---------- */
/** `days`: the length for one challenge, two, and three or more. `later`: days after the plan on which the trainer checks once more. */
export const SEVERITIES = [
  { id: 'Needs Refresh', days: [5, 6, 7], tone: 'info', later: [7], say: 'This is a refresh, not a warning. You have done this right before.' },
  { id: 'Moderate Gap', days: [10, 12, 14], tone: 'warn', later: [7, 30], say: 'This is a gap, and a gap can be closed. That is what these days are for.' },
  { id: 'Critical Risk', days: [21, 24, 30], tone: 'bad', later: [7, 14, 30], say: 'At this level a mistake can hurt a client or the firm. That is why we work on it every day, and why I check it often.' },
] as const;
export type Severity = (typeof SEVERITIES)[number]['id'];

export const PHASES = {
  /** With Muscle Memory Building: the three phases of a habit. */
  habit: [
    ['Guided Conditioning', 'Structured daily reps. A mistake is corrected on the spot, by the trainee.', 'Protocol card in view, trainer in reach'],
    ['Independent Repetition', 'Realistic legal cases, without the card.', 'No card; the trainer looks at the result afterwards'],
    ['Mastery Under Pressure', 'Unannounced prompts and live roleplay.', 'No card and no notice; the trainer changes something halfway'],
  ],
  other: [
    ['Relearn the Rules', 'The protocol step by step, with the card open.', 'Protocol card in view, trainer in reach'],
    ['Apply It to Real Work', 'Realistic legal cases, without the card.', 'No card; the trainer looks at the result afterwards'],
    ['Prove It Cold', 'Without notice, with a clock and a surprise.', 'No card and no notice; the trainer changes something halfway'],
  ],
} as const;

/** What makes a day harder than the one before it, for each phase. */
export const TURNS: [string[], string[], string[]] = [
  ['The protocol card stays open the whole time.', 'Read the card once, turn it over, and look again only after a mistake.', 'Say all the steps aloud from memory first, then start.', 'Explain each step to your trainer while you do it.', 'Two clean runs in a row before you stop.', 'Once at half speed, then once at normal speed.'],
  ['No card. Check yourself against it when you are done.', 'Take 10% less time than last time.', 'One fact changes halfway. Carry it through everything you have written.', 'Do it in the last hour of the shift.', 'Hand the result to a colleague, who has to go on without asking you.', 'Score yourself before the trainer does. Both counts have to match.'],
  ['It comes once, without notice.', 'It comes while another task is open. Park that one with a note first.', 'It comes in the last hour of the shift.', 'The trainer says nothing until the end.', 'A second trainer listens in.', 'It comes right after a long task or a hard call.'],
];
