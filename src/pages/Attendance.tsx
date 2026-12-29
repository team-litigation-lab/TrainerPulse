import { useState } from 'react';
import { FileBarChart, CalendarCog, CalendarOff, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Clock, Download, DownloadCloud, Plus, Trash2, UserPlus } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Empty, Kpi, Modal, Seg } from '../components/ui';
import { attendanceRate, cohortName, consecutiveAbsences, trainerName, type Row } from '../lib/metrics';
import { cellRange, downloadXlsx, type Dropdown, type Note } from '../lib/xlsx';
import { fmtDate, fmtFull, pct, thisYear, todayStr, toMinutes } from '../lib/util';
import { fmtClock } from '../lib/attendance';
import { leavingMark, statusName } from '../lib/dayMarks';
import { awayOn, inStay, leftOn, TO_NEXT } from '../lib/moves';
import { useFolds } from '../lib/useFolds';
import { decisionOf, earlyBy, extensionOf, fmtSpan, markOf, overtimeOf } from '../lib/overtime';
import { isRefresher, onlyRefreshers, onRefresher, ownTrainings, standingOn, teamOf } from '../lib/refreshers';
import {
  dayText, offDaysBetween, shiftOn, offRulesOf, overridesOf, ROUTE, scheduleOf, stageOn, standardDays, standardHours,
  TRAINEE_STATUSES, traineeStatus, usHolidays, type Stage, type StageKey, type TraineeStatus,
} from '../lib/program';
import { AttCell } from './Trainees';
import { ExpectedHours, ExtensionModal, isLead, OvertimePanel } from '../components/Overtime';
import { BatchReport } from '../components/BatchReport';
import { useStatus } from '../components/DayStatus';
import { DayLegend, SHEET_DAY_LIST, SHEET_STATUS_LIST, STATUS_CLASS, StatusMenu } from '../components/StatusColors';
import { AddTrainees } from '../components/AddTrainees';
import { Refreshers } from '../components/Refreshers';
import { AutoSyncBar, NeedsStatusPanel, TodayWatch } from './AttendanceDiscord';

const STATUSES = ['Present', 'Late', 'Absent', 'Excused'] as const;
const HEADS = { Present: 'P', Late: 'L', Absent: 'A', Excused: 'OOO' };

