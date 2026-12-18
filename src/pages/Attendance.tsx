import { useState } from 'react';
import { CheckCheck, ChevronLeft, ChevronRight, Download, DownloadCloud, MessageSquare, Plus } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Empty, Kpi, Seg } from '../components/ui';
import { attendanceRate, cohortName, consecutiveAbsences, trainerName } from '../lib/metrics';
import { addDays, downloadCsv, fmtDate, fmtFull, isoDate, parseDate, pct, startOfWeek, todayStr } from '../lib/util';
import { AttCell } from './Trainees';
import { DiscordImport, NeedsStatusPanel } from './AttendanceDiscord';

const STATUSES = ['Present', 'Late', 'Absent', 'Excused'] as const;

export default function Attendance() {
  const s = useStore();
  const { db, filters } = s;
  const today = todayStr();
  const [view, setView] = useState<'2 Weeks' | 'Month'>('2 Weeks');
  const [scope, setScope] = useState<'In Training' | 'All'>('In Training');
  const [anchor, setAnchor] = useState(today);
  const [importing, setImporting] = useState(false);

  // training days (Mon–Fri) shown as columns
  let days: string[];
  if (view === 'Month') {
    const d = parseDate(`${anchor.slice(0, 7)}-01`);
    days = [];
    for (const m = d.getMonth(); d.getMonth() === m; d.setDate(d.getDate() + 1)) if (d.getDay() % 6) days.push(isoDate(d));
  } else {
    const ws = startOfWeek(anchor);
    days = [...Array(10)].map((_, i) => addDays(ws, i < 5 ? i - 7 : i - 5));
  }
  const step = (dir: number) => {
    if (view === '2 Weeks') return setAnchor(addDays(anchor, dir * 7));
    const d = parseDate(`${anchor.slice(0, 7)}-01`);
    d.setMonth(d.getMonth() + dir);
    setAnchor(isoDate(d));
  };

  const cohorts = db.cohorts.filter((c) => filters.cohortId === 'all' || c.id === filters.cohortId).sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
  const inScope = (t: any) => scope === 'All' || t.deployment_status === 'In Training';
  const roster = db.trainees.filter((t) => cohorts.some((c) => c.id === t.cohort_id) && inScope(t));
  const ids = new Set(roster.map((t) => t.id));
  const recs = db.attendance_records.filter((a) => ids.has(a.trainee_id));
  const rec = (tid: number, d: string) => recs.find((a) => a.trainee_id === tid && a.date === d);
  const active = roster.filter((t) => t.deployment_status === 'In Training');
  const todays = recs.filter((a) => a.date === today && active.some((t) => t.id === a.trainee_id));
  const count = (st: string) => todays.filter((a) => a.status === st).length;
  const periodCount = (tid: number, st: string) => days.filter((d) => rec(tid, d)?.status === st).length;

  const markAllPresent = async (cohortId: number) => {
    const missing = active.filter((t) => t.cohort_id === cohortId && !rec(t.id, today));
    if (!missing.length) return s.toast('Everyone in this cohort is already marked for today', 'error');
    await Promise.all(missing.map((t) => s.create('attendance_records', { trainee_id: t.id, date: today, status: 'Present', source: 'manual', logged_by_trainer_id: s.me }, { silent: true })));
    s.toast(`Marked ${missing.length} trainee${missing.length === 1 ? '' : 's'} Present for today`);
  };
  const exportCsv = () => {
    const rows = roster
      .sort((a, b) => a.cohort_id - b.cohort_id || a.full_name.localeCompare(b.full_name))
      .map((t) => {
        const row: Record<string, unknown> = { Trainee: t.full_name, 'Portal ID': t.external_portal_id, Cohort: cohortName(db, t.cohort_id) };
        days.forEach((d) => {
          const r = rec(t.id, d);
          row[d] = r ? `${r.org_status && r.org_status !== r.status ? `${r.status} (${r.org_status})` : r.status}${r.time_in ? ` in ${r.time_in}` : ''}${r.time_out ? ` out ${r.time_out}` : ''}` : '';
        });
        STATUSES.forEach((st) => (row[st] = periodCount(t.id, st)));
        row['Overall Attendance Rate %'] = attendanceRate(db, t.id)?.toFixed(1) ?? '';
        return row;
      });
    downloadCsv(`attendance-sheet-${days[0]}_to_${days[days.length - 1]}.csv`, rows) ? s.toast('Attendance sheet exported to CSV') : s.toast('Nothing to export', 'error');
  };
  const cols = days.length + 7;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Attendance Sheet</h1>
          <p>Daily attendance by cohort, with exact Time In / Out from the Discord sheet. Click a cell to cycle Present → Late → Absent → Excused; right-click for times and the attendance sheet status.</p>
        </div>
        <div className="row wrap">
          <button className="btn" onClick={() => setImporting(true)}><MessageSquare size={14} /> Import Discord Sheet</button>
          <button className="btn" onClick={() => s.syncNow({ direction: 'inbound', entity: 'Attendance' })} disabled={s.syncing}><DownloadCloud size={14} /> Pull Portal Check-ins</button>
          <button className="btn" onClick={exportCsv}><Download size={14} /> Export CSV</button>
          <button className="btn btn-primary" onClick={() => s.openForm('attendance')}><Plus size={14} /> Mark Attendance</button>
        </div>
      </div>

      {importing && <DiscordImport onClose={() => setImporting(false)} />}
      <NeedsStatusPanel />

      <div className="kpi-strip mb">
        <Kpi label="Present today" value={count('Present')} toneCls="good" hint={`of ${active.length} active trainees`} />
        <Kpi label="Late today" value={count('Late')} toneCls="warn" />
        <Kpi label="Absent today" value={count('Absent')} toneCls="bad" />
        <Kpi label="Excused today" value={count('Excused')} toneCls="info" />
        <Kpi label="Not yet marked" value={active.length - todays.length} />
      </div>

      <div className="row wrap mb">
        <Seg options={['2 Weeks', 'Month'] as const} value={view} onChange={setView} />
        <Seg options={['In Training', 'All'] as const} value={scope} onChange={setScope} />
        <button className="btn btn-sm" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={14} /></button>
        <button className="btn btn-sm" onClick={() => setAnchor(today)}>Today</button>
        <button className="btn btn-sm" onClick={() => step(1)} aria-label="Next"><ChevronRight size={14} /></button>
        <b>{fmtFull(days[0])} – {fmtFull(days[days.length - 1])}</b>
        <span className="grow" />
        <span className="row small muted"><span className="att P">P</span> Present <span className="att L">L</span> Late <span className="att A">A</span> <span title="Absent: NC = NCNS · SL = Sick Leave · RL = RL · EO = EOP · AN = Absent with Notif">Absent (NC · SL · RL · EO · AN)</span> <span className="att E">E</span> Excused</span>
      </div>

      <div className="card flush">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Trainee</th>
                {days.map((d) => <th key={d} style={{ textAlign: 'center', padding: '8px 3px', color: d === today ? 'var(--accent-text)' : undefined }}>{fmtDate(d, { weekday: 'narrow' })}<br />{fmtDate(d, { month: 'numeric', day: 'numeric' })}</th>)}
                <th className="num">P</th><th className="num">L</th><th className="num">A</th><th className="num">E</th><th className="num">Rate</th><th />
              </tr>
            </thead>
            <tbody>
              {!cohorts.length && <tr><td colSpan={cols}><Empty>No cohorts yet.</Empty></td></tr>}
              {cohorts.map((c) => {
                const list = roster.filter((t) => t.cohort_id === c.id);
                if (!list.length && scope === 'In Training') return null;
                return [
                  <tr key={`c${c.id}`} className="group">
                    <td colSpan={cols}>
                      <span className="row between">
                        <span className="row wrap">{c.name} <Badge>{c.status}</Badge><span className="small muted" style={{ fontWeight: 400 }}>Lead: {trainerName(db, c.lead_trainer_id)} · {list.length} trainee{list.length === 1 ? '' : 's'}</span></span>
                        {c.status === 'Active' && <button className="btn btn-sm" onClick={() => markAllPresent(c.id)} title="Marks every trainee without a record today as Present"><CheckCheck size={13} /> Mark rest Present today</button>}
                      </span>
                    </td>
                  </tr>,
                  !list.length && <tr key={`e${c.id}`}><td colSpan={cols} className="faint">No trainees in this cohort.</td></tr>,
                  ...list.map((t) => {
                    const rate = attendanceRate(db, t.id);
                    const streak = consecutiveAbsences(db, t.id);
                    return (
                      <tr key={t.id}>
                        <td className="nowrap"><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><b>{t.full_name}</b></a> {streak >= 2 && <Badge t="bad">{streak} absences in a row</Badge>}</td>
                        {days.map((d) => <td key={d} style={{ textAlign: 'center', padding: '6px 3px' }}><AttCell traineeId={t.id} date={d} /></td>)}
                        {STATUSES.map((st) => <td key={st} className="num">{periodCount(t.id, st)}</td>)}
                        <td className="num strong" style={rate !== null && rate < 90 ? { color: 'var(--bad)' } : undefined} title="Overall attendance rate (all logged days, excused days excluded)">{pct(rate)}</td>
                        <td />
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
            {roster.length > 0 && (
              <tfoot>
                <tr>
                  <td>Present or late / marked</td>
                  {days.map((d) => {
                    const day = recs.filter((a) => a.date === d);
                    return <td key={d} style={{ textAlign: 'center', padding: '6px 3px', fontSize: 11 }}>{day.length ? `${day.filter((a) => a.status === 'Present' || a.status === 'Late').length}/${day.length}` : '—'}</td>;
                  })}
                  <td colSpan={6} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </>
  );
}
