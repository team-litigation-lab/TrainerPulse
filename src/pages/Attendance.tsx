import { useEffect, useState } from 'react';
import { CalendarCog, CalendarOff, CheckCheck, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Download, DownloadCloud, Plus, Trash2, UserPlus } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Empty, Kpi, Modal, Seg } from '../components/ui';
import { attendanceRate, consecutiveAbsences, trainerName, type Row } from '../lib/metrics';
import { downloadXlsx, type Note } from '../lib/xlsx';
import { fmtDate, fmtFull, pct, todayStr } from '../lib/util';
import { fmtClock } from '../lib/attendance';
import {
  offDaysBetween, offDaysOf, shiftOn, offRulesOf, overridesOf, ROUTE, scheduleOf, setOffDays, stageLabel, stageOn, statusPatch, statusTone,
  TRAINEE_STATUSES, traineeStatus, usHolidays, type Stage, type TraineeStatus,
} from '../lib/program';
import { AttCell } from './Trainees';
import { AddTrainees } from '../components/AddTrainees';
import { AutoSyncBar, DiscordImport, NeedsStatusPanel, TodayWatch } from './AttendanceDiscord';

const STATUSES = ['Present', 'Late', 'Absent', 'Excused'] as const;

/** Open/closed state of batches and training blocks, remembered on this device. */
function useFolds() {
  const [folds, setFolds] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('tp_att_folds') || '{}'); } catch { return {}; } });
  useEffect(() => localStorage.setItem('tp_att_folds', JSON.stringify(folds)), [folds]);
  return [folds, setFolds] as const;
}

