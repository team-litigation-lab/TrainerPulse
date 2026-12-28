import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookOpen, Copy, Download, Lock, MonitorCheck, Trash2, Users } from 'lucide-react';
import { http, useStore } from '../store';
import { Card, Empty, Kpi, Modal } from '../components/ui';
import { leftAt, setRules } from '../lib/program';
import type { DB, Row } from '../lib/metrics';
import { averageOf, FEEDBACK, keyOf, MATERIALS, NEXUS, partsFor, SCALE, together, TRAINER, type Answers, type BatchCounts, type Choice, type Counts, type Part } from '../lib/survey';
import { downloadCsv, fmtFull } from '../lib/util';

const LINK = `${location.origin}/survey`;
const TONES = ['bad', 'warn', 'info', 'good']; // as on the page the trainees fill in
const ratingsOf = (part: Part) => part.questions.filter((q) => q.kind === 'rate');
const shown = (n: number | null) => (n === null ? '—' : n.toFixed(1));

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
 * Survey Summary: what the trainees answered, as averages, for every batch or one. They fill the survey in on LSH Nexus or
 * from its link. Who sent it and what they wrote are not on the page: a pop-up opens them with the Lead PIN.
 */
export default function SurveySummary() {
  const s = useStore();
  const { db, filters } = s;
  setRules(db);
  const [batches, setBatches] = useState<BatchCounts[] | null>(null);
  const [failed, setFailed] = useState('');
  const [details, setDetails] = useState(false);
  // The counts come again whenever the dashboard has loaded newer data.
  useEffect(() => { http<{ batches: BatchCounts[] }>('GET', '/api/survey/results').then((r) => { setBatches(r.batches); setFailed(''); }, (e) => setFailed(e.message)); }, [db]);

  const { answers, counts } = useMemo(() => together((batches || []).filter((b) => filters.cohortId === 'all' || b.cohort_id === filters.cohortId)), [batches, filters.cohortId]);
  const total = (batches || []).reduce((n, b) => n + b.answers, 0);
  const sentBy = (id: number) => batches?.find((b) => b.cohort_id === id)?.answers || 0;
  const choices = db.cohorts.filter((c) => sentBy(c.id) || c.id === filters.cohortId).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
  const rated = db.trainers.filter((t) => counts[`t${t.id}.overall`]);
  const [no, yes] = counts['f.recommend'] || [0, 0];
  const copy = () => navigator.clipboard.writeText(LINK).then(() => s.toast('Survey link copied'), () => s.toast(LINK));
  const csv = () => {
    const rows = [...rated.map((t) => ({ id: `t${t.id}`, name: t.name, part: TRAINER })), ...[MATERIALS, NEXUS].map((p) => ({ id: p.id, name: p.title, part: p }))].flatMap(({ id, name, part }) =>
      ratingsOf(part).map((q) => { const n = counts[`${id}.${q.id}`]; return { About: name, Question: q.text, ...Object.fromEntries(SCALE.map((r, i) => [r, n?.[i] ?? 0])), 'Average (1 to 4)': averageOf(n)?.toFixed(2) ?? '' }; }));
    downloadCsv('survey-summary.csv', [...rows, { About: FEEDBACK.title, Question: `Would recommend this training: ${yes} yes, ${no} no` }]);
  };

  return (
    <>
      <div className="page-head">
        <h1>Survey Summary</h1>
        <div className="row wrap no-print">
          {total > 0 && (
            <select className="input sm pf-pick" value={filters.cohortId} onChange={(e) => s.setFilters({ cohortId: e.target.value === 'all' ? 'all' : Number(e.target.value) })} aria-label="Batch">
              <option value="all">All Batches ({total})</option>
              {choices.map((c) => <option key={c.id} value={c.id}>{c.name} ({sentBy(c.id)})</option>)}
            </select>
          )}
          {total > 0 && <button className="btn btn-sm" onClick={() => setDetails(true)}><Lock size={14} /> Names and Comments</button>}
          <button className="btn btn-sm" onClick={copy}><Copy size={14} /> Copy Survey Link</button>
        </div>
      </div>

      {failed ? <div className="notice warn mb">The survey's results could not be loaded: {failed}</div>
        : !batches ? <p className="faint">Loading the results…</p>
        : !answers ? <Empty>{total ? 'No surveys from this batch yet.' : <>No surveys yet. Trainees find the survey on LSH Nexus, under Training Survey, or open it from this link:<br /><a className="link" href={LINK} target="_blank" rel="noreferrer">{LINK.replace(/^https?:\/\//, '')}</a></>}</Empty>
        : (
          <div className="sv-results">
            <div className="kpi-strip">
              <Kpi label="Surveys Received" value={answers} hint={filters.cohortId === 'all' ? `from ${batches.length} batch${batches.length === 1 ? '' : 'es'}` : 'from this batch'} />
              <Kpi label="Trainers" value={shown(averageOf(...rated.map((t) => counts[`t${t.id}.overall`])))} hint="Overall rating out of 4" />
              <Kpi label="Training Materials" value={shown(averageOf(counts['m.overall']))} hint="Overall rating out of 4" />
              <Kpi label="LSH Nexus Platform" value={shown(averageOf(counts['n.overall']))} hint="Overall rating out of 4" />
              <Kpi label="Would Recommend It" value={yes + no ? `${Math.round((yes / (yes + no)) * 100)}%` : '—'} hint={`${yes} of ${yes + no} said Yes`} />
            </div>
            <div className="legend sv-legend">{SCALE.map((r, i) => <span key={r}><i className={`rate-${i + 1}`} />{r} = {i + 1}</span>)}<button className="btn btn-sm no-print" onClick={csv}><Download size={14} /> CSV</button></div>
            <Card title="Trainers" icon={<Users size={18} />} flush>
              <div className="table-wrap">
                <table className="table sv-table">
                  <thead><tr><th>Question</th>{rated.map((t) => { const n = counts[`t${t.id}.overall`].reduce((a, x) => a + x, 0); return <th key={t.id}>{t.name} <small>{n} rating{n === 1 ? '' : 's'}</small></th>; })}</tr></thead>
                  <tbody>
                    {ratingsOf(TRAINER).map((q) => (
                      <tr key={q.id} className={q.id === 'overall' ? 'overall' : ''}><td>{q.text}</td>{rated.map((t) => { const n = counts[`t${t.id}.${q.id}`]; return <td key={t.id}><span className="sv-cell"><Score counts={n} /><Spread counts={n} /></span></td>; })}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <div className="grid-2">
              <Ratings part={MATERIALS} icon={<BookOpen size={18} />} counts={counts} />
              <Ratings part={NEXUS} icon={<MonitorCheck size={18} />} counts={counts} />
            </div>
          </div>
        )}
      {details && <Sent db={db} total={total} cohortId={filters.cohortId} onChange={s.refresh} onClose={() => setDetails(false)} />}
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
/** Each survey as it was sent, with the name and what the trainee wrote. The Lead PIN opens them until the pop-up is closed. */
function Sent({ db, total, cohortId, onChange, onClose }: { db: DB; total: number; cohortId: number | 'all'; onChange: () => Promise<unknown>; onClose: () => void }) {
  const s = useStore();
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
  const surveys = useMemo(() => (rows || []).filter((r) => cohortId === 'all' || r.cohort_id === cohortId).map((r): Survey => {
    const answers: Answers = { ...JSON.parse(r.ratings), ...JSON.parse(r.comments) };
    const ids = new Set(Object.keys(answers).map((k) => Number(/^t(\d+)\./.exec(k)?.[1])));
    return { ...r, answers, parts: partsFor(db.trainers.filter((t) => ids.has(t.id)) as Choice[]) };
  }), [rows, cohortId, db.trainers]);
  const trainingOf = (r: Row) => leftAt(db.cohorts.find((c) => c.id === r.cohort_id), r.date);
  const wordOf = (kind: string, v: number | string | undefined) => (v === undefined ? '' : kind === 'rate' ? SCALE[Number(v) - 1] : kind === 'yesno' ? (v ? 'Yes' : 'No') : String(v));

  // Whoever has the link can write anything: a spreadsheet must take it as text, never as a formula.
  const typed = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const open = (e: FormEvent) => { e.preventDefault(); if (pin) ask('answers'); };
  const remove = async (r: Row) => { if (!confirm(`Delete this survey${r.name ? ` from ${r.name}` : ''} for good? Its ratings leave the averages too.`)) return; await ask('delete', r.id); await onChange(); };
  const csv = () => {
    const parts = partsFor(db.trainers.filter((t) => surveys.some((r) => r.parts.some((p) => p.id === `t${t.id}`))) as Choice[]);
    downloadCsv('trainee-surveys.csv', surveys.map((r) => ({ Date: r.date, Batch: typed(r.batch), Training: trainingOf(r), Name: typed(r.name || ''),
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
      {surveys.map((r) => (
        <article key={r.id} className="sv-sent">
          <header>
            <div className="grow"><h3 className="nocap">{r.name || 'No name given'}</h3><div className="small muted">{[r.batch, trainingOf(r), fmtFull(r.date)].filter(Boolean).join(' · ')}</div></div>
            <button className="icon-btn no-print" onClick={() => remove(r)} disabled={busy} title="Delete this survey" aria-label="Delete this survey"><Trash2 size={17} /></button>
          </header>
          <p className="sv-overall">{r.parts.filter((p) => r.answers[`${p.id}.overall`]).map((p) => <span key={p.id}>{p.title} <b className={`badge ${TONES[Number(r.answers[`${p.id}.overall`]) - 1]}`}>{wordOf('rate', r.answers[`${p.id}.overall`])}</b></span>)}</p>
          <dl>
            {r.parts.flatMap((p) => p.questions.filter((q) => q.kind !== 'rate' && r.answers[keyOf(p, q)] !== undefined).map((q) => <div key={keyOf(p, q)}><dt>{q.text}</dt><dd>{wordOf(q.kind, r.answers[keyOf(p, q)])}</dd></div>))}
          </dl>
          <details>
            <summary>All Ratings</summary>
            {r.parts.map((p) => { const qs = ratingsOf(p).filter((q) => r.answers[keyOf(p, q)] !== undefined); return qs.length > 0 && <div key={p.id} className="sv-all"><h4>{p.title}</h4>{qs.map((q) => <p key={q.id}><span>{q.text}</span><b>{wordOf('rate', r.answers[keyOf(p, q)])}</b></p>)}</div>; })}
          </details>
        </article>
      ))}
      {!surveys.length && <Empty>No surveys from this batch yet.</Empty>}
    </Modal>
  );
}
