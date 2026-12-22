import { useMemo, useState } from 'react';
import { Download, Lock, Wallet } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Modal } from './ui';
import { cohortName, type Row } from '../lib/metrics';
import { breakOf, payByTrainee, payDays, rateOf, total, totalHours } from '../lib/salary';
import { downloadCsv, fmtDate, relTime, todayStr } from '../lib/util';

const cash = (n: number, sym: string) => `${sym}${(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hrs = (n: number) => `${(n || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} h`;

/** Admin only: the training hourly rate and unpaid break, saved with the Lead PIN. */
export function RateModal({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const st = s.db.settings;
  const [rate, setRate] = useState(st.training_rate || '');
  const [brk, setBrk] = useState(st.training_break_min || '60');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(''); setBusy(true);
    try { await http('POST', '/api/settings/training-rate', { rate, break_min: brk, pin }); await s.refresh(); s.toast('Training rate saved'); onClose(); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Modal title="Training Rate" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={busy || !rate || !pin}><Lock size={14} /> {busy ? 'Saving…' : 'Save Rate'}</button></>}>
      <div className="modal-body">
        <p style={{ marginTop: 0 }}>Salary to date = paid hours (Time In to Time Out from the Discord sheet) × this rate. Only an admin with the Lead PIN can change it.</p>
        <div className="grid g2">
          <label className="field"><span>Hourly rate ({st.currency_symbol || '$'})</span><input className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 5.50" /></label>
          <label className="field"><span>Unpaid break per day (minutes)</span><input className="input" inputMode="numeric" value={brk} onChange={(e) => setBrk(e.target.value)} /></label>
        </div>
        <p className="small muted">The break is taken off days longer than 5 hours. Set 0 if breaks are paid.</p>
        <label className="field"><span>Lead PIN</span><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} /></label>
        {err && <div style={{ color: 'var(--bad)', fontWeight: 700 }}>{err}</div>}
      </div>
    </Modal>
  );
}

/** Trainee salary to date for the selected year: the department's training cost. */
export function SalaryCard({ year }: { year: number }) {
  const s = useStore();
  const { db } = s;
  const sym = db.settings.currency_symbol || '$';
  const [editing, setEditing] = useState(false);
  const rate = rateOf(db);
  const today = todayStr();
  const from = `${year}-01-01`, to = `${year}-12-31` < today ? `${year}-12-31` : today;
  const days = useMemo(() => payDays(db, from, to, (t) => s.filters.cohortId === 'all' || t.cohort_id === s.filters.cohortId), [db, from, to, s.filters.cohortId]);
  const people = payByTrainee(days);
  const month = today.slice(0, 7);
  const thisMonth = total(days.filter((d) => d.date.startsWith(month)));
  const noOut = days.filter((d) => d.noOut).length;
  const held = days.reduce((n, d) => n + d.held, 0);
  const batches = [...new Set(people.map((p) => p.trainee.cohort_id))].map((cid) => {
    const ps = people.filter((p) => p.trainee.cohort_id === cid);
    return { cid, name: cid ? cohortName(db, cid) : 'No batch', n: ps.length, hours: totalHours(ps), pay: total(ps) };
  }).sort((a, b) => b.pay - a.pay);
  const exportCsv = () => downloadCsv(`trainee-salary-${year}`, people.map((p) => ({
    Trainee: p.trainee.full_name, Batch: cohortName(db, p.trainee.cohort_id), 'Days Paid': p.days, 'Paid Hours': Math.round(p.hours * 100) / 100,
    [`Salary To Date (${sym})`]: Math.round(p.pay * 100) / 100, 'Days Without Time Out': p.noOut, 'Overtime Not Approved (h)': Math.round(p.held * 100) / 100, From: p.first, To: p.last,
  })));
  const Stat = ({ n, l, tone = '' }: { n: string; l: string; tone?: string }) => <div className={`sal-stat ${tone}`}><b>{n}</b><span>{l}</span></div>;

  return (
    <section className="ws-panel mb" id="lead-costs">
      <header>
        <span className="ws-ico"><Wallet size={18} /></span>
        <h2 className="grow">Trainee Salary To Date · {year}</h2>
        <button className="btn btn-sm" onClick={exportCsv} disabled={!people.length}><Download size={13} /> CSV</button>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing(true)}><Lock size={13} /> {rate ? 'Change Rate' : 'Set Rate'}</button>
      </header>
      <div className="ws-panel-body">
        <div className="sal-stats">
          <Stat n={rate ? `${cash(rate, sym)}/h` : 'Not set'} l={rate ? `Training rate${breakOf(db) ? ` · ${breakOf(db)} min unpaid break` : ''}` : 'An admin sets the rate'} tone={rate ? '' : 'warn'} />
          <Stat n={cash(total(days), sym)} l={`Salary to date · ${year}`} tone="big" />
          <Stat n={cash(thisMonth, sym)} l={`${fmtDate(`${month}-01`, { month: "long" })} so far`} />
          <Stat n={hrs(totalHours(days))} l={`${people.length} trainee${people.length === 1 ? '' : 's'} paid`} />
          <Stat n={String(noOut)} l="Days with no Time Out (unpaid)" tone={noOut ? 'warn' : ''} />
        </div>
        {!rate && <div className="watch-note" style={{ borderRadius: 8, margin: '12px 0 0' }}>Set the training hourly rate to see salary. Hours are already being counted.</div>}
        {held > 0 && <p className="small muted" style={{ margin: '10px 0 0' }}>Not counted: {hrs(held)} of overtime that is not approved.</p>}
        {db.settings.training_rate_updated && <p className="small faint" style={{ margin: '10px 0 0' }}>Rate last changed {relTime(db.settings.training_rate_updated)}.</p>}
      </div>
      {batches.length > 1 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Batch</th><th className="num">Trainees</th><th className="num">Paid Hours</th><th className="num">Salary To Date</th></tr></thead>
            <tbody>{batches.map((b) => <tr key={String(b.cid)}><td><b>{b.name}</b></td><td className="num">{b.n}</td><td className="num">{hrs(b.hours)}</td><td className="num"><b>{cash(b.pay, sym)}</b></td></tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Trainee</th><th>Batch</th><th className="num">Days Paid</th><th className="num">Paid Hours</th><th className="num">Salary To Date</th><th>Period</th></tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.trainee.id} className="link" onClick={() => s.openTrainee(p.trainee.id)}>
                <td><b>{p.trainee.full_name}</b>{p.noOut > 0 && <> <Badge t="warn">{p.noOut} no Time Out</Badge></>}</td>
                <td>{cohortName(db, p.trainee.cohort_id)}</td>
                <td className="num">{p.days}</td>
                <td className="num">{hrs(p.hours)}</td>
                <td className="num"><b>{cash(p.pay, sym)}</b></td>
                <td className="small muted nowrap">{fmtDate(p.first)} – {fmtDate(p.last)}</td>
              </tr>
            ))}
            {!people.length && <tr><td colSpan={6} className="muted">No Time In / Time Out yet for {year}. Salary fills in as the Discord sheet is read.</td></tr>}
          </tbody>
          {people.length > 0 && <tfoot><tr style={{ fontWeight: 800 }}><td colSpan={3}>Total</td><td className="num">{hrs(totalHours(people))}</td><td className="num">{cash(total(people), sym)}</td><td /></tr></tfoot>}
        </table>
      </div>
      {editing && <RateModal onClose={() => setEditing(false)} />}
    </section>
  );
}

export type { Row };
