import { useRef, useState } from 'react';
import { ArrowUpRight, FileText, Pencil, Plus, Printer, Target, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Card, Empty, Modal, Progress, Switch, Tabs } from '../components/ui';
import { CheckBar } from '../components/ModuleHealth';
import { FOCUS_METRICS, PLAN_TEMPLATES, PLAN_TYPES } from '../components/forms';
import { PlanDownloads, PlanView, usePlan } from '../components/PlanDocument';
import { activeTrainers, assigneeLabel, byId, cohortName, isOverdueLog, LOG_STATUSES, milestonesOf, pastTarget, PLAN_STATUSES, planDone, planProgress, traineeName, trainerName, type Row } from '../lib/metrics';
import { logNote } from '../lib/attention';
import { drillDays, RESULTS, type DayResult } from '../lib/planShape';
import { addDays, fmtDate, fmtFull, todayStr } from '../lib/util';

/** The focus of a coaching log as a focus metric of the builder. */
const METRIC_OF: Record<string, string> = { Communication: 'empathy', Accuracy: 'accuracy', 'Tool Mastery': 'accuracy', Productivity: 'speed', 'Compliance (Company Policies)': 'compliance' };

export default function Coaching() {
  const s = useStore();
  const [tab, setTab] = useState<'logs' | 'plans'>('logs');
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Coaching Logs &amp; Action Plans</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={() => s.openForm('log')}><Plus size={14} /> New Coaching Log</button>
          <button className="btn btn-primary" onClick={() => s.openForm('build')}><Plus size={14} /> New Action Plan</button>
        </div>
      </div>
      <CheckBar of={['Coaching Crawler']} />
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
    const from = { trainee_id: l.trainee_id, owner_trainer_id: l.trainer_id, source_coaching_log_id: l.id }, notes = `From coaching log (${fmtFull(l.date)}): ${l.observation}`;
    if (l.focus_metric !== 'Attendance') return s.openForm('build', { ...from, notes, metrics: METRIC_OF[l.focus_metric] ? [METRIC_OF[l.focus_metric]] : [] });
    s.openForm('plan', { // coming in on time is agreed on, not drilled
      ...from, title: 'Attendance Improvement Plan', plan_type: 'Attendance Recovery', summary_notes: notes,
      _milestones: [{ step_description: l.action_plan, assigned_to: String(l.trainer_id), due_date: l.follow_up_date >= todayStr() ? l.follow_up_date : addDays(todayStr(), 2) }],
    });
  };

  return (
    <>
      <div className="row wrap mb">
        <select className="input sm" value={f.trainee} onChange={(e) => setF({ ...f, trainee: e.target.value })} aria-label="Filter by trainee"><option value="">All trainees</option>{trainees.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select>
        <select className="input sm" value={f.trainer} onChange={(e) => setF({ ...f, trainer: e.target.value })} aria-label="Filter by trainer"><option value="">All trainers</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <select className="input sm" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Filter by status"><option value="">All statuses</option>{LOG_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input sm" value={f.focus} onChange={(e) => setF({ ...f, focus: e.target.value })} aria-label="Filter by focus metric"><option value="">All focus metrics</option>{FOCUS_METRICS.map((x) => <option key={x}>{x}</option>)}</select>
        <label className="check"><input type="checkbox" checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} /> Overdue follow-ups only</label>
        <span className="grow" /><span className="small muted">{logs.length} log{logs.length === 1 ? '' : 's'}</span>
      </div>
      <div className="card flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Trainee</th><th>Trainer</th><th>Focus</th><th style={{ minWidth: 240 }}>Observation / Root Cause</th><th style={{ minWidth: 220 }}>Trainer's Action Plan</th><th>Follow-up</th><th>Status</th><th>Calibrate</th><th /></tr></thead>
            <tbody>
              {!logs.length && <tr><td colSpan={10}><Empty action={<button className="btn" onClick={() => s.openForm('log')}>New Coaching Log</button>}>No coaching logs match these filters.</Empty></td></tr>}
              {logs.map((l) => {
                const linked = db.trainee_action_plans.find((p) => p.source_coaching_log_id === l.id);
                return (
                  <tr key={l.id}>
                    <td className="nowrap">{fmtDate(l.date)}</td>
                    <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(l.trainee_id)}><b>{traineeName(db, l.trainee_id)}</b></a></td>
                    <td>{trainerName(db, l.trainer_id)}</td>
                    <td><Badge outline>{l.focus_metric}</Badge></td>
                    <td><div className="clamp" title={l.observation}>{l.observation}</div></td>
                    <td><div className="clamp" title={l.action_plan}>{l.action_plan}</div>{logNote(db, l) && <div className="small prewrap" style={{ color: 'var(--good)' }}>✓ {logNote(db, l)}</div>}</td>
                    <td className="nowrap">{fmtDate(l.follow_up_date)} {isOverdueLog(l) && <Badge t="bad">Overdue</Badge>}</td>
                    <td>
                      <select className="input sm" value={l.status} onChange={(e) => s.update('coaching_logs', l.id, { status: e.target.value }, { toast: `Log marked ${e.target.value}` })} aria-label="Status">
                        {LOG_STATUSES.map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </td>
                    <td><Switch on={!!l.needs_calibration} label="Needs Team Calibration" onChange={(v) => s.update('coaching_logs', l.id, { needs_calibration: v ? 1 : 0 }, { toast: v ? 'Pushed to Home Hub for team calibration' : 'Removed from team calibration' })} /></td>
                    <td className="nowrap">
                      <button className="btn btn-sm" onClick={() => convert(l)} title={linked ? 'Open the linked action plan' : 'Promote this observation into a personalized action plan'}>
                        <ArrowUpRight size={12} /> {linked ? 'View Plan' : 'Convert to Action Plan'}
                      </button>
                      <button className="icon-btn" title="Edit log" onClick={() => s.openForm('log', l)}><Pencil size={13} /></button>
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
      <div className="pl-cards">
        <button className="card pl-start" onClick={() => s.openForm('build')}>
          <div className="row"><Target size={17} /><b>Action Plan Builder</b></div>
          <div className="small">Choose the challenges and get the whole plan: daily drills, LEAP script and follow-through</div>
        </button>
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
            <thead><tr><th>Plan</th><th>Trainee</th><th>Owner</th><th>Type</th><th>Target Metric / Goal</th><th>Timeline</th><th>Progress</th><th>Status</th></tr></thead>
            <tbody>
              {!plans.length && <tr><td colSpan={8}><Empty action={<button className="btn" onClick={() => s.openForm('build')}>New Action Plan</button>}>No action plans yet. Build one, start from a template above or convert a coaching log.</Empty></td></tr>}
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

type Ctx = ReturnType<typeof useStore>;
/** Once the last step is done, the plan can be. */
const askDone = (s: Ctx, p: Row, ms: Row[]) => {
  if (p.status === 'Active' && ms.length && ms.every((m) => m.is_completed) && window.confirm('Every step is done. Mark this plan as Completed?')) s.update('trainee_action_plans', p.id, { status: 'Completed' }, { toast: 'Plan completed 🎉' });
};
const PlanStatus = ({ s, p }: { s: Ctx; p: Row }) => (
  <select className="input sm" value={p.status} onChange={(e) => s.update('trainee_action_plans', p.id, { status: e.target.value }, { toast: `Plan status: ${e.target.value}` })} aria-label="Plan status">
    {PLAN_STATUSES.map((x) => <option key={x}>{x}</option>)}
  </select>
);
const DeletePlan = ({ s, p }: { s: Ctx; p: Row }) => (
  <button className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={async () => (await s.remove('trainee_action_plans', p.id, { confirm: 'Delete this action plan and all of its steps?', toast: 'Action plan deleted' })) && s.openPlan(null)}><Trash2 size={14} /> Delete</button>
);
const TraineeLink = ({ s, p }: { s: Ctx; p: Row }) => {
  const t = byId(s.db.trainees, p.trainee_id);
  return <><a style={{ cursor: 'pointer' }} onClick={() => { s.openPlan(null); s.openTrainee(p.trainee_id); }}><b>{t?.full_name}</b></a> <span className="small faint">{cohortName(s.db, t?.cohort_id)}</span></>;
};

/** A plan's steps, to tick, change, add and delete. The ones that stand for days of the plan follow the results of these days. */
function Steps({ p }: { p: Row }) {
  const s = useStore(), { db } = s, ms = milestonesOf(db, p.id), today = todayStr();
  const toggle = async (m: Row) => {
    const done = !m.is_completed;
    await s.update('action_plan_milestones', m.id, { is_completed: done ? 1 : 0, completed_at: done ? new Date().toISOString() : null }, { silent: true });
    if (done) askDone(s, p, ms.map((x) => (x.id === m.id ? { ...x, is_completed: 1 } : x)));
  };
  return (
    <Card title={p.drill_days ? 'Follow-Through' : 'Action Steps / Milestones'} flush actions={<button className="btn btn-sm" onClick={() => s.openForm('milestone', { action_plan_id: p.id })}><Plus size={13} /> New Step</button>}>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th style={{ width: 34 }}>Done</th><th>Step</th><th>Assigned To</th><th>Due</th><th className="no-print" /></tr></thead>
          <tbody>
            {!ms.length && <tr><td colSpan={5}><Empty>No steps yet: add the first one.</Empty></td></tr>}
            {ms.map((m) => (
              <tr key={m.id}>
                <td><input type="checkbox" checked={!!m.is_completed} disabled={!!m.days} title={m.days ? 'Ticks by itself once its days have a result' : undefined} onChange={() => toggle(m)} aria-label={`Mark "${m.step_description}" done`} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} /></td>
                <td>
                  <div className={m.is_completed ? 'strike' : ''}>{m.step_description}</div>
                  {m.check_in_note && <div className="small muted">📝 {m.check_in_note}</div>}
                </td>
                <td><Badge outline>{assigneeLabel(db, m)}</Badge></td>
                <td className="nowrap">{fmtDate(m.due_date)} {!m.is_completed && m.due_date && m.due_date < today && <Badge t="bad">Overdue</Badge>}</td>
                <td className="nowrap no-print">
                  <button className="icon-btn" title="Edit step / add check-in note" onClick={() => s.openForm('milestone', m)}><Pencil size={13} /></button>
                  <button className="icon-btn" title="Delete step" onClick={() => s.remove('action_plan_milestones', m.id, { toast: 'Step deleted' })}><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** A plan in its window: one from the builder with its days, or one written by hand. */
export function PlanModal({ id }: { id: number }) {
  const p = byId(useStore().db.trainee_action_plans, id);
  if (!p) return null;
  return drillDays(p).length ? <BuiltPlan key={id} p={p} /> : <HandPlan key={id} p={p} />;
}

function BuiltPlan({ p }: { p: Row }) {
  const s = useStore(), { db } = s, { d, failed, again } = usePlan(p.id), days = drillDays(p), today = todayStr();
  const come = days.filter((x) => x.d <= today).length, last = days[days.length - 1].d;
  // One request after the other, and only what the last one answers goes on the page: quick clicks do not overtake each other.
  const line = useRef<Promise<unknown>>(Promise.resolve()), clicks = useRef(0);
  const mark = (n: number, r: DayResult) => {
    const mine = ++clicks.current;
    s.put({ trainee_action_plans: [{ ...p, drill_days: JSON.stringify(days.map((x, k) => (k === n - 1 ? { ...x, r } : x))) }] });
    line.current = line.current.then(async () => {
      const got = await s.send<{ plan: Row; milestones: Row[] }>('PATCH', `/api/plans/${p.id}/day`, { n, r });
      if (!got) return s.refresh();
      if (mine !== clicks.current) return;
      s.put({ trainee_action_plans: [got.plan], action_plan_milestones: got.milestones });
      if (r) askDone(s, got.plan, got.milestones);
    });
  };
  // What was changed on the plan since it was assigned stands in its papers too.
  const plan = d && { ...d, title: p.title, goal: p.target_metric, notes: p.summary_notes || '', trainer: trainerName(db, p.owner_trainer_id) };
  return (
    <Modal className="plan-window" title={<span className="row"><span>{p.title}</span><Badge>{p.status}</Badge></span>} onClose={() => s.openPlan(null)} footer={<>
      <DeletePlan s={s} p={p} />
      <button className="btn" onClick={() => s.openForm('plan', p)}><Pencil size={14} /> Edit Plan</button>
      {plan && <PlanDownloads d={plan} />}
      <button className="btn btn-primary" onClick={() => s.openPlan(null)}>Close</button>
    </>}>
      <div className="modal-body">
        <header className="pl-head">
          <div className="row wrap">
            <span><TraineeLink s={s} p={p} /></span>
            <span className="chip">Trainer: {trainerName(db, p.owner_trainer_id)}</span>
            <span className="chip">{fmtFull(p.start_date)}{p.target_date !== p.start_date && ` – ${fmtFull(p.target_date)}`}</span>
            <span className="chip on">{!come ? `Starts ${fmtDate(days[0].d)}` : today > last ? 'All days are over' : `Day ${come} of ${days.length}`}</span>
            {p.status === 'Active' && pastTarget(db, p) && <Badge t="bad">Past target</Badge>}
            <span className="grow" /><PlanStatus s={s} p={p} />
          </div>
          <div className="row wrap"><Progress value={planProgress(db, p.id)} /><span className="small muted">{planDone(db, p).done} of {days.length} days have a result</span>{RESULTS.map(([r, name, t]) => { const n = days.filter((x) => x.r === r).length; return n > 0 && <Badge key={r} t={t}>{n} {name}</Badge>; })}</div>
          <p><b>Goal:</b> {p.target_metric}</p>
          {p.summary_notes && <p><b>Notes:</b> {p.summary_notes}</p>}
        </header>
        {plan ? <PlanView d={plan} results={days} onResult={mark} follow={<Steps p={p} />} />
          : failed ? <Empty action={<button className="btn" onClick={again}>Try Again</button>}>The plan could not be read.</Empty> : <div className="empty" role="status">Reading the plan…</div>}
      </div>
    </Modal>
  );
}

function HandPlan({ p }: { p: Row }) {
  const s = useStore(), { db } = s, ms = milestonesOf(db, p.id);
  const print = () => {
    document.body.classList.add('printing-modal');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-modal'), 300);
  };
  return (
    <Modal wide title={<span className="row"><span>{p.title}</span><Badge>{p.status}</Badge></span>} onClose={() => s.openPlan(null)} footer={<>
      <DeletePlan s={s} p={p} />
      <button className="btn" onClick={print}><Printer size={14} /> Print Summary</button>
      <button className="btn" onClick={() => s.openForm('plan', p)}><Pencil size={14} /> Edit Plan</button>
      <button className="btn btn-primary" onClick={() => s.openPlan(null)}>Close</button>
    </>}>
      <div className="modal-body col" style={{ gap: 14 }}>
        <div className="print-only small muted">TrainerPulse · Personalized Trainee Action Plan · printed {fmtFull(todayStr())}</div>
        <div className="grid g2" style={{ gap: 8 }}>
          <div><span className="muted">Trainee:</span> <TraineeLink s={s} p={p} /></div>
          <div><span className="muted">Lead Trainer / Owner:</span> <b>{trainerName(db, p.owner_trainer_id)}</b></div>
          <div><span className="muted">Plan Type:</span> {p.plan_type}</div>
          <div><span className="muted">Timeline:</span> {fmtFull(p.start_date)} → {fmtFull(p.target_date)} {p.status === 'Active' && pastTarget(db, p) && <Badge t="bad">Past target</Badge>}</div>
          <div style={{ gridColumn: '1 / -1' }}><span className="muted">Target Metric / Goal:</span> <b>{p.target_metric}</b></div>
          {p.summary_notes && <div style={{ gridColumn: '1 / -1' }}><span className="muted">Notes:</span> {p.summary_notes}</div>}
        </div>
        <div className="row">
          <b className="nowrap">Progress</b> <Progress value={planProgress(db, p.id)} />
          <span className="small muted nowrap">{ms.filter((m) => m.is_completed).length} of {ms.length} milestones</span>
        </div>
        <div className="row between wrap no-print"><PlanStatus s={s} p={p} /></div>
        <Steps p={p} />
        <div className="print-only" style={{ marginTop: 30 }}>
          <div className="grid g2"><div>Trainee signature: ______________________</div><div>Trainer signature: ______________________</div></div>
        </div>
      </div>
    </Modal>
  );
}
