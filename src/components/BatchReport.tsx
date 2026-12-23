import { Download, Printer } from 'lucide-react';
import { useStore } from '../store';
import { Modal } from './ui';
import { trainerName, type Row } from '../lib/metrics';
import { inStay, leftOn } from '../lib/moves';
import { scheduleOf, traineeStatus } from '../lib/program';
import { onRefresher, teamOf } from '../lib/refreshers';
import { fmtClock } from '../lib/attendance';
import { fmtFull, todayStr } from '../lib/util';
import { downloadXlsx } from '../lib/xlsx';

/** One batch's attendance on one page: each trainee's days so far by status, their rate and usual log-in, and the batch total. */
export function BatchReport({ c, onClose }: { c: Row; onClose: () => void }) {
  const { db } = useStore();
  const today = todayStr();
  const days = scheduleOf(c).flatMap((st) => st.days).filter((d) => d <= today);
  const people = teamOf(db, c);
  const recs = new Map(db.attendance_records.filter((a) => people.some((t) => t.id === a.trainee_id)).map((a) => [`${a.trainee_id}|${a.date}`, a]));
  const COLS = ['Present', 'Late', 'NCNS', 'Sick Leave', 'Other Absent', 'OOO', 'Not Marked'] as const;
  const kind = (a: Row | undefined): (typeof COLS)[number] => {
    if (!a) return 'Not Marked';
    if (a.status === 'Excused') return 'OOO';
    if (a.status === 'Present' || a.status === 'Late') return a.status;
    if (a.org_status === 'NCNS') return 'NCNS';
    if (a.org_status === 'Sick Leave') return 'Sick Leave';
    return 'Other Absent';
  };
  const rows = people.map((t) => {
    // only the days the trainee was in this batch's training: up to the day they left, if they left, and none of a refresher's
    const mine = days.filter((d) => (!t.exit_date || d <= t.exit_date) && inStay(t, d) && !leftOn(t, d) && !onRefresher(t, d));
    const n = Object.fromEntries(COLS.map((k) => [k, 0])) as Record<(typeof COLS)[number], number>;
    const ins: number[] = [];
    for (const d of mine) {
      const a = recs.get(`${t.id}|${d}`);
      n[kind(a)]++;
      const m = /^(\d{2}):(\d{2})/.exec(a?.time_in || '');
      if (m) ins.push(Number(m[1]) * 60 + Number(m[2]));
    }
    const counted = mine.length - n.OOO - n['Not Marked'];
    const rate = counted ? Math.round(((n.Present + n.Late) / counted) * 100) : null;
    const avgIn = ins.length ? Math.round(ins.reduce((x, y) => x + y, 0) / ins.length) : null;
    return { t, n, days: mine.length, rate, avgIn: avgIn === null ? '' : fmtClock(`${String(Math.floor(avgIn / 60)).padStart(2, '0')}:${String(avgIn % 60).padStart(2, '0')}`) };
  });
  const total = Object.fromEntries(COLS.map((k) => [k, rows.reduce((s, r) => s + r.n[k], 0)])) as Record<(typeof COLS)[number], number>;
  const tDays = rows.reduce((s, r) => s + r.days, 0);
  const tCounted = tDays - total.OOO - total['Not Marked'];
  const tRate = tCounted ? Math.round(((total.Present + total.Late) / tCounted) * 100) : null;
  const head = ['Trainee', 'Status', 'Days', ...COLS, 'Rate', 'Usual Log In'];
  const grid = [
    head,
    ...rows.map((r) => [r.t.full_name, traineeStatus(r.t), String(r.days), ...COLS.map((k) => String(r.n[k])), r.rate === null ? '' : `${r.rate}%`, r.avgIn]),
    ['Batch total', '', String(tDays), ...COLS.map((k) => String(total[k])), tRate === null ? '' : `${tRate}%`, ''],
  ];
  const title = `${c.name} Attendance Summary`;
  const sub = `${fmtFull(c.start_date)} – ${fmtFull(c.end_date)} · Lead: ${trainerName(db, c.lead_trainer_id)} · ${days.length} training day${days.length === 1 ? '' : 's'} through ${fmtFull(today)}`;
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    w.document.write(`<!doctype html><title>${esc(title)}</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#1E2340}h1{font-size:20px;margin:0}p{color:#555;margin:4px 0 14px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd;padding:5px 8px;text-align:right}th:first-child,td:first-child,th:nth-child(2),td:nth-child(2){text-align:left}th{background:#1E2340;color:#fff}tr:last-child td{font-weight:700;background:#f3f5f9}</style>
      <h1>${esc(title)}</h1><p>${esc(sub)}</p><table>${grid.map((r, i) => `<tr>${r.map((v) => (i ? `<td>${esc(v)}</td>` : `<th>${esc(v)}</th>`)).join('')}</tr>`).join('')}</table>
      <p>Rate = Present + Late out of the days counted (OOO and unmarked days left out). Time stamps from the Discord sheet; NCNS = no time stamp.</p>`);
    w.document.close(); w.focus(); w.print();
  };
  return (
    <Modal title={title} onClose={onClose} wide footer={<>
      <button className="btn" onClick={print}><Printer size={14} /> Print</button>
      <button className="btn" onClick={() => downloadXlsx(`${c.name}-attendance-summary-${today}.xlsx`, 'Summary', grid)}><Download size={14} /> Export to Sheets</button>
      <button className="btn btn-primary" onClick={onClose}>Close</button>
    </>}>
      <div className="modal-body">
        <p className="muted" style={{ marginTop: 0 }}>{sub}</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr>{head.map((h, i) => <th key={h} className={i > 1 ? 'num' : undefined}>{h}</th>)}</tr></thead>
            <tbody>
              {grid.slice(1).map((r, i) => (
                <tr key={i} className={i === grid.length - 2 ? 'strong' : undefined} style={i === grid.length - 2 ? { fontWeight: 700, background: 'var(--surface-2)' } : undefined}>
                  {r.map((v, j) => <td key={j} className={j > 1 ? 'num' : undefined} style={j === head.length - 2 && v && parseInt(v) < 90 ? { color: 'var(--bad)' } : undefined}>{v || (j > 1 ? '—' : '')}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted">Rate = Present + Late out of the days counted (OOO and unmarked days left out). NCNS = a training day with no Discord time stamp.</p>
      </div>
    </Modal>
  );
}
