import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleCheckBig, RotateCcw, Send, TriangleAlert } from 'lucide-react';
import { answerTo, askedIn, keyOf, MAX_TEXT, missingIn, partsFor, SCALE, type Answers, type Choice, type Part, type Question } from '../lib/survey';

/*
 * The survey that trainees fill in, at /survey: a page of its own, without signing in and light only. One step for who they
 * are, one for each of their trainers, then the materials, LSH Nexus and the training as a whole (lib/survey.ts).
 *
 * LSH Nexus shows this same page inside its own (/survey.html there). The page around it then has the logo and does the
 * scrolling: it is told how tall the survey is and what to bring into sight, and gives the trainee's batch (#batch=B010127).
 */
const framed = window.parent !== window;
document.documentElement.classList.toggle('framed', framed);
const tell = (what: { height: number } | { show: number }) => window.parent.postMessage({ trainingSurvey: what }, '*');
/** Brings one question into sight, or the top of the survey. */
const show = (el?: HTMLElement | null) => {
  if (framed) tell({ show: el ? Math.max(1, el.getBoundingClientRect().top + window.scrollY) : 0 });
  else if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  else window.scrollTo(0, 0);
};
type Form = { batches: Choice[]; trainers: Choice[] };
/** What someone has filled in so far. It stays in their browser until it is sent, for whoever loses the page or the connection. */
type Draft = { id: string; at: number; step: number; name: string; batch: string; other: string; trainers: number[]; answers: Answers };
const KEPT = 'tp_survey', DAYS = 7, SENT = 'tp_survey_sent', OTHER = 'other';
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const blank = (form: Form): Draft => ({ id: newId(), at: Date.now(), step: 0, name: '', batch: batchFrom(form), other: '', trainers: [], answers: {} });
/** The batch that LSH Nexus gives with the address. */
function batchFrom(form: Form) {
  const name = new URLSearchParams(location.hash.slice(1)).get('batch')?.trim().toLowerCase();
  return String(form.batches.find((b) => b.name.toLowerCase() === name)?.id ?? '');
}
function kept(form: Form): Draft | null {
  try {
    const d: Draft = JSON.parse(localStorage.getItem(KEPT) || 'null');
    if (!d || Date.now() - d.at > DAYS * 864e5 || !(d.name || d.trainers.length || (d.batch && d.batch !== batchFrom(form)))) return null;
    // A batch or a trainer may have gone from the lists since.
    return { ...blank(form), ...d, batch: d.batch === OTHER || form.batches.some((b) => String(b.id) === d.batch) ? d.batch : '', trainers: d.trainers.filter((id) => form.trainers.some((t) => t.id === id)) };
  } catch { return null; }
}
const keep = (d: Draft | null) => { try { if (d) localStorage.setItem(KEPT, JSON.stringify({ ...d, at: Date.now() })); else localStorage.removeItem(KEPT); } catch { /* storage is blocked: nothing is kept */ } };

const TONES = ['poor', 'average', 'good', 'excellent'];
const RATINGS: [number, string, string][] = SCALE.map((label, i) => [i + 1, label, TONES[i]]);
const YES_NO: [number, string, string][] = [[1, 'Yes', 'excellent'], [0, 'No', 'poor']];

export function SurveyPage() {
  const [form, setForm] = useState<Form | null>(null);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(() => ({ at: sentBefore(), now: false })); // at: when, or 0
  const mark = (at: number) => { try { if (at) localStorage.setItem(SENT, String(at)); else localStorage.removeItem(SENT); } catch { /* storage is blocked */ } setSent({ at, now: true }); };
  const load = () => { setFailed(false); fetch('/api/survey').then((r) => { if (!r.ok) throw r; return r.json() as Promise<Form>; }).then(setForm).catch(() => setFailed(true)); };
  useEffect(load, []);
  useEffect(() => {
    if (!framed) return;
    const size = new ResizeObserver(() => tell({ height: Math.ceil(document.body.getBoundingClientRect().height) }));
    size.observe(document.body);
    return () => size.disconnect();
  }, []);
  return (
    <>
      {!framed && <header className="sv-top"><img src="/lsh-mark.png" alt="" /><span><small>Legal Support Help</small><b>Training Survey</b></span></header>}
      <main>
        {sent.at ? <Thanks {...sent} onAgain={() => mark(0)} /> : form ? <Survey form={form} onSent={() => mark(Date.now())} /> : failed ? (
          <div className="sv-card sv-note"><TriangleAlert size={34} /><h1>The Survey Could Not Load</h1><p>Please check your internet connection and try again.</p><button className="sv-btn main" onClick={load}><RotateCcw size={17} /> Try Again</button></div>
        ) : <p className="sv-wait" role="status">Loading the survey…</p>}
      </main>
    </>
  );
}

