import { useState } from 'react';
import { Download, Pencil, Plus } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Empty, Kpi } from '../components/ui';
import { CheckBar } from '../components/ModuleHealth';
import { FLAG_CATEGORIES, FLAG_SEVERITIES } from '../components/forms';
import { activeTrainers, byId, cohortName, LOG_STATUSES, traineeName, trainerName } from '../lib/metrics';
import { downloadCsv, fmtDate, todayStr } from '../lib/util';

const SEV_ORDER: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

export default function Flags() {
  const s = useStore();
  const { db, filters } = s;
  const [f, setF] = useState({ category: '', severity: '', status: 'Unresolved', owner: '' });
  const scoped = db.trainee_flags.filter((x) => filters.cohortId === 'all' || byId(db.trainees, x.trainee_id)?.cohort_id === filters.cohortId);
  const rows = scoped
    .filter((x) => (!f.category || x.category === f.category) && (!f.severity || x.severity === f.severity) && (!f.owner || x.owner_trainer_id === Number(f.owner)) && (!f.status || (f.status === 'Unresolved' ? x.status !== 'Resolved' : x.status === f.status)))
    .sort((a, b) => Number(a.status === 'Resolved') - Number(b.status === 'Resolved') || SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || b.date.localeCompare(a.date));
  const open = scoped.filter((x) => x.status !== 'Resolved');
  const exportCsv = () =>
    downloadCsv(`red-flags-${todayStr()}.csv`, rows.map((x) => ({
      Date: x.date, Trainee: traineeName(db, x.trainee_id), Cohort: cohortName(db, byId(db.trainees, x.trainee_id)?.cohort_id), Category: x.category, Severity: x.severity, Issue: x.title, Details: x.description,
      Impact: x.impact, 'Flagged By': trainerName(db, x.reported_by_trainer_id), Owner: trainerName(db, x.owner_trainer_id), Status: x.status, Resolution: x.resolution_notes,
    }))) ? s.toast('Red flags exported to CSV') : s.toast('Nothing to export', 'error');

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Red Flags</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={exportCsv}><Download size={14} /> Export CSV</button>
          <button className="btn btn-primary" onClick={() => s.openForm('flag')}><Plus size={14} /> New Red Flag</button>
        </div>
      </div>
      <CheckBar of={['Coaching Crawler']} />

      <div className="kpi-strip mb">
        <Kpi label="Open red flags" value={open.length} toneCls={open.length ? 'bad' : 'good'} hint={`${scoped.length - open.length} resolved`} />
        {FLAG_CATEGORIES.map((c) => <Kpi key={c} label={`${c} · open`} value={open.filter((x) => x.category === c).length} />)}
        <Kpi label="High / Critical · open" value={open.filter((x) => SEV_ORDER[x.severity] <= 1).length} toneCls="warn" />
      </div>

      <div className="row wrap mb">
        <select className="input sm" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status"><option value="">All statuses</option><option>Unresolved</option>{LOG_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category"><option value="">All categories</option>{FLAG_CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })} aria-label="Severity"><option value="">All severities</option>{FLAG_SEVERITIES.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="Owner"><option value="">All owners</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <span className="grow" /><span className="small muted">{rows.length} red flag{rows.length === 1 ? '' : 's'}</span>
      </div>

      <div className="card flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Trainee</th><th>Category</th><th>Severity</th><th style={{ minWidth: 260 }}>Issue</th><th>Impact</th><th>Flagged by</th><th>Owner</th><th>Status</th><th /></tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={10}><Empty action={<button className="btn" onClick={() => s.openForm('flag')}>New Red Flag</button>}>No red flags match these filters.</Empty></td></tr>}
              {rows.map((x) => (
                <tr key={x.id}>
                  <td className="nowrap">{fmtDate(x.date)}</td>
                  <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(x.trainee_id)}><b>{traineeName(db, x.trainee_id)}</b></a><div className="small faint">{cohortName(db, byId(db.trainees, x.trainee_id)?.cohort_id).split(' - ')[0]}</div></td>
                  <td><Badge outline>{x.category}</Badge></td>
                  <td><Badge>{x.severity}</Badge></td>
                  <td><b>{x.title}</b>{x.description && <div className="small muted clamp" title={x.description}>{x.description}</div>}{x.resolution_notes && <div className="small" style={{ color: 'var(--good)' }}>✓ {x.resolution_notes}</div>}</td>
                  <td className="small">{x.impact || '—'}</td>
                  <td>{trainerName(db, x.reported_by_trainer_id)}</td>
                  <td>{trainerName(db, x.owner_trainer_id)}</td>
                  <td>
                    <select className="input sm" value={x.status} aria-label="Status" onChange={(e) => (e.target.value === 'Resolved' ? s.openForm('flag', { ...x, status: 'Resolved' }) : s.update('trainee_flags', x.id, { status: e.target.value, resolved_at: null }, { toast: `Flag marked ${e.target.value}` }))}>
                      {LOG_STATUSES.map((st) => <option key={st}>{st}</option>)}
                    </select>
                  </td>
                  <td><button className="icon-btn" title="Edit flag" onClick={() => s.openForm('flag', x)}><Pencil size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
