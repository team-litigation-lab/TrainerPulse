/** "1 needs attention": its label on a batch, and the window it opens: who, why, Mark Resolved, and a way back. */
import { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Undo2 } from 'lucide-react';
import { useStore } from '../store';
import { lateSteps, resolvedSince, spotlight, type Kind, type Reason } from '../lib/attention';
import { assigneeLabel, byId, cohortName, pastTarget, threshold, trainerName, type DB, type Row } from '../lib/metrics';
import { markOf } from '../lib/overtime';
import { fmtDate, fmtDow, fmtStamp, serverNow, todayStr } from '../lib/util';
import { Badge, Modal } from './ui';

const NAMES: Record<Kind, string> = { flag: 'Red Flag', absences: 'Absences', status: 'Status', score: 'Low Score', plan: 'Action Plan', followup: 'Overdue Follow-Up', calibration: 'Team Calibration' };
const daysAgo = (d: string) => { const n = Math.round((Date.parse(todayStr()) - Date.parse(d)) / 86400000); return `${n} day${n === 1 ? '' : 's'} ago`; };
export const hoursBack = (h: number) => new Date(serverNow() - h * 3600000).toISOString();

/** A reason in words. `about`: a line of facts; `text`: what is written about it, by heading; `then`: what Mark Resolved changes; `open`: the button for the record itself. */
function tell(db: DB, t: Row, { kind, row: x, causes }: Reason): { title: string; about: string[]; text: [string, string][]; then: string; open?: string } {
  const by = (id?: number | null) => (byId(db.trainers, id)?.name ? ` by ${trainerName(db, id)}` : ''), owner = (id?: number | null) => (byId(db.trainers, id) ? `Owner: ${trainerName(db, id)}` : 'No owner');
  const log = (then: string, ...about: string[]) => ({ title: x.focus_metric || 'Coaching Log', about: [`Logged ${fmtDate(x.date)}${by(x.trainer_id)}`, ...about], text: [['Observation', x.observation], ['Next Steps', x.action_plan]] as [string, string][], then, open: 'Open Coaching Log' });
  switch (kind) {
    case 'flag': return {
      title: x.title, about: [`${x.severity} severity`, x.category, x.status, `Flagged ${fmtDate(x.date)}${by(x.reported_by_trainer_id)}`, owner(x.owner_trainer_id)],
      text: [['Details', x.description], ['Impact', x.impact], ['Notes So Far', x.resolution_notes]], then: 'Sets the red flag to Resolved.', open: 'Open Red Flag',
    };
    case 'followup': return log('Sets the coaching log to Resolved.', `Follow-up was due ${fmtDate(x.follow_up_date)}, ${daysAgo(x.follow_up_date)}`);
    case 'calibration': return log('Takes the team calibration off this log.', 'Marked for a team calibration');
    case 'plan': return {
      title: x.title, about: [x.status, owner(x.owner_trainer_id), ...(x.target_date ? [`Target ${fmtDate(x.target_date)}${pastTarget(db, x) ? ', passed' : ''}`] : [])],
      text: [['Past Due', lateSteps(db, x).map((m) => `${m.step_description} (${assigneeLabel(db, m)}, due ${fmtDate(m.due_date)})`).join('\n')]],
      then: x.status === 'Escalated' ? 'Sets the plan back to Active.' : 'Leaves the plan as it is. It shows here again when another step is late.', open: 'Open Plan',
    };
    case 'status': return { title: 'At Risk', about: ['Set by a trainer in the trainee’s details'], text: [], then: 'Sets the status back to On Track.', open: 'Open Details' };
    case 'score': return { title: causes.join(' · '), about: [`The passing score is ${threshold(db)}%`], text: [], then: 'Leaves the score as it is. It shows here again with a new score that is too low.' };
    case 'absences': return {
      title: `Absent ${causes.length} days in a row`, about: [], then: 'Leaves the attendance as it is. It shows here again with the next absence.',
      text: [['Days', causes.map((d) => { const day = db.attendance_records.find((a) => a.trainee_id === t.id && a.date === d), why = (db.attendance_reasons || []).find((a: Row) => a.trainee_id === t.id && a.date === d)?.reason; return `${fmtDow(d)} · ${day ? markOf(db, day).value : 'Absent'}${why ? `: ${why}` : ''}`; }).join('\n')]],
    };
  }
}
/** The same in a few words, for what is resolved. */
export const inWords = ({ kind, row: x, causes }: Reason) => `${NAMES[kind]}: ${kind === 'status' ? 'At Risk' : kind === 'score' ? causes.join(' · ') : kind === 'absences' ? causes.map((d) => fmtDate(d)).join(', ') : x.title || x.focus_metric || 'Coaching Log'}`;