/** Someone who comes back soon after sending a survey sees that it was sent, not an empty one. */
const sentBefore = () => { try { const at = Number(localStorage.getItem(SENT)); return Date.now() - at < DAYS * 864e5 ? at : 0; } catch { return 0; } };
function Thanks({ at, now, onAgain }: { at: number; now: boolean; onAgain: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (now) { show(); title.current?.focus({ preventScroll: true }); } }, []);
  const day = new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <div className="sv-card sv-note done">
      <CircleCheckBig size={46} />
      <h1 ref={title} tabIndex={-1}>Thank You!</h1>
      <p>{now ? 'Your survey was sent.' : `You sent your survey on ${day}.`} Your answers help us make the training better for you and for the next batches.</p>
      {!now ? <button className="sv-btn" onClick={onAgain}>Send Another Survey</button> : !framed && <p className="quiet">You can close this page now.</p>}
    </div>
  );
}

function Survey({ form, onSent }: { form: Form; onSent: () => void }) {
  const [before] = useState(() => kept(form));
  const [d, setD] = useState<Draft>(() => before || blank(form));
  const [keeps, setKeeps] = useState<'' | 'told' | 'sure?'>(before ? 'told' : ''); // the answers from before, and whether to clear them
  const [checked, setChecked] = useState(false); // Next was pressed: what is missing is marked
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null), moved = useRef(false);

  const set = (more: Partial<Draft>) => setD((was) => ({ ...was, ...more }));
  const answer = (key: string, value: number | string) => setD((was) => ({ ...was, answers: { ...was.answers, [key]: value } }));
  const mine = form.trainers.filter((t) => d.trainers.includes(t.id)), parts = partsFor(mine), steps = parts.length + 1, total = steps + (mine.length ? 0 : 1); // there is always at least one trainer to come
  const about = { batch: !d.batch || (d.batch === OTHER && !d.other.trim()), trainers: !mine.length };
  const isDone = (n: number) => (n ? !missingIn(parts[n - 1], d.answers).length : !about.batch && !about.trainers);
  /** Nobody gets past a step that still misses an answer. */
  const upTo = (n: number) => { for (let i = 0; i < Math.min(n, steps - 1); i++) if (!isDone(i)) return i; return Math.max(0, Math.min(n, steps - 1)); };
  const step = upTo(d.step), part = step ? parts[step - 1] : null, last = step === steps - 1;
  const go = (n: number) => { moved.current = true; setKeeps(''); setChecked(false); setError(''); set({ step: n }); };

  useEffect(() => keep(d), [d]);
  // The browser's own Back button goes back a step (within LSH Nexus it leaves the page, like the Back button there).
  const goes = useRef(go); goes.current = go;
  useEffect(() => {
    if (framed) return;
    history.replaceState({ step }, '');
    const back = (e: PopStateEvent) => goes.current(e.state?.step ?? 0);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => { if (moved.current) { show(); title.current?.focus({ preventScroll: true }); } }, [step]);
  const turn = (n: number) => { if (!framed) history.pushState({ step: n }, ''); go(n); };

  const next = async () => {
    if (!isDone(step)) {
      setChecked(true);
      setTimeout(() => { const miss = document.querySelector<HTMLElement>('.sv-q.miss'); if (miss) show(miss); miss?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true }); });
      return;
    }
    if (!last) return turn(step + 1);
    setSending(true); setError('');
    const fail = (why: string) => { setError(why); setSending(false); };
    let res: Response;
    try {
      res = await fetch('/api/survey', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout?.(30_000), body: JSON.stringify({ id: d.id, name: d.name, batch: d.batch === OTHER ? '' : d.batch, other: d.batch === OTHER ? d.other : '', trainers: mine.map((t) => t.id), answers: d.answers }) });
    } catch { return fail('Your survey was not sent: there seems to be no internet connection. Your answers are kept. Please press Submit Survey again.'); }
    if (!res.ok) return fail((res.status < 500 && ((await res.json().catch(() => null)) as { error?: string } | null)?.error) || 'Something went wrong on our side. Your answers are kept. Please press Submit Survey again in a minute.');
    keep(null); onSent();
  };
  const startOver = () => { setD(blank(form)); setKeeps(''); setChecked(false); setError(''); show(); };

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (!sending) next(); }}>
      <div className="sv-progress"><b>Step {step + 1} of {total}</b><span aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i <= step ? 'on' : ''} />)}</span></div>
      {keeps && <p className="sv-kept" role="status">{keeps === 'told' ? <>We kept the answers you gave before. <button type="button" onClick={() => setKeeps('sure?')}>Start Over</button></> : <>Clear all your answers? <button type="button" onClick={startOver}>Yes, Start Over</button> <button type="button" onClick={() => setKeeps('told')}>No, Keep Them</button></>}</p>}
      {part ? <StepOf key={part.id} part={part} title={title} answers={d.answers} checked={checked} onAnswer={answer} more={part.id[0] === 't' && mine.length > 1 ? `Trainer ${step} of ${mine.length}` : part.id[0] === 't' ? 'Your Trainer' : ''} /> : (
        <section className="sv-card">
          <h1 ref={title} tabIndex={-1}>How Was Your Training?</h1>
          <p className="intro">Please tell us about the training you have just completed: your trainers, the training materials and the LSH Nexus platform.</p>
          <p className="sv-private">The trainers see the ratings without your name. Your name and what you write open only with the training lead's PIN.</p>
          <div className="sv-q write"><label htmlFor="sv-name">Your name <em>(optional)</em></label><input id="sv-name" type="text" maxLength={80} autoComplete="name" value={d.name} onChange={(e) => set({ name: e.target.value })} /></div>
          <div className={`sv-q write${checked && about.batch ? ' miss' : ''}`}>
            <label htmlFor="sv-batch">Your training batch</label>
            <select id="sv-batch" value={d.batch} onChange={(e) => set({ batch: e.target.value })} aria-invalid={checked && about.batch}>
              <option value="" disabled>Choose your batch</option>
              {form.batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              <option value={OTHER}>My batch is not listed</option>
            </select>
            {d.batch === OTHER && <input type="text" maxLength={40} aria-label="The name of your batch" placeholder="Type the name of your batch" value={d.other} onChange={(e) => set({ other: e.target.value })} />}
            {checked && about.batch && <small className="sv-err" role="alert">Please {d.batch === OTHER ? 'type the name of' : 'choose'} your batch.</small>}
          </div>
          <div className={`sv-q write${checked && about.trainers ? ' miss' : ''}`} role="group" aria-labelledby="sv-who">
            <p id="sv-who">Who trained you? <em>Choose one or more.</em></p>
            <div className="sv-who">
              {form.trainers.map((t) => {
                const on = d.trainers.includes(t.id);
                return <label key={t.id}><input type="checkbox" checked={on} onChange={() => set({ trainers: on ? d.trainers.filter((x) => x !== t.id) : [...d.trainers, t.id] })} /><span><i>{on && <Check size={15} strokeWidth={3} />}</i>{t.name}</span></label>;
              })}
            </div>
            {checked && about.trainers && <small className="sv-err" role="alert">Please choose at least one trainer.</small>}
          </div>
        </section>
      )}
      {error && <p className="sv-fail" role="alert"><TriangleAlert size={19} /> <span>{error}</span></p>}
      <div className="sv-foot">
        {step > 0 && <button type="button" className="sv-btn" onClick={() => turn(step - 1)} disabled={sending}><ArrowLeft size={17} /> Back</button>}
        <button type="submit" className="sv-btn main" disabled={sending}>{!last ? <>Next <ArrowRight size={17} /></> : <><Send size={16} /> {sending ? 'Sending…' : 'Submit Survey'}</>}</button>
      </div>
    </form>
  );
}

