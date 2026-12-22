import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronRight, Download, FileSpreadsheet, Pencil, Plus, Printer } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Empty, Kpi, Tabs } from '../components/ui';
import { ChartTip, DownloadAllCharts, DownloadChart, SERIES } from '../components/charts';
import { trainerName } from '../lib/metrics';
import { downloadCsv, todayStr } from '../lib/util';
import {
  conclusion, feedbackExcellence, itemsOf, METRICS, quarterStats, ratingRows, retention, SECTIONS, turnover, yearEndSections, yearStats,
  type SectionKey, type Stats,
} from '../lib/yearEnd';

type Tab = 'outcomes' | 'challenges' | 'ratings' | 'weak' | 'summary';
const AXIS = { tickLine: false, axisLine: false, tick: { fill: 'var(--text-2)', fontSize: 14, fontWeight: 600 } } as const;
const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'Gross'] as const;

function ChartPanel({ title, legend, children }: { title: string; legend?: ReactNode; children: ReactNode }) {
  const [main, vs] = title.split(' vs ');
  return (
    <section className="card chart-card">
      <div className="card-head"><h2><span>{main}{vs && <> <span className="nocap">vs</span> {vs}</>}</span></h2><DownloadChart name={title} /></div>
      <div className="card-body">{legend}{children}</div>
    </section>
  );
}

