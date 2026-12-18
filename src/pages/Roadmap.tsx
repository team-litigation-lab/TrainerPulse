import { useMemo, useState } from 'react';
import { CalendarRange, Check, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Modal } from '../components/ui';
import { activeTrainers, byId, cohortName, trainerName, type DB, type Row } from '../lib/metrics';
import { addDays, fmtDate, todayStr } from '../lib/util';

/* Training Roadmap: the month as weeks (rows) × Mon–Fri (columns). Every training, check-in or coaching
   session is a card spanning its days; overlapping batches stack in lanes. Each card is a booking and the
   record of who facilitated it. */

export const KINDS = ['Training', 'Check-in', 'Coaching', 'Assessment', 'Orientation', 'Meeting', 'Other'] as const;
export const STATUSES = ['Scheduled', 'Done', 'Rescheduled', 'Cancelled', 'No-show'] as const;
const DEFAULT_HEADLINES = [
  'Standardized Training', 'EA/PA Training', 'Case Management Training', 'Litigation Training', 'Personal Injury Training',
  'Upskill Training', 'Free Upskill Training', 'Orientation', 'Check-in', 'Coaching Session', 'Mock Call', 'Written Assessment',
  'Recommendation Report', 'Shadowing Session',
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const mondayOf = (s: string) => { const d = parse(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return iso(d); };
const monthLabel = (ym: string) => parse(`${ym}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const shiftMonth = (ym: string, n: number) => { const d = parse(`${ym}-01`); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
const short = (s: string) => parse(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function headlinesOf(db: DB): string[] {
  try { const l = JSON.parse(db.settings.roadmap_headlines || '[]'); if (Array.isArray(l) && l.length) return l; } catch { /* default */ }
  return DEFAULT_HEADLINES;
}
export const traineeIds = (e: Row): number[] => String(e.trainee_ids || '').split(',').map(Number).filter(Boolean);
export function whoFor(db: DB, e: Row) {
  const ids = traineeIds(e);
  if (ids.length) return ids.map((id) => byId(db.trainees, id)?.full_name).filter(Boolean).join(', ');
  return e.cohort_id ? cohortName(db, e.cohort_id) : '';
}

type Placed = { e: Row; from: number; to: number; lane: number; cutStart: boolean; cutEnd: boolean };

function weeksOf(ym: string) {
  const first = `${ym}-01`;
  const last = iso(new Date(parse(first).getFullYear(), parse(first).getMonth() + 1, 0));
  const out: string[][] = [];
  for (let mon = mondayOf(first); mon <= last; mon = addDays(mon, 7)) out.push([0, 1, 2, 3, 4].map((i) => addDays(mon, i)));
  return out.filter((w) => w.some((d) => d.startsWith(ym)));
}

function place(entries: Row[], days: string[]): { placed: Placed[]; lanes: number } {
  const mon = days[0], fri = days[4];
  const hits = entries.filter((e) => e.start_date <= fri && (e.end_date || e.start_date) >= mon)
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || (b.end_date || '').localeCompare(a.end_date || '') || a.id - b.id);
  const laneEnds: number[] = [];
  const placed = hits.map((e) => {
    const end = e.end_date || e.start_date;
    const from = Math.max(0, days.findIndex((d) => d >= e.start_date));
    let to = days.length - 1;
    for (let i = days.length - 1; i >= 0; i--) if (days[i] <= end) { to = i; break; }
    let lane = laneEnds.findIndex((x) => x < from);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(to); } else laneEnds[lane] = to;
    return { e, from, to: Math.max(from, to), lane, cutStart: e.start_date < mon, cutEnd: end > fri };
  });
  return { placed, lanes: laneEnds.length };
}

export default function Roadmap() {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [f, setF] = useState({ facilitator: '', cohort: '', kind: '' });
  const [open, setOpen] = useState<Row | null>(null);
  const entries = useMemo(() => (db.roadmap_entries || []).filter((e) =>
    (!f.facilitator || e.facilitator_id === Number(f.facilitator) || e.co_facilitator_id === Number(f.facilitator)) &&
    (!f.cohort || e.cohort_id === Number(f.cohort)) && (!f.kind || e.kind === f.kind)), [db.roadmap_entries, f]);
  const weeks = weeksOf(ym);
  const monthRows = entries.filter((e) => e.start_date.slice(0, 7) <= ym && (e.end_date || e.start_date).slice(0, 7) >= ym)
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || (a.start_time || '').localeCompare(b.start_time || ''));
  const book = (date: string) => setOpen({ start_date: date, end_date: date, kind: 'Training', status: 'Scheduled', facilitator_id: s.me });

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Planning</div>
          <h1>Training Roadmap</h1>
        </div>
        <div className="row">
          <div className="month-nav">
            <button className="icon-btn" onClick={() => setYm(shiftMonth(ym, -1))} aria-label="Previous month"><ChevronLeft size={18} /></button>
            <b>{monthLabel(ym)}</b>
            <button className="icon-btn" onClick={() => setYm(shiftMonth(ym, 1))} aria-label="Next month"><ChevronRight size={18} /></button>
          </div>
          {ym !== today.slice(0, 7) && <button className="btn" onClick={() => setYm(today.slice(0, 7))}>Today</button>}
          <button className="btn btn-primary" onClick={() => book(today)}><Plus size={15} /> Book Session</button>
        </div>
      </div>

      <div className="toolbar mb">
        <select className="input sm" value={f.facilitator} onChange={(e) => setF({ ...f, facilitator: e.target.value })} aria-label="Facilitator">
          <option value="">All facilitators</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select className="input sm" value={f.cohort} onChange={(e) => setF({ ...f, cohort: e.target.value })} aria-label="Batch">
          <option value="">All batches</option>{db.cohorts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input sm" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Type">
          <option value="">All types</option>{KINDS.map((k) => <option key={k}>{k}</option>)}
        </select>
        <span className="grow" />
        <div className="legend">{KINDS.slice(0, 6).map((k) => <span key={k}><i className={`kind-dot k-${slug(k)}`} />{k}</span>)}</div>
      </div>

      <div className="roadmap">
        <div className="rm-head">
          <div />
          {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
        </div>
        {weeks.map((days, wi) => {
          const { placed, lanes } = place(entries, days);
          return (
            <div className="rm-week" key={days[0]}>
              <div className="rm-wk"><b>Wk {wi + 1}</b><span>{short(days[0])} – {short(days[4])}</span></div>
              <div className="rm-grid" style={{ gridTemplateRows: `30px repeat(${lanes}, 64px) minmax(34px, 1fr)` }}>
                {days.map((d, i) => (
                  <button key={d} className={`rm-day ${d.startsWith(ym) ? '' : 'out'} ${d === today ? 'today' : ''}`} style={{ gridColumn: i + 1, gridRow: '1 / -1' }} onClick={() => book(d)} title={`Book ${fmtDate(d)}`}>
                    <span className="rm-date">{parse(d).getDate()}</span>
                    <span className="rm-add"><Plus size={13} /> Book</span>
                  </button>
                ))}
                {placed.map((p) => {
                  const fac = byId(db.trainers, p.e.facilitator_id);
                  return (
                    <button key={p.e.id} className={`rm-card k-${slug(p.e.kind)} s-${slug(p.e.status || 'Scheduled')} ${p.cutStart ? 'cut-l' : ''} ${p.cutEnd ? 'cut-r' : ''}`}
                      style={{ gridColumn: `${p.from + 1} / ${p.to + 2}`, gridRow: p.lane + 2 }} onClick={() => setOpen(p.e)}
                      title={`${p.e.headline} · ${trainerName(db, p.e.facilitator_id)}`}>
                      <span className="rm-title">{p.e.status === 'Done' && <Check size={13} />}{p.e.headline}</span>
                      <span className="rm-sub">{whoFor(db, p.e) || p.e.kind}{p.e.start_time ? ` · ${p.e.start_time}` : ''}</span>
                      <span className="rm-fac"><i style={{ background: fac?.color_code || '#64748b' }}>{(fac?.name || '?')[0]}</i>{fac?.name || 'Unassigned'}{p.e.co_facilitator_id ? ` + ${trainerName(db, p.e.co_facilitator_id)}` : ''}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card mt">
        <div className="card-head"><h2><CalendarRange size={17} /> Facilitation log · {monthLabel(ym)}</h2><span className="small muted">{monthRows.length} session{monthRows.length === 1 ? '' : 's'}</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Dates</th><th>Headline</th><th>Type</th><th>Batch / Trainees</th><th>Facilitator</th><th>Time</th><th>Status</th></tr></thead>
            <tbody>
              {monthRows.map((e) => (
                <tr key={e.id} className="click" onClick={() => setOpen(e)}>
                  <td className="nowrap">{e.end_date && e.end_date !== e.start_date ? `${short(e.start_date)} – ${short(e.end_date)}` : short(e.start_date)}</td>
                  <td><b>{e.headline}</b></td>
                  <td><span className="row"><i className={`kind-dot k-${slug(e.kind)}`} />{e.kind}</span></td>
                  <td>{whoFor(db, e) || '—'}</td>
                  <td className="nowrap">{trainerName(db, e.facilitator_id)}{e.co_facilitator_id ? ` + ${trainerName(db, e.co_facilitator_id)}` : ''}</td>
                  <td className="nowrap">{e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : '—'}</td>
                  <td><Badge t={e.status === 'Done' ? 'good' : e.status === 'Cancelled' || e.status === 'No-show' ? 'bad' : e.status === 'Rescheduled' ? 'warn' : 'info'}>{e.status || 'Scheduled'}</Badge></td>
                </tr>
              ))}
              {!monthRows.length && <tr><td colSpan={7} className="muted">Nothing booked this month. Click a day on the roadmap to book.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {open && <Booking entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export const slug = (k: string) => String(k || 'other').toLowerCase().replace(/[^a-z]+/g, '');

/** The card's booking form: the headline (from the team's list, or a new one) is the card's title on the roadmap. */
function Booking({ entry, onClose }: { entry: Row; onClose: () => void }) {
  const s = useStore();
  const { db } = s;
  const headlines = headlinesOf(db);
  const [e, setE] = useState<Row>({ ...entry, trainee_ids: entry.trainee_ids || '' });
  const [custom, setCustom] = useState(!!entry.headline && !headlines.includes(entry.headline));
  const [err, setErr] = useState('');
  const set = (k: string, v: any) => setE((x) => ({ ...x, [k]: v }));
  const picked = traineeIds(e);
  const pool = db.trainees.filter((t) => (e.cohort_id ? t.cohort_id === Number(e.cohort_id) : t.deployment_status === 'In Training'));
  const toggle = (id: number) => set('trainee_ids', (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]).join(','));

  // Booking clash: the same facilitator already booked on an overlapping day and time.
  const clash = (db.roadmap_entries || []).find((x) => x.id !== e.id && x.status !== 'Cancelled' && e.facilitator_id &&
    [x.facilitator_id, x.co_facilitator_id].includes(Number(e.facilitator_id)) && x.start_date <= (e.end_date || e.start_date) && (x.end_date || x.start_date) >= e.start_date &&
    (!e.start_time || !x.start_time || (e.start_time < (x.end_time || '23:59') && (e.end_time || '23:59') > x.start_time)));

  const save = async () => {
    const headline = String(e.headline || '').trim();
    if (!headline) return setErr('Choose a headline: it is the title shown on the roadmap.');
    if (!e.start_date) return setErr('Choose the start date.');
    const end = e.end_date && e.end_date >= e.start_date ? e.end_date : e.start_date;
    if (e.start_time && e.end_time && e.end_time <= e.start_time) return setErr('The end time is before the start time.');
    const row = {
      headline, kind: e.kind || 'Training', start_date: e.start_date, end_date: end, start_time: e.start_time || null, end_time: e.end_time || null,
      cohort_id: e.cohort_id ? Number(e.cohort_id) : null, trainee_ids: e.trainee_ids || null, facilitator_id: e.facilitator_id ? Number(e.facilitator_id) : null,
      co_facilitator_id: e.co_facilitator_id ? Number(e.co_facilitator_id) : null, status: e.status || 'Scheduled', notes: e.notes || null,
    };
    if (custom && !headlines.includes(headline)) await s.saveSettings({ roadmap_headlines: JSON.stringify([...headlines, headline]) }, '');
    const ok = e.id ? await s.update('roadmap_entries', e.id, row, { toast: 'Booking updated' }) : await s.create('roadmap_entries', { ...row, created_by_id: s.me }, { toast: 'Booked on the roadmap' });
    if (ok) onClose();
  };
  const remove = async () => {
    if (!window.confirm(`Delete "${e.headline}"? It is removed from the roadmap and the facilitation log.`)) return;
    await s.remove('roadmap_entries', e.id, { toast: 'Booking deleted' });
    onClose();
  };

  return (
    <Modal wide title={e.id ? e.headline : 'Book on the roadmap'} onClose={onClose}
      footer={<>
        {e.id && <button className="btn" onClick={remove}><Trash2 size={14} /> Delete</button>}
        <span className="grow" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save}>{e.id ? 'Save Changes' : 'Book Session'}</button>
      </>}>
      <div className="modal-body">
        <div className="form-grid">
          <label className="field full"><span>Headline (the card's title)</span>
            {!custom ? (
              <select className="input" value={e.headline || ''} onChange={(x) => (x.target.value === '__new' ? (setCustom(true), set('headline', '')) : set('headline', x.target.value))} autoFocus>
                <option value="">Choose a headline…</option>
                {headlines.map((h) => <option key={h}>{h}</option>)}
                <option value="__new">+ New headline…</option>
              </select>
            ) : (
              <span className="row"><input className="input grow" value={e.headline || ''} onChange={(x) => set('headline', x.target.value)} placeholder="Type the new headline" autoFocus />
                <button type="button" className="btn btn-sm" onClick={() => { setCustom(false); set('headline', ''); }}>Choose from List</button></span>
            )}
          </label>
          <div className="field full"><span>Type</span>
            <div className="pick">{KINDS.map((k) => <button type="button" key={k} className={e.kind === k ? 'on' : ''} onClick={() => set('kind', k)}><i className={`kind-dot k-${slug(k)}`} />{k}</button>)}</div>
          </div>
          <label className="field"><span>Start date</span><input className="input" type="date" value={e.start_date || ''} onChange={(x) => set('start_date', x.target.value)} /></label>
          <label className="field"><span>End date</span><input className="input" type="date" value={e.end_date || ''} min={e.start_date} onChange={(x) => set('end_date', x.target.value)} /></label>
          <label className="field"><span>Start time</span><input className="input" type="time" value={e.start_time || ''} onChange={(x) => set('start_time', x.target.value)} /></label>
          <label className="field"><span>End time</span><input className="input" type="time" value={e.end_time || ''} onChange={(x) => set('end_time', x.target.value)} /></label>
          <label className="field"><span>Facilitator</span>
            <select className="input" value={e.facilitator_id || ''} onChange={(x) => set('facilitator_id', x.target.value)}>
              <option value="">—</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Co-facilitator</span>
            <select className="input" value={e.co_facilitator_id || ''} onChange={(x) => set('co_facilitator_id', x.target.value)}>
              <option value="">—</option>{activeTrainers(db).filter((t) => t.id !== Number(e.facilitator_id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Batch</span>
            <select className="input" value={e.cohort_id || ''} onChange={(x) => setE({ ...e, cohort_id: x.target.value, trainee_ids: '' })}>
              <option value="">— No batch —</option>{db.cohorts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Status</span>
            <select className="input" value={e.status || 'Scheduled'} onChange={(x) => set('status', x.target.value)}>{STATUSES.map((st) => <option key={st}>{st}</option>)}</select>
          </label>
          <div className="field full"><span>Trainees {picked.length ? `(${picked.length})` : '(leave empty for the whole batch)'}</span>
            <div className="chips">
              {pool.map((t) => <button type="button" key={t.id} className={`chip ${picked.includes(t.id) ? 'on' : ''}`} onClick={() => toggle(t.id)}>{t.full_name}</button>)}
              {!pool.length && <span className="small muted">No trainees {e.cohort_id ? 'in this batch' : 'in training'} yet.</span>}
            </div>
          </div>
          <label className="field full"><span>Notes</span><textarea className="input" rows={3} value={e.notes || ''} onChange={(x) => set('notes', x.target.value)} /></label>
          {clash && <div className="full callout warn">{trainerName(db, e.facilitator_id)} is already booked: <b>{clash.headline}</b> ({short(clash.start_date)}{clash.start_time ? ` ${clash.start_time}` : ''}).</div>}
          {err && <div className="full" style={{ color: 'var(--bad)', fontWeight: 600 }}>{err}</div>}
        </div>
      </div>
    </Modal>
  );
}
