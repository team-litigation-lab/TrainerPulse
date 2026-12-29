import { Download, FileSpreadsheet } from 'lucide-react';
import { useStore } from '../store';
import { rangeBounds } from '../lib/metrics';
import { downloadCsv } from '../lib/util';
import { REPORTS, subtitleFor, type Section } from '../lib/reports';

/** YTD Analytics & Reports: every report, for the range and cohort in the top bar, as CSV files. */
export function ReportsPanel({ ytd }: { ytd: Section[] }) {
  const s = useStore();
  const b = rangeBounds(s.filters);
  const scope = { db: s.db, from: b.from, to: b.to, cohortId: s.filters.cohortId };
  const list = [
    ...REPORTS.map((r) => ({ id: r.id, name: r.name, covers: r.covers, sections: () => r.build(scope) })),
    { id: 'ytd', name: 'YTD Summary', covers: 'KPIs, cohorts, competency, costs, trainer utilization, programs', sections: () => ytd },
  ];
  const all = { id: 'all', name: 'Full Training Report', covers: 'Every report below, one file each', sections: () => list.flatMap((r) => r.sections()) };

  const toCsv = (r: (typeof list)[number]) => {
    let n = 0;
    r.sections().forEach((sec) => {
      const rows = sec.rows.map((row) => Object.fromEntries(sec.columns.map((c, i) => [c, row[i] ?? ''])));
      if (downloadCsv(`trainerpulse-${sec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${b.from}_to_${b.to}.csv`, rows, sec.columns)) n++;
    });
    s.toast(n ? `Downloaded ${n} CSV file${n === 1 ? '' : 's'}` : 'Nothing to export for this range', n ? 'ok' : 'error');
  };
  const Row = ({ r, strong }: { r: (typeof list)[number]; strong?: boolean }) => (
    <tr>
      <td>{strong ? <b>{r.name}</b> : r.name}</td>
      <td className="muted">{r.covers}</td>
      <td className="nowrap" style={{ textAlign: 'right' }}>
        <button className="btn btn-sm" onClick={() => toCsv(r)}><Download size={14} /> Export CSV</button>
      </td>
    </tr>
  );

  return (
    <div className="card mb no-print">
      <div className="card-head">
        <h2><FileSpreadsheet size={17} /> Reports · {subtitleFor(scope)}</h2>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Report</th><th>Includes</th><th /></tr></thead>
          <tbody>
            <Row r={all} strong />
            {list.map((r) => <Row key={r.id} r={r} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
