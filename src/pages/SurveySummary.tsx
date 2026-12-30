import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookOpen, CalendarDays, ChevronRight, Copy, Download, Lock, MonitorCheck, Trash2, Users } from 'lucide-react';
import { http, useStore } from '../store';
import { Card, Empty, Kpi, Modal } from '../components/ui';
import { CheckBar } from '../components/ModuleHealth';
import { fromBatches } from '../components/SurveyNotice';
import { leftAt } from '../lib/program';
import type { DB, Row } from '../lib/metrics';
import { averageOf, batchOf, FEEDBACK, keyOf, MATERIALS, NEXUS, partsIn, saysNothing, SCALE, together, TRAINER, WHOLE_TEAM, type Answers, type BatchCounts, type Choice, type Counts, type Part, type SurveyNews } from '../lib/survey';
import { downloadCsv, fmtDate, fmtFull } from '../lib/util';

const LINK = `${location.origin}/survey`;
const TONES = ['bad', 'warn', 'info', 'good']; // as on the page the trainees fill in
const ratingsOf = (part: Part) => part.questions.filter((q) => q.kind === 'rate');
const shown = (n: number | null) => (n === null ? '—' : n.toFixed(1));
/** Who would recommend the training. */
function recommend(counts: Counts) {
  const [no, yes] = counts['f.recommend'] || [0, 0], all = no + yes;
  return { yes, no, all, share: all ? `${Math.round((yes / all) * 100)}%` : '—' };
}
// The surveys are split by the day they were sent. A span is a month (2026-12), a year (2026), or every year ('').
const monthOf = (span: string) => fmtDate(`${span}-01`, { month: 'long' });
const spanName = (span: string) => (span.length > 4 ? `${monthOf(span)} ${span.slice(0, 4)}` : span || 'All Years');
/** The day in the code of a batch: B071125 is 2025-07-11. */
const startOf = (code: string) => code.replace(/^B(\d\d)(\d\d)(\d\d)$/, '20$3-$1-$2');
/** Such as survey-summary-B112526-2026-12.csv */
const fileName = (what: string, batch: string, span: string) => `${[what, batch, span || 'all-years'].filter(Boolean).join('-').replace(/[^\w-]+/g, '-')}.csv`;

/** An average, in the color of the rating it is nearest to. */
function Score({ counts }: { counts?: number[] }) {
  const n = averageOf(counts);
  if (n === null) return <span className="faint">—</span>;
  const i = Math.round(n) - 1;
  return <b className={`sv-score badge ${TONES[i]}`} title={`${shown(n)} out of 4: ${SCALE[i]}`}>{shown(n)}</b>;
}
/** How often each rating was given: one bar, from Poor to Excellent. */
function Spread({ counts }: { counts?: number[] }) {
  if (!counts) return null;
  const words = SCALE.map((r, i) => `${r}: ${counts[i]}`).join(' · ');
  return <span className="sv-spread" role="img" aria-label={words} title={words}>{counts.map((n, i) => (n ? <i key={i} className={`rate-${i + 1}`} style={{ flexGrow: n }} /> : null))}</span>;
}

/**
 * Survey Summary: what the trainees answered, as averages, by month and by year, for every batch or one. They fill the
 * survey in on LSH Nexus or from its link. Who sent it and what they wrote are not on the page: a pop-up opens them with
 * the Lead PIN.
 */