/** On a batch: how many need attention or, for a day, how much was resolved. */
export function AttentionLabel({ cohortId, onOpen }: { cohortId: number; onOpen: () => void }) {
  const { db } = useStore(), n = spotlight(db, cohortId).length, done = n ? 0 : resolvedSince(db, cohortId, hoursBack(24)).length;
  if (!n && !done) return null;
  return (
    <button className={`attn-label ${n ? '' : 'done'}`} title={n ? 'See why, and mark it resolved' : 'See what was resolved, or bring it back'} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
      {n ? <AlertTriangle size={16} /> : <Check size={16} />} {n ? `${n} need${n === 1 ? 's' : ''} attention` : `${done} resolved`}
    </button>
  );
}

function ReasonCard({ trainee: t, reason: r }: { trainee: Row; reason: Reason }) {
  const s = useStore(), [note, setNote] = useState(''), [busy, setBusy] = useState(false), x = tell(s.db, t, r);
  const resolve = async () => {
    setBusy(true);
    const got = await s.send<Record<string, Row[]>>('POST', '/api/attention', { trainee_id: t.id, kind: r.kind, ref_id: r.ref, causes: r.causes, note });
    if (got) { s.put(got); s.toast('Marked resolved'); } else await s.refresh();
    setBusy(false);
  };
  const open = () => (r.kind === 'plan' ? s.openPlan(r.ref) : s.openForm(r.kind === 'flag' ? 'flag' : r.kind === 'status' ? 'trainee' : 'log', r.row));
  return (
    <article className="attn-card">
      <div className="row between">
        <div className="row wrap"><Badge t={r.tone}>{NAMES[r.kind]}</Badge> <h3 className="nocap">{x.title}</h3></div>
        {x.open && <button className="btn btn-sm" onClick={open}>{x.open}</button>}
      </div>
      {x.about.length > 0 && <div className="attn-about">{x.about.filter(Boolean).join(' · ')}</div>}
      {x.text.some(([, v]) => v) && <dl>{x.text.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <div className="attn-do">
        <textarea className="input" rows={1} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What solved it? (optional)" aria-label={`What solved it? ${x.title}`} />
        <button className="btn btn-primary" disabled={busy} onClick={resolve}><Check size={17} /> Mark Resolved</button>
        <small>{x.then}</small>
      </div>
    </article>
  );
}

/** Who needs attention in a batch, or in all of them, and why; below, what was resolved in the last two weeks. */
export function AttentionWindow({ cohortId, onClose }: { cohortId: number | 'all'; onClose: () => void }) {
  const s = useStore(), { db } = s, [busy, setBusy] = useState(0);
  const list = spotlight(db, cohortId), done = resolvedSince(db, cohortId, hoursBack(14 * 24)), batch = cohortId === 'all' ? '' : cohortName(db, cohortId);
  const record = (t: Row) => { onClose(); s.openTrainee(t.id); }; // it opens beside the page, so under this window
  const back = async (id: number) => {
    setBusy(id);
    const ok = await s.send('DELETE', `/api/attention/${id}`);
    await s.refresh();
    if (ok) s.toast('Back on the list');
    setBusy(0);
  };
  return (
    <Modal className="attn-window" title={`Needs Attention${batch ? ` · ${batch}` : ''}`} onClose={onClose}>
      <div className="modal-body">
        {list.map(({ trainee: t, reasons }) => (
          <section key={t.id}>
            <header className="attn-who">
              <b>{t.full_name}</b>{!batch && <span className="small">{cohortName(db, t.cohort_id)}</span>}
              <button className="btn btn-sm" onClick={() => record(t)}>Open Record</button>
            </header>
            {reasons.map((r) => <ReasonCard key={`${r.kind}${r.ref}${r.causes}`} trainee={t} reason={r} />)}
          </section>
        ))}
        {!list.length && <div className="attn-none"><CheckCircle2 size={22} /> Nobody{batch ? ` in ${batch}` : ''} needs attention now.</div>}
        {done.length > 0 && (
          <section>
            <h3>Resolved In The Last 14 Days</h3>
            {done.map(({ trainee: t, kept, reason }) => (
              <div key={kept.id} className="attn-done">
                <Check size={18} />
                <div>
                  <b>{t.full_name}</b> · {inWords(reason)}
                  {kept.note && <p>{kept.note}</p>}
                  <small>{byId(db.trainers, kept.resolved_by) ? `${trainerName(db, kept.resolved_by)} · ` : ''}{fmtStamp(kept.resolved_at)}</small>
                </div>
                <button className="btn btn-sm" disabled={!!busy} title="It was not resolved: puts it back on the list" onClick={() => back(kept.id)}><Undo2 size={15} /> Bring Back</button>
              </div>
            ))}
          </section>
        )}
      </div>
    </Modal>
  );
}
