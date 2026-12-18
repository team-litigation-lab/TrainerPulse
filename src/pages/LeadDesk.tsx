import { Eye, Plus, Wallet } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Kpi } from '../components/ui';
import { COST_CATEGORIES } from '../components/forms';
import {
  byId, cohortName, isOverdueLog, missingStamps, planNeedsReview, spotlight, traineeName, trainerName, type Row,
} from '../lib/metrics';
import { addDays, fmtDate, fmtMonth, money, todayStr } from '../lib/util';

type Item = { level: 0 | 1 | 2; area: string; item: string; detail: string; owner: string; date: string; open: () => void };
const LEVEL = [['bad', 'High'], ['warn', 'Medium'], ['info', 'Watch']] as const;

/** End of the Lead's (Matt's) workspace: department costs YTD and everything the head of training monitors. */
export function LeadDesk() {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const sym = db.settings.currency_symbol || '$';
  const year = s.filters.year || new Date().getFullYear();
  const upTo = year === new Date().getFullYear() ? today.slice(0, 7) : `${year}-12`;

  // ---- Department costs & expenses, year to date ----
  const costs = db.dept_costs.filter((c) => c.month_year >= `${year}-01` && c.month_year <= upTo);
  const tot = (rows: Row[], k: string) => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
  const budget = tot(costs, 'budgeted_amount');
  const actual = tot(costs, 'actual_amount');
  const deployed = db.trainees.filter((t) => t.deployment_date && t.deployment_date.startsWith(String(year))).length;
  const cats = [...COST_CATEGORIES, ...new Set(costs.map((c) => c.category).filter((c) => !COST_CATEGORIES.includes(c)))]
    .map((cat) => { const rows = costs.filter((c) => c.category === cat); return { cat, budget: tot(rows, 'budgeted_amount'), actual: tot(rows, 'actual_amount'), n: rows.length }; });
  const months = [...new Set(costs.map((c) => c.month_year))].sort()
    .map((m) => { const rows = costs.filter((c) => c.month_year === m); return { m, budget: tot(rows, 'budgeted_amount'), actual: tot(rows, 'actual_amount') }; });
  const usedPct = (b: number, a: number) => (b ? (a / b) * 100 : a ? Infinity : 0);
  const UseBadge = ({ b, a }: { b: number; a: number }) => {
    const p = usedPct(b, a);
    return <Badge t={p > 100 ? 'bad' : p >= 90 ? 'warn' : 'good'}>{p === Infinity ? 'No budget' : `${p.toFixed(0)}%`}</Badge>;
  };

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
  for (const t of db.tasks.filter((t) => t.status !== 'Done' && t.due_date && t.due_date < today)) {
    items.push({ level: t.priority === 'Urgent' ? 0 : 1, area: 'Dept. Task', item: `Overdue: ${t.title}`, detail: t.priority || '', owner: trainerName(db, t.assigned_to_id), date: t.due_date, open: () => s.navigate('/operations') });
  }
  for (const c of cats.filter((c) => c.budget && c.actual > c.budget)) {
    items.push({ level: 0, area: 'Budget', item: `${c.cat} over budget`, detail: `${money(c.actual, sym)} spent of ${money(c.budget, sym)}`, owner: '—', date: '', open: () => document.getElementById('lead-costs')?.scrollIntoView({ behavior: 'smooth' }) });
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

      <div className="card mb" id="lead-costs">
        <div className="card-head">
          <h2><Wallet size={17} /> Department Costs &amp; Expenses · YTD {year}</h2>
          <button className="btn btn-primary btn-sm" onClick={() => s.openForm('cost')}><Plus size={13} /> New Expense</button>
        </div>
        <div className="card-body">
          <div className="kpi-strip mb">
            <Kpi label="Budget YTD" value={money(budget, sym)} />
            <Kpi label="Spent YTD" value={money(actual, sym)} />
            <Kpi label={actual > budget ? 'Over budget' : 'Remaining'} value={money(Math.abs(budget - actual), sym)} />
            <Kpi label="Budget used" value={budget ? `${((actual / budget) * 100).toFixed(0)}%` : '—'} />
            <Kpi label="Cost per deployed trainee" value={deployed ? money(actual / deployed, sym) : '—'} hint={`${deployed} deployed in ${year}`} />
          </div>
          <div className="grid g2">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Category</th><th style={{ textAlign: 'right' }}>Budget</th><th style={{ textAlign: 'right' }}>Spent</th><th style={{ textAlign: 'right' }}>Variance</th><th>Used</th></tr></thead>
                <tbody>
                  {cats.map((c) => (
                    <tr key={c.cat}>
                      <td><b>{c.cat}</b></td>
                      <td style={{ textAlign: 'right' }}>{money(c.budget, sym)}</td>
                      <td style={{ textAlign: 'right' }}>{money(c.actual, sym)}</td>
                      <td style={{ textAlign: 'right', color: c.actual > c.budget ? 'var(--bad)' : undefined }}>{c.actual > c.budget ? '−' : ''}{money(Math.abs(c.budget - c.actual), sym)}</td>
                      <td>{c.n ? <UseBadge b={c.budget} a={c.actual} /> : '—'}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}><td>Total</td><td style={{ textAlign: 'right' }}>{money(budget, sym)}</td><td style={{ textAlign: 'right' }}>{money(actual, sym)}</td><td style={{ textAlign: 'right', color: actual > budget ? 'var(--bad)' : undefined }}>{actual > budget ? '−' : ''}{money(Math.abs(budget - actual), sym)}</td><td>{costs.length ? <UseBadge b={budget} a={actual} /> : '—'}</td></tr>
                </tbody>
              </table>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Month</th><th style={{ textAlign: 'right' }}>Budget</th><th style={{ textAlign: 'right' }}>Spent</th><th>Used</th></tr></thead>
                <tbody>
                  {months.map((m) => <tr key={m.m}><td><b>{fmtMonth(m.m)}</b></td><td style={{ textAlign: 'right' }}>{money(m.budget, sym)}</td><td style={{ textAlign: 'right' }}>{money(m.actual, sym)}</td><td><UseBadge b={m.budget} a={m.actual} /></td></tr>)}
                  {!months.length && <tr><td colSpan={4} className="muted">No expenses logged for {year} yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Month</th><th>Category</th><th>Cohort</th><th>Description</th><th style={{ textAlign: 'right' }}>Budget</th><th style={{ textAlign: 'right' }}>Spent</th><th>Logged by</th><th /></tr></thead>
            <tbody>
              {[...costs].sort((a, b) => b.month_year.localeCompare(a.month_year) || b.id - a.id).map((c) => (
                <tr key={c.id}>
                  <td className="nowrap">{fmtMonth(c.month_year)}</td>
                  <td>{c.category}</td>
                  <td>{c.cohort_id ? cohortName(db, c.cohort_id) : 'Department-wide'}</td>
                  <td>{c.description || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{money(c.budgeted_amount, sym)}</td>
                  <td style={{ textAlign: 'right' }}>{money(c.actual_amount, sym)}</td>
                  <td>{trainerName(db, c.created_by_id)}</td>
                  <td><button className="btn btn-sm" onClick={() => s.openForm('cost', c)}>Edit</button></td>
                </tr>
              ))}
              {!costs.length && <tr><td colSpan={8} className="muted">No expenses logged yet. Use Add Expense.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