export default function Attendance() {
  const s = useStore();
  const { db, filters } = s;
  const today = todayStr();
  setOffDays(offDaysOf(db));
  const [scope, setScope] = useState<'Active Batches' | 'All Batches'>('Active Batches');
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [offDays, setOffDaysOpen] = useState(false);
  const [adding, setAdding] = useState<number | 'any' | null>(null);
  const [folds, setFolds] = useFolds();

  const cohorts = db.cohorts
    .filter((c) => filters.cohortId === 'all' || c.id === filters.cohortId)
    .filter((c) => scope === 'All Batches' || c.status !== 'Completed')
    .sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
  const active = db.trainees.filter((t) => t.deployment_status === 'In Training' && cohorts.some((c) => c.id === t.cohort_id));
  const todays = db.attendance_records.filter((a) => a.date === today && active.some((t) => t.id === a.trainee_id));
  const count = (st: string) => todays.filter((a) => a.status === st).length;

  const batchOpen = (c: Row) => folds[`b${c.id}`] ?? c.status === 'Active';
  const setAll = (open: boolean) => setFolds((f) => ({ ...f, ...Object.fromEntries(cohorts.map((c) => [`b${c.id}`, open])) }));

  /** The attendance sheet as .xlsx: one column per training day, log-in/out times in the cell, the sheet's reason as a note (a comment in Google Sheets). */
  const exportSheet = () => {
    const fixed = ['Batch', 'Trainee', 'Status', 'Left / Endorsed At'];
    const cols: string[] = [];
    const lines: { row: Record<string, string>; why: Record<string, string> }[] = [];
    const reasonOf = new Map((db.attendance_reasons || []).map((r: Row) => [`${r.trainee_id}|${r.date}`, String(r.reason)]));
    for (const c of cohorts) {
      const stages = scheduleOf(c);
      for (const t of db.trainees.filter((x) => x.cohort_id === c.id)) {
        const row: Record<string, string> = { Batch: c.name, Trainee: t.full_name, Status: traineeStatus(t), 'Left / Endorsed At': t.exit_stage || '' };
        const why: Record<string, string> = {};
        stages.forEach((st) => st.days.forEach((d, i) => {
          const k = `${st.name} D${i + 1} (${d.slice(5).replace('-', '/')})`;
          const r = db.attendance_records.find((a) => a.trainee_id === t.id && a.date === d);
          if (!r) return;
          if (!cols.includes(k)) cols.push(k);
          row[k] = `${r.org_status && r.org_status !== r.status ? r.org_status : r.status}${r.time_in ? ` ${fmtClock(r.time_in)}` : ''}${r.time_out ? ` – ${fmtClock(r.time_out)}` : ''}`;
          const w = reasonOf.get(`${t.id}|${d}`);
          if (w) why[k] = w;
        }));
        lines.push({ row, why });
      }
    }
    if (!lines.length) return s.toast('Nothing to export', 'error');
    const order = [...fixed, ...cols];
    const notes: Note[] = [];
    const grid = [order, ...lines.map(({ row, why }, i) => order.map((k, j) => { if (why[k]) notes.push({ row: i + 1, col: j, text: why[k] }); return row[k] || ''; }))];
    downloadXlsx(`attendance-sheet-${today}.xlsx`, 'Attendance', grid, notes);
    s.toast(`Attendance sheet exported${notes.length ? ` with ${notes.length} reason note(s)` : ''} — open it in Google Sheets`);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Attendance Sheet</h1>
        </div>
        <div className="row wrap">
          <button className="btn" onClick={() => s.syncNow({ direction: 'inbound', entity: 'Attendance' })} disabled={s.syncing}><DownloadCloud size={14} /> Import Check-ins</button>
          <button className="btn" onClick={() => setOffDaysOpen(true)}><CalendarOff size={14} /> Holidays & Off Days</button>
          <button className="btn" onClick={exportSheet} title="Downloads an .xlsx file: open it in Google Sheets (File → Import) — each reason shows as a note on its cell"><Download size={14} /> Export to Sheets</button>
          <button className="btn btn-primary" onClick={() => setAdding('any')}><UserPlus size={14} /> Add Trainees</button>
        </div>
      </div>

      <AutoSyncBar onManual={() => setImporting(true)} />
      {importing && <DiscordImport onClose={() => setImporting(false)} />}
      <TodayWatch isTrainingDay={(c, d) => !!stageOn(c, d)} shiftOf={shiftOn} />
      <div id="needs-status"><NeedsStatusPanel /></div>

      <div className="kpi-strip mb">
        <Kpi label="Present today" value={count('Present')} toneCls="good" hint={`of ${active.length} in training`} />
        <Kpi label="Late today" value={count('Late')} toneCls="warn" />
        <Kpi label="Absent today" value={count('Absent')} toneCls="bad" />
        <Kpi label="Excused today" value={count('Excused')} toneCls="info" />
        <Kpi label="Not yet marked" value={Math.max(0, active.length - todays.length)} />
      </div>

      <div className="row wrap mb">
        <Seg options={['Active Batches', 'All Batches'] as const} value={scope} onChange={setScope} />
        <button className="btn btn-sm" onClick={() => setAll(true)}><ChevronsUpDown size={14} /> Expand All</button>
        <button className="btn btn-sm" onClick={() => setAll(false)}><ChevronsDownUp size={14} /> Collapse All</button>
        <span className="grow" />
        <span className="row small muted"><span className="att P">P</span> Present <span className="att L">L</span> Late <span className="att A">A</span> <span title="Absent: NC = NCNS · SL = Sick Leave · RL = RL · EO = EOP · AN = Absent with Notif">Absent (NC · SL · RL · EO · AN)</span> <span className="att E">E</span> Excused</span>
      </div>

      {!cohorts.length && <div className="card"><Empty>No batches yet. Add one from Trainees → Batches.</Empty></div>}
      {cohorts.map((c) => (
        <BatchBlock key={c.id} c={c} open={batchOpen(c)} folds={folds}
          toggle={() => setFolds((f) => ({ ...f, [`b${c.id}`]: !batchOpen(c) }))}
          setFold={(k, v) => setFolds((f) => ({ ...f, [k]: v }))}
          onSchedule={() => setEditing(c)} onAdd={() => setAdding(c.id)} />
      ))}

      {editing && <ScheduleEditor c={editing} onClose={() => setEditing(null)} />}
      {adding !== null && <AddTrainees cohortId={adding === 'any' ? undefined : adding} onClose={() => setAdding(null)} />}
      {offDays && <OffDaysEditor onClose={() => setOffDaysOpen(false)} />}
    </>
  );
}

