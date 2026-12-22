import { Eye } from 'lucide-react';
import { SalaryCard } from '../components/Salary';
import { useStore } from '../store';
import { Badge } from '../components/ui';
import {
  byId, cohortName, isOverdueLog, missingStamps, planNeedsReview, spotlight, teamTasks, traineeName, trainerName, type Row,
} from '../lib/metrics';
import { addDays, fmtDate, todayStr } from '../lib/util';

type Item = { level: 0 | 1 | 2; area: string; item: string; detail: string; owner: string; date: string; open: () => void };
const LEVEL = [['bad', 'High'], ['warn', 'Medium'], ['info', 'Watch']] as const;

/** End of the Lead's (Matt's) workspace: trainee salary to date and everything the head of training monitors. */
export function LeadDesk() {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const year = s.filters.year || new Date().getFullYear();

  // ---- Needs monitoring ----
  const items: Item[] = [];
  const tr = (id: any) => byId(db.trainees, id);
  for (const f of db.trainee_flags.filter((x) => x.status !== 'Resolved')) {
    items.push({ level: ['High', 'Critical'].includes(f.severity) ? 0 : 1, area: 'Red Flag', item: `${traineeName(db, f.trainee_id)}: ${f.title}`, detail: `${f.category} · ${f.severity}`, owner: trainerName(db, f.owner_trainer_id), date: f.date, open: () => s.navigate('/trainees/flags') });
  }
  const missing = missingStamps(db);
  for (const d of [...new Set(missing.map((m) => m.date))].sort()) {
    const list = missing.filter((m) => m.date === d);
    items.push({ level: 0, area: 'Attendance', item: `${list.length} trainee${list.length === 1 ? '' : 's'} with no Discord time stamp`, detail: list.slice(0, 4).map((m) => m.trainee.full_name).join(', ') + (list.length > 4 ? '…' : ''), owner: '—', date: d, open: () => s.navigate('/attendance') });
  }
  for (const x of spotlight(db, 'all')) {
    if (!x.reasons.some((r) => r.tone === 'bad')) continue;
    items.push({ level: 0, area: 'At-Risk Trainee', item: x.trainee.full_name, detail: x.reasons.map((r) => r.text).join(' · '), owner: trainerName(db, byId(db.cohorts, x.trainee.cohort_id)?.lead_trainer_id), date: '', open: () => s.openTrainee(x.trainee.id) });
  }
  for (const l of db.coaching_logs.filter(isOverdueLog)) {
    items.push({ level: 1, area: 'Coaching', item: `Overdue follow-up: ${traineeName(db, l.trainee_id)}`, detail: l.focus_metric || '', owner: trainerName(db, l.trainer_id), date: l.follow_up_date, open: () => s.navigate('/trainees/coaching') });
  }
  for (const p of db.trainee_action_plans.filter((p) => planNeedsReview(db, p))) {
    items.push({ level: p.status === 'Escalated' ? 0 : 1, area: 'Action Plan', item: `${traineeName(db, p.trainee_id)}: ${p.title}`, detail: p.status === 'Escalated' ? 'Escalated' : 'Past due step or target', owner: trainerName(db, p.owner_trainer_id), date: p.target_date || '', open: () => s.openPlan(p.id) });
  }
  for (const t of teamTasks(db).filter((t) => t.status !== 'Done' && t.due_date && t.due_date < today)) {
    items.push({ level: t.priority === 'Urgent' ? 0 : 1, area: 'Dept. Task', item: `Overdue: ${t.title}`, detail: t.priority || '', owner: trainerName(db, t.assigned_to_id), date: t.due_date, open: () => s.navigate('/operations') });
  }
  for (const f of db.feedback_logs.filter((f) => f.overall_rating && f.overall_rating <= 2 && f.date >= addDays(today, -30))) {
    items.push({ level: 1, area: 'Feedback', item: `Low rating (${f.overall_rating}/5)`, detail: `${cohortName(db, f.cohort_id)}${f.comments ? ` · ${String(f.comments).slice(0, 60)}` : ''}`, owner: trainerName(db, f.trainer_id), date: f.date, open: () => s.navigate('/analytics') });
  }
  for (const c of db.cohorts.filter((c) => c.status === 'Active' && c.end_date && c.end_date >= today && c.end_date <= addDays(today, 14))) {
    const left = db.trainees.filter((t) => t.cohort_id === c.id && t.deployment_status === 'In Training').length;
    items.push({ level: 2, area: 'Cohort', item: `${c.name} ends ${fmtDate(c.end_date)}`, detail: `${left} trainee${left === 1 ? '' : 's'} still In Training`, owner: trainerName(db, c.lead_trainer_id), date: c.end_date, open: () => s.navigate('/trainees') });
  }
  items.sort((a, b) => a.level - b.level || (a.date || '9').localeCompare(b.date || '9'));
  const counts = [0, 1, 2].map((l) => items.filter((i) => i.level === l).length);

  return (
    <>
      <div className="section-title mt">Head of Training</div>

      <div className="card mb">
        <div className="card-head">
          <h2><Eye size={17} /> Needs monitoring</h2>
          <span className="row">{counts[0] > 0 && <Badge t="bad">{counts[0]} high</Badge>}{counts[1] > 0 && <Badge t="warn">{counts[1]} medium</Badge>}{counts[2] > 0 && <Badge t="info">{counts[2]} watch</Badge>}</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Priority</th><th>Area</th><th>Item</th><th>Detail</th><th>Owner</th><th>Date</th><th /></tr></thead>
            <tbody>
              {items.map((i, n) => (
                <tr key={n}>
                  <td><Badge t={LEVEL[i.level][0]}>{LEVEL[i.level][1]}</Badge></td>
                  <td className="nowrap"><b>{i.area}</b></td>
                  <td>{i.item}</td>
                  <td className="muted">{i.detail}</td>
                  <td className="nowrap">{i.owner}</td>
                  <td className="nowrap">{i.date ? fmtDate(i.date) : '—'}</td>
                  <td><button className="btn btn-sm" onClick={i.open}>Open</button></td>
                </tr>
              ))}
              {!items.length && <tr><td colSpan={7} className="muted">Nothing needs attention right now.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <SalaryCard year={year} />
    </>
  );
}