export default function Attendance() {
  const s = useStore();
  const { db, filters } = s;
  const today = todayStr();
  const [scope, setScope] = useState<'Active Batches' | 'All Batches'>('Active Batches');
  const [editing, setEditing] = useState<Row | null>(null);
  const [offDays, setOffDaysOpen] = useState(false);
  const [hours, setHours] = useState(false);
  const [adding, setAdding] = useState<number | 'any' | 'refresher' | null>(null);
  const [folds, setFolds] = useFolds('tp_att_folds'); // batches and training blocks

  const cohorts = db.cohorts
    .filter((c) => filters.cohortId === 'all' || c.id === filters.cohortId)
    .filter((c) => (scope === 'All Batches' || c.status !== 'Completed') && !onlyRefreshers(db, c))
    .sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
  // VAs back for a training: a section of their own, those whose refresher is over only with All Batches.
  const back = db.trainees.filter((t) => (isRefresher(t) || (scope === 'All Batches' && ownTrainings(t).length > 0)) && (filters.cohortId === 'all' || t.cohort_id === filters.cohortId))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const active = db.trainees.filter((t) => t.deployment_status === 'In Training' && !awayOn(t, today) && cohorts.some((c) => c.id === t.cohort_id));
  const todays = db.attendance_records.filter((a) => a.date === today && active.some((t) => t.id === a.trainee_id));
  const count = (st: string) => todays.filter((a) => a.status === st).length;
  const failed = todays.filter((a) => a.status === 'Excused' && markOf(db, a).cls === 'IS').length; // no log-in for an outage or a device

  const batchOpen = (c: Row) => folds[`b${c.id}`] ?? c.status === 'Active';
  const setAll = (open: boolean) => setFolds((f) => ({ ...f, refreshers: open, ...Object.fromEntries(cohorts.map((c) => [`b${c.id}`, open])) }));

  /** The attendance sheet as .xlsx: one column per training day with its mark, the times and the reason in a note (a comment in Google Sheets). */
  const exportSheet = () => {
    const fixed = ['Batch', 'Trainee', 'Status', 'Left / Endorsed At'];
    const marked = new Set<string>(); // the days that anyone has a mark on
    const lines: { row: Record<string, string>; why: Record<string, string> }[] = [];
    const reasonOf = new Map((db.attendance_reasons || []).map((r: Row) => [`${r.trainee_id}|${r.date}`, String(r.reason)]));
    const groups = [
      ...cohorts.map((c) => ({ c, stages: scheduleOf(c), people: teamOf(db, c) })),
      ...back.map((t) => ({ c: db.cohorts.find((c) => c.id === t.cohort_id)!, stages: ownTrainings(t).sort((a, b) => a.start.localeCompare(b.start)), people: [t] })),
    ];
    const dayName = (st: { name: string; days: string[] }, d: string, i: number) => `${st.name}${st.days.length > 1 ? ` D${i + 1}` : ''} (${d.slice(5).replace('-', '/')})`;
    for (const { c, stages, people } of groups) {
      for (const t of people) {
        const row: Record<string, string> = { Batch: c.name, Trainee: t.full_name, Status: traineeStatus(t), 'Left / Endorsed At': t.exit_stage || '' };
        const why: Record<string, string> = {};
        stages.forEach((st) => st.days.forEach((d, i) => {
          const k = dayName(st, d, i);
          if (!inStay(t, d)) return; // in another batch by then
          const r = db.attendance_records.find((a) => a.trainee_id === t.id && a.date === d), mark = r ? markOf(db, r) : leavingMark(t, d);
          if (!mark) return;
          marked.add(k);
          // the cell holds only the day's status (a color-coded dropdown); the times and the reason go in its note
          row[k] = mark.value;
          const times = [r?.time_in ? `In ${fmtClock(r.time_in)}` : '', r?.time_out ? `Out ${fmtClock(r.time_out)}` : ''].filter(Boolean).join(' · ');
          const ot = overtimeOf(db, r), early = earlyBy(db, r);
          const w = reasonOf.get(`${t.id}|${d}`);
          const note = [times, ot ? `Overtime ${fmtSpan(ot.over)}, ${decisionOf(db, ot)}` : early ? `Left ${fmtSpan(early)} early` : '', w ? `Reason: ${w}` : ''].filter(Boolean).join('\n');
          if (note) why[k] = note;
        }));
        lines.push({ row, why });
      }
    }
    if (!lines.length) return s.toast('Nothing to export', 'error');
    const cols = [...new Set(groups.flatMap(({ stages }) => stages.flatMap((st) => st.days.map((d, i) => dayName(st, d, i)))))].filter((k) => marked.has(k));
    const order = [...fixed, ...cols];
    const notes: Note[] = [];
    const grid = [order, ...lines.map(({ row, why }, i) => order.map((k, j) => { if (why[k]) notes.push({ row: i + 1, col: j, text: why[k] }); return row[k] || ''; }))];
    const last = grid.length - 1;
    const dropdowns: Dropdown[] = [{ range: cellRange(1, 2, last, 2), list: SHEET_STATUS_LIST }];
    if (cols.length) dropdowns.push({ range: cellRange(1, fixed.length, last, order.length - 1), list: SHEET_DAY_LIST });
    downloadXlsx(`attendance-sheet-${today}.xlsx`, 'Attendance', grid, notes, dropdowns);
    s.toast('Attendance sheet exported, with color-coded dropdowns — open it in Google Sheets');
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Attendance Sheet</h1>
        </div>
        <div className="row wrap">
          <button className="btn" onClick={() => s.readSheet()} disabled={s.syncing} title="Reads the Discord sheet now; it is read every 15 minutes by itself"><DownloadCloud size={14} /> Import Check-ins</button>
          <button className="btn" onClick={() => setHours(true)}><Clock size={14} /> Expected Hours</button>
          <button className="btn" onClick={() => setOffDaysOpen(true)}><CalendarOff size={14} /> Holidays & Off Days</button>
          <button className="btn" onClick={exportSheet} title="Downloads an .xlsx file: open it in Google Sheets (File → Import) — each reason shows as a note on its cell"><Download size={14} /> Export to Sheets</button>
          <button className="btn btn-primary" onClick={() => setAdding('any')}><UserPlus size={14} /> Add Trainees</button>
        </div>
      </div>

      <AutoSyncBar />
      <TodayWatch isTrainingDay={(c, d) => !!stageOn(c, d)} shiftOf={shiftOn} />
      <div id="needs-status"><NeedsStatusPanel /></div>
      <OvertimePanel />

      <div className="kpi-strip mb">
        <Kpi label="Present today" value={count('Present')} toneCls="good" hint={`of ${active.length} in training`} />
        <Kpi label="Late today" value={count('Late')} toneCls="warn" />
        <Kpi label="Absent today" value={count('Absent')} toneCls="bad" />
        <Kpi label="OOO today" value={count('Excused')} toneCls="info" hint={failed ? `${failed} for an outage or a device` : undefined} />
        <Kpi label="Not yet marked" value={Math.max(0, active.length - todays.length)} />
      </div>

      <div className="row wrap mb">
        <Seg options={['Active Batches', 'All Batches'] as const} value={scope} onChange={setScope} />
        <button className="btn btn-sm" onClick={() => setAll(true)}><ChevronsUpDown size={14} /> Expand All</button>
        <button className="btn btn-sm" onClick={() => setAll(false)}><ChevronsDownUp size={14} /> Collapse All</button>
        <span className="grow" />
        <DayLegend />
      </div>

      {!cohorts.length && <div className="card"><Empty>No batches yet. Add one from Trainees → Batches.</Empty></div>}
      {cohorts.map((c) => (
        <BatchBlock key={c.id} c={c} open={batchOpen(c)} folds={folds}
          toggle={() => setFolds((f) => ({ ...f, [`b${c.id}`]: !batchOpen(c) }))}
          setFold={(k, v) => setFolds((f) => ({ ...f, [k]: v }))}
          onSchedule={() => setEditing(c)} onAdd={() => setAdding(c.id)} />
      ))}
      {back.length > 0 && <Refreshers people={back} open={folds.refreshers ?? true} toggle={() => setFolds((f) => ({ ...f, refreshers: !(f.refreshers ?? true) }))} onAdd={() => setAdding('refresher')} />}

      {editing && <ScheduleEditor c={editing} onClose={() => setEditing(null)} />}
      {adding !== null && <AddTrainees cohortId={typeof adding === 'number' ? adding : undefined} refresher={adding === 'refresher'} onClose={() => setAdding(null)} />}
      {offDays && <OffDaysEditor onClose={() => setOffDaysOpen(false)} />}
      {hours && <ExpectedHours onClose={() => setHours(false)} />}
    </>
  );
}

