import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../store';
import { Empty } from '../components/ui';
import { ChartTip, DownloadAllCharts, DownloadChart, SERIES } from '../components/charts';
import { byId, inRange, rangeBounds, trainerName, type Row } from '../lib/metrics';
import { statusName } from '../lib/dayMarks';
import { batchOn } from '../lib/moves';
import { batchPeople } from '../lib/refreshers';
import { fmtMonth } from '../lib/util';

/* "At a glance" charts on YTD Analytics & Reports. Colors are the app's validated categorical slots,
   always assigned in the same order; text stays in text colors; every chart has a hover tooltip and
   visible values so color is never the only cue. */

const AXIS = { tickLine: false, axisLine: false, tick: { fill: 'var(--text-2)', fontSize: 14, fontWeight: 600 } } as const;
const ATT = ['Present', 'Late', 'Absent', 'Excused'] as const;
const KINDS = ['Training', 'Check-in', 'Coaching', 'Other'] as const;

function Panel({ title, empty, children, legend }: { title: string; empty: boolean; children: ReactNode; legend?: ReactNode }) {
  return (
    <section className="card chart-card glance">
      <div className="card-head"><h2>{title}</h2>{!empty && <DownloadChart name={title} />}</div>
      <div className="card-body">{empty ? <Empty>No data in the selected range.</Empty> : <>{legend}{children}</>}</div>
    </section>
  );
}