export default function SurveySummary() {
  const s = useStore();
  const { db, filters } = s;
  const [batches, setBatches] = useState<BatchCounts[] | null>(null);
  const [failed, setFailed] = useState('');
  const [year, setYear] = useState(''); // until one is chosen, the newest
  const [month, setMonth] = useState(''); // until one is chosen, the whole year
  const [earlier, setEarlier] = useState(''); // a batch from before TrainerPulse, such as B071125: the top bar does not have it
  const [details, setDetails] = useState<string | null>(null); // the span its pop-up was opened for
  // The counts come again whenever the dashboard has loaded newer data.
  useEffect(() => {
    let here = true;
    http<{ batches: BatchCounts[]; last: number; fresh: number }>('GET', '/api/survey/results').then(
      (r) => {
        if (!here) return;
        const news = (db as any).survey_news as SurveyNews | undefined;
        if (batches && r.fresh && news?.batches.length) s.toast(`${r.fresh === 1 ? 'New survey' : `${r.fresh} new surveys`}: ${fromBatches(news)}`); // it came in while the page was open
        setBatches(r.batches); setFailed(''); s.sawSurveys(r.last, r.fresh);
      },
      (e) => { if (here) setFailed(e.message); });
    return () => { here = false; };
  }, [db]);
  useEffect(() => { if (filters.cohortId !== 'all') setEarlier(''); }, [filters.cohortId]);

  const count = (list: BatchCounts[]) => list.reduce((n, b) => n + b.answers, 0);
  const onForm = (list: BatchCounts[]) => list.reduce((n, b) => n + b.form, 0);
  const total = count(batches || []);
  const batch = filters.cohortId === 'all' ? earlier || 'all' : String(filters.cohortId);
  const sentBy = (which: string) => (batches || []).filter((b) => which === 'all' || batchOf(b) === which);
  const within = (span: string) => sentBy(batch).filter((b) => b.month.startsWith(span));
  const choose = (which: string) => { const known = db.cohorts.some((c) => String(c.id) === which); setEarlier(known || which === 'all' ? '' : which); s.setFilters({ cohortId: known ? Number(which) : 'all' }); };
  // Each dropdown only offers what has surveys, given the ones before it: the batch, then the year, then the month.
  const years = [...new Set(within('').map((b) => b.month.slice(0, 4)))].sort().reverse();
  const inYear = year === 'all' && years.length > 1 ? '' : years.includes(year) ? year : years[0] || '';
  const months = inYear ? [...new Set(within(inYear).map((b) => b.month))].sort() : [];
  const inMonth = months.length === 1 ? months[0] : months.includes(month) ? month : '';
  const span = inMonth || inYear, parts = inMonth ? [] : inYear ? months : [...years].reverse();
  const openSpan = (to: string) => { setYear(to.slice(0, 4)); setMonth(to.length > 4 ? to : ''); };

  const { answers, counts } = together(within(span)), form = onForm(within(span));
  // The batches with surveys, newest first: those TrainerPulse has, and earlier ones by their code.
  const choices = [
    ...db.cohorts.filter((c) => String(c.id) === batch || sentBy(String(c.id)).length).map((c) => ({ id: String(c.id), name: String(c.name), start: String(c.start_date || '') })),
    ...[...new Set((batches || []).filter((b) => !b.cohort_id && b.batch).map((b) => b.batch))].map((name) => ({ id: name, name, start: startOf(name) })),
  ].sort((a, b) => b.start.localeCompare(a.start));
  const starts = [...new Set(choices.map((c) => c.start.slice(0, 4)))], name = choices.find((c) => c.id === batch)?.name || '';
  const choice = (c: (typeof choices)[number]) => <option key={c.id} value={c.id}>{c.name} ({count(sentBy(c.id))})</option>;
  const rated = [...(db.trainers as Choice[]), WHOLE_TEAM].filter((t) => counts[`t${t.id}.overall`]);
  const nexus = Boolean(counts['n.overall']); // the Google Form did not ask about it
  const said = recommend(counts), from = new Set(within(span).map(batchOf).filter(Boolean)).size || 1;
  const copy = () => navigator.clipboard.writeText(LINK).then(() => s.toast('Survey link copied'), () => s.toast(LINK));
  const csv = () => {
    const each = parts.map((x) => ({ name: `Average ${spanName(x)}`, counts: together(within(x)).counts })); // a column for every month, or year
    const rows = [...rated.map((t) => ({ id: `t${t.id}`, name: t.name, part: TRAINER })), ...(nexus ? [MATERIALS, NEXUS] : [MATERIALS]).map((p) => ({ id: p.id, name: p.title, part: p }))].flatMap(({ id, name, part }) =>
      ratingsOf(part).map((q) => { const key = `${id}.${q.id}`, n = counts[key], avg = (c?: number[]) => averageOf(c)?.toFixed(2) ?? ''; return { About: name, Question: q.text, ...Object.fromEntries(SCALE.map((r, i) => [r, n?.[i] ?? 0])), 'Average (1 to 4)': avg(n), ...Object.fromEntries(each.map((e) => [e.name, avg(e.counts[key])])) }; }));
    downloadCsv(fileName('survey-summary', name, span), [...rows, { About: FEEDBACK.title, Question: `Would recommend this training: ${said.yes} yes, ${said.no} no`, ...Object.fromEntries(each.map((e) => [e.name, recommend(e.counts).share])) }]);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Survey Summary</h1>
          {answers > 0 && <p className="print-only">{name || 'All Batches'} · {spanName(span)}</p>}
        </div>
        <div className="row wrap no-print">
          {total > 0 && (
            <select className="input sm pf-pick" value={batch} onChange={(e) => choose(e.target.value)} aria-label="Batch">
              <option value="all">All Batches ({total})</option>
              {starts.length > 1 ? starts.map((y) => <optgroup key={y} label={y || 'No Start Date'}>{choices.filter((c) => c.start.slice(0, 4) === y).map(choice)}</optgroup>) : choices.map(choice)}
            </select>
          )}
          {years.length > 0 && (
            <select className="input sm sv-pick" value={inYear || 'all'} onChange={(e) => { setYear(e.target.value); setMonth(''); }} aria-label="Year of the surveys">
              {years.length > 1 && <option value="all">All Years ({count(within(''))})</option>}
              {years.map((y) => <option key={y} value={y}>{y} ({count(within(y))})</option>)}
            </select>
          )}
          {inYear && (
            <select className="input sm sv-pick" value={inMonth || 'all'} onChange={(e) => setMonth(e.target.value)} aria-label="Month of the surveys">
              {months.length > 1 && <option value="all">All Months ({count(within(inYear))})</option>}
              {months.map((m) => <option key={m} value={m}>{monthOf(m)} ({count(within(m))})</option>)}
            </select>
          )}
          {total > 0 && <button className="btn btn-sm" onClick={() => setDetails(span)}><Lock size={14} /> Names and Comments</button>}
          <button className="btn btn-sm" onClick={copy}><Copy size={14} /> Copy Survey Link</button>
        </div>
      </div>
      <CheckBar of={['Survey Crawler']} />

      {failed ? <div className="notice warn mb">The survey's results could not be loaded: {failed}</div>
        : !batches ? <p className="faint">Loading the results…</p>
        : !answers ? <Empty>{total ? 'No surveys from this batch yet.' : <>No surveys yet. Trainees find the survey on LSH Nexus, under Training Survey, or open it from this link:<br /><a className="link" href={LINK} target="_blank" rel="noreferrer">{LINK.replace(/^https?:\/\//, '')}</a></>}</Empty>
        : (
          <div className="sv-results">
            <div className="kpi-strip">
              <Kpi label="Surveys Received" value={answers} hint={batch === 'all' ? `from ${from} batch${from === 1 ? '' : 'es'}` : 'from this batch'} />
              <Kpi label="Trainers" value={shown(averageOf(...rated.map((t) => counts[`t${t.id}.overall`])))} hint="Overall, out of 4" />
              <Kpi label="Training Materials" value={shown(averageOf(counts['m.overall']))} hint="Overall, out of 4" />
              <Kpi label="LSH Nexus" value={shown(averageOf(counts['n.overall']))} hint={nexus ? 'Overall, out of 4' : 'Not asked yet'} />
              <Kpi label="Recommend It" value={said.share} hint={`${said.yes} of ${said.all} said Yes`} />
            </div>
            {parts.length > 0 && (
              <Card title={inYear ? 'By Month' : 'By Year'} icon={<CalendarDays size={18} />} flush>
                <div className="table-wrap">
                  <table className="table sv-table sv-spans">
                    <thead><tr><th>{inYear ? 'Month' : 'Year'}</th><th>Surveys</th>{rated.map((t) => <th key={t.id}>{t.name}</th>)}<th>Materials</th>{nexus && <th>LSH Nexus</th>}<th>Recommend It</th></tr></thead>
                    <tbody>
                      {parts.map((x) => {
                        const { answers: n, counts: c } = together(within(x));
                        return (
                          <tr key={x}>
                            <td><button className="sv-open" onClick={() => openSpan(x)} title={`Only ${spanName(x)}`}>{inYear ? monthOf(x) : x}</button></td><td>{n}</td>
                            {[...rated.map((t) => `t${t.id}`), 'm', ...(nexus ? ['n'] : [])].map((id) => <td key={id}><Score counts={c[`${id}.overall`]} /></td>)}
                            <td>{recommend(c).share}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
            <div className="legend sv-legend">{SCALE.map((r, i) => <span key={r}><i className={`rate-${i + 1}`} />{r} = {i + 1}</span>)}<button className="btn btn-sm no-print" onClick={csv}><Download size={14} /> CSV</button></div>
            <Card title="Trainers" icon={<Users size={18} />} flush>
              <div className="table-wrap">
                <table className={`table sv-table${rated.length > 4 ? ' sv-many' : ''}`}>
                  <thead><tr><th>Question</th>{rated.map((t) => { const n = counts[`t${t.id}.overall`].reduce((a, x) => a + x, 0); return <th key={t.id}>{t.name} <small>{n} rating{n === 1 ? '' : 's'}</small></th>; })}</tr></thead>
                  <tbody>
                    {ratingsOf(TRAINER).map((q) => (
                      <tr key={q.id} className={q.id === 'overall' ? 'overall' : ''}><td>{q.text}</td>{rated.map((t) => { const n = counts[`t${t.id}.${q.id}`]; return <td key={t.id}><span className="sv-cell"><Score counts={n} /><Spread counts={n} /></span></td>; })}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {form > 0 && <p className="sv-note">{form === answers ? 'From' : `${form} of these ${answers} surveys are from`} the Google Form, where a rating could be for several trainers (it counts for each of them) or for the whole team.</p>}
            </Card>
            <div className={nexus ? 'grid-2' : ''}>
              <Ratings part={MATERIALS} icon={<BookOpen size={18} />} counts={counts} />
              {nexus && <Ratings part={NEXUS} icon={<MonitorCheck size={18} />} counts={counts} />}
            </div>
          </div>
        )}
      {details !== null && <Sent db={db} total={total} batch={batch} name={name} span={details} onChange={s.refresh} onClose={() => setDetails(null)} />}
    </>
  );
}

function Ratings({ part, icon, counts }: { part: Part; icon: React.ReactNode; counts: Counts }) {
  return (
    <Card title={part.title} icon={icon} flush>
      <div className="table-wrap">
        <table className="table sv-table">
          <tbody>
            {ratingsOf(part).map((q) => <tr key={q.id} className={q.id === 'overall' ? 'overall' : ''}><td>{q.text}</td><td><span className="sv-cell"><Score counts={counts[keyOf(part, q)]} /><Spread counts={counts[keyOf(part, q)]} /></span></td></tr>)}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

type Survey = Row & { answers: Answers; parts: Part[] };
/**
 * Each survey as it was sent, with the name and what the trainee wrote; an answer that only says "None" is left to the CSV
 * file. The months fold, and the newest is open. The Lead PIN opens them until the pop-up is closed.
 */
function Sent({ db, total, batch, name, span, onChange, onClose }: { db: DB; total: number; batch: string; name: string; span: string; onChange: () => Promise<unknown>; onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ask = async (path: 'answers' | 'delete', id?: number) => {
    setBusy(true); setErr('');
    try { setRows(await http<Row[]>('POST', `/api/survey/${path}`, { pin, id })); } catch (e: any) { setErr(e.message); if (path === 'answers') setRows(null); }
    setBusy(false);
  };
  useEffect(() => { if (rows && rows.length !== total) ask('answers'); }, [total]); // a new one has come in
  const surveys = useMemo(() => (rows || []).filter((r) => (batch === 'all' || batchOf(r as BatchCounts) === batch) && r.date.startsWith(span)).map((r): Survey => {
    const answers: Answers = { ...JSON.parse(r.ratings), ...JSON.parse(r.comments) };
    return { ...r, answers, parts: partsIn([answers], db.trainers as Choice[]) };
  }), [rows, batch, span, db.trainers]);
  const months = [...new Set(surveys.map((r) => r.date.slice(0, 7)))].map((month) => ({ month, sent: surveys.filter((r) => r.date.startsWith(month)) }));
  const trainingOf = (r: Row) => leftAt(db.cohorts.find((c) => c.id === r.cohort_id), r.date);
  const wordOf = (kind: string, v: number | string | undefined) => (v === undefined ? '' : kind === 'rate' ? SCALE[Number(v) - 1] : kind === 'yesno' ? (v ? 'Yes' : 'No') : String(v));

  // Whoever has the link can write anything: a spreadsheet must take it as text, never as a formula.
  const typed = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const open = (e: FormEvent) => { e.preventDefault(); if (pin) ask('answers'); };
  const remove = async (r: Row) => { if (!confirm(`Delete this survey${r.name ? ` from ${r.name}` : ''} for good? Its ratings leave the averages too.${r.id < 0 ? ' It stays in the Google Form.' : ''}`)) return; await ask('delete', r.id); await onChange(); };
  const csv = () => {
    const parts = partsIn(surveys.map((r) => r.answers), db.trainers as Choice[]);
    downloadCsv(fileName('trainee-surveys', name, span), surveys.map((r) => ({ Date: r.date, Month: monthOf(r.date.slice(0, 7)), Year: r.date.slice(0, 4), Batch: typed(r.batch), Training: trainingOf(r), Name: typed(r.name || ''),
      ...Object.fromEntries(parts.flatMap((p) => p.questions.map((q) => [`${p.title}: ${q.text}`, typed(wordOf(q.kind, r.answers[keyOf(p, q)]))]))) })));
  };

  const title = <span className="nocap">Names and Comments</span>;
  if (!rows) return (
    <Modal title={title} onClose={onClose}>
      <form className="modal-body" onSubmit={open}>
        <p style={{ marginTop: 0 }}>Who sent each survey and what they wrote open with the Lead PIN.</p>
        <label className="field"><span>Lead PIN</span><input className="input" type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} /></label>
        {err && <p className="sv-bad" role="alert">{err}</p>}
        <div className="row mt" style={{ justifyContent: 'flex-end' }}><button className="btn btn-primary" disabled={busy || !pin}>{busy ? 'Opening…' : 'Open'}</button></div>
      </form>
    </Modal>
  );
  return (
    <Modal wide title={title} onClose={onClose} footer={surveys.length > 0 && <button className="btn btn-sm" onClick={csv}><Download size={14} /> CSV</button>}>
      {err && <p className="sv-bad" role="alert" style={{ padding: '12px 20px 0' }}>{err}</p>}
      {months.map(({ month, sent }, i) => (
        <details key={month} className="sv-group" open={!i}>
          <summary className="sv-month"><ChevronRight size={18} className="fold-chev" /><h3>{spanName(month)}</h3><small>{sent.length} survey{sent.length === 1 ? '' : 's'}</small></summary>
          {sent.map((r) => (
            <article key={r.id} className="sv-sent">
              <header>
                <div className="grow"><h3 className="nocap">{r.name || 'No name given'}</h3><div className="small muted">{[r.batch, trainingOf(r), fmtFull(r.date)].filter(Boolean).join(' · ')}</div></div>
                <button className="icon-btn no-print" onClick={() => remove(r)} disabled={busy} title="Delete this survey" aria-label="Delete this survey"><Trash2 size={17} /></button>
              </header>
              <p className="sv-overall">
                {r.parts.filter((p) => r.answers[`${p.id}.overall`]).map((p) => <span key={p.id}>{p.title} <b className={`badge ${TONES[Number(r.answers[`${p.id}.overall`]) - 1]}`}>{wordOf('rate', r.answers[`${p.id}.overall`])}</b></span>)}
                <span>Recommends It <b className={`badge ${r.answers['f.recommend'] ? 'good' : 'bad'}`}>{wordOf('yesno', r.answers['f.recommend'])}</b></span>
              </p>
              <dl>
                {r.parts.flatMap((p) => p.questions.map((q) => ({ key: keyOf(p, q), q, said: wordOf('write', r.answers[keyOf(p, q)]) }))).filter(({ q, said }) => q.kind === 'write' && !saysNothing(said)).map(({ key, q, said }) => <div key={key}><dt>{q.text}</dt><dd>{said}</dd></div>)}
              </dl>
              <details>
                <summary>All Ratings</summary>
                {r.parts.map((p) => { const qs = ratingsOf(p).filter((q) => r.answers[keyOf(p, q)] !== undefined); return qs.length > 0 && <div key={p.id} className="sv-all"><h4>{p.title}</h4>{qs.map((q) => <p key={q.id}><span>{q.text}</span><b>{wordOf('rate', r.answers[keyOf(p, q)])}</b></p>)}</div>; })}
              </details>
            </article>
          ))}
        </details>
      ))}
      {!surveys.length && <Empty>No surveys here.</Empty>}
    </Modal>
  );
}
