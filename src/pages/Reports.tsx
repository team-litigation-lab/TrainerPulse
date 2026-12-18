import { useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge } from '../components/ui';
import { rangeBounds } from '../lib/metrics';
import { downloadCsv } from '../lib/util';
import { REPORTS, subtitleFor, type Report, type Section } from '../lib/reports';

const sheetsReady = (st: Record<string, string>) => !!st.sheets_script_url && !!st.sheets_report_key_masked;

/** YTD Analytics & Reports: every report, for the range and cohort in the top bar, to the trainers' Google Sheet or CSV. */
export function ReportsPanel({ ytd }: { ytd: Section[] }) {
  const s = useStore();
  const st = s.db.settings;
  const b = rangeBounds(s.filters);
  const scope = { db: s.db, from: b.from, to: b.to, cohortId: s.filters.cohortId };
  const [busy, setBusy] = useState('');
  const list = [
    ...REPORTS.map((r) => ({ id: r.id, name: r.name, covers: r.covers, sections: () => r.build(scope) })),
    { id: 'ytd', name: 'YTD Summary', covers: 'KPIs, cohorts, competency, costs, trainer utilization, programs', sections: () => ytd },
  ];
  const all = { id: 'all', name: 'Full Training Report', covers: 'Every report above, one tab each', sections: () => list.flatMap((r) => r.sections()) };

  const toSheets = async (r: (typeof list)[number]) => {
    if (!sheetsReady(st)) { s.toast('Set up Google Sheets reports first (Portal Sync & Settings).', 'error'); return s.navigate('/portal'); }
    const win = window.open('about:blank', '_blank'); // opened now so the browser doesn't block it
    setBusy(r.id);
    try {
      const report: Report = { title: r.name, subtitle: subtitleFor(scope), sections: r.sections() };
      const out = await http<{ url: string }>('POST', '/api/reports/sheets', { report });
      if (win) win.location.href = out.url; else window.open(out.url, '_blank');
      s.toast(`${r.name} is in the trainers' Google Sheet`);
      s.refresh();
    } catch (e: any) { win?.close(); s.toast(e.message, 'error'); }
    setBusy('');
  };
  const toCsv = (r: (typeof list)[number]) => {
    let n = 0;
    r.sections().forEach((sec) => {
      const rows = sec.rows.map((row) => Object.fromEntries(sec.columns.map((c, i) => [c.title, row[i] ?? ''])));
      if (downloadCsv(`trainerpulse-${sec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${b.from}_to_${b.to}.csv`, rows)) n++;
    });
    s.toast(n ? `Downloaded ${n} CSV file${n === 1 ? '' : 's'}` : 'Nothing to export for this range', n ? 'ok' : 'error');
  };
  const Row = ({ r, strong }: { r: (typeof list)[number]; strong?: boolean }) => (
    <tr>
      <td>{strong ? <b>{r.name}</b> : r.name}</td>
      <td className="muted">{r.covers}</td>
      <td className="nowrap" style={{ textAlign: 'right' }}>
        {s.db.settings.sheets_script_url && <button className={`btn btn-sm ${strong ? 'btn-primary' : ''}`} onClick={() => toSheets(r)} disabled={!!busy}><FileSpreadsheet size={14} /> {busy === r.id ? 'Sending…' : 'Send to Sheets'}</button>}{' '}
        <button className="btn btn-sm" onClick={() => toCsv(r)}><Download size={14} /> Export CSV</button>
      </td>
    </tr>
  );

  return (
    <div className="card mb no-print">
      <div className="card-head">
        <h2><FileSpreadsheet size={17} /> Reports · {subtitleFor(scope)}</h2>
        {st.sheets_book_url && <a className="btn btn-sm" href={st.sheets_book_url} target="_blank" rel="noopener"><ExternalLink size={14} /> Open trainers' sheet</a>}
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

/** Portal Sync & Settings: connect the trainers' Google Sheet (the Google script in the team's own Google account). */
export function SheetsReportsCard() {
  const s = useStore();
  const st = s.db.settings;
  const [url, setUrl] = useState(st.sheets_script_url || '');
  const [key, setKey] = useState('');
  const generate = async () => {
    if (st.sheets_report_key_masked && !window.confirm('Make a new report key? The Google script needs the new key afterwards.')) return;
    try { setKey((await http<{ key: string }>('POST', '/api/settings/sheets-key')).key); await s.refresh(); } catch (e: any) { s.toast(e.message, 'error'); }
  };
  const save = async () => {
    const u = url.trim();
    if (u && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) return s.toast('Paste the Web app URL: https://script.google.com/macros/s/…/exec', 'error');
    await s.saveSettings({ sheets_script_url: u }, 'Saved');
  };
  const test = async () => {
    try { await http('POST', '/api/reports/sheets', { ping: true }); s.toast('Connected to the Google script'); } catch (e: any) { s.toast(e.message, 'error'); }
  };
  return (
    <div className="card mb">
      <div className="card-head">
        <h2><FileSpreadsheet size={17} /> Google Sheets reports</h2>
        {sheetsReady(st) ? <Badge t="good">{st.sheets_last_report ? `Last report ${new Date(st.sheets_last_report).toLocaleString()}` : 'Connected'}</Badge> : <Badge t="warn">Not set up</Badge>}
      </div>
      <div className="card-body">
        <ol className="small" style={{ paddingLeft: 18, lineHeight: 1.8, marginTop: 0 }}>
          <li>Click <b>Generate report key</b> and copy it.</li>
          <li>In the Google account that should own the trainers' sheet, open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → New project</a> and paste <a href="/trainerpulse-reports.gs" target="_blank" rel="noopener">this script</a>.</li>
          <li>⚙ Project Settings → Script properties → add <code>TRAINERPULSE_REPORT_KEY</code> = the key. Run <code>testReport</code> once and allow the permissions.</li>
          <li>Deploy → New deployment → Web app (Execute as: Me · Who has access: Anyone) → copy the URL into the box below → Save.</li>
        </ol>
        <div className="row wrap mb">
          <button className="btn" onClick={generate}>{st.sheets_report_key_masked ? 'Replace Report Key' : 'Create Report Key'}</button>
          {key && <span className="row"><code style={{ userSelect: 'all', padding: '4px 8px', background: 'var(--surface-2)', borderRadius: 6 }}>{key}</code><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(key).then(() => s.toast('Key copied'))}>Copy Key</button></span>}
          {!key && st.sheets_report_key_masked && <span className="small muted">Key {st.sheets_report_key_masked}</span>}
        </div>
        <div className="row wrap">
          <input className="input grow" style={{ minWidth: 320 }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/…/exec" aria-label="Web app URL" />
          <button className="btn btn-primary" onClick={save}>Save Changes</button>
          <button className="btn" onClick={test} disabled={!sheetsReady(st)}>Check Connection</button>
          {st.sheets_book_url && <a className="btn" href={st.sheets_book_url} target="_blank" rel="noopener"><ExternalLink size={14} /> Open trainers' sheet</a>}
        </div>
      </div>
    </div>
  );
}
