import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { http, useStore } from '../store';
import { Modal } from './ui';
import { cohortName, nowIn, type DB, type Row } from '../lib/metrics';
import { hourRulesOf, overridesOf, ROUTE, stageOn, type StageKey } from '../lib/program';
import { decidedBy, decisionOf, expectedOn, extensionOf, fmtSpan, hhmm, leadName, otAllowance, overtimeOf, pendingOvertime, stretches, toMinutes, type Overtime } from '../lib/overtime';
import { fmtClock } from '../lib/attendance';
import { fmtDate } from '../lib/util';

export const isLead = (db: DB) => !!(db as any).is_lead;
const day = (d: string) => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
const todayOf = (db: DB) => nowIn(db.settings.attendance_tz || 'America/New_York').date;
const spans = (rec: Row) => stretches(rec).map(([a, b]) => `${fmtClock(hhmm(a))} – ${fmtClock(hhmm(b))}`).join(', then ');
const recordOn = (db: DB, traineeId: number, date: string): Row | null => db.attendance_records.find((a) => a.trainee_id === traineeId && a.date === date) || null;

type Decision = { trainee_id: number; date: string; action: 'approve' | 'decline' | 'remove'; time?: string; note?: string };
/** Saves the Lead's decisions, then loads the data again. */
function useDecide() {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const decide = async (items: Decision[], said: string) => {
    setBusy(true);
    let ok = true;
    try { await http('POST', '/api/attendance/extensions', { items }); await s.refresh(); s.toast(said); }
    catch (e: any) { ok = false; s.toast(String(e?.message || e), 'error'); }
    setBusy(false);
    return ok;
  };
  return { busy, decide };
}
type Decide = ReturnType<typeof useDecide>;
const on = (x: Overtime, action: 'approve' | 'decline'): Decision => ({ trainee_id: x.trainee.id, date: x.date, action, time: x.out });

function ApproveAll({ items, busy, decide }: { items: Overtime[] } & Decide) {
  if (items.length < 2) return null;
  const most = [...items].sort((a, b) => b.over - a.over)[0];
  return (
    <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => {
      if (window.confirm(`Approve the overtime of all ${items.length} log-outs?\n\nThe longest is ${fmtSpan(most.over)}: ${most.trainee.full_name}, ${day(most.date)}.`)) decide(items.map((x) => on(x, 'approve')), `${items.length} log-outs approved`);
    }}><Check size={13} /> Approve All ({items.length})</button>
  );
}

