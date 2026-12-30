import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, DownloadCloud, Eraser, ExternalLink, Pencil, Plus, UserPlus } from 'lucide-react';
import { createPortal } from 'react-dom';
import { AddTrainees } from '../components/AddTrainees';
import { AttentionLabel, AttentionWindow } from '../components/Attention';
import { LateNotice, StatusPicker, useStatus } from '../components/DayStatus';
import { CheckBar } from '../components/ModuleHealth';
import { TraineeProfile } from '../components/TraineeProfile';
import { http, useStore } from '../store';
import { fmtClock } from '../lib/attendance';
import { leavingMark } from '../lib/dayMarks';
import { DayHours, ExtensionModal } from '../components/Overtime';
import { batchOn, movesOf } from '../lib/moves';
import { decisionOf, earlyBy, fmtSpan, markOf, overtimeOf } from '../lib/overtime';
import { Five, ScoreModal } from '../components/ScoreModal';
import { Badge, Empty, Modal, Progress, Seg } from '../components/ui';
import { attendanceRate, cohortName, openPlans, planProgress, trainerName, type Row } from '../lib/metrics';
import { LITIGATION, scheduleOf, stageLabel, traineeStatus } from '../lib/program';
import { isRefresher, onlyRefreshers, ownTrainings, standingOn, trainedIn, type Own } from '../lib/refreshers';
import { batchTone } from '../lib/trainingDays';
import { five, progressOf, scoreOf, stampsOf, totalOf, TRAININGS, type Training } from '../lib/scorecard';
import { useClickAway } from '../lib/useClickAway';
import { useFolds } from '../lib/useFolds';
import { addDays, fmtDate, fmtFull, MONITORING, pct, popTop, startOfWeek, todayStr } from '../lib/util';


