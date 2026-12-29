import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Pencil, Plus, Printer } from 'lucide-react';
import { useStore } from '../store';
import { ReportsPanel } from './Reports';
import AtAGlance from './AtAGlance';
import { ytdSections } from '../lib/reports';
import { r1, ytdOf } from '../lib/ytd';
import { Badge, Card, Empty, Kpi, Stars, Tabs } from '../components/ui';
import { CheckBar } from '../components/ModuleHealth';
import { ChartTip, DownloadChart, SERIES } from '../components/charts';
import { breakOf, rateOf, totalHours } from '../lib/salary';
import { cohortName, rangeBounds, traineeName, trainerName, type Row } from '../lib/metrics';
import { downloadCsv, fmtDate, money, pct } from '../lib/util';

type Tab = 'overview' | 'reports' | 'feedback';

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

  const d = useMemo(() => ytdOf(db, filters.cohortId, b), [db, filters.cohortId, b.from, b.to]);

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
          <div className="eyebrow">Reporting</div>
          <h1>YTD Analytics &amp; Reports</h1>
        </div>
        <div className="row no-print">
          <button className="btn" onClick={exportAll}><Download size={14} /> Export CSV</button>
          <button className="btn btn-primary" onClick={() => setPrinting(true)}><Printer size={14} /> Print Year-End Report</button>
        </div>
      </div>
      <CheckBar of={['Reports Crawler']} />
      <AtAGlance />
      <ReportsPanel ytd={ytdSections({ ...k, totalCost: d.totalCost }, d, sym)} />
      <Tabs tabs={[['overview', 'Executive Overview'], ['reports', 'Specific YTD Reports'], ['feedback', `Trainee Feedback Logs (${d.feedback.length})`]] as const} value={tab} onChange={setTab} />

      {show('overview') && (
        <>
          <div className="kpi-strip mb">
            <Kpi label="Trainees Onboarded" value={k.onboarded} hint={`${d.cohorts.length} cohort${d.cohorts.length === 1 ? '' : 's'}`} />
            <Kpi label="Total Deployed" value={k.deployed} hint={k.onboarded ? `${pct((k.deployed / k.onboarded) * 100)} of onboarded` : undefined} />
            <Kpi label="Overall Retention Rate" value={pct(k.retention)} hint={`${d.dropped.length} dropped / attrited`} />
            <Kpi label="Avg Competency Improvement" value={Number.isNaN(k.improvement) ? '—' : `${k.improvement > 0 ? '+' : ''}${k.improvement.toFixed(1)}%`} hint="Pre → post / latest" />
            <Kpi label="Action Plan Completion" value={pct(k.planRate)} hint={`${d.plans.length} non-draft plan${d.plans.length === 1 ? '' : 's'}`} />
            <Kpi label="Trainee Salary To Date" value={money(d.totalCost, sym)} hint={rateOf(db) ? `${sym}${rateOf(db)}/h · ${Math.round(totalHours(d.costs))} paid hours` : 'Training rate not set'} />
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

            <ChartCard title="Trainee Salary by Month" legend={[]} empty={!d.costTrend.length}>
              <ComposedChart data={d.costTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                <YAxis tickLine={false} axisLine={false} tickFormatter={(v) => `${sym}${v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : v}`} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<ChartTip prefix={sym} />} />
                <Bar dataKey="Trainee Salary" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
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
            title="Table 3 · Trainee Salary To Date"
            rows={d.costRows}
            onExport={() => csv('trainee-salary-to-date', d.costRows)}
            note={rateOf(db) ? `Paid hours (Time In to Time Out from the Discord sheet) × ${sym}${rateOf(db)}/h${breakOf(db) ? `, less a ${breakOf(db)}-minute unpaid break on days over 5 hours` : ''}. The rate is set by an admin on the Lead's workspace.` : 'The training hourly rate is not set yet: an admin sets it on the Lead\'s workspace.'}
            fmt={{ 'Salary To Date': (v) => money(v, sym) }}
            onEdit={(r) => s.openTrainee(r._row.id)}
            footer={
              <tr>
                <td colSpan={3}>Total · {d.deployed.length} deployed → {Number.isNaN(k.costPer) ? '—' : `${money(k.costPer, sym)} per deployed trainee`}</td>
                <td className="num">{Math.round(totalHours(d.costs))}</td>
                <td className="num">{money(d.totalCost, sym)}</td>
                <td />
                <td className="no-print" />
              </tr>
            }
          />
          <Report title="Table 4 · Trainer Utilization Report" rows={d.trainerRows} onExport={() => csv('trainer-utilization', d.trainerRows)} note="Hours come from Trainer Schedule blocks inside the selected range." />
          <Report title="Table 4b · Program Summary Report" rows={d.programRows} onExport={() => csv('program-summary', d.programRows)} fmt={{ 'Trainee Salary': (v) => money(v, sym), 'Cost / Deployed': (v) => (v === null ? '—' : money(v, sym)) }} />
        </div>
      )}

      {show('feedback') && (
        <div className={printing ? 'mt' : ''}>
          <div className="row between wrap mb no-print">
            <span className="small muted">What trainees answer in the Training Survey is in <button className="link-btn" onClick={() => s.navigate('/survey')}>Survey Summary</button>.</span>
            <button className="btn btn-sm btn-primary" onClick={() => s.openForm('feedback')}><Plus size={12} /> Log Feedback</button>
          </div>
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
      <div className="card-head"><h2>{title}</h2>{!empty && <DownloadChart name={title} />}</div>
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
                  {onEdit && <td className="no-print"><button className="icon-btn" title="Edit" onClick={() => onEdit(r)}><Pencil size={13} /></button></td>}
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