function StepOf({ part, title, more, answers, checked, onAnswer }: { part: Part; title: React.RefObject<HTMLHeadingElement>; more: string; answers: Answers; checked: boolean; onAnswer: (key: string, value: number | string) => void }) {
  return (
    <section className="sv-card">
      {more && <div className="sv-kind">{more}</div>}
      <h1 ref={title} tabIndex={-1}>{part.title}</h1>
      <p className="intro">{part.intro}</p>
      {askedIn(part, answers).map((q) => {
        const key = keyOf(part, q), value = answers[key];
        return <Ask key={key} id={`sv-${key.replace('.', '-')}`} q={q} value={value} miss={checked && !q.optional && answerTo(q, value) === undefined} onAnswer={(v) => onAnswer(key, v)} />;
      })}
    </section>
  );
}

function Ask({ id, q, value, miss, onAnswer }: { id: string; q: Question; value: number | string | undefined; miss: boolean; onAnswer: (v: number | string) => void }) {
  const why = (text: string): ReactNode => miss && <small className="sv-err" id={`${id}-e`} role="alert">{text}</small>;
  if (q.kind === 'write') return (
    <div className={`sv-q write${miss ? ' miss' : ''}`}>
      <label htmlFor={id}>{q.text} {q.optional && <em>(optional)</em>}</label>
      <textarea id={id} rows={3} maxLength={MAX_TEXT} value={String(value ?? '')} onChange={(e) => onAnswer(e.target.value)} placeholder={q.optional ? '' : 'Your answer (write “None” if you have nothing to add)'} aria-invalid={miss} aria-describedby={miss ? `${id}-e` : undefined} />
      {why('Please write an answer.')}
    </div>
  );
  return (
    <div className={`sv-q${miss ? ' miss' : ''}${q.id === 'overall' ? ' overall' : ''}`} role="radiogroup" aria-labelledby={`${id}-t`} aria-describedby={miss ? `${id}-e` : undefined} aria-required="true">
      <p id={`${id}-t`}>{q.text}</p>
      <div className={`sv-opts ${q.kind}`}>
        {(q.kind === 'rate' ? RATINGS : YES_NO).map(([v, label, tone]) => (
          <label key={v} className={tone}><input type="radio" name={id} value={v} checked={value === v} onChange={() => onAnswer(v)} /><span>{label}{value === v && <Check size={18} strokeWidth={4} />}</span></label>
        ))}
      </div>
      {why('Please choose one.')}
    </div>
  );
}
