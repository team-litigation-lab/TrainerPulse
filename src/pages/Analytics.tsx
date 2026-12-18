import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Copy, Download, ExternalLink, Pencil, Plus, Printer, RefreshCw, Save } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Card, Empty, Kpi, Stars, Tabs } from '../components/ui';
import { ChartTip, Legend, SERIES } from '../components/charts';
import { COST_CATEGORIES } from '../components/forms';
import { activeTrainers, attendanceRate, byId, cohortName, competencyDelta, eventHours, inRange, rangeBounds, traineeName, trainerName, type Row } from '../lib/metrics';
import { avg, downloadCsv, fmtDate, fmtFull, fmtMonth, money, pct, sum, todayStr } from '../lib/util';

type Tab = 'overview' | 'reports' | 'feedback';
const r1 = (n: number) => (Number.isNaN(n) ? null : Math.round(n * 10) / 10);

export default function Analytics() {
  const s = useStore();
  const { db, filters } = s;
  const [tab, setTab] = useState<Tab>('overview');
  const [printing, setPrinting] = useState(false);
  const b = rangeBounds(filters);
  const sym = db.settings.currency_symbol || '$';

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 400);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [printing]);

  const d = useMemo(() => {
    const cohorts = db.cohorts.filter((c) => (filters.cohortId === 'all' || c.id === filters.cohortId) && (c.start_date || '') <= b.to && (c.end_date || '9999') >= b.from).sort((a, b2) => (a.start_date || '').localeCompare(b2.start_date || ''));
    const cids = new Set(cohorts.map((c) => c.id));
    const trainees = db.trainees.filter((t) => cids.has(t.cohort_id));
    const tids = new Set(trainees.map((t) => t.id));
    const deployed = trainees.filter((t) => t.deployment_status === 'Deployed');
    const dropped = trainees.filter((t) => t.deployment_status === 'Dropped/Attrited');
    const costs = db.dept_costs.filter((c) => inRange(`${c.month_year}-15`, { from: `${b.from.slice(0, 7)}-01`, to: `${b.to.slice(0, 7)}-31` }) && (filters.cohortId === 'all' || c.cohort_id === filters.cohortId)).sort((a, b2) => a.month_year.localeCompare(b2.month_year) || a.category.localeCompare(b2.category));
    const feedback = db.feedback_logs.filter((f) => inRange(f.date, b) && (filters.cohortId === 'all' || f.cohort_id === filters.cohortId)).sort((a, b2) => b2.date.localeCompare(a.date));
    const plans = db.trainee_action_plans.filter((p) => tids.has(p.trainee_id) && p.status !== 'Draft');
    const deltas = trainees.map((t) => competencyDelta(db, t.id)).filter(Boolean) as NonNullable<ReturnType<typeof competencyDelta>>[];
    const totalCost = sum(costs.map((c) => c.actual_amount));

    const cohortRows = cohorts.map((c) => {
      const ts = trainees.filter((t) => t.cohort_id === c.id);
      const dep = ts.filter((t) => t.deployment_status === 'Deployed');
      const grad = ts.filter((t) => ['Graduated', 'Deployed'].includes(t.deployment_status));
      const drop = ts.filter((t) => t.deployment_status === 'Dropped/Attrited');
      const ret = dep.filter((t) => t.retained_90_days === 1);
      const known = dep.filter((t) => t.retained_90_days !== null);
      return {
        Cohort: c.name, 'Program Track': c.program_track, 'Lead Trainer': trainerName(db, c.lead_trainer_id), Status: c.status, Start: c.start_date, End: c.end_date,
        Onboarded: ts.length, Graduated: grad.length, Deployed: dep.length, 'Dropped / Attrited': drop.length, 'Retained 90 Days': ret.length,
        'Retention Rate %': ts.length ? r1(((ts.length - drop.length) / ts.length) * 100) : null,
        'Deployment Rate %': ts.length ? r1((dep.length / ts.length) * 100) : null,
        '90-Day Retention %': known.length ? r1((ret.length / known.length) * 100) : null,
      };
    });
    const traineeRows = trainees.map((t) => {
      const cs = db.competency_scores.filter((c) => c.trainee_id === t.id);
      const m = (k: string) => r1(avg(cs.map((c) => c[k]).filter((v) => v !== null && v !== undefined)));
      const dl = competencyDelta(db, t.id);
      return {
        Trainee: t.full_name, 'Portal ID': t.external_portal_id, Cohort: cohortName(db, t.cohort_id), 'Pre Avg': m('pre_score'), 'Mid Avg': m('mid_score'), 'Post Avg': m('post_score'),
        'Improvement (pts)': dl ? r1(dl.delta) : null, 'Improvement %': dl ? r1(dl.pctChange) : null, 'Assessment %': t.assessment_score, 'QA %': t.qa_score, 'Attendance %': r1(attendanceRate(db, t.id) ?? NaN), Status: t.overall_status, Deployment: t.deployment_status,
      };
    });
    const costRows = costs.map((c) => ({ _row: c, Month: c.month_year, Category: c.category, Cohort: c.cohort_id ? cohortName(db, c.cohort_id) : 'Department-wide', Description: c.description, Budgeted: c.budgeted_amount, Actual: c.actual_amount, Variance: c.budgeted_amount - c.actual_amount }));
    const events = db.schedule_events.filter((e) => inRange(e.start_datetime, b));
    const trainerRows = activeTrainers(db).map((t) => {
      const ev = events.filter((e) => e.trainer_id === t.id);
      const hrs = (cat: string) => r1(sum(ev.filter((e) => e.category === cat).map(eventHours))) || 0;
      const training = hrs('Training / Facilitation'), admin = hrs('Admin / Grading'), meet = (hrs('Team Meeting') || 0) + (hrs('Management Meeting') || 0);
      const total = training + admin + meet;
      const fb = feedback.filter((f) => f.trainer_id === t.id);
      return {
        Trainer: t.name, Role: t.role, 'Cohorts Led': cohorts.filter((c) => c.lead_trainer_id === t.id).length, 'Training Hrs': training, 'Admin Hrs': admin, 'Meeting Hrs': meet,
        'Utilization % (Training)': total ? r1((training / total) * 100) : null,
        'Coaching Logs': db.coaching_logs.filter((l) => l.trainer_id === t.id && inRange(l.date, b)).length,
        'Action Plans Owned': plans.filter((p) => p.owner_trainer_id === t.id).length,
        'Tasks Completed': db.tasks.filter((x) => x.assigned_to_id === t.id && x.status === 'Done').length,
        'Avg Feedback (5)': r1(avg(fb.map((f) => f.overall_rating))),
      };
    });
    const programRows = [...new Set(cohorts.map((c) => c.program_track))].map((track) => {
      const cs = cohorts.filter((c) => c.program_track === track);
      const ts = trainees.filter((t) => cs.some((c) => c.id === t.cohort_id));
      const dls = ts.map((t) => competencyDelta(db, t.id)).filter(Boolean) as any[];
      const fb = feedback.filter((f) => cs.some((c) => c.id === f.cohort_id));
      const cost = sum(costs.filter((c) => cs.some((x) => x.id === c.cohort_id)).map((c) => c.actual_amount));
      const dep = ts.filter((t) => t.deployment_status === 'Deployed').length;
      return { 'Program Track': track, Cohorts: cs.length, Trainees: ts.length, Deployed: dep, 'Avg Competency Improvement %': r1(avg(dls.map((x) => x.pctChange))), 'Avg Feedback (5)': r1(avg(fb.map((f) => f.overall_rating))), 'Cohort-Attributed Cost': Math.round(cost), 'Cost / Deployed': dep ? Math.round(cost / dep) : null };
    });

    // ---- chart data ----
    const funnel = cohortRows.map((c) => ({ name: c.Cohort.split(' - ')[0], Onboarded: c.Onboarded, Graduated: c.Graduated, Deployed: c.Deployed, 'Retained 90d': c['Retained 90 Days'] }));
    const cats = [...new Set(db.competency_scores.map((c) => c.category))];
    const competency = cats.map((category) => {
      const rows = db.competency_scores.filter((c) => c.category === category && tids.has(c.trainee_id));
      return { name: category, 'Pre-Training': r1(avg(rows.map((x) => x.pre_score))), 'Post / Latest': r1(avg(rows.map((x) => x.post_score ?? x.mid_score ?? x.pre_score))) };
    });
    const months = [...new Set(costs.map((c) => c.month_year))].sort();
    const costCats = COST_CATEGORIES.filter((c) => costs.some((x) => x.category === c));
    const costTrend = months.map((m) => {
      const row: Row = { name: fmtMonth(m), Budget: sum(costs.filter((c) => c.month_year === m).map((c) => c.budgeted_amount)) };
      costCats.forEach((c) => (row[c] = sum(costs.filter((x) => x.month_year === m && x.category === c).map((x) => x.actual_amount))));
      return row;
    });
    const fbMonths = [...new Set(feedback.map((f) => f.date.slice(0, 7)))].sort();
    const fbTrend = fbMonths.map((m) => {
      const rows = feedback.filter((f) => f.date.slice(0, 7) === m);
      return { name: fmtMonth(m), Overall: r1(avg(rows.map((f) => f.overall_rating))), 'Curriculum Clarity': r1(avg(rows.map((f) => f.curriculum_rating))), 'Trainer Support': r1(avg(rows.map((f) => f.support_rating))), n: rows.length };
    });

    return {
      cohorts, trainees, deployed, dropped, costs, feedback, plans, totalCost, cohortRows, traineeRows, costRows, trainerRows, programRows, funnel, competency, costTrend, costCats, fbTrend,
      kpis: {
        onboarded: trainees.length, deployed: deployed.length,
        retention: trainees.length ? ((trainees.length - dropped.length) / trainees.length) * 100 : NaN,
        improvement: avg(deltas.map((x) => x.pctChange)),
        planRate: plans.length ? (plans.filter((p) => p.status === 'Completed').length / plans.length) * 100 : NaN,
        costPer: deployed.length ? totalCost / deployed.length : NaN,
        csat: avg(feedback.map((f) => f.overall_rating)),
      },
    };
  }, [db, filters.cohortId, b.from, b.to]);

  const strip = (rows: Row[]) => rows.map(({ _row, ...rest }) => rest);
  const csv = (name: string, rows: Row[]) => (downloadCsv(`trainerpulse-${name}-${b.from}_to_${b.to}.csv`, strip(rows)) ? s.toast(`Exported ${name}.csv`) : s.toast('Nothing to export for this range', 'error'));
  const feedbackRows = d.feedback.map((f) => ({
    _row: f, Date: f.date, Cohort: cohortName(db, f.cohort_id), Trainee: f.trainee_id ? traineeName(db, f.trainee_id) : 'Anonymous', 'Trainer(s)': f.trainer_id ? trainerName(db, f.trainer_id) : '—',
    'Overall Rating': f.overall_rating, 'Curriculum Clarity': f.curriculum_rating, 'Trainer Support': f.support_rating, 'Key Takeaways': f.comments, 'Suggestions for Improvement': f.improvement_suggestions, Source: f.source, Status: f.status,
  }));
  const exportAll = () => {
    const k = d.kpis;
    if (tab === 'feedback') return csv('feedback-logs', feedbackRows);
    csv('kpi-summary', [{ 'Range From': b.from, 'Range To': b.to, 'Trainees Onboarded': k.onboarded, 'Total Deployed': k.deployed, 'Retention Rate %': r1(k.retention), 'Avg Competency Improvement %': r1(k.improvement), 'Action Plan Completion %': r1(k.planRate), 'Total Dept Cost': Math.round(d.totalCost), 'Cost Per Deployed Trainee': r1(k.costPer), 'Avg Feedback Rating': r1(k.csat) }]);
    if (tab === 'reports') {
      csv('cohort-retention-deployment', d.cohortRows); csv('trainee-competency-improvement', d.traineeRows); csv('department-costs-roi', d.costRows); csv('trainer-utilization', d.trainerRows); csv('program-summary', d.programRows);
    }
  };
  const show = (t: Tab) => printing || tab === t;
  const k = d.kpis;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>YTD Analytics &amp; Reports</h1>
          <p>{filters.range === 'Custom' ? 'Custom range' : `${filters.range} ${filters.year}`} · {fmtFull(b.from)} – {fmtFull(b.to)} · {filters.cohortId === 'all' ? 'All cohorts' : cohortName(db, filters.cohortId)} <span className="faint no-print">(change in the top bar)</span></p>
        </div>
        <div className="row no-print">
          <button className="btn" onClick={exportAll}><Download size={14} /> Export CSV</button>
          <button className="btn btn-primary" onClick={() => setPrinting(true)}><Printer size={14} /> Print EOY Report</button>
        </div>
      </div>
      <Tabs tabs={[['overview', 'Executive Overview'], ['reports', 'Specific YTD Reports'], ['feedback', `Trainee Feedback Logs (${d.feedback.length})`]] as const} value={tab} onChange={setTab} />

      {show('overview') && (
        <>
          <div className="kpi-strip mb">
            <Kpi label="Trainees Onboarded" value={k.onboarded} hint={`${d.cohorts.length} cohort${d.cohorts.length === 1 ? '' : 's'}`} />
            <Kpi label="Total Deployed" value={k.deployed} hint={k.onboarded ? `${pct((k.deployed / k.onboarded) * 100)} of onboarded` : undefined} />
            <Kpi label="Overall Retention Rate" value={pct(k.retention)} hint={`${d.dropped.length} dropped / attrited`} />
            <Kpi label="Avg Competency Improvement" value={Number.isNaN(k.improvement) ? '—' : `+${k.improvement.toFixed(1)}%`} hint="Pre → post / latest" />
            <Kpi label="Action Plan Completion" value={pct(k.planRate)} hint={`${d.plans.length} non-draft plan${d.plans.length === 1 ? '' : 's'}`} />
            <Kpi label="Total Dept. Cost" value={money(d.totalCost, sym)} hint={`Budget ${money(sum(d.costs.map((c) => c.budgeted_amount)), sym)}`} />
            <Kpi label="Cost Per Deployed Trainee" value={Number.isNaN(k.costPer) ? '—' : money(k.costPer, sym)} />
            <Kpi label="Avg Feedback Rating" value={Number.isNaN(k.csat) ? '—' : `${k.csat.toFixed(2)} / 5`} hint={`${d.feedback.length} response${d.feedback.length === 1 ? '' : 's'}`} />
          </div>

          <div className="grid g2 mb">
            <ChartCard title="Trainee vs. Deployment Funnel by Cohort" empty={!d.funnel.length} legend={['Onboarded', 'Graduated', 'Deployed', 'Retained 90d']}>
              <BarChart data={d.funnel} barGap={2} barCategoryGap="24%" margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTip />} />
                {['Onboarded', 'Graduated', 'Deployed', 'Retained 90d'].map((key, i) => <Bar key={key} dataKey={key} fill={SERIES[i]} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />)}
              </BarChart>
            </ChartCard>

            <ChartCard title="Competency Improvement (Pre vs. Post)" empty={!d.trainees.length} legend={['Pre-Training', 'Post / Latest']}>
              <BarChart data={d.competency} barGap={2} barCategoryGap="30%" margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                <YAxis domain={[0, 100]} unit="%" tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTip unit="%" digits={1} />} />
                <Bar dataKey="Pre-Training" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                <Bar dataKey="Post / Latest" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
              </BarChart>
            </ChartCard>

            <ChartCard title="Department Cost Breakdown & Trend" empty={!d.costTrend.length} legend={d.costCats} extraLegend={<span><i style={{ background: 'var(--text)', height: 2, borderRadius: 0 }} />Budget</span>}>
              <ComposedChart data={d.costTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                <YAxis tickLine={false} axisLine={false} tickFormatter={(v) => `${sym}${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTip prefix={sym} />} />
                {d.costCats.map((c, i) => <Bar key={c} dataKey={c} stackId="a" fill={i < 4 ? SERIES[i] : 'var(--text-3)'} stroke="var(--surface)" strokeWidth={2} maxBarSize={26} isAnimationActive={false} />)}
                <Line dataKey="Budget" stroke="var(--text)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ChartCard>

            <ChartCard title="Program Feedback Trend (monthly average, 1–5)" empty={!d.fbTrend.length} legend={['Overall', 'Curriculum Clarity', 'Trainer Support']}>
              <LineChart data={d.fbTrend} margin={{ top: 8, right: 16, left: -22, bottom: 0 }}>
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTip digits={1} />} />
                {['Overall', 'Curriculum Clarity', 'Trainer Support'].map((key, i) => <Line key={key} dataKey={key} stroke={SERIES[i]} strokeWidth={2} dot={{ r: 4, fill: SERIES[i], stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />)}
              </LineChart>
            </ChartCard>
          </div>
        </>
      )}

      {show('reports') && (
        <div className="col" style={{ gap: 16 }}>
          <Report title="Table 1 · Cohort Retention & Deployment Report" rows={d.cohortRows} onExport={() => csv('cohort-retention-deployment', d.cohortRows)} fmt={{ Start: fmtDate, End: fmtDate, Status: (v) => <Badge>{v}</Badge> }} />
          <Report title="Table 2 · Trainee Competency Improvement Report" rows={d.traineeRows} onExport={() => csv('trainee-competency-improvement', d.traineeRows)} fmt={{ Status: (v) => <Badge>{v}</Badge>, Deployment: (v) => <Badge>{v}</Badge>, 'Improvement (pts)': (v) => (v === null ? '—' : <b>{v > 0 ? '+' : ''}{v}</b>) }} />
          <Report
            title="Table 3 · Department Costs & ROI Report"
            rows={d.costRows}
            onExport={() => csv('department-costs-roi', d.costRows)}
            actions={<button className="btn btn-sm btn-primary" onClick={() => s.openForm('cost')}><Plus size={12} /> Add Cost Entry</button>}
            fmt={{ Month: fmtMonth, Budgeted: (v) => money(v, sym), Actual: (v) => money(v, sym), Variance: (v) => <span style={{ color: v < 0 ? 'var(--bad)' : 'var(--good)' }}>{v < 0 ? '-' : '+'}{money(Math.abs(v), sym)}</span> }}
            onEdit={(r) => s.openForm('cost', r._row)}
            footer={
              <tr>
                <td colSpan={4}>Total · {d.deployed.length} deployed → {Number.isNaN(k.costPer) ? '—' : `${money(k.costPer, sym)} per deployed trainee`} · {d.trainees.length ? `${money(d.totalCost / d.trainees.length, sym)} per onboarded trainee` : ''}</td>
                <td className="num">{money(sum(d.costs.map((c) => c.budgeted_amount)), sym)}</td>
                <td className="num">{money(d.totalCost, sym)}</td>
                <td className="num">{money(sum(d.costs.map((c) => c.budgeted_amount)) - d.totalCost, sym)}</td>
                <td className="no-print" />
              </tr>
            }
          />
          <Report title="Table 4 · Trainer Utilization Report" rows={d.trainerRows} onExport={() => csv('trainer-utilization', d.trainerRows)} note="Hours come from Trainer Schedule blocks inside the selected range." />
          <Report title="Table 4b · Program Summary Report" rows={d.programRows} onExport={() => csv('program-summary', d.programRows)} fmt={{ 'Cohort-Attributed Cost': (v) => money(v, sym), 'Cost / Deployed': (v) => (v === null ? '—' : money(v, sym)) }} />
        </div>
      )}

      {show('feedback') && (
        <div className={printing ? 'mt' : ''}>
          <FeedbackBanner />
          <Report
            title="Feedback Log"
            rows={feedbackRows}
            onExport={() => csv('feedback-logs', feedbackRows)}
            onEdit={(r) => s.openForm('feedback', r._row)}
            fmt={{ Date: fmtDate, 'Overall Rating': (v) => <Stars value={v} />, Status: (v) => <Badge>{v}</Badge>, Source: (v) => <Badge outline>{v}</Badge>, 'Key Takeaways': (v) => <div style={{ minWidth: 200 }}>{v || '—'}</div>, 'Suggestions for Improvement': (v) => <div style={{ minWidth: 200 }}>{v || '—'}</div> }}
          />
        </div>
      )}
    </>
  );
}

function ChartCard({ title, legend, extraLegend, empty, children }: { title: string; legend: string[]; extraLegend?: ReactNode; empty: boolean; children: React.ReactElement }) {
  return (
    <section className="card chart-card">
      <div className="card-head"><h2>{title}</h2></div>
      <div className="card-body">
        {empty ? <Empty>No data in the selected range.</Empty> : (
          <>
            <div className="legend">{legend.map((l, i) => <span key={l}><i style={{ background: i < 4 ? SERIES[i] : 'var(--text-3)' }} />{l}</span>)}{extraLegend}</div>
            <ResponsiveContainer width="100%" height={250}>{children}</ResponsiveContainer>
          </>
        )}
      </div>
    </section>
  );
}

function Report({ title, rows, onExport, fmt = {}, actions, footer, onEdit, note }: { title: string; rows: Row[]; onExport: () => void; fmt?: Record<string, (v: any) => ReactNode>; actions?: ReactNode; footer?: ReactNode; onEdit?: (r: Row) => void; note?: string }) {
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => c !== '_row') : [];
  return (
    <Card flush title={title} actions={<>{actions}<button className="btn btn-sm" onClick={onExport}><Download size={12} /> Export CSV</button></>}>
      {!rows.length ? <Empty>No records in the selected range.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr>{cols.map((c) => <th key={c} className={typeof rows[0][c] === 'number' && c !== 'Overall Rating' ? 'num' : ''}>{c}</th>)}{onEdit && <th className="no-print" />}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r._row?.id ?? i}>
                  {cols.map((c) => <td key={c} className={typeof r[c] === 'number' && c !== 'Overall Rating' ? 'num' : ''}>{fmt[c] ? fmt[c](r[c]) : r[c] === null || r[c] === undefined || r[c] === '' ? '—' : r[c]}</td>)}
                  {onEdit && <td className="no-print"><button className="btn btn-sm" title="Edit" onClick={() => onEdit(r)}><Pencil size={13} /> Edit</button></td>}
                </tr>
              ))}
            </tbody>
            {footer && <tfoot>{footer}</tfoot>}
          </table>
        </div>
      )}
      {note && <div className="small faint" style={{ padding: '8px 12px' }}>{note}</div>}
    </Card>
  );
}

function FeedbackBanner() {
  const s = useStore();
  const saved = s.db.settings.feedback_form_url || '';
  const [url, setUrl] = useState(saved);
  const [err, setErr] = useState('');
  useEffect(() => setUrl(saved), [saved]);
  const save = () => {
    if (!/^https?:\/\/\S+$/i.test(url.trim())) return setErr('Enter a valid http(s) form URL.');
    setErr('');
    s.saveSettings({ feedback_form_url: url.trim() }, 'Feedback form link saved');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(saved); s.toast('Form link copied'); } catch { s.toast('Could not copy — select the link and copy it manually', 'error'); }
  };
  return (
    <section className="card mb no-print" style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}>
      <div className="card-body col">
        <div className="row between wrap">
          <div><h2>Linked Trainee Feedback Form</h2><div className="small muted">External / Portal form that trainees fill out. Responses sync into the log below.</div></div>
          <div className="row wrap">
            <button className="btn btn-sm" onClick={copy} disabled={!saved}><Copy size={12} /> Copy Link</button>
            <a className="btn btn-sm" href={saved || undefined} target="_blank" rel="noreferrer"><ExternalLink size={12} /> Open Form</a>
            <button className="btn btn-sm" onClick={() => s.syncNow({ direction: 'inbound', entity: 'Feedback' })} disabled={s.syncing}><RefreshCw size={12} className={s.syncing ? 'spin' : ''} /> Sync Portal Responses</button>
            <button className="btn btn-sm btn-primary" onClick={() => s.openForm('feedback')}><Plus size={12} /> Log Manual Feedback</button>
          </div>
        </div>
        <div className="row">
          <input className={`input ${err ? 'invalid' : ''}`} value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Feedback form URL" placeholder="https://portal.yourcompany.com/forms/training-feedback" />
          <button className="btn" onClick={save} disabled={url.trim() === saved}><Save size={14} /> Save</button>
        </div>
        {err && <span style={{ color: 'var(--bad)' }} className="small">{err}</span>}
      </div>
    </section>
  );
}
