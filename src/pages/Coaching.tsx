import { useState } from 'react';
import { ArrowUpRight, FileText, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Card, Empty, Modal, Progress, Switch, Tabs } from '../components/ui';
import { FOCUS_METRICS, PLAN_STATUSES, PLAN_TEMPLATES, PLAN_TYPES } from '../components/forms';
import { activeTrainers, assigneeLabel, byId, cohortName, isOverdueLog, milestonesOf, planProgress, traineeName, trainerName, type Row } from '../lib/metrics';
import { addDays, fmtDate, fmtFull, todayStr } from '../lib/util';

const PLAN_TYPE_BY_FOCUS: Record<string, string> = { Attendance: 'Attendance Recovery', Accuracy: 'Remediation / At-Risk' };

export default function Coaching() {
  const s = useStore();
  const [tab, setTab] = useState<'logs' | 'plans'>(s.route.endsWith('/plans') ? 'plans' : 'logs');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Coaching Logs &amp; Action Plans</h1>
          <p>Daily check-ins that follow through — and convert into personalized, milestone-driven growth plans.</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => s.openForm('log')}><Plus size={14} /> New Log</button>
          <button className="btn btn-primary" onClick={() => s.openForm('plan')}><Plus size={14} /> New Action Plan</button>
        </div>
      </div>
      <Tabs tabs={[['logs', 'Coaching & Check-in Logs'], ['plans', 'Personalized Action Plans']] as const} value={tab} onChange={setTab} />
      {tab === 'logs' ? <Logs /> : <Plans />}
    </>
  );
}