export default function YearEnd() {
  const s = useStore();
  const { db } = s;
  const [thisYear, thisMonth] = todayStr().split('-').map(Number);
  const [year, setYear] = useState(() => {
    const has = (y: number) => (db.outcome_stats || []).some((r) => Number(r.year) === y) || (db.report_items || []).some((r) => Number(r.year) === y) || db.cohorts.some((c) => c.start_date?.startsWith(String(y)));
    const latest = Math.max(0, ...(db.outcome_stats || []).map((r) => Number(r.year)), ...(db.report_items || []).map((r) => Number(r.year)));
    return has(thisYear) || !latest ? thisYear : latest;
  });
  const [tab, setTab] = useState<Tab>('outcomes');
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('Gross');
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);
  // The selected year's quarterly table starts open, the year before closed; a click flips either.
  const [flipped, setFlipped] = useState<number[]>([]);
  const toggleQ = (y: number) => setFlipped((o) => (o.includes(y) ? o.filter((x) => x !== y) : [...o, y]));
  const isOpenQ = (y: number) => printing || (y === year) !== flipped.includes(y);
  const prevYear = year - 1;

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 400);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [printing]);

  const now = useMemo(() => yearStats(db, year), [db, year]);
  const prev = useMemo(() => yearStats(db, prevYear), [db, prevYear]);
  const pick = (y: typeof now, p: (typeof PERIODS)[number]) => (p === 'Gross' ? y.gross : y.quarters[Number(p[1]) - 1]);
  const cur = pick(now, period), old = pick(prev, period);
  const years = useMemo(() => {
    const ys = new Set<number>([thisYear, thisYear - 1]);
    (db.outcome_stats || []).forEach((r) => ys.add(Number(r.year)));
    (db.report_items || []).forEach((r) => ys.add(Number(r.year)));
    (db.excellence_ratings || []).forEach((r) => ys.add(Number(r.year)));
    db.cohorts.forEach((c) => c.start_date && ys.add(Number(c.start_date.slice(0, 4))));
    return [...ys].sort((a, b) => b - a);
  }, [db, thisYear]);

  const show = (t: Tab) => printing || tab === t;
  const sections = () => yearEndSections(db, year, (id) => trainerName(db, id));
  const toSheets = async () => {
    const st = db.settings;
    if (!st.sheets_script_url || !st.sheets_report_key_masked) { s.toast('Set up Google Sheets reports first (Portal Sync & Settings).', 'error'); return s.navigate('/portal'); }
    const win = window.open('about:blank', '_blank');
    setBusy(true);
    try {
      const out = await http<{ url: string }>('POST', '/api/reports/sheets', { report: { title: `Year-End Report ${year}`, subtitle: `Planning, Strategy and Forecast · ${year} vs ${prevYear}`, sections: sections() } });
      if (win) win.location.href = out.url; else window.open(out.url, '_blank');
      s.toast(`Year-End Report ${year} is in the trainers' Google Sheet`);
      s.refresh();
    } catch (e: any) { win?.close(); s.toast(e.message, 'error'); }
    setBusy(false);
  };
  const toCsv = () => {
    let n = 0;
    sections().forEach((sec) => {
      const rows = sec.rows.map((row) => Object.fromEntries(sec.columns.map((c, i) => [c.title, row[i] ?? ''])));
      if (downloadCsv(`trainerpulse-${sec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, rows)) n++;
    });
    s.toast(n ? `Downloaded ${n} CSV file${n === 1 ? '' : 's'}` : 'Nothing to export for this year', n ? 'ok' : 'error');
  };

  const editQuarter = (y: number, q: number) => {
    const st = quarterStats(db, y, q);
    if (st.row) return s.openForm('outcomeStat', st.row);
    const figures = Object.fromEntries(METRICS.map((m) => [m.key, st[m.key]]));
    s.openForm('outcomeStat', { year: y, quarter: q, ...figures, reasons: st.reasons.join(', ') });
  };

  // Charts
  const compare = METRICS.map((m) => ({ name: m.label, [String(prevYear)]: old[m.key], [String(year)]: cur[m.key] }));
  const rateByQuarter = PERIODS.map((p) => {
    const a = pick(now, p);
    return { name: p, Retention: a.endorsed ? retention(a) : null, Turnover: a.endorsed ? turnover(a) : null };
  });
  const ratings = ratingRows(db, year);
  const ratingChart = ratings.map((r) => ({ name: r.metric, [String(prevYear)]: r.prev?.pct ?? null, [String(year)]: r.now?.pct ?? null }));
  const fbNow = feedbackExcellence(db, year), fbPrev = feedbackExcellence(db, prevYear);
  const hBar = (n: number) => Math.max(200, n * 52 + 40);
  const yearLegend = <div className="legend"><span><i style={{ background: SERIES[0] }} />{year}</span><span><i style={{ background: SERIES[1] }} />{prevYear}</span></div>;

  const add = (section: SectionKey) => s.openForm('reportItem', { section, year, status: SECTIONS[section].statuses[0] });
  const ItemTable = ({ section, cols }: { section: SectionKey; cols: [string, (r: any) => ReactNode][] }) => {
    const rows = itemsOf(db, year, section);
    return (
      <section className="card mb">
        <div className="card-head">
          <h2>{SECTIONS[section].label}</h2>
          <button className="btn btn-sm no-print" onClick={() => add(section)}><Plus size={14} /> New Entry</button>
        </div>
        {!rows.length ? <div className="card-body"><Empty>Nothing recorded for {year} yet.</Empty></div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr>{cols.map(([h]) => <th key={h}>{h}</th>)}<th className="no-print" /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {cols.map(([h, f]) => <td key={h} style={{ verticalAlign: 'top' }}>{f(r)}</td>)}
                    <td className="no-print" style={{ verticalAlign: 'top' }}><button className="btn btn-sm" onClick={() => s.openForm('reportItem', r)}><Pencil size={13} /> Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };
  const text = (k: string, w = 260) => (r: any) => <div className="prewrap" style={{ minWidth: w }}>{r[k] || '—'}</div>;
  const status = (r: any) => (r.status ? <Badge>{r.status}</Badge> : '—');
  const owner = (r: any) => (r.owner_id ? trainerName(db, r.owner_id) : 'Department');

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Head of Training</div>
          <h1>Year-End Report</h1>
        </div>
        <div className="row no-print">
          <select className="input" style={{ width: 110 }} value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Report year">
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <DownloadAllCharts />
          <button className="btn" onClick={toCsv}><Download size={14} /> Export CSV</button>
          <button className="btn" onClick={() => setPrinting(true)}><Printer size={14} /> Print Report</button>
          {s.db.settings.sheets_script_url && <button className="btn btn-primary" onClick={toSheets} disabled={busy}><FileSpreadsheet size={14} /> {busy ? 'Sending…' : 'Send to Sheets'}</button>}
        </div>
      </div>

      <div className="kpi-strip mb">
        <Kpi label={`Endorsed to Training · ${year}`} value={now.gross.endorsed} hint={`${prev.gross.endorsed} in ${prevYear}`} />
        <Kpi label="Retained & Endorsed" value={now.gross.retained} hint={`${retention(now.gross)}% retention`} />
        <Kpi label="Still in Training" value={now.gross.still_training} />
        <Kpi label="Turnover" value={`${turnover(now.gross)}%`} hint={`${turnover(prev.gross)}% in ${prevYear}`} toneCls={turnover(now.gross) >= 50 ? 'bad' : undefined} />
        <Kpi label="Open Challenges" value={itemsOf(db, year, 'Challenge').filter((r) => !['Done'].includes(r.status)).length} hint={`${itemsOf(db, year, 'Challenge').length} logged`} />
      </div>

      <Tabs tabs={[['outcomes', 'Quarterly Outcomes'], ['challenges', 'Challenges & Action Plans'], ['ratings', 'Ratings & Milestones'], ['weak', 'Weaknesses & Threats'], ['summary', 'Summary & Next Year']] as const} value={tab} onChange={setTab} />

      {show('outcomes') && (
        <>
          <div className="row mb no-print">
            <div className="pick">
              {PERIODS.map((p) => <button key={p} className={period === p ? 'active' : ''} onClick={() => setPeriod(p)}>{p === 'Gross' ? `Gross ${year}` : `${p} Statistics`}</button>)}
            </div>
          </div>
          <div className="grid-2 mb">
            <ChartPanel title={`${period === 'Gross' ? 'Gross' : period} New-Hire Outcomes · ${year} vs ${prevYear}`} legend={yearLegend}>
              <ResponsiveContainer width="100%" height={hBar(METRICS.length)}>
                <BarChart data={compare} layout="vertical" margin={{ top: 4, right: 40, left: 8, bottom: 0 }} barGap={2} barCategoryGap="22%">
                  <XAxis type="number" hide allowDecimals={false} />
                  <YAxis type="category" dataKey="name" width={200} {...AXIS} tick={{ fill: 'var(--text-2)', fontSize: 14, fontWeight: 700 }} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--surface-2)' }} />
                  {[year, prevYear].map((y, i) => (
                    <Bar key={y} dataKey={String(y)} fill={SERIES[i]} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false}>
                      <LabelList dataKey={String(y)} position="right" style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
                    </Bar>
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </ChartPanel>
            <section className="card">
              <div className="card-head"><h2>Conclusion · {period === 'Gross' ? `Gross ${year}` : `${period} ${year}`}</h2>
                {period !== 'Gross' && <button className="btn btn-sm no-print" onClick={() => editQuarter(year, Number(period[1]))}><Pencil size={13} /> Edit Figures</button>}
              </div>
              <div className="card-body">
                <p className="conclusion">{conclusion(cur)}</p>
                <SourceNote st={cur} />
              </div>
            </section>
          </div>

          <ChartPanel title={`Retention vs Turnover by Quarter · ${year}`} legend={<div className="legend"><span><i style={{ background: SERIES[0] }} />Retention</span><span><i style={{ background: SERIES[1] }} />Turnover</span></div>}>
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={rateByQuarter} margin={{ top: 22, right: 8, left: -14, bottom: 0 }} barGap={2} barCategoryGap="30%">
                <CartesianGrid stroke="var(--grid)" vertical={false} />
                <XAxis dataKey="name" {...AXIS} />
                <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%" {...AXIS} />
                <Tooltip content={<ChartTip unit="%" />} cursor={{ fill: 'var(--surface-2)' }} />
                {(['Retention', 'Turnover'] as const).map((k, i) => (
                  <Bar key={k} dataKey={k} fill={SERIES[i]} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false}>
                    <LabelList dataKey={k} position="top" formatter={(v: any) => (v == null ? '' : `${v}%`)} style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>

          {[year, prevYear].map((y) => {
            const ys = y === year ? now : prev;
            return (
              <section key={y} className={`card mt fold ${isOpenQ(y) ? 'open' : ''}`}>
                <div className="card-head fold-head" role="button" tabIndex={0} aria-expanded={isOpenQ(y)} onClick={() => toggleQ(y)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggleQ(y))}><h2><ChevronRight size={18} className="fold-chev no-print" />Quarterly Statistics · {y}</h2>{ys.quarters.some((q) => q.source === 'records') ? <Badge t="good">Updates automatically</Badge> : ys.quarters.some((q) => q.source === 'entered') ? <Badge>From past reports</Badge> : null}</div>
                {(isOpenQ(y)) && (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>New Hires</th>{PERIODS.map((p) => <th key={p} className="num">{p}</th>)}</tr></thead>
                    <tbody>
                      {METRICS.map((m) => (
                        <tr key={m.key}><td><b>{m.label}</b></td>{PERIODS.map((p) => <td key={p} className="num">{pick(ys, p)[m.key]}</td>)}</tr>
                      ))}
                      <tr><td><b>Retention</b></td>{PERIODS.map((p) => <td key={p} className="num">{pick(ys, p).endorsed ? `${retention(pick(ys, p))}%` : '—'}</td>)}</tr>
                      <tr><td><b>Turnover</b></td>{PERIODS.map((p) => <td key={p} className="num">{pick(ys, p).endorsed ? `${turnover(pick(ys, p))}%` : '—'}</td>)}</tr>
                      <tr className="no-print"><td className="muted">Source</td>{PERIODS.map((p, i) => {
                        if (i === 4) return <td key={p} />;
                        const q = ys.quarters[i];
                        return (
                          <td key={p} className="num">
                            {q.source === 'records' && <span className="small" style={{ color: 'var(--good)', fontWeight: 800 }}>Auto</span>}
                            {q.source === 'entered' && <button className="btn btn-sm" title="Typed in from a past report" onClick={() => editQuarter(y, i + 1)}>Typed · Edit</button>}
                            {q.source === 'none' && (y < thisYear || (y === thisYear && i + 1 < Math.ceil(thisMonth / 3)) ? <button className="btn btn-sm" title="No trainee records for this quarter: type the figures from a past report" onClick={() => editQuarter(y, i + 1)}>Type In</button> : <span className="small faint">Auto</span>)}
                          </td>
                        );
                      })}</tr>
                    </tbody>
                  </table>
                </div>
                )}
              </section>
            );
          })}
        </>
      )}

      {show('challenges') && (
        <div className={printing ? 'mt' : ''}>
          <ItemTable section="Challenge" cols={[['Challenge', (r) => <><b>{r.title}</b>{r.focus && <div className="muted small">{r.focus}</div>}</>], ['Details', text('detail')], ['Action Plan / Solution', text('action')], ['Owner', owner], ['Status', status]]} />
        </div>
      )}

      {show('ratings') && (
        <div className={printing ? 'mt' : ''}>
          {ratingChart.length > 0 && (
            <div className="mb">
              <ChartPanel title={`% Excellent Ratings · ${year} vs ${prevYear}`} legend={yearLegend}>
                <ResponsiveContainer width="100%" height={hBar(ratingChart.length)}>
                  <BarChart data={ratingChart} layout="vertical" margin={{ top: 4, right: 52, left: 8, bottom: 0 }} barGap={2} barCategoryGap="22%">
                    <XAxis type="number" hide domain={[0, 100]} />
                    <YAxis type="category" dataKey="name" width={190} {...AXIS} tick={{ fill: 'var(--text-2)', fontSize: 14, fontWeight: 700 }} />
                    <Tooltip content={<ChartTip unit="%" digits={1} />} cursor={{ fill: 'var(--surface-2)' }} />
                    {[year, prevYear].map((y, i) => (
                      <Bar key={y} dataKey={String(y)} fill={SERIES[i]} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false}>
                        <LabelList dataKey={String(y)} position="right" formatter={(v: any) => (v == null ? '' : `${v}%`)} style={{ fill: 'var(--text)', fontSize: 13.5, fontWeight: 800 }} />
                      </Bar>
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </ChartPanel>
            </div>
          )}
          <section className="card mb">
            <div className="card-head"><h2>% Excellent Ratings</h2><button className="btn btn-sm no-print" onClick={() => s.openForm('rating', { year })}><Plus size={14} /> New Rating</button></div>
            {!ratings.length ? <div className="card-body"><Empty>No ratings recorded for {year} or {prevYear}.</Empty></div> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Area</th><th>Metric</th><th className="num">{prevYear}</th><th className="num">{year}</th><th className="num">Change</th><th className="no-print" /></tr></thead>
                  <tbody>
                    {ratings.map((r) => {
                      const d = r.now && r.prev ? Math.round((r.now.pct - r.prev.pct) * 10) / 10 : null;
                      return (
                        <tr key={r.area + r.metric}>
                          <td>{r.area}</td><td><b>{r.metric}</b></td>
                          <td className="num">{r.prev ? `${r.prev.pct}%` : '—'}</td>
                          <td className="num"><b>{r.now ? `${r.now.pct}%` : '—'}</b></td>
                          <td className="num" style={{ color: d == null ? undefined : d >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>{d == null ? '—' : `${d > 0 ? '+' : ''}${d} pts`}</td>
                          <td className="no-print nowrap">
                            <button className="btn btn-sm" onClick={() => s.openForm('rating', r.now || { year, area: r.area, metric: r.metric })}>{r.now ? 'Edit' : `Add ${year}`}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="card mb">
            <div className="card-head"><h2>From Feedback Logs · % Rated 5 of 5</h2></div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Metric</th><th className="num">{prevYear}</th><th className="num">{year}</th><th className="num">Responses ({year})</th></tr></thead>
                <tbody>
                  {fbNow.map((f, i) => (
                    <tr key={f.metric}><td><b>{f.metric}</b></td><td className="num">{fbPrev[i].pct == null ? '—' : `${fbPrev[i].pct}%`}</td><td className="num"><b>{f.pct == null ? '—' : `${f.pct}%`}</b></td><td className="num">{f.n}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <ItemTable section="Milestone" cols={[['Milestone', (r) => <b>{r.title}</b>], ['Details', text('detail', 360)], ['Status', status]]} />
        </div>
      )}

      {show('weak') && (
        <div className={printing ? 'mt' : ''}>
          <ItemTable section="Weakness" cols={[['Weakness', (r) => <b>{r.title}</b>], ['Trend', (r) => r.focus || '—'], ['Details', text('detail', 320)], ['Status', status]]} />
          <ItemTable section="Threat" cols={[['Threat', (r) => <b>{r.title}</b>], ['Details', text('detail')], ['Mitigation', text('action')], ['Status', status]]} />
        </div>
      )}

      {show('summary') && (
        <div className={printing ? 'mt' : ''}>
          <ItemTable section="Comparison" cols={[['Area', (r) => <b>{r.title}</b>], ['Details', text('detail', 360)], ['Trend', status]]} />
          <ItemTable section="Plan" cols={[['Plan', (r) => <b>{r.title}</b>], ['Details', text('detail', 360)], ['Owner', owner], ['Status', status]]} />
        </div>
      )}
    </>
  );
}

function SourceNote({ st }: { st: Stats }) {
  if (st.source === 'entered') return <div className="muted small mt">Figures entered by the team.</div>;
  if (st.source === 'records') return <div className="muted small mt">Counted from trainee records (batch start date and each trainee's Year-End Outcome).</div>;
  return <div className="muted small mt">No figures yet. Use Edit Figures, or add batches and trainees.</div>;
}
