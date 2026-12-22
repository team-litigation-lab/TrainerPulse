import { useState } from 'react';
import { CalendarCog, ChevronDown, ChevronRight, UserPlus } from 'lucide-react';
import { http, useStore } from '../store';
import { Modal } from './ui';
import { StatusMenu } from './StatusColors';
import { AttCell } from '../pages/Trainees';
import { cohortName, type Row } from '../lib/metrics';
import { isRefresher, ownTrainings, planOf, planText, type Own, type Taken } from '../lib/refreshers';
import { TRAININGS } from '../lib/scorecard';
import { fmtClock } from '../lib/attendance';
import { statusPatch, TRAINEE_STATUSES, traineeStatus, type TraineeStatus } from '../lib/program';
import { fmtDate, todayStr } from '../lib/util';

/** Saves a trainee's standing from its color-coded menu. */
export function useStatus() {
  const s = useStore();
  return async (t: Row, st: TraineeStatus) => {
    if (st === traineeStatus(t)) return;
    if (st === 'In Training' && isRefresher(t) && !window.confirm(`${t.full_name}: In Training? The training days of their refresher are cleared, and they are tracked with ${cohortName(s.db, t.cohort_id)} again.`)) return;
    const ok = await s.update('trainees', t.id, statusPatch(t, s.db.cohorts.find((c) => c.id === t.cohort_id), st), { toast: `${t.full_name}: ${st}` });
    if (ok && st === 'Refresher') await s.refresh(); // absences that were only assumed are gone
  };
}

/** Attendance page: the VAs back for a training, apart from the batches, each with the days of what they take and no others. */
export function Refreshers({ people, open, toggle, onAdd }: { people: Row[]; open: boolean; toggle: () => void; onAdd: () => void }) {
  const s = useStore();
  const setStatus = useStatus();
  const [editing, setEditing] = useState<Row | null>(null);
  const tracked = people.filter((t) => ownTrainings(t).length).length;
  return (
    <div className={`card flush batch ${open ? 'open' : ''}`} id="refreshers">
      {editing && <RefresherDays trainee={editing} onClose={() => setEditing(null)} />}
      <div className="batch-head" onClick={toggle} role="button" aria-expanded={open}>
        {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
        <b className="batch-name">Refreshers</b>
        <span className="small muted">{people.length} VA{people.length === 1 ? '' : 's'} back for a training · {tracked === people.length ? 'attendance tracked' : tracked ? `${tracked} tracked` : 'attendance not tracked yet'}</span>
        <span className="grow" />
        <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); onAdd(); }}><UserPlus size={13} /> Add Names</button>
      </div>
      {open && people.map((t) => {
        const own = ownTrainings(t);
        return (
          <div key={t.id} className="rf-row">
            <div className="rf-who"><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><b>{t.full_name}</b></a><div className="small muted">{cohortName(s.db, t.cohort_id)}</div></div>
            <StatusMenu value={traineeStatus(t)} options={TRAINEE_STATUSES} onChange={(v) => setStatus(t, v as TraineeStatus)} title="Set Endorsed to Client when the refresher is over" />
            <div className="rf-what">
              {!own.length && <div className="muted">Not tracked yet. It starts by itself on the day they open a course on the Portal, or on the first day you set in Training Days.</div>}
              {own.map((x) => <Training key={x.course} t={t} x={x} />)}
            </div>
            <button className="btn btn-sm" onClick={() => setEditing(t)}><CalendarCog size={13} /> Training Days</button>
          </div>
        );
      })}
    </div>
  );
}