function Logs() {
  const s = useStore();
  const { db, filters } = s;
  const [f, setF] = useState({ trainee: '', trainer: '', status: '', focus: '', overdue: false });
  const inCohort = (traineeId: number) => filters.cohortId === 'all' || byId(db.trainees, traineeId)?.cohort_id === filters.cohortId;
  const logs = db.coaching_logs
    .filter((l) => inCohort(l.trainee_id) && (!f.trainee || l.trainee_id === Number(f.trainee)) && (!f.trainer || l.trainer_id === Number(f.trainer)) && (!f.status || l.status === f.status) && (!f.focus || l.focus_metric === f.focus) && (!f.overdue || isOverdueLog(l)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const trainees = db.trainees.filter((t) => db.coaching_logs.some((l) => l.trainee_id === t.id));

  const convert = (l: Row) => {
    const existing = db.trainee_action_plans.find((p) => p.source_coaching_log_id === l.id);
    if (existing) return s.openPlan(existing.id);
    s.openForm('plan', {
      trainee_id: l.trainee_id, owner_trainer_id: l.trainer_id, source_coaching_log_id: l.id, title: `${l.focus_metric} Improvement Plan`,
      plan_type: PLAN_TYPE_BY_FOCUS[l.focus_metric] || 'Skill Improvement', summary_notes: `From coaching log (${fmtFull(l.date)}): ${l.observation}`,
      _milestones: [{ step_description: l.action_plan, assigned_to: String(l.trainer_id), due_date: l.follow_up_date >= todayStr() ? l.follow_up_date : addDays(todayStr(), 2) }],
    });
  };

  return (
    <>
      <div className="row wrap mb">
        <select className="input sm" value={f.trainee} onChange={(e) => setF({ ...f, trainee: e.target.value })} aria-label="Filter by trainee"><option value="">All trainees</option>{trainees.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select>
        <select className="input sm" value={f.trainer} onChange={(e) => setF({ ...f, trainer: e.target.value })} aria-label="Filter by trainer"><option value="">All trainers</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <select className="input sm" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Filter by status"><option value="">All statuses</option>{['Open', 'In Progress', 'Resolved'].map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={f.focus} onChange={(e) => setF({ ...f, focus: e.target.value })} aria-label="Filter by focus metric"><option value="">All focus metrics</option>{FOCUS_METRICS.map((x) => <option key={x}>{x}</option>)}</select>
        <label className="check"><input type="checkbox" checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} /> Overdue follow-ups only</label>
        <span className="grow" /><span className="small muted">{logs.length} log{logs.length === 1 ? '' : 's'}</span>
      </div>
      <div className="card flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Trainee</th><th>Trainer</th><th>Focus</th><th style={{ minWidth: 240 }}>Observation / Root Cause</th><th style={{ minWidth: 220 }}>Trainer's Action Plan</th><th>Follow-up</th><th>Status</th><th>Calibrate</th><th /></tr></thead>
            <tbody>
              {!logs.length && <tr><td colSpan={10}><Empty action={<button className="btn" onClick={() => s.openForm('log')}>Add a coaching log</button>}>No coaching logs match these filters.</Empty></td></tr>}
              {logs.map((l) => {
                const linked = db.trainee_action_plans.find((p) => p.source_coaching_log_id === l.id);
                return (
                  <tr key={l.id}>
                    <td className="nowrap">{fmtDate(l.date)}</td>
                    <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(l.trainee_id)}><b>{traineeName(db, l.trainee_id)}</b></a></td>
                    <td>{trainerName(db, l.trainer_id)}</td>
                    <td><Badge outline>{l.focus_metric}</Badge></td>
                    <td><div className="clamp" title={l.observation}>{l.observation}</div></td>
                    <td><div className="clamp" title={l.action_plan}>{l.action_plan}</div></td>
                    <td className="nowrap">{fmtDate(l.follow_up_date)} {isOverdueLog(l) && <Badge t="bad">Overdue</Badge>}</td>
                    <td>
                      <select className="input sm" value={l.status} onChange={(e) => s.update('coaching_logs', l.id, { status: e.target.value }, { toast: `Log marked ${e.target.value}` })} aria-label="Status">
                        {['Open', 'In Progress', 'Resolved'].map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </td>
                    <td><Switch on={!!l.needs_calibration} label="Needs Team Calibration" onChange={(v) => s.update('coaching_logs', l.id, { needs_calibration: v ? 1 : 0 }, { toast: v ? 'Pushed to Home Hub for team calibration' : 'Removed from team calibration' })} /></td>
                    <td className="nowrap">
                      <button className="btn btn-sm" onClick={() => convert(l)} title={linked ? 'Open the linked action plan' : 'Promote this observation into a personalized action plan'}>
                        <ArrowUpRight size={12} /> {linked ? 'View Plan' : 'Convert to Action Plan'}
                      </button>
                      <button className="btn btn-sm" title="Edit log" onClick={() => s.openForm('log', l)}><Pencil size={13} /> Edit</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function Plans() {
  const s = useStore();
  const { db, filters } = s;
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const plans = db.trainee_action_plans
    .filter((p) => (filters.cohortId === 'all' || byId(db.trainees, p.trainee_id)?.cohort_id === filters.cohortId) && (!status || p.status === status) && (!type || p.plan_type === type))
    .sort((a, b) => b.id - a.id);
  return (
    <>
      <div className="grid g3 mb">
        {Object.entries(PLAN_TEMPLATES).map(([name, t]) => (
          <button key={name} className="card" style={{ textAlign: 'left', padding: 12, cursor: 'pointer' }} onClick={() => s.openForm('plan', { _template: name, title: t.title, plan_type: t.plan_type, target_metric: t.target_metric })}>
            <div className="row"><FileText size={15} style={{ color: 'var(--accent)' }} /><b>{name}</b></div>
            <div className="small muted" style={{ marginTop: 4 }}>Quick-start template · {t.steps.length} starter milestones · {t.plan_type}</div>
          </button>
        ))}
      </div>
      <div className="row wrap mb">
        <select className="input sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status"><option value="">All statuses</option>{PLAN_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by plan type"><option value="">All plan types</option>{PLAN_TYPES.map((x) => <option key={x}>{x}</option>)}</select>
      </div>
      <div className="card flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Plan</th><th>Trainee</th><th>Owner</th><th>Type</th><th>Target Metric / Goal</th><th>Timeline</th><th>Progress</th><th>Status</th><th>On Portal</th></tr></thead>
            <tbody>
              {!plans.length && <tr><td colSpan={9}><Empty action={<button className="btn" onClick={() => s.openForm('plan')}>Create an action plan</button>}>No action plans yet. Start from a template above or convert a coaching log.</Empty></td></tr>}
              {plans.map((p) => (
                <tr key={p.id} className="click" onClick={() => s.openPlan(p.id)}>
                  <td><b>{p.title}</b></td>
                  <td>{traineeName(db, p.trainee_id)}</td>
                  <td>{trainerName(db, p.owner_trainer_id)}</td>
                  <td><Badge outline>{p.plan_type}</Badge></td>
                  <td style={{ maxWidth: 260 }}>{p.target_metric}</td>
                  <td className="nowrap">{fmtDate(p.start_date)} → {fmtDate(p.target_date)}</td>
                  <td style={{ minWidth: 120 }}><Progress value={planProgress(db, p.id)} /></td>
                  <td><Badge>{p.status}</Badge></td>
                  <td>{p.is_visible_on_portal ? <Badge t="purple">Published</Badge> : <span className="faint">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** Plan detail: header, auto progress, nested milestone CRUD, portal toggle and print-friendly summary. */
export function PlanModal({ id }: { id: number }) {
  const s = useStore();
  const { db } = s;
  const p = byId(db.trainee_action_plans, id);
  if (!p) return null;
  const trainee = byId(db.trainees, p.trainee_id);
  const ms = milestonesOf(db, id);
  const progress = planProgress(db, id);
  const today = todayStr();
  const print = () => {
    document.body.classList.add('printing-modal');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-modal'), 300);
  };
  const toggle = async (m: Row) => {
    const done = !m.is_completed;
    await s.update('action_plan_milestones', m.id, { is_completed: done ? 1 : 0, completed_at: done ? new Date().toISOString() : null }, { silent: true });
    const all = ms.every((x) => (x.id === m.id ? done : x.is_completed));
    if (all && p.status === 'Active' && window.confirm('All milestones are done. Mark this plan as Completed?')) s.update('trainee_action_plans', id, { status: 'Completed' }, { toast: 'Plan completed 🎉' });
  };

  return (
    <Modal
      wide
      title={<span className="row"><span>{p.title}</span><Badge>{p.status}</Badge></span>}
      onClose={() => s.openPlan(null)}
      footer={
        <>
          <button className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={async () => (await s.remove('trainee_action_plans', id, { confirm: 'Delete this action plan and all of its milestones?', toast: 'Action plan deleted' })) && s.openPlan(null)}><Trash2 size={14} /> Delete</button>
          <button className="btn" onClick={print}><Printer size={14} /> Print / Share Summary</button>
          <button className="btn" onClick={() => s.openForm('plan', p)}><Pencil size={14} /> Edit Plan</button>
          <button className="btn btn-primary" onClick={() => s.openPlan(null)}>Done</button>
        </>
      }
    >
      <div className="modal-body col" style={{ gap: 14 }}>
        <div className="print-only small muted">TrainerPulse · Personalized Trainee Action Plan · printed {fmtFull(today)}</div>
        <div className="grid g2" style={{ gap: 8 }}>
          <div><span className="muted">Trainee:</span> <a style={{ cursor: 'pointer' }} onClick={() => { s.openPlan(null); s.openTrainee(p.trainee_id); }}><b>{trainee?.full_name}</b></a> <span className="small faint">{cohortName(db, trainee?.cohort_id)}</span></div>
          <div><span className="muted">Lead Trainer / Owner:</span> <b>{trainerName(db, p.owner_trainer_id)}</b></div>
          <div><span className="muted">Plan Type:</span> {p.plan_type}</div>
          <div><span className="muted">Timeline:</span> {fmtFull(p.start_date)} → {fmtFull(p.target_date)} {p.status === 'Active' && p.target_date < today && <Badge t="bad">Past target</Badge>}</div>
          <div style={{ gridColumn: '1 / -1' }}><span className="muted">Target Metric / Goal:</span> <b>{p.target_metric}</b></div>
          {p.summary_notes && <div style={{ gridColumn: '1 / -1' }}><span className="muted">Notes:</span> {p.summary_notes}</div>}
        </div>
        <div className="row">
          <b className="nowrap">Progress</b> <Progress value={progress} />
          <span className="small muted nowrap">{ms.filter((m) => m.is_completed).length} of {ms.length} milestones</span>
        </div>
        <div className="row between wrap no-print">
          <label className="row">
            <Switch
              on={!!p.is_visible_on_portal}
              label="Visible on Trainee Portal"
              onChange={async (v) => {
                await s.update('trainee_action_plans', id, { is_visible_on_portal: v ? 1 : 0 }, { toast: v ? 'Plan marked visible on the Trainee Portal' : 'Plan hidden from the Trainee Portal' });
                if (v && p.status !== 'Draft' && db.settings.sync_out_action_plans === '1') s.syncNow({ direction: 'outbound', entity: 'Action Plans' });
              }}
            />
            Visible on Trainee Portal? <span className="small faint">Pushes the plan and its trainee-assigned milestones{p.status === 'Draft' ? ' once it is no longer a Draft' : ''}.</span>
          </label>
          <select className="input sm" value={p.status} onChange={(e) => s.update('trainee_action_plans', id, { status: e.target.value }, { toast: `Plan status: ${e.target.value}` })} aria-label="Plan status">
            {PLAN_STATUSES.map((x) => <option key={x}>{x}</option>)}
          </select>
        </div>

        <Card title="Action Steps / Milestones" flush actions={<button className="btn btn-sm" onClick={() => s.openForm('milestone', { action_plan_id: id })}><Plus size={13} /> Add Step</button>}>
          <table className="table">
            <thead><tr><th style={{ width: 34 }}>Done</th><th>Step</th><th>Assigned To</th><th>Due</th><th className="no-print" /></tr></thead>
            <tbody>
              {!ms.length && <tr><td colSpan={5}><Empty>No milestones yet — add the first action step.</Empty></td></tr>}
              {ms.map((m) => (
                <tr key={m.id}>
                  <td><input type="checkbox" checked={!!m.is_completed} onChange={() => toggle(m)} aria-label={`Mark "${m.step_description}" done`} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} /></td>
                  <td>
                    <div className={m.is_completed ? 'strike' : ''}>{m.step_description}</div>
                    {m.check_in_note && <div className="small muted">📝 {m.check_in_note}</div>}
                  </td>
                  <td><Badge outline>{assigneeLabel(db, m)}</Badge></td>
                  <td className="nowrap">{fmtDate(m.due_date)} {!m.is_completed && m.due_date && m.due_date < today && <Badge t="bad">Overdue</Badge>}</td>
                  <td className="nowrap no-print">
                    <button className="btn btn-sm" title="Edit step / add check-in note" onClick={() => s.openForm('milestone', m)}><Pencil size={13} /> Edit</button>
                    <button className="btn btn-sm" title="Delete step" onClick={() => s.remove('action_plan_milestones', m.id, { toast: 'Milestone deleted' })}><Trash2 size={13} /> Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <div className="print-only" style={{ marginTop: 30 }}>
          <div className="grid g2"><div>Trainee signature: ______________________</div><div>Trainer signature: ______________________</div></div>
        </div>
      </div>
    </Modal>
  );
}