function BatchBlock({ c, open, folds, toggle, setFold, onSchedule, onAdd }: { c: Row; open: boolean; folds: Record<string, boolean>; toggle: () => void; setFold: (k: string, v: boolean) => void; onSchedule: () => void; onAdd: () => void }) {
  const s = useStore();
  const { db } = s;
  const setStatus = useStatus();
  const today = todayStr();
  const stages = scheduleOf(c).filter((st) => st.days.length);
  const now = stageOn(c, today);
  const all = teamOf(db, c); // with those who have moved on to another batch, as they left this one
  const rank = (t: Row) => (traineeStatus(t) === 'In Training' ? 0 : 1);
  const list = [...all].sort((a, b) => rank(a) - rank(b) || a.full_name.localeCompare(b.full_name));
  const inTraining = all.filter((t) => t.deployment_status === 'In Training');
  const endorsed = all.filter((t) => traineeStatus(t).startsWith('Endorsed')).length;
  const back = all.filter(isRefresher).length;
  const next = all.filter((t) => traineeStatus(t) === TO_NEXT).length;
  const left = all.length - inTraining.length - endorsed - back - next;
  /** Not part of someone's time in this batch: they were in another one, or are on a refresher of their own. */
  const other = (t: Row, d: string) => onRefresher(t, d) || !inStay(t, d);
  const rec = (t: Row, d: string) => (other(t, d) ? undefined : db.attendance_records.find((a) => a.trainee_id === t.id && a.date === d));
  const cell = (t: Row, d: string) => ((t.past ? leftOn(t, d) || other(t, d) : other(t, d) && !standingOn(t, d).away) ? <span className="faint">–</span> : <AttCell traineeId={t.id} date={d} times />);
  const scheduled = stages.flatMap((st) => st.days);
  const [report, setReport] = useState(false);
  const [extend, setExtend] = useState(false);
  // Extensions of today's hours the Lead approved.
  const longer = now ? inTraining.map((t) => ({ t, until: extensionOf(db, t.id, today)?.approved_until as string | undefined })).filter((x) => x.until && toMinutes(x.until) > toMinutes(now.stage.to)) : [];
  const sameFor = longer.length === inTraining.length && new Set(longer.map((x) => x.until)).size === 1;

  // default: open the training running today (or the latest one that has started)
  const current = now?.stage.key ?? [...stages].reverse().find((st) => st.start <= today)?.key ?? stages[0]?.key;
  const stageOpen = (st: Stage) => st.days.length === 1 || (folds[`s${c.id}:${st.key}`] ?? st.key === current); // one day is one column, open or not

  return (
    <div className={`card flush batch ${open ? 'open' : ''}`}>
      {report && <BatchReport c={c} onClose={() => setReport(false)} />}
      {extend && <ExtensionModal c={c} onClose={() => setExtend(false)} />}
      <div className="batch-head" onClick={toggle} role="button" aria-expanded={open}>
        {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
        <b className="batch-name">{c.name}</b>
        <Badge>{c.status}</Badge>
        {now && <span className="batch-now">{now.stage.name} · {dayText(now.day, now.stage.days.length)}{now.stage.from ? ` · ${fmtClock(now.stage.from)} – ${fmtClock(now.stage.to)}` : ''}</span>}
        {longer.length > 0 && <span className="batch-now more" title={longer.map((x) => `${x.t.full_name}: until ${fmtClock(x.until)}`).join('\n')}>Extended today {sameFor ? `until ${fmtClock(longer[0].until)}` : `for ${longer.length} trainee${longer.length === 1 ? '' : 's'}`}</span>}
        <span className="small muted">Lead: {trainerName(db, c.lead_trainer_id)} · {inTraining.length} in training{endorsed ? ` · ${endorsed} endorsed` : ''}{back ? ` · ${back} on a refresher` : ''}{next ? ` · ${next} transferred` : ''}{left ? ` · ${left} left` : ''}</span>
        <span className="grow" />
        <span className="row" onClick={(e) => e.stopPropagation()}>
          <button className="btn btn-sm" onClick={onAdd}><UserPlus size={13} /> Add Names</button>
          {isLead(db) && inTraining.length > 0 && <button className="btn btn-sm" onClick={() => setExtend(true)}><Clock size={13} /> Approve Extension</button>}
          <button className="btn btn-sm" onClick={() => setReport(true)}><FileBarChart size={13} /> Attendance Report</button>
          <button className="btn btn-sm" onClick={onSchedule}><CalendarCog size={13} /> Training Days</button>
        </span>
      </div>

      {open && (
        !stages.length ? (
          <div className="pad"><Empty>Set this batch's start date to lay out its training days. <button className="btn btn-sm" onClick={onSchedule}>Set Training Days</button></Empty></div>
        ) : (
          <div className="table-wrap">
            <table className="table att-grid">
              <thead>
                <tr>
                  <th rowSpan={2} className="sticky-col">Trainee</th>
                  <th rowSpan={2}>Status</th>
                  {stages.map((st) => {
                    const o = stageOpen(st);
                    const off = offDaysBetween(st.start, st.end);
                    return (
                      <th key={st.key} colSpan={o ? st.days.length : 1} className={`stage-head ${o ? 'open' : ''} ${now?.stage.key === st.key ? 'is-now' : ''}`}>
                        {st.days.length === 1 ? <span title={fmtFull(st.start)}>{st.name}</span> : <button onClick={() => setFold(`s${c.id}:${st.key}`, !o)} title={`${fmtFull(st.start)} – ${fmtFull(st.end)}${off.length ? `\nSkips: ${off.map(([d, n]) => `${fmtDate(d)} ${n}`).join(', ')}` : ''}`}>
                          {o ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {st.name} <span className="stage-n">{st.days.length}d</span>
                        </button>}
                      </th>
                    );
                  })}
                  {STATUSES.map((x) => <th key={x} rowSpan={2} className="num" title={x === 'Excused' ? 'Out of office, or no log-in because of an outage or a device' : statusName(x)}>{HEADS[x]}</th>)}<th rowSpan={2} className="num">Rate</th>
                </tr>
                <tr>
                  {stages.map((st) => (stageOpen(st)
                    ? st.days.map((d, i) => <th key={d} className={`day-head ${d === today ? 'is-today' : ''}`} title={fmtFull(d)}>D{i + 1}<small>{fmtDate(d, { month: 'numeric', day: 'numeric' })}</small></th>)
                    : <th key={st.key} className="day-head folded">{fmtDate(st.start, { month: 'numeric', day: 'numeric' })}–{fmtDate(st.end, { month: 'numeric', day: 'numeric' })}</th>))}
                </tr>
              </thead>
              <tbody>
                {!list.length && <tr><td colSpan={scheduled.length + 8} className="faint">No trainees in this batch yet. <button className="btn btn-sm" onClick={onAdd}><UserPlus size={13} /> Add Names</button></td></tr>}
                {list.map((t) => {
                  const st = traineeStatus(t);
                  const out = st !== 'In Training';
                  const rate = attendanceRate(db, t.id, (a) => inStay(t, a.date));
                  const streak = consecutiveAbsences(db, t.id);
                  const n = (x: string) => scheduled.filter((d) => rec(t, d)?.status === x).length;
                  return (
                    <tr key={`${t.id}|${t.past || ''}`} className={out ? 'exited' : ''}>
                      <td className="nowrap sticky-col"><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><b>{t.full_name}</b></a> {streak >= 2 && !out && <Badge t="bad">{streak} absences in a row</Badge>}</td>
                      <td className="nowrap">
                        {t.past ? <span className={`st-pill ${STATUS_CLASS[st] || ''}`}>{st}</span>
                          : <StatusMenu value={st} options={TRAINEE_STATUSES} onChange={(v) => setStatus(t, v as TraineeStatus)}
                            title={out && t.exit_stage ? `${st} at ${t.exit_stage}${t.exit_date ? ` on ${fmtFull(t.exit_date)}` : ''}` : 'Update when a trainee is endorsed or leaves'} />}
                        {out && t.exit_stage && <div className="tiny muted">at {t.exit_stage}</div>}
                        {t.past && <div className="tiny muted">now in {cohortName(db, db.trainees.find((x) => x.id === t.id)?.cohort_id)}</div>}
                      </td>
                      {stages.map((sg) => {
                        if (!stageOpen(sg)) {
                          const marked = sg.days.filter((d) => rec(t, d));
                          const came = marked.filter((d) => ['Present', 'Late'].includes(rec(t, d)!.status)).length;
                          return <td key={sg.key} className="day-cell folded" title={`${sg.name}: attended ${came} of ${marked.length} marked days (${sg.days.length} scheduled)`}>{marked.length ? `${came}/${marked.length}` : '—'}</td>;
                        }
                        return sg.days.map((d) => (
                          <td key={d} className={`day-cell ${d === today ? 'is-today' : ''}`}>
                            {cell(t, d)}
                          </td>
                        ));
                      })}
                      {STATUSES.map((x) => <td key={x} className="num">{n(x)}</td>)}
                      <td className="num strong" style={rate !== null && rate < 90 ? { color: 'var(--bad)' } : undefined} title="Overall attendance rate (OOO days excluded)">{pct(rate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

/** Per-batch training calendar: start date plus each training's start and length. */
export function ScheduleEditor({ c, onClose }: { c: Row; onClose: () => void }) {
  const s = useStore();
  const [start, setStart] = useState<string>(c.start_date || todayStr());
  const [ov, setOv] = useState(overridesOf(c));
  const preview = scheduleOf({ ...c, start_date: start, schedule: JSON.stringify(ov) });
  const set = (k: string, patch: { start?: string; days?: number; from?: string; to?: string }) => setOv((o: any) => {
    const next = { ...(o[k] || {}), ...patch };
    Object.keys(next).forEach((x) => (next[x] === '' || next[x] === undefined) && delete next[x]);
    return { ...o, [k]: next };
  });
  const hoursOf = (k: StageKey) => ({ ...standardHours(k), ...ov[k] });
  const route = ROUTE.filter((r) => standardDays(r.key, start) || preview.find((p) => p.key === r.key)?.days.length); // Orientation only for a batch that has it
  const wrong = route.find((r) => { const h = hoursOf(r.key); return !(toMinutes(h.to) > toMinutes(h.from)); })?.name;
  const save = async () => {
    const clean = Object.fromEntries(Object.entries(ov).filter(([, v]) => v && Object.keys(v).length));
    await s.update('cohorts', c.id, { start_date: start, schedule: Object.keys(clean).length ? JSON.stringify(clean) : null }, { toast: 'Training days saved' });
    onClose();
  };
  return (
    <Modal title={`Training Days · ${c.name}`} onClose={onClose} wide footer={<>
      <button className="btn" onClick={() => setOv({})}>Reset to Standard</button>
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={!!wrong}>Save Training Days</button>
    </>}>
      <div className="modal-body">
      <p className="small muted" style={{ marginBottom: 12 }}>{route[0].key === 'orientation' && 'The first day is Orientation, and Foundational counts from the next training day. '}Each training starts the working day after the one before it, or on the day most of the batch starts its course on the Portal. A start date set here stays, and ends the training before it. The expected hours decide who is late and what is overtime. Changes here are for this batch only; for every batch, use Expected Hours.</p>
      <label className="field mb" style={{ maxWidth: 220 }}><span>Batch Start Date</span><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <div className="table-wrap">
      <table className="table ot-hours plan-days">
        <thead><tr><th>Training</th><th>Starts</th><th>Days</th><th>Expected Hours</th><th>Runs</th></tr></thead>
        <tbody>
          {route.map((r) => {
            const p = preview.find((x) => x.key === r.key), days = standardDays(r.key, start);
            const o = (ov as any)[r.key] || {};
            const std = standardHours(r.key);
            return (
              <tr key={r.key}>
                <td><b>{r.name}</b></td>
                <td><input type="date" className="input sm" value={o.start || ''} aria-label={`${r.name} first day`} onChange={(e) => set(r.key, { start: e.target.value || undefined })} />{!o.start && <div className="tiny muted">{p?.by === 'portal' ? 'from the Portal' : 'auto'}</div>}</td>
                <td><input type="number" className="input sm" min={0} max={60} value={o.days ?? days} aria-label={`${r.name} days`} onChange={(e) => set(r.key, { days: e.target.value === '' || Number(e.target.value) === days ? undefined : Number(e.target.value) })} /></td>
                <td className="nowrap">
                  <input type="time" className="input sm" value={o.from ?? std.from} onChange={(e) => set(r.key, { from: e.target.value === std.from ? undefined : e.target.value })} aria-label={`${r.name} start`} />
                  {' – '}
                  <input type="time" className="input sm" value={o.to ?? std.to} onChange={(e) => set(r.key, { to: e.target.value === std.to ? undefined : e.target.value })} aria-label={`${r.name} end`} />
                </td>
                <td className="small nowrap">{p?.days.length ? <>{fmtDate(p.start)}{p.end !== p.start && <> – {fmtDate(p.end)}</>}{p.days.length !== Number(o.days ?? days) && <div className="tiny muted">{p.days.length} day{p.days.length === 1 ? '' : 's'}</div>}</> : <span className="faint">Skipped</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {wrong && <p className="small" style={{ color: 'var(--bad)' }}>{wrong}: the end must be after the start.</p>}
      </div>
    </Modal>
  );
}

/** Department-wide: US holidays (switch any to a working day) plus moved or extra off days. */
function OffDaysEditor({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const rules = offRulesOf(s.db);
  const [work, setWork] = useState<string[]>(rules.work);
  const [add, setAdd] = useState(rules.add);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const y = thisYear();
  const [year, setYear] = useState(y);
  const save = async () => {
    await s.saveSettings({ off_days: JSON.stringify({ work, add: [...add].sort((a, b) => a.date.localeCompare(b.date)) }) }, 'Holidays & off days saved');
    onClose();
  };
  return (
    <Modal title="Holidays & Off Days" onClose={onClose} wide footer={<>
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save}>Save Off Days</button>
    </>}>
      <div className="modal-body grid-2">
        <div>
          <div className="row between mb">
            <h3>US Holidays</h3>
            <select className="input sm" value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>{[y - 1, y, y + 1].map((x) => <option key={x}>{x}</option>)}</select>
          </div>
          <table className="table off-days">
            <tbody>
              {usHolidays(year).map((h) => {
                const working = work.includes(h.date);
                return (
                  <tr key={h.date} className={working ? 'exited' : ''}>
                    <td className="nowrap">{fmtDate(h.date, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                    <td>{h.name}</td>
                    <td><Seg options={['Off', 'Working'] as const} value={working ? 'Working' : 'Off'} onChange={(v) => setWork((w) => (v === 'Working' ? [...w, h.date] : w.filter((d) => d !== h.date)))} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="mb">Moved & Extra Off Days</h3>
          <p className="small muted">Moving a holiday? Set it to Working, then add the new off day here.</p>
          <div className="row wrap mb">
            <input type="date" className="input sm" value={date} aria-label="New off day" onChange={(e) => setDate(e.target.value)} />
            <input className="input sm" placeholder="Reason, e.g. Moved Thanksgiving" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn btn-primary btn-sm" disabled={!date} onClick={() => { setAdd((a) => [...a.filter((x) => x.date !== date), { date, name: name || 'Off Day' }]); setDate(''); setName(''); }}><Plus size={13} /> Add Off Day</button>
          </div>
          <table className="table off-days">
            <tbody>
              {!add.length && <tr><td className="faint">No extra off days.</td></tr>}
              {[...add].sort((a, b) => a.date.localeCompare(b.date)).map((a) => (
                <tr key={a.date}>
                  <td className="nowrap">{fmtDate(a.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</td>
                  <td>{a.name}</td>
                  <td className="num"><button className="icon-btn" aria-label="Remove" onClick={() => setAdd((x) => x.filter((y2) => y2.date !== a.date))}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