function Training({ t, x }: { t: Row; x: Own }) {
  const { db } = useStore();
  const today = todayStr(), on = planOf(t).taken[x.course];
  const score = (db.course_scores || []).find((r) => r.trainee_id === t.id && r.course === x.course);
  const where = on.done ? `Finished ${fmtDate(x.end)}` : today < x.start ? `Starts ${fmtDate(x.start)}` : today > x.end ? `Ended ${fmtDate(x.end)}` : `Day ${x.days.filter((d) => d <= today).length} of ${x.days.length}`;
  return (
    <div className="rf-tr">
      <div className="rf-at">
        <b>{x.name}</b> · {where}
        <div className="small muted">
          {x.by === 'portal' ? `Opened on the Portal ${fmtDate(x.start)}` : `First day ${fmtDate(x.start)}, set by a trainer`}
          {score?.total ? ` · ${score.done} of ${score.total} done there` : ''}{x.from && x.to ? ` · ${fmtClock(x.from)} – ${fmtClock(x.to)}` : ''}
        </div>
      </div>
      <div className="rf-days">
        {x.days.map((d, i) => <div key={d} className={`rf-day ${d === today ? 'is-today' : ''}`}><span title={fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}>D{i + 1}<small>{fmtDate(d, { month: 'numeric', day: 'numeric' })}</small></span><AttCell traineeId={t.id} date={d} times /></div>)}
      </div>
    </div>
  );
}

/** A refresher's trainings: the first day of each, how many days, and the hours if they keep any. Laid out like a batch's Training Days. */
function RefresherDays({ trainee, onClose }: { trainee: Row; onClose: () => void }) {
  const s = useStore();
  const [taken, setTaken] = useState<Record<string, Taken>>(planOf(trainee).taken);
  const [busy, setBusy] = useState(false);
  const runs = new Map(ownTrainings({ ...trainee, refresher: planText({ ...planOf(trainee), taken }) }).map((x) => [x.course, x]));
  const set = (id: string, patch: Partial<Taken>) => setTaken((all) => ({ ...all, [id]: { ...(all[id] || { start: '' }), by: 'start' in patch ? 'hand' : all[id]?.by || 'hand', ...patch } }));
  const save = async () => {
    setBusy(true);
    try { await http('POST', `/api/refreshers/${trainee.id}`, { trainings: taken }); await s.refresh(); s.toast('Training days saved'); onClose(); }
    catch (e: any) { s.toast(String(e?.message || e), 'error'); }
    setBusy(false);
  };
  return (
    <Modal title={`Training Days · ${trainee.full_name}`} onClose={onClose} wide footer={<>
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>Save Training Days</button>
    </>}>
      <div className="modal-body">
        <p className="small muted" style={{ marginBottom: 12 }}>Attendance is tracked on these days only. A training starts by itself on the day they open its course on the Portal. Set a first day to start it yourself, or clear it to stop. Without hours, nobody is late and no log-out is overtime.</p>
        <div className="table-wrap">
          <table className="table ot-hours plan-days">
            <thead><tr><th>Training</th><th>First Day</th><th>Days</th><th>Hours (Optional)</th><th>Runs</th></tr></thead>
            <tbody>
              {TRAININGS.map((x) => {
                const on = taken[x.id], run = runs.get(x.id);
                return (
                  <tr key={x.id}>
                    <td><b>{x.name}</b></td>
                    <td><input type="date" className="input sm" value={on?.start || ''} aria-label={`${x.name} first day`} onChange={(e) => set(x.id, { start: e.target.value })} />{on?.start && on.by === 'portal' && <div className="tiny muted">from the Portal</div>}</td>
                    <td><input type="number" className="input sm" min={1} max={60} disabled={!run} value={on?.days ?? (run ? x.days : '')} aria-label={`${x.name} days`} onChange={(e) => set(x.id, { days: Number(e.target.value) || undefined })} /></td>
                    <td className="nowrap">
                      <input type="time" className="input sm" disabled={!run} value={on?.from || ''} aria-label={`${x.name} start`} onChange={(e) => set(x.id, { from: e.target.value })} />
                      {' – '}
                      <input type="time" className="input sm" disabled={!run} value={on?.to || ''} aria-label={`${x.name} end`} onChange={(e) => set(x.id, { to: e.target.value })} />
                    </td>
                    <td className="small nowrap">{run ? `${fmtDate(run.start)} – ${fmtDate(run.end)}` : <span className="faint">Not tracked</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