function BatchBlock({ c, open, folds, toggle, setFold, onSchedule, onAdd }: { c: Row; open: boolean; folds: Record<string, boolean>; toggle: () => void; setFold: (k: string, v: boolean) => void; onSchedule: () => void; onAdd: () => void }) {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const stages = scheduleOf(c).filter((st) => st.days.length);
  const now = stageOn(c, today);
  const all = db.trainees.filter((t) => t.cohort_id === c.id);
  const rank = (t: Row) => (traineeStatus(t) === 'In Training' ? 0 : 1);
  const list = [...all].sort((a, b) => rank(a) - rank(b) || a.full_name.localeCompare(b.full_name));
  const inTraining = all.filter((t) => t.deployment_status === 'In Training');
  const endorsed = all.filter((t) => traineeStatus(t).startsWith('Endorsed')).length;
  const left = all.length - inTraining.length - endorsed;
  const rec = (tid: number, d: string) => db.attendance_records.find((a) => a.trainee_id === tid && a.date === d);
  const scheduled = stages.flatMap((st) => st.days);

  // default: open the training running today (or the latest one that has started)
  const current = now?.stage.key ?? [...stages].reverse().find((st) => st.start <= today)?.key ?? stages[0]?.key;
  const stageOpen = (st: Stage) => folds[`s${c.id}:${st.key}`] ?? st.key === current;

  const markAllPresent = async () => {
    const missing = inTraining.filter((t) => !rec(t.id, today));
    if (!missing.length) return s.toast('Everyone in this batch is already marked for today', 'error');
    await Promise.all(missing.map((t) => s.create('attendance_records', { trainee_id: t.id, date: today, status: 'Present', source: 'manual', logged_by_trainer_id: s.me }, { silent: true })));
    s.toast(`Marked ${missing.length} trainee${missing.length === 1 ? '' : 's'} Present for today`);
  };
  const setStatus = async (t: Row, st: TraineeStatus) => {
    if (st === traineeStatus(t)) return;
    await s.update('trainees', t.id, statusPatch(t, c, st), { toast: `${t.full_name}: ${st}` });
  };

  return (
    <div className={`card flush batch ${open ? 'open' : ''}`}>
      <div className="batch-head" onClick={toggle} role="button" aria-expanded={open}>
        {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
        <b className="batch-name">{c.name}</b>
        <Badge>{c.status}</Badge>
        {now && <span className="batch-now">{now.stage.name} · Day {now.day} of {now.stage.days.length}{now.stage.from ? ` · ${now.stage.from}–${now.stage.to}` : ''}</span>}
        <span className="small muted">Lead: {trainerName(db, c.lead_trainer_id)} · {inTraining.length} in training{endorsed ? ` · ${endorsed} endorsed` : ''}{left ? ` · ${left} left` : ''}</span>
        <span className="grow" />
        <span className="row" onClick={(e) => e.stopPropagation()}>
          {now && c.status === 'Active' && <button className="btn btn-sm" onClick={markAllPresent} title="Marks every trainee in training without a record today as Present"><CheckCheck size={13} /> Mark All Present</button>}
          <button className="btn btn-sm" onClick={onAdd}><UserPlus size={13} /> Add Names</button>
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
                        <button onClick={() => setFold(`s${c.id}:${st.key}`, !o)} title={`${fmtFull(st.start)} – ${fmtFull(st.end)}${off.length ? `\nSkips: ${off.map(([d, n]) => `${fmtDate(d)} ${n}`).join(', ')}` : ''}`}>
                          {o ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {st.name} <span className="stage-n">{st.days.length}d</span>
                        </button>
                      </th>
                    );
                  })}
                  <th rowSpan={2} className="num">P</th><th rowSpan={2} className="num">L</th><th rowSpan={2} className="num">A</th><th rowSpan={2} className="num">E</th><th rowSpan={2} className="num">Rate</th>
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
                  const rate = attendanceRate(db, t.id);
                  const streak = consecutiveAbsences(db, t.id);
                  const n = (x: string) => scheduled.filter((d) => rec(t.id, d)?.status === x).length;
                  return (
                    <tr key={t.id} className={out ? 'exited' : ''}>
                      <td className="nowrap sticky-col"><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><b>{t.full_name}</b></a> {streak >= 2 && !out && <Badge t="bad">{streak} absences in a row</Badge>}</td>
                      <td className="nowrap">
                        <select className={`st-select ${statusTone(st)}`} value={TRAINEE_STATUSES.includes(st as TraineeStatus) ? st : ''} onChange={(e) => setStatus(t, e.target.value as TraineeStatus)}
                          title={out && t.exit_stage ? `${st} at ${t.exit_stage}${t.exit_date ? ` on ${fmtFull(t.exit_date)}` : ''}` : 'Update when a trainee is endorsed or leaves'}>
                          {!TRAINEE_STATUSES.includes(st as TraineeStatus) && <option value="">{st}</option>}
                          {TRAINEE_STATUSES.map((o) => <option key={o}>{o}</option>)}
                        </select>
                        {out && t.exit_stage && <div className="tiny muted">at {t.exit_stage}</div>}
                      </td>
                      {stages.map((sg) => {
                        if (!stageOpen(sg)) {
                          const marked = sg.days.filter((d) => rec(t.id, d));
                          const came = marked.filter((d) => ['Present', 'Late'].includes(rec(t.id, d)!.status)).length;
                          return <td key={sg.key} className="day-cell folded" title={`${sg.name}: attended ${came} of ${marked.length} marked days (${sg.days.length} scheduled)`}>{marked.length ? `${came}/${marked.length}` : '—'}</td>;
                        }
                        return sg.days.map((d) => (
                          <td key={d} className={`day-cell ${d === today ? 'is-today' : ''}`}>
                            {out && t.exit_date && d > t.exit_date && !rec(t.id, d) ? <span className="faint">–</span> : <AttCell traineeId={t.id} date={d} times />}
                          </td>
                        ));
                      })}
                      {STATUSES.map((x) => <td key={x} className="num">{n(x)}</td>)}
                      <td className="num strong" style={rate !== null && rate < 90 ? { color: 'var(--bad)' } : undefined} title="Overall attendance rate (excused days excluded)">{pct(rate)}</td>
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
function ScheduleEditor({ c, onClose }: { c: Row; onClose: () => void }) {
  const s = useStore();
  const [start, setStart] = useState<string>(c.start_date || todayStr());
  const [ov, setOv] = useState(overridesOf(c));
  const preview = scheduleOf({ ...c, start_date: start, schedule: JSON.stringify(ov) });
  const set = (k: string, patch: { start?: string; days?: number; from?: string; to?: string }) => setOv((o: any) => {
    const next = { ...(o[k] || {}), ...patch };
    Object.keys(next).forEach((x) => (next[x] === '' || next[x] === undefined) && delete next[x]);
    return { ...o, [k]: next };
  });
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
      <button className="btn btn-primary" onClick={save}>Save Training Days</button>
    </>}>
      <div className="modal-body">
      <p className="small muted">Each training starts the next working day after the one before it; US holidays and off days are skipped. Set a start date only to move a training. Shift hours decide who is late: Foundational is 8:00–17:00; set the hours of the other modules here.</p>
      <label className="field"><span>Batch Start Date</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <table className="table">
        <thead><tr><th>Training</th><th>Starts</th><th className="num">Days</th><th>Shift</th><th>Runs</th></tr></thead>
        <tbody>
          {ROUTE.map((r, i) => {
            const p = preview[i];
            const o = (ov as any)[r.key] || {};
            return (
              <tr key={r.key}>
                <td><b>{r.name}</b></td>
                <td><input type="date" value={o.start || ''} placeholder={p?.start} onChange={(e) => set(r.key, { start: e.target.value || undefined })} /> {!o.start && <span className="tiny muted">auto</span>}</td>
                <td className="num"><input type="number" min={0} max={60} style={{ width: 70 }} value={o.days ?? r.days} onChange={(e) => set(r.key, { days: e.target.value === '' || Number(e.target.value) === r.days ? undefined : Number(e.target.value) })} /></td>
                <td className="nowrap">
                  <input type="time" value={o.from ?? r.from} onChange={(e) => set(r.key, { from: e.target.value === r.from ? undefined : e.target.value })} aria-label={`${r.name} shift start`} />
                  {' – '}
                  <input type="time" value={o.to ?? r.to} onChange={(e) => set(r.key, { to: e.target.value === r.to ? undefined : e.target.value })} aria-label={`${r.name} shift end`} />
                  {!(o.from ?? r.from) && <div className="tiny" style={{ color: 'var(--warn)', fontWeight: 700 }}>Set the hours</div>}
                </td>
                <td className="small">{p?.days.length ? `${fmtFull(p.start)} – ${fmtFull(p.end)}` : <span className="faint">Skipped</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
  const y = new Date().getFullYear();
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
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>{[y - 1, y, y + 1].map((x) => <option key={x}>{x}</option>)}</select>
          </div>
          <table className="table">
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
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <input placeholder="Reason, e.g. Moved Thanksgiving" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn btn-primary btn-sm" disabled={!date} onClick={() => { setAdd((a) => [...a.filter((x) => x.date !== date), { date, name: name || 'Off Day' }]); setDate(''); setName(''); }}><Plus size={13} /> Add Off Day</button>
          </div>
          <table className="table">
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