/** "07:56:00" → "7:56a" for the narrow day cells. */
const shortClock = (t?: string | null) => { const m = /^(\d{2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]}${h % 24 < 12 ? 'a' : 'p'}`; };

/** One day of a trainee's attendance: its mark, and the card a click opens, where it is changed. */
export function AttCell({ traineeId, date, times: showTimes }: { traineeId: number; date: string; times?: boolean }) {
  const s = useStore();
  const setStatus = useStatus();
  const [card, setCard] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [lookup, setLookup] = useState(false);
  const [extend, setExtend] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const rec = s.db.attendance_records.find((a) => a.trainee_id === traineeId && a.date === date);
  const trainee = s.db.trainees.find((t) => t.id === traineeId);
  const why = (s.db.attendance_reasons || []).find((a: Row) => a.trainee_id === traineeId && a.date === date);
  const reason = why?.reason as string | undefined;
  const { away, canReturn } = trainee ? standingOn(trainee, date) : { away: false, canReturn: false };
  const mark = rec ? markOf(s.db, rec) : leavingMark(trainee, date), gone = away && !rec;
  const code = mark?.code || (gone ? '–' : '·'), what = mark?.value || (gone ? 'Not in training' : 'Not marked');
  const from = rec?.source === 'discord' ? 'Discord sheet' : rec?.source === 'auto' ? 'no Discord time stamp' : rec?.source === 'portal' ? `the Portal${rec.notes ? `: ${rec.notes}` : ''}` : rec ? 'a trainer (set by hand)' : '';
  // A mark set by hand (or a portal check-in) can be cleared: the day goes back to blank, and the Discord sheet
  // fills it again if it has a stamp for that day. Discord and automatic NCNS marks come back on the next sync.
  // The button always shows; on a day it can't clear, it says why. Clearing how someone left puts them back in training from that day.
  const undo = canReturn && !!mark && rec?.source !== 'auto' && mark.value === leavingMark(trainee, date)?.value;
  const cantClear = undo ? '' : !rec ? 'Nothing to clear: this day is already blank.'
    : rec.source === 'discord' ? 'This mark comes from the Discord sheet, so the next sync would bring it back. If it is wrong, use Change to…'
    : rec.source === 'auto' ? 'NCNS was set because Discord has no time stamp, so the next sync would bring it back. If it is wrong, use Change to…' : '';
  const clear = async () => {
    if (undo) { if (await setStatus(trainee!, 'In Training', date)) shut(); return; }
    if (!rec || cantClear) return s.toast(cantClear);
    const future = date > todayStr();
    if (!window.confirm(`Clear ${trainee?.full_name || 'this trainee'}'s ${what} mark on ${fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric' })}?${future ? ' This day has not happened yet.' : ' If the Discord sheet has a stamp for this day, it fills the day again on the next sync.'}`)) return;
    try { await http('DELETE', `/api/attendance_records/${rec.id}`); await s.refresh(); shut(); s.toast('Mark cleared'); }
    catch (e: any) { s.toast(String(e?.message || e), 'error'); }
  };
  const beside = (el: Element) => { const b = el.getBoundingClientRect(); return { x: Math.min(Math.max(b.left + b.width / 2, 150), window.innerWidth - 150), top: b.top - 6, bottom: b.bottom + 6 }; };
  const box = useRef<HTMLDivElement>(null), day = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (card && box.current) box.current.style.top = `${popTop(card, box.current.offsetHeight)}px`; });
  const ot = overtimeOf(s.db, rec), early = earlyBy(s.db, rec);
  const left = trainee && gone ? movesOf(trainee).find((m) => date > m.from && date < m.back) || { why: traineeStatus(trainee), from: trainee.exit_date || trainee.deployment_date, back: '' } : null;
  // The card opens on hover (or focus), stays open while the pointer is on it, and edits the day's reason. One opened with a click stays: no other day opens over it on hover.
  const open = (e: { currentTarget: Element }) => {
    window.clearTimeout(timer.current);
    if (pinned) return;
    const at = beside(e.currentTarget);
    timer.current = window.setTimeout(() => { if (!document.querySelector('.att-card.pinned')) setCard(at); }, reason ? 120 : 500);
  };
  const close = () => { window.clearTimeout(timer.current); if (draft === null && !pinned) timer.current = window.setTimeout(() => setCard(null), 220); };
  const shut = () => { window.clearTimeout(timer.current); setPinned(false); setDraft(null); setCard(null); };
  useClickAway(pinned, [box, day], shut);
  const keep = () => window.clearTimeout(timer.current);
  const saveReason = async () => {
    const text = (draft ?? '').trim();
    const ok = why
      ? (text ? await s.update('attendance_reasons', why.id, { reason: text }, { silent: true }) : await http('DELETE', `/api/attendance_reasons/${why.id}`).then(() => s.refresh().then(() => true)))
      : text ? await s.create('attendance_reasons', { trainee_id: traineeId, date, reason: text }, { silent: true }) : true;
    if (ok) { s.toast('Reason saved'); setDraft(null); setCard(null); }
  };
  const cell = (
    <button ref={day} className={`att ${mark?.cls || (gone ? 'gone' : '')}${reason ? ' has-reason' : ''}`} aria-label={`${fmtDate(date)}: ${what}${reason ? ` — ${reason}` : ''}`}
      onMouseEnter={open} onMouseLeave={close} onFocus={open} onKeyDown={(e) => e.key === 'Escape' && shut()}
      onClick={(e) => {
        // Attendance comes from the Discord sheet: a click opens the day's card (reason, sheet check, what it can be changed to).
        e.stopPropagation(); window.clearTimeout(timer.current);
        setCard(beside(e.currentTarget)); setPinned(true);
      }}>
      {code}
    </button>
  );
  const pop = card ? (
    <div className={`att-card${pinned ? ' pinned' : ''}`} ref={box} role="dialog" aria-label={`${fmtDate(date)} details`} style={{ left: card.x }} onMouseEnter={keep} onMouseLeave={close}>
      <div className="att-card-head row between">{fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric' })} · {what}{pinned && <button className="icon-btn" aria-label="Close" onClick={shut}>×</button>}</div>
      {(rec?.time_in || rec?.time_out) && <div className="small muted">{rec.time_in ? `In ${fmtClock(rec.time_in)}` : 'No log-in'}{rec.time_out && <> · <span className={ot ? `ot-out ${ot.state}` : early ? 'early' : ''}>Out {fmtClock(rec.time_out)}</span></>}</div>}
      {trainee && rec?.status === 'Late' && <LateNotice trainee={trainee} record={rec} />}
      {trainee && !gone && <DayHours trainee={trainee} date={date} rec={rec || null} onExtend={() => { setExtend(true); shut(); }} onDone={shut} />}
      {from && <div className="small muted">From {from}</div>}
      {left && <div className="small muted">{left.why} on {fmtDate(left.from)}{left.back ? `, back in training on ${fmtDate(left.back)}` : ''}</div>}
      <div className="att-card-do">
        <button className="btn btn-sm" onClick={() => { setLookup(true); shut(); }}>Check the Sheet</button>
        {!gone && <button className={`btn btn-sm ${cantClear ? 'off' : 'btn-danger'}`} aria-disabled={!!cantClear} onClick={clear} title={cantClear || (undo ? 'Take this back: they are in training again from this day' : 'Remove this mark: the day goes back to blank')}><Eraser size={13} /> Clear</button>}
        {trainee && <StatusPicker trainee={trainee} date={date} record={rec || null} wide />}
      </div>
      <div className="att-card-label">Reason</div>
      {draft === null ? (
        <div className="row between" style={{ alignItems: 'flex-start', gap: 8 }}>
          <span>{reason || <span className="muted">No reason yet.</span>}</span>
          <button className="btn btn-sm" onClick={() => setDraft(reason || '')}>{reason ? 'Edit' : 'Add'}</button>
        </div>
      ) : (
        <>
          <textarea className="input" rows={3} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Sick, informed the trainer at 7:30 AM" />
          <div className="row mt" style={{ justifyContent: 'flex-end', gap: 6 }}>
            <button className="btn btn-sm" onClick={() => { setDraft(null); setCard(null); }}>Cancel</button>
            <button className="btn btn-sm btn-primary" onClick={saveReason}>Save</button>
          </div>
        </>
      )}
    </div>
  ) : null;
  const look = lookup && trainee ? <SheetLookup name={trainee.full_name} date={date} onClose={() => setLookup(false)} /> : null;
  const batch = extend && trainee ? s.db.cohorts.find((c) => c.id === batchOn(trainee, date)) : undefined;
  const more = batch ? <ExtensionModal c={batch} traineeId={traineeId} date={date} onClose={() => setExtend(false)} /> : null;
  // Not in the table: the rows of those who left are faded, and a click on a row opens the trainee.
  const over = (pop || look || more) && createPortal(<div onClick={(e) => e.stopPropagation()}>{pop}{look}{more}</div>, document.body);
  if (!showTimes || !(rec?.time_in || rec?.time_out)) return <>{cell}{over}</>;
  return (
    <div className="att-times">
      {cell}{over}
      <span className="att-t" title="Log in (Discord)">{shortClock(rec.time_in) || '—'}</span>
      <span className={`att-t out${ot ? ` ot-out ${ot.state}` : early ? ' early' : ''}`} title={`Log out (Discord)${ot ? `: ${fmtSpan(ot.over)} overtime, ${decisionOf(s.db, ot)}` : early ? `: ${fmtSpan(early)} before the end` : ''}`}>{shortClock(rec.time_out) || '—'}</span>
    </div>
  );
}

/** What the Discord sheet says about a trainee on a day: every matching row in any tab (read-only). */
function SheetLookup({ name, date, onClose }: { name: string; date: string; onClose: () => void }) {
  const s = useStore();
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    setRes(null); setErr('');
    http<any>('POST', '/api/discord/lookup', { name, date, all }).then((r) => { setRes(r); if (r.refreshed?.saved != null) s.refresh(); }, (e) => setErr(e.message));
  }, [name, date, all]);
  return (
    <Modal title={`${name} · ${fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} in the Discord sheet`} onClose={onClose} wide footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      <div className="modal-body">
        {!res && !err && <p className="muted">{all ? 'Reading every tab of the sheet… this can take a few minutes, because Google slows down quick reads.' : 'Reading the attendance tabs of the sheet… usually under 30 seconds.'}</p>}
        {err && <p style={{ color: 'var(--bad)' }}>{err}</p>}
        {res?.refreshed && (res.refreshed.error
          ? <p className="small" style={{ color: 'var(--warn)' }}>The time stamps could not be read again: {res.refreshed.error}</p>
          : <p className="small" style={{ color: 'var(--good)' }}>Read the sheet again and updated the Attendance Sheet.</p>)}
        {res && !res.found.length && <p>Nothing in {res.unchecked?.length ? `the ${res.tabs - res.unchecked.length} attendance tabs checked` : `any of the sheet's ${res.tabs} tabs`} names {name} on this day.</p>}
        {res?.found.map((f: any) => (
          <div key={f.tab} className="mb">
            <b>{f.tab}</b>{f.headers && <div className="small muted">{f.headers}</div>}
            {f.error ? <div className="small" style={{ color: 'var(--bad)' }}>{f.error}</div>
              : <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{f.rows.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
          </div>
        ))}
        {res?.unchecked?.length > 0 && (
          <p className="small muted">Not checked yet: {res.unchecked.join(', ')}.{' '}
            <button className="btn btn-sm" onClick={() => setAll(true)}>Check every tab</button></p>
        )}
      </div>
    </Modal>
  );
}

