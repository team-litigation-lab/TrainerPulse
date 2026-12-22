/**
 * Coaching suggestions from a trainee's profile, so a trainer can tailor how they coach: from the personality
 * (DOPE bird type, DISC, MBTI letters, or plain words), the VARK learning style, what needs improvement, red flags
 * and the learning curve.
 * These are starting points for the trainer, not rules.
 */
type Item = { label: string; value: string };
export type Tip = { from: string; text: string };

const DISC: Record<string, string[]> = {
  D: ['Be direct and brief: lead with the goal and the result you need.', 'Give ownership of a task and a clear deadline; avoid micromanaging.', 'Frame feedback around results and speed.'],
  I: ['Keep it encouraging and conversational; recognize wins in front of the group.', 'Turn steps into a quick checklist: enthusiasm can skip details.', 'Use role-plays and examples rather than long reading.'],
  S: ['Explain changes early and walk through them step by step.', 'Give steady, private reassurance; check in one-on-one.', 'Show how the task fits the team; avoid sudden pressure.'],
  C: ['Give written instructions, examples and the "why" behind each rule.', 'Allow time to check work; praise accuracy specifically.', 'Use data (scores, error counts) in feedback; keep it factual.'],
};

const DOPE: Record<string, string[]> = {
  Eagle: ['Lead with the goal and the bottom line; keep instructions short.', 'Give them ownership of a task with a clear deadline, then step back.', 'Feedback: direct and about results; skip long explanations.'],
  Owl: ['Give the written steps, the SOP and the "why" before they start.', 'Allow time to check their work; accuracy matters more to them than speed.', 'Feedback: specific and factual, with examples of the exact error.'],
  Peacock: ['Keep sessions lively and interactive; recognize wins in front of the group.', 'Turn the details into a short checklist: they may skip steps.', 'Feedback: start with what went well, then one clear fix.'],
  Dove: ['Check in one-on-one and keep a steady, predictable pace.', 'Explain changes early and reassure them; avoid public correction.', 'Feedback: warm and private, with one next step at a time.'],
};
const VARK: Record<string, string> = {
  V: 'Visual: show it with screenshots, diagrams and color-coded examples.',
  A: 'Aural: talk it through, record walkthroughs, and have them explain it back.',
  R: 'Read/Write: give written guides and SOPs, and have them take notes.',
  K: 'Kinesthetic: hands-on practice on real or sample cases right away.',
};

export function coachingTips(sections: Record<string, Item[]>, learningCurve: string, tone: string): Tip[] {
  const tips: Tip[] = [];
  const birdType = (sections.Personality || []).find((x) => /bird\s*type$/i.test(x.label))?.value || '';
  for (const m of birdType.matchAll(/\b(Eagle|Owl|Peacock|Dove)\b/gi)) { // a tie names two birds: tips for both
    const b = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    DOPE[b].forEach((t) => tips.push({ from: `DOPE (${b})`, text: t }));
  }
  const style = (Object.values(sections).flat().find((x) => /vark|learning\s*style/i.test(x.label) && /^[VARK]{1,4}\b|vark|multi/i.test(x.value))?.value || '').trim();
  if (style) {
    const letters = /^([VARK]{1,3})\b/.exec(style.toUpperCase())?.[1];
    if (letters) for (const l of letters) tips.push({ from: `VARK (${style})`, text: VARK[l] });
    else tips.push({ from: `VARK (${style.replace(/\(?\bVARK\b\)?/i, '').trim() || style})`, text: 'Learns in more than one way: show it, explain it, give the written steps, then practice hands-on.' });
  }
  const persona = (sections.Personality || []).filter((x) => !/bird|dope|eagle|owl|peacock|dove/i.test(x.label)).map((x) => x.value).join(' ');
  const disc = /\b([DISC])\b(?:\s*[-–(:]|\s*$|\/)/.exec(persona.toUpperCase())?.[1]
    || (/dominan/i.test(persona) ? 'D' : /influenc/i.test(persona) ? 'I' : /steady|steadiness|supportive/i.test(persona) ? 'S' : /conscientious|analytic|detail/i.test(persona) ? 'C' : '');
  if (disc) DISC[disc].forEach((t) => tips.push({ from: `Personality (${disc})`, text: t }));
  const mbti = /\b([EI])([NS])([TF])([JP])\b/.exec(persona.toUpperCase());
  if (mbti) {
    tips.push({ from: `Personality (${mbti[0]})`, text: mbti[1] === 'E' ? 'Talk it through live; they think out loud.' : 'Send questions ahead and give time to answer; follow up in writing.' });
    tips.push({ from: `Personality (${mbti[0]})`, text: mbti[2] === 'S' ? 'Use concrete, real-case examples.' : 'Start with the big picture, then the details.' });
    tips.push({ from: `Personality (${mbti[0]})`, text: mbti[3] === 'T' ? 'Keep feedback logical and specific.' : 'Open feedback with what is working; keep the tone personal.' });
  }
  if (!disc && !mbti) {
    if (/introvert|quiet|shy|reserved/i.test(persona)) tips.push({ from: 'Personality', text: 'Coach one-on-one and in writing; don\'t put them on the spot in the group.' });
    if (/extrovert|outgoing|talkative|social/i.test(persona)) tips.push({ from: 'Personality', text: 'Use group practice and quick verbal check-ins; confirm details in writing.' });
    if (/anxious|nervous|sensitive/i.test(persona)) tips.push({ from: 'Personality', text: 'Give calm, private feedback with one clear next step.' });
  }
  if (tone === 'bad') tips.push({ from: 'Learning Curve', text: `Learning curve is low (${learningCurve}): smaller steps, more practice reps, and a check-in after each lesson.` });
  else if (tone === 'warn') tips.push({ from: 'Learning Curve', text: `Learning curve is middle (${learningCurve}): pair with a stronger trainee and review mistakes weekly.` });
  else if (tone === 'good') tips.push({ from: 'Learning Curve', text: `Learning curve is high (${learningCurve}): give stretch tasks and let them help peers.` });
  for (const x of sections['Needs Improvement'] || []) tips.push({ from: 'Focus', text: `Set a weekly goal on: ${x.value}` });
  for (const x of sections['Red Flags'] || []) tips.push({ from: 'Watch', text: `Address early and document: ${x.value}` });
  const strengths = (sections.Competencies || []).map((x) => x.value).join('; ');
  if (strengths) tips.push({ from: 'Strengths', text: `Build on strengths when giving feedback: ${strengths}` });
  return tips;
}