export default function AtAGlance() {
  const s = useStore();
  const { db, filters } = s;
  const b = rangeBounds(filters);
  const inCohort = (cid: any) => filters.cohortId === 'all' || Number(cid) === filters.cohortId;
  const cohortOf = (tid: any) => byId(db.trainees, tid)?.cohort_id;

  // Attendance mix (donut)
  const att = db.attendance_records.filter((a) => inRange(a.date, b) && inCohort(batchOn(byId(db.trainees, a.trainee_id), a.date)));
  const mix = ATT.map((k) => ({ name: statusName(k), value: att.filter((a) => a.status === k).length }));
  const counted = att.filter((a) => a.status !== 'Excused');
  const rate = counted.length ? Math.round((counted.filter((a) => a.status !== 'Absent').length / counted.length) * 1000) / 10 : null;

  // Attendance rate by month (line)
  const months = [...new Set(att.map((a) => a.date.slice(0, 7)))].sort();
  const rateTrend = months.map((m) => {
    const rows = att.filter((a) => a.date.startsWith(m) && a.status !== 'Excused');
    return { name: fmtMonth(m), Rate: rows.length ? Math.round((rows.filter((a) => a.status !== 'Absent').length / rows.length) * 1000) / 10 : null };
  });

  // Trainee outcomes (bar), of the batches that began in these days
  const cohortIds = new Set(db.cohorts.filter((c) => inCohort(c.id) && inRange(c.start_date, b)).map((c) => c.id));
  const trainees = batchPeople(db).filter((t) => cohortIds.has(t.cohort_id));
  const outcomeNames = [...new Set(trainees.map((t) => t.deployment_status || 'In Training'))];
  const outcomes = outcomeNames.map((n) => ({ name: n, Trainees: trainees.filter((t) => (t.deployment_status || 'In Training') === n).length })).sort((a, b2) => b2.Trainees - a.Trainees);

  // Sessions by facilitator (stacked bar, from the Training Roadmap)
  const sessions = (db.roadmap_entries || []).filter((e) => e.start_date <= b.to && (e.end_date || e.start_date) >= b.from && (filters.cohortId === 'all' || e.cohort_id === filters.cohortId) && e.status !== 'Cancelled');
  const kindOf = (e: Row) => (KINDS.includes(e.kind) ? e.kind : 'Other');
  const facIds = [...new Set(sessions.map((e) => e.facilitator_id).filter(Boolean))];
  const byFac = facIds.map((id) => {
    const mine = sessions.filter((e) => e.facilitator_id === id);
    return { name: trainerName(db, id), ...Object.fromEntries(KINDS.map((k) => [k, mine.filter((e) => kindOf(e) === k).length])), total: mine.length };
  }).sort((a, b2) => b2.total - a.total);

  // Red flags by category (bar)
  const flags = db.trainee_flags.filter((f) => inRange(f.date, b) && inCohort(cohortOf(f.trainee_id)));
  const flagCats = [...new Set(flags.map((f) => f.category))].map((c) => ({ name: c, Flags: flags.filter((f) => f.category === c).length, Open: flags.filter((f) => f.category === c && f.status !== 'Resolved').length }))
    .sort((a, b2) => b2.Flags - a.Flags);

  // Coaching logs per month (columns)
  const logs = db.coaching_logs.filter((l) => inRange(l.date, b) && inCohort(cohortOf(l.trainee_id)));
  const logMonths = [...new Set(logs.map((l) => l.date.slice(0, 7)))].sort().map((m) => ({ name: fmtMonth(m), Logs: logs.filter((l) => l.date.startsWith(m)).length }));

  const hBarHeight = (n: number) => Math.max(160, n * 44 + 40);

  return (
    <>
    <div className="glance-bar"><DownloadAllCharts /></div>
    <div className="glance-grid mb">
      <Panel title="Attendance mix" empty={!att.length}>
        <div className="donut-wrap">
          <div className="donut">
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Tooltip content={<ChartTip />} />
                <Pie data={mix} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
                  {mix.map((m, i) => <Cell key={m.name} fill={SERIES[i]} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="donut-center"><b>{rate == null ? '—' : `${rate}%`}</b><span>attendance</span></div>
          </div>
          <ul className="donut-legend">
            {mix.map((m, i) => (
              <li key={m.name}><i style={{ background: SERIES[i] }} /><span>{m.name}</span><b>{m.value}</b><em>{att.length ? `${Math.round((m.value / att.length) * 100)}%` : ''}</em></li>
            ))}
          </ul>
        </div>
      </Panel>

      <Panel title="Attendance rate by month" empty={!rateTrend.length}>
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={rateTrend} margin={{ top: 28, right: 24, left: -14, bottom: 0 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="name" {...AXIS} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" {...AXIS} />
            <Tooltip content={<ChartTip unit="%" digits={1} />} cursor={{ stroke: 'var(--border-strong)' }} />
            <Line type="monotone" dataKey="Rate" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, fill: SERIES[0], stroke: 'var(--surface)', strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} connectNulls>
              <LabelList dataKey="Rate" position="top" formatter={(v: any) => (v == null ? '' : `${v}%`)} style={{ fill: 'var(--text-2)', fontSize: 13, fontWeight: 700 }} />
            </Line>
          </LineChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Trainee outcomes" empty={!outcomes.length}>
        <ResponsiveContainer width="100%" height={hBarHeight(outcomes.length)}>
          <BarChart data={outcomes} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 0 }} barCategoryGap="28%">
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={130} {...AXIS} tick={{ fill: 'var(--text-2)', fontSize: 14.5, fontWeight: 700 }} />
            <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-2)' }} />
            <Bar dataKey="Trainees" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
              <LabelList dataKey="Trainees" position="right" style={{ fill: 'var(--text)', fontSize: 14, fontWeight: 800 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Sessions by facilitator" empty={!byFac.length}
        legend={<div className="legend">{KINDS.map((k, i) => <span key={k}><i style={{ background: SERIES[i] }} />{k}</span>)}</div>}>
        <ResponsiveContainer width="100%" height={hBarHeight(byFac.length)}>
          <BarChart data={byFac} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 0 }} barCategoryGap="28%">
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={90} {...AXIS} tick={{ fill: 'var(--text-2)', fontSize: 14.5, fontWeight: 700 }} />
            <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-2)' }} />
            {KINDS.map((k, i) => (
              <Bar key={k} dataKey={k} stackId="s" fill={SERIES[i]} stroke="var(--surface)" strokeWidth={2} maxBarSize={22} isAnimationActive={false} radius={i === KINDS.length - 1 ? [0, 4, 4, 0] : 0}>
                {i === KINDS.length - 1 && <LabelList dataKey="total" position="right" style={{ fill: 'var(--text)', fontSize: 14, fontWeight: 800 }} />}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Red flags by category" empty={!flagCats.length}
        legend={<div className="legend"><span><i style={{ background: SERIES[0] }} />All flags</span><span><i style={{ background: SERIES[1] }} />Still open</span></div>}>
        <ResponsiveContainer width="100%" height={hBarHeight(flagCats.length)}>
          <BarChart data={flagCats} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 0 }} barGap={2} barCategoryGap="24%">
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={130} {...AXIS} tick={{ fill: 'var(--text-2)', fontSize: 14.5, fontWeight: 700 }} />
            <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-2)' }} />
            <Bar dataKey="Flags" name="All flags" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false}>
              <LabelList dataKey="Flags" position="right" style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
            </Bar>
            <Bar dataKey="Open" name="Still open" fill={SERIES[1]} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false}>
              <LabelList dataKey="Open" position="right" style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Coaching logs per month" empty={!logMonths.length}>
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={logMonths} margin={{ top: 18, right: 8, left: -18, bottom: 0 }} barCategoryGap="30%">
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="name" {...AXIS} />
            <YAxis allowDecimals={false} {...AXIS} />
            <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-2)' }} />
            <Bar dataKey="Logs" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              <LabelList dataKey="Logs" position="top" style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
    </>
  );
}