/** Learning Curve colors: a number by band (85+ high, 75–84 middle, below 75 low), also "4/5", or words like Fast/Average/Slow. */
export function lcTone(v: string): string {
  const of = /(\d+(?:\.\d+)?)\s*(?:\/|out of)\s*([1-9]\d*)/i.exec(v), n = of ? (Number(of[1]) / Number(of[2])) * 100 : parseFloat(v.replace(/[^\d.]/g, ''));
  if (of || (/\d/.test(v) && Number.isFinite(n))) { const pctv = of ? n : n <= 1 && /\./.test(v) ? n * 100 : n <= 5 && !/%/.test(v) ? n * 20 : n; return pctv >= 85 ? 'good' : pctv >= 75 ? 'warn' : 'bad'; }
  if (/high|fast|excellent|strong|quick|advanced|above/i.test(v)) return 'good';
  if (/average|moderate|medium|steady|fair|on track/i.test(v)) return 'warn';
  if (/low|slow|poor|weak|below|struggl/i.test(v)) return 'bad';
  return 'neutral';
}
/** The trainee's photo from their resume, small; hidden when there is none. */
export function Avatar({ id }: { id: number }) {
  const [ok, setOk] = useState(true);
  return ok ? <img className="tp-avatar" src={`/api/profiles/${id}/photo`} alt="" loading="lazy" onError={() => setOk(false)} /> : null;
}
const lcNotes = (p?: Row) => { try { return (JSON.parse(p?.sections || '{}')['Learning Curve Results'] || []).map((x: Row) => `${x.label}: ${x.value}`).join('\n'); } catch { return ''; } };