function OvertimeList({ items, busy, decide }: { items: Overtime[] } & Decide) {
  const { db } = useStore();
  const why = (x: Overtime) => (db.attendance_reasons || []).find((r) => r.trainee_id === x.trainee.id && r.date === x.date)?.reason;
  return (
    <div className="ot-list">
      {items.map((x) => (
        <div key={`${x.trainee.id}|${x.date}`} className="ot-row">
          <div><b>{x.trainee.full_name}</b><div className="small muted">{cohortName(db, x.trainee.cohort_id)} · {x.stage}</div></div>
          <div>
            {day(x.date)} · logged out <b className="ot-out">{fmtClock(x.out)}</b>
            <div className="small muted">{fmtSpan(x.over)} overtime · expected until {fmtClock(x.end)}{x.ext?.approved_until ? `, approved until ${fmtClock(x.ext.approved_until)}` : ''}</div>
            {stretches(x.rec).length > 1 && <div className="small muted">Logged in {spans(x.rec)}</div>}
            {why(x) && <div className="small">Reason: {why(x)}</div>}
          </div>
          {isLead(db) && (
            <div className="row ot-act">
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide([on(x, 'approve')], `${x.trainee.full_name}, ${day(x.date)}: overtime approved`)}>Approve</button>
              <button className="btn btn-sm" disabled={busy} onClick={() => decide([on(x, 'decline')], `${x.trainee.full_name}, ${day(x.date)}: overtime not approved`)}>Don't Approve</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Attendance page: every log-out past the expected hours that is not decided on; the Lead approves it here. */
export function OvertimePanel() {
  const s = useStore();
  const { db } = s;
  const [all, setAll] = useState(false);
  const act = useDecide();
  const pending = useMemo(() => pendingOvertime(db), [db]);
  const items = pending.filter((x) => s.filters.cohortId === 'all' || x.trainee.cohort_id === s.filters.cohortId);
  if (!items.length) return null;
  return (
    <div className="card pad mb ot-panel">
      <div className="row between wrap mb">
        <div className="row wrap">
          <BellRing size={16} color="var(--bad)" />
          <b>{items.length} log-out{items.length === 1 ? '' : 's'} past the expected hours</b>
          <span className="small muted">{isLead(db) ? 'Overtime needs your approval.' : `Waiting for ${leadName(db)}'s approval.`}</span>
        </div>
        {isLead(db) && <ApproveAll items={items} {...act} />}
      </div>
      <OvertimeList items={all ? items : items.slice(0, 5)} {...act} />
      {items.length > 5 && <button className="btn btn-sm mt" onClick={() => setAll(!all)}>{all ? 'Show Less' : `Show All (${items.length})`}</button>}
    </div>
  );
}

const LATER = 'tp_ot_later';
/**
 * The Lead's prompt: comes up on any page when a log-out past the expected hours has not been decided on. "Later" keeps
 * it closed until there is a new one, or TrainerPulse is opened again.
 */
export function OvertimePrompt() {
  const s = useStore();
  const { db, refresh } = s;
  const lead = isLead(db) && !!(db as any).signed_in_as;
  const act = useDecide();
  const [open, setOpen] = useState(false);
  const [later, setLater] = useState<string[]>(() => { try { return JSON.parse(sessionStorage.getItem(LATER) || '[]'); } catch { return []; } });
  const items = useMemo(() => (lead ? pendingOvertime(db) : []), [db, lead]);
  const key = (x: Overtime) => `${x.trainee.id}|${x.date}|${x.out}`;
  const fresh = items.some((x) => !later.includes(key(x)));
  // It waits while another window is open or the Lead is typing.
  useEffect(() => {
    if (open) { if (!items.length) setOpen(false); return; }
    if (!fresh) return;
    const show = () => { if (!document.querySelector('.overlay, .drawer') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) setOpen(true); };
    show();
    const id = window.setInterval(show, 2000);
    return () => window.clearInterval(id);
  }, [open, fresh, items.length]);
  // The data loads when the page opens; for the Lead it loads again every 10 minutes and on coming back to the tab, so
  // today's log-outs come up today.
  const loaded = useRef(Date.now());
  useEffect(() => { loaded.current = Date.now(); }, [db]);
  useEffect(() => {
    if (!lead) return;
    const load = () => { if (document.visibilityState === 'visible' && Date.now() - loaded.current > 5 * 60_000) { loaded.current = Date.now(); refresh(); } };
    const id = window.setInterval(load, 10 * 60_000);
    document.addEventListener('visibilitychange', load);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', load); };
  }, [lead, refresh]);
  if (!open || !items.length) return null;
  const close = () => { const keys = items.map(key); setLater(keys); sessionStorage.setItem(LATER, JSON.stringify(keys)); setOpen(false); };
  return (
    <Modal wide title={`Overtime To Approve (${items.length})`} onClose={close} footer={<><button className="btn" onClick={close}>Later</button><ApproveAll items={items} {...act} /></>}>
      <div className="modal-body">
        <p className="mb" style={{ marginTop: 0 }}>{items.length === 1 ? 'This trainee' : 'These trainees'} logged out after the expected hours. Approved overtime turns green and counts in the salary hours. Overtime you don't approve stays red and is not paid.</p>
        <OvertimeList items={items} {...act} />
      </div>
    </Modal>
  );
}

/** Lead only: approves an extension of the expected hours on one day, for a whole batch or some of it, before or after they log out. */
export function ExtensionModal({ c, traineeId, date: first, onClose }: { c: Row; traineeId?: number; date?: string; onClose: () => void }) {
  const { db } = useStore();
  const { busy, decide } = useDecide();
  const [date, setDate] = useState(first || todayOf(db));
  const people = db.trainees.filter((t) => t.cohort_id === c.id && (t.deployment_status === 'In Training' || t.id === traineeId));
  const [picked, setPicked] = useState<number[]>(traineeId ? [traineeId] : people.map((t) => t.id));
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const sh = expectedOn(db, { cohort_id: c.id }, date);
  // Starts at the latest log-out past the expected end that day, else an hour after the end.
  const latest = Math.max(0, ...picked.map((id) => overtimeOf(db, recordOn(db, id, date))).filter((x): x is Overtime => !!x).map((x) => toMinutes(x.out)));
  const until = typed || (sh ? hhmm(Math.min(latest || toMinutes(sh.to) + 60, 23 * 60 + 59)) : '');
  const short = !!sh && !(toMinutes(until) > toMinutes(sh.to));
  const save = async () => {
    if (await decide(picked.map((id) => ({ trainee_id: id, date, action: 'approve', time: until, note })), `Extension approved until ${fmtClock(until)} on ${day(date)}`)) onClose();
  };
  return (
    <Modal title={`Approve An Extension · ${c.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy || !sh || short || !picked.length}><Check size={14} /> Approve Extension</button>
    </>}>
      <div className="modal-body">
        <div className="grid g2">
          <label className="field"><span>Day</span><input className="input" type="date" value={date} onChange={(e) => { setDate(e.target.value); setTyped(''); }} /></label>
          <label className="field"><span>Approved until</span><input className="input" type="time" value={until} onChange={(e) => setTyped(e.target.value)} disabled={!sh} /></label>
        </div>
        <p className="small muted mb" style={{ marginTop: 6 }}>{sh ? `Expected hours that day: ${fmtClock(sh.from)} – ${fmtClock(sh.to)} (${sh.stage}).` : `${c.name} has no training that day.`}
          {short && <b style={{ color: 'var(--bad)' }}> The extension must end after {fmtClock(sh!.to)}.</b>}</p>
        <div className="field"><span>For</span>
          {people.map((t) => {
            const r = recordOn(db, t.id, date), ext = extensionOf(db, t.id, date);
            return (
              <label key={t.id} className="row ot-who">
                <input type="checkbox" checked={picked.includes(t.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, t.id] : picked.filter((x) => x !== t.id))} />
                {t.full_name}
                <span className="small muted">{[r?.time_out ? `logged out ${fmtClock(String(r.time_out).slice(0, 5))}` : '', ext?.approved_until ? `approved until ${fmtClock(ext.approved_until)}` : ''].filter(Boolean).join(' · ')}</span>
              </label>
            );
          })}
        </div>
        <label className="field mt"><span>Reason (optional)</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Extended Litigation practice" /></label>
      </div>
    </Modal>
  );
}

/** In a day's pop-up: the expected hours, the overtime and where its approval stands; the Lead decides here. */
export function DayHours({ trainee, date, rec, onExtend, onDone }: { trainee: Row; date: string; rec: Row | null; onExtend: () => void; onDone: () => void }) {
  const { db } = useStore();
  const { busy, decide } = useDecide();
  const sh = expectedOn(db, trainee, date);
  if (!sh?.to) return null;
  const ot = overtimeOf(db, rec), ext = extensionOf(db, trainee.id, date);
  const until = ext?.approved_until ? fmtClock(ext.approved_until) : '';
  const act = async (items: Decision[], said: string) => { if (await decide(items, said)) onDone(); };
  return (
    <>
      {rec && stretches(rec).length > 1 && <div className="small muted">Logged in {spans(rec)}</div>}
      <div className="small muted">Expected {fmtClock(sh.from)} – {fmtClock(sh.to)} · {sh.stage}</div>
      {ot ? <div className={`ot-line ${ot.state}`}>{fmtSpan(ot.over)} overtime, {ot.state === 'pending' ? `needs ${leadName(db)}'s approval` : decisionOf(db, ot)}{until && ot.state !== 'approved' ? ` (approved until ${until})` : ''}</div>
        : until ? <div className="ot-line approved">Extension until {until}, approved by {decidedBy(db, ext)}</div> : null}
      {ext?.note && <div className="small muted">{ext.note}</div>}
      {isLead(db) && (
        <div className="row wrap ot-act">
          {ot && ot.state !== 'approved' && <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act([on(ot, 'approve')], 'Overtime approved')}>Approve</button>}
          {ot?.state === 'pending' && <button className="btn btn-sm" disabled={busy} onClick={() => act([on(ot, 'decline')], 'Overtime not approved')}>Don't Approve</button>}
          {!ot && <button className="btn btn-sm" onClick={onExtend}>{until ? 'Change Extension' : 'Approve Extension'}</button>}
          {ext && <button className="btn btn-sm" disabled={busy} title="Takes back the approval or the refusal" onClick={() => act([{ trainee_id: trainee.id, date, action: 'remove' }], 'Decision taken back')}>Undo</button>}
        </div>
      )}
    </>
  );
}

/** The expected hours of each training for every batch, and a batch's own hours for the training it is in today. */
export function ExpectedHours({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const { db } = s;
  const [rules, setRules] = useState(hourRulesOf(db));
  const [allow, setAllow] = useState(String(otAllowance(db)));
  type Pair = { from?: string; to?: string };
  const [own, setOwn] = useState<Record<string, Pair>>({}); // changed hours, per batch
  const today = todayOf(db);
  const std = (k: StageKey) => { const r = ROUTE.find((x) => x.key === k)!; return { from: rules[k]?.from || r.from, to: rules[k]?.to || r.to }; };
  const batches = db.cohorts.filter((c) => c.status === 'Active').flatMap((c) => {
    const st = stageOn(c, today)?.stage;
    if (!st) return [];
    const ov = { ...(overridesOf(c)[st.key] || {}), ...(own[c.id] || {}) };
    return [{ c, st, from: ov.from || std(st.key).from, to: ov.to || std(st.key).to }];
  });
  const bad = (x: { from: string; to: string }) => !(toMinutes(x.to) > toMinutes(x.from));
  const wrong = ROUTE.find((r) => bad(std(r.key)))?.name || batches.find(bad)?.c.name;
  const save = async () => {
    const changed = Object.fromEntries(ROUTE.filter((r) => std(r.key).from !== r.from || std(r.key).to !== r.to).map((r) => [r.key, std(r.key)]));
    await s.saveSettings({ expected_hours: JSON.stringify(changed), ot_allowance: /^\d{1,3}$/.test(allow) ? allow : '5' }, 'Expected hours saved');
    for (const b of batches) {
      if (!own[b.c.id]) continue;
      // Hours that match the training's are not kept as the batch's own, so a later change for every batch reaches it.
      const all: Row = { ...overridesOf(b.c) }, x: Row = { ...(all[b.st.key] || {}) }, d = std(b.st.key);
      for (const k of ['from', 'to'] as const) { if (b[k] === d[k]) delete x[k]; else x[k] = b[k]; }
      if (Object.keys(x).length) all[b.st.key] = x; else delete all[b.st.key];
      await s.update('cohorts', b.c.id, { schedule: Object.keys(all).length ? JSON.stringify(all) : null }, { silent: true });
    }
    onClose();
  };
  const row = (id: string, label: string, sub: string, at: { from: string; to: string }, set: (p: Pair) => void) => (
    <tr key={id}>
      <td><b>{label}</b>{sub && <span className="small muted"> · {sub}</span>}</td>
      <td><input type="time" className="input sm" value={at.from} onChange={(e) => set({ from: e.target.value })} aria-label={`${label} start`} /></td>
      <td><input type="time" className="input sm" value={at.to} onChange={(e) => set({ to: e.target.value })} aria-label={`${label} end`} /></td>
    </tr>
  );
  return (
    <Modal title="Expected Hours" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={!!wrong}>Save Expected Hours</button></>}>
      <div className="modal-body">
        <p className="small muted mb" style={{ marginTop: 0 }}>When trainees are expected to be logged in (Eastern). A later log-in is Late. A later log-out is red until {leadName(db)} approves it.</p>
        <div className="table-wrap">
          <table className="table ot-hours">
            <thead><tr><th>Every Batch</th><th>Start</th><th>End</th></tr></thead>
            <tbody>{ROUTE.map((r) => row(r.key, r.name, '', std(r.key), (p) => setRules((x) => ({ ...x, [r.key]: { ...(x[r.key] || {}), ...p } }))))}</tbody>
            {batches.length > 0 && (
              <tbody>
                <tr><th>One Batch Only</th><th>Start</th><th>End</th></tr>
                {batches.map((b) => row(`b${b.c.id}`, b.c.name, b.st.name, b, (p) => setOwn((x) => ({ ...x, [b.c.id]: { ...(x[b.c.id] || {}), ...p } }))))}
              </tbody>
            )}
          </table>
        </div>
        {wrong && <p className="small" style={{ color: 'var(--bad)' }}>{wrong}: the end must be after the start.</p>}
        <label className="row wrap mt mb small">Count a log-out as on time up to <input className="input sm" style={{ width: 60 }} inputMode="numeric" value={allow} onChange={(e) => setAllow(e.target.value.replace(/\D/g, '').slice(0, 3))} aria-label="Minutes after the end" /> minutes after the end</label>
        <p className="small muted">{isLead(db) ? 'To extend a single day, use Approve Extension on the batch.' : `For a single day, ${leadName(db)} approves an extension on the batch.`}</p>
      </div>
    </Modal>
  );
}