/**
 * One training's score for a trainee. The Portal's score is only shown; any other can be entered here. Without a score it
 * says how far they are: a time stamp on the training's days means they are going through it.
 */
function ScoreCell({ trainee, training, stages, stamps, done, onEnter }: { trainee: Row; training: Training; stages: Own[]; stamps?: Set<string>; done: boolean; onEnter: () => void }) {
  const { db } = useStore();
  const x = scoreOf(db, trainee.id, training.id);
  if (x?.from === 'portal') {
    const parts = [['Knowledge Checks', x.row.kc], ['Practice', x.row.practice], ['Surprise Tasks', x.row.task], ['Role-plays', x.row.roleplay]].filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k} ${five(v)}`);
    return <td className="num" title={`${training.name}, out of 5: ${parts.join(' · ')} · ${x.row.done}/${x.row.total} done`}><Five percent={x.percent} /></td>;
  }
  const at = progressOf(stages, stamps, training.id, todayStr());
  const when = at ? `${fmtDate(at.stage.start)} – ${fmtDate(at.stage.end)}` : '';
  const [show, says] = x ? [<Five percent={x.percent} />, `entered${x.row.hand_by ? ` by ${trainerName(db, x.row.hand_by)}` : ''}. Click to change it.`]
    : at?.stamped && at.day ? [<Badge t="info">Day {at.day} of {at.stage.days.length}</Badge>, `${when}, going on now. Click to enter the score.`]
    : at?.stamped && at.over && !done ? [<span className="add-score">Add Score</span>, `${when}, no score yet. Click to enter it.`]
    : [<span className="faint">—</span>, at ? (at.over ? `${when}, no time stamps` : at.day ? `${when}, no time stamp yet` : `starts ${fmtDate(at.stage.start)}`) : 'not started'];
  return <td className="num" onClick={(e) => e.stopPropagation()}><button className="score-btn" onClick={onEnter} title={`${training.name}: ${says}`}>{show}</button></td>;
}

export default function Trainees() {
  const s = useStore();
  const { db, filters } = s;
  const [view, setView] = useState<'Performance' | 'Attendance Matrix'>('Performance');
  const [scope, setScope] = useState<'All' | 'In Training'>('All');
  const [anchor, setAnchor] = useState(todayStr());
  const [adding, setAdding] = useState(false);
  const [folds, setFolds] = useFolds('tp_tracker_folds'); // each batch, and the refreshers, stay closed until someone opens them
  const today = todayStr();
  const weekStart = startOfWeek(anchor);
  const days = [...Array(10)].map((_, i) => addDays(weekStart, i - 7 + (i >= 5 ? 2 : 0))); // previous + current work week
  const inView = (c: Row) => filters.cohortId === 'all' || c.id === filters.cohortId;
  const cohorts = db.cohorts.filter((c) => inView(c) && !onlyRefreshers(db, c)).sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
  // Total Scorecard, out of 5: each training's score from its course on the Portal, or entered here, and their average.
  const trainings = TRAININGS.filter((c) => !c.extra || db.trainees.some((t) => scoreOf(db, t.id, c.id)));
  const stamps = useMemo(() => stampsOf(db), [db.attendance_records]);
  const [scoring, setScoring] = useState<{ trainee: Row; training: Training } | null>(null);
  // Learning Curve: the snapshot saved from the profile sheet (refreshed every sync and whenever a profile opens).
  const profiles = new Map(((db.trainee_profiles || []) as Row[]).map((p) => [p.trainee_id, p]));
  const [profileOf, setProfileOf] = useState<Row | null>(null);
  const [why, setWhy] = useState<number | null>(null); // the batch whose "needs attention" is open
  const cols = view === 'Performance' ? 7 + trainings.length : days.length + 3;
  // VAs back for a training, below the batches; one whose refresher is over, and who was never in a batch here, only with All.
  const back = db.trainees.filter((t) => (isRefresher(t) || (scope === 'All' && !trainedIn(db, t))) && db.cohorts.some((c) => c.id === t.cohort_id && inView(c))).sort((a, b) => a.full_name.localeCompare(b.full_name));
  // Each batch is a dropdown; with one batch chosen in the top bar there is nothing to choose from, so it is open.
  const keys = [...cohorts.map((c) => String(c.id)), ...(back.length ? ['refreshers'] : [])];
  const alone = filters.cohortId !== 'all' || keys.length < 2;
  const isOpen = (key: string) => alone || !!folds[key];
  const allOpen = keys.every(isOpen);
  const foldAll = !alone && (
    <button className="icon-btn" title={allOpen ? 'Collapse All' : 'Expand All'} aria-label={allOpen ? 'Collapse All' : 'Expand All'} onClick={() => setFolds((f) => ({ ...f, ...Object.fromEntries(keys.map((k) => [k, !allOpen])) }))}>
      {allOpen ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
    </button>
  );
  /** The band above a batch's trainees, or above the refreshers: a click opens or closes them. */
  const band = (key: string, tone: string, name: string, about: ReactNode, edit?: ReactNode) => (
    <tr key={`c${key}`} className={`group ${tone} ${alone ? '' : 'folds'}`} onClick={alone ? undefined : () => setFolds((f) => ({ ...f, [key]: !f[key] }))}>
      <td colSpan={cols}>
        <span className="row between">
          <span className="row wrap">
            {alone ? name : <button className="fold-btn" aria-expanded={isOpen(key)} title={isOpen(key) ? 'Fold these trainees' : 'Show these trainees'}><ChevronRight size={20} className="fold-chev" />{name}</button>}
            {about}
          </span>
          {edit}
        </span>
      </td>
    </tr>
  );

  /** One trainee's row: with the training days their scores come from, whether those are long over, and, outside their batch, its name. */
  const line = (t: Row, stages: Own[], done: boolean, from = '') => {
    const rate = attendanceRate(db, t.id);
    const plan = openPlans(db, t.id)[0];
    const name = (
      <td>
        <div className="strong row" style={{ gap: 8 }}>{profiles.has(t.id) && <Avatar id={t.id} />}{t.full_name}</div>
        {from && <span className="small muted">{from} </span>}
        {t.external_portal_id && (
          <a className="badge outline" href={MONITORING} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Open Trainee Monitoring on LSH Nexus">
            {t.external_portal_id} <ExternalLink size={10} />
          </a>
        )}
      </td>
    );
    const rateCell = <td className="num" style={rate !== null && rate < 90 ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>{pct(rate)}</td>;
    const edit = <td><button className="icon-btn" title="Edit trainee" onClick={(e) => { e.stopPropagation(); s.openForm('trainee', t); }}><Pencil size={13} /></button></td>;
    return view === 'Performance' ? (
      <tr key={t.id} className="click" onClick={() => s.openTrainee(t.id)}>
        {name}
        <td onClick={(e) => { if (t.deployment_status === 'In Training') { e.stopPropagation(); setProfileOf(t); } }} title={t.deployment_status === 'In Training' ? lcNotes(profiles.get(t.id)) || 'Open the Trainee Profile' : 'Only trainees in training have a profile'}>
          {t.deployment_status === 'In Training' && profiles.get(t.id)?.learning_curve ? <span className={`lc-pill ${lcTone(String(profiles.get(t.id)!.learning_curve))}`}>{profiles.get(t.id)!.learning_curve}</span> : <span className="faint">—</span>}
        </td>
        {trainings.map((x) => <ScoreCell key={x.id} trainee={t} training={x} stages={stages} stamps={stamps.get(t.id)} done={done} onEnter={() => setScoring({ trainee: t, training: x })} />)}
        <td className="num strong">{(() => { const v = totalOf(db, t.id); return v === null ? <span className="faint">—</span> : <Five percent={v} />; })()}</td>
        <td style={{ minWidth: 150 }}>
          {plan ? (
            <div onClick={(e) => { e.stopPropagation(); s.openPlan(plan.id); }} title={plan.title}>
              <Badge>{plan.status}</Badge> <Progress value={planProgress(db, plan.id)} />
            </div>
          ) : <span className="faint">—</span>}
        </td>
        <td><Badge>{t.deployment_status}</Badge></td>
        <td><Badge>{t.overall_status}</Badge></td>
        {edit}
      </tr>
    ) : (
      <tr key={t.id} className="click" onClick={() => s.openTrainee(t.id)}>
        {name}
        {days.map((d) => <td key={d} style={{ textAlign: 'center', padding: '6px 4px' }}><AttCell traineeId={t.id} date={d} /></td>)}
        {rateCell}
        {edit}
      </tr>
    );
  };

  return (
    <>
      {profileOf && <TraineeProfile trainee={profileOf} onClose={() => setProfileOf(null)} />}
      {adding && <AddTrainees onClose={() => setAdding(false)} />}
      {why !== null && <AttentionWindow cohortId={why} onClose={() => setWhy(null)} />}
      {scoring && <ScoreModal {...scoring} onClose={() => setScoring(null)} />}
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Trainee Tracker</h1>
        </div>
        <div className="row wrap">
          <Seg options={['All', 'In Training'] as const} value={scope} onChange={setScope} />
          <Seg options={['Performance', 'Attendance Matrix'] as const} value={view} onChange={setView} />
          <button className="btn" onClick={() => s.readSheet()} disabled={s.syncing} title="Reads the Discord sheet now; it is read every 15 minutes by itself"><DownloadCloud size={14} /> Import Check-ins</button>
          <button className="btn btn-primary" onClick={() => setAdding(true)}><UserPlus size={14} /> Add Trainees</button>
          <button className="btn" onClick={() => s.openForm('cohort')}><Plus size={14} /> New Batch</button>
          <button className="btn btn-primary" onClick={() => s.openForm('trainee')}><Plus size={14} /> New Trainee</button>
        </div>
      </div>

      <CheckBar of={['Tracker Crawler']} />
      {view === 'Attendance Matrix' && (
        <div className="row mb">
          <button className="btn btn-sm" onClick={() => setAnchor(addDays(anchor, -7))} aria-label="Previous week"><ChevronLeft size={14} /></button>
          <button className="btn btn-sm" onClick={() => setAnchor(today)}>Today</button>
          <button className="btn btn-sm" onClick={() => setAnchor(addDays(anchor, 7))} aria-label="Next week"><ChevronRight size={14} /></button>
          <span className="muted small">{fmtFull(days[0])} – {fmtFull(days[days.length - 1])}</span>
        </div>
      )}

      <div className="card flush">
        <div className="table-wrap bands">
          <table className={`table ${view === 'Performance' ? 'tracker' : ''}`}>
            <thead>
              {view === 'Performance' ? (
                <tr>
                  <th><span className="row between">Trainee{foldAll}</span></th><th title="Learning Curve Results from the Trainee Profile sheet: click for the full profile">Learning Curve</th>{trainings.map((c) => <th key={c.id} className="num" title={c.id === LITIGATION ? 'Litigation, out of 5: entered by a trainer, as it is not on the Portal yet' : `${c.name}, out of 5: average of Knowledge Checks, Practice, Surprise Tasks and Role-plays (Training Portal)`}>{c.short}</th>)}<th className="num" title="Total scorecard, out of 5: average of every training's score">Total</th><th>Action Plan</th><th>Deployment</th><th>Status</th><th />
                </tr>
              ) : (
                <tr>
                  <th><span className="row between">Trainee{foldAll}</span></th>
                  {days.map((d) => <th key={d} style={{ textAlign: 'center', color: d === today ? 'var(--gold-500)' : undefined }}>{fmtDate(d, { weekday: 'narrow' })}<br />{fmtDate(d, { month: 'numeric', day: 'numeric' })}</th>)}
                  <th className="num">Rate</th><th />
                </tr>
              )}
            </thead>
            <tbody>
              {cohorts.length === 0 && <tr><td colSpan={cols}><Empty action={<button className="btn" onClick={() => s.openForm('cohort')}>New Batch</button>}>No cohorts yet.</Empty></td></tr>}
              {cohorts.map((c) => {
                const list = db.trainees.filter((t) => t.cohort_id === c.id && (scope === 'All' ? !isRefresher(t) && trainedIn(db, t) : t.deployment_status === 'In Training'));
                const stages = scheduleOf(c), open = isOpen(String(c.id));
                return [
                  band(String(c.id), batchTone(db, c), c.name, <>
                    <Badge>{c.status}</Badge>
                    {c.external_portal_id && c.external_portal_id !== c.name && <Badge outline title="Portal cohort ID">{c.external_portal_id}</Badge>}
                    <span className="small">Lead: {trainerName(db, c.lead_trainer_id)} · {list.length} trainee{list.length === 1 ? '' : 's'}</span>
                    {!open && stageLabel(c) && <span className="batch-now">{stageLabel(c)}</span>}
                    <AttentionLabel cohortId={c.id} onOpen={() => setWhy(c.id)} />
                  </>, <button className="icon-btn" title="Edit cohort" onClick={(e) => { e.stopPropagation(); s.openForm('cohort', c); }}><Pencil size={13} /></button>),
                  open && !list.length && <tr key={`e${c.id}`}><td colSpan={cols} className="faint">No trainees in this view.</td></tr>,
                  ...(open ? list.map((t) => line(t, stages, c.status === 'Completed')) : []),
                ];
              })}
              {back.length > 0 && band('refreshers', '', 'Refreshers', <span className="small">{back.length} VA{back.length === 1 ? '' : 's'} back for a training</span>)}
              {isOpen('refreshers') && back.map((t) => line(t, ownTrainings(t), !isRefresher(t), cohortName(db, t.cohort_id)))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
