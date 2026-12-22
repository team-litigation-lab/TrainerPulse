import { useState } from 'react';
import { CheckCheck, ClipboardCheck, Eye, Lock, MessageSquareHeart, Plus, Scale, Users } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Seg } from './ui';
import { FOCUS_METRICS } from './forms';
import { activeTrainers, isOverdueLog, teamTasks, trainerName, traineeName, type DB, type Row } from '../lib/metrics';
import { addDays, fmtDate, todayStr } from '../lib/util';

const PERIODS = ['30 Days', '90 Days', 'This Year'] as const;
type Period = (typeof PERIODS)[number];

const isLeadRole = (t: Row) => /lead/i.test(t.role || '');
const coachable = (db: DB) => activeTrainers(db).filter((t) => !isLeadRole(t));

function ShareBadge({ n }: { n: Row }) {
  if (n.visibility === 'Team') return <Badge t="info"><Users size={12} /> Team</Badge>;
  if (n.visibility === 'Trainer') return n.acknowledged_at ? <Badge t="good"><CheckCheck size={12} /> Shared · Read</Badge> : <Badge t="warn"><Eye size={12} /> Shared · Unread</Badge>;
  return <Badge><Lock size={12} /> Private</Badge>;
}

/** Matt's (Lead) dashboard: how each trainer is doing, what they coach on, cases to calibrate, and his coaching notes. */
export function TrainerCoachingDesk() {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const [period, setPeriod] = useState<Period>('30 Days');
  const [who, setWho] = useState<number | 'all'>('all');
  const from = period === '30 Days' ? addDays(today, -30) : period === '90 Days' ? addDays(today, -90) : `${today.slice(0, 4)}-01-01`;
  const inPeriod = (d?: string) => !!d && d >= from && d <= today;
  const trainers = coachable(db);
  const notes = (db.trainer_coaching || []) as Row[];

  const rows = trainers.map((t) => {
    const logs = db.coaching_logs.filter((l) => l.trainer_id === t.id);
    const plans = db.trainee_action_plans.filter((p) => p.owner_trainer_id === t.id && ['Active', 'Escalated'].includes(p.status));
    const fb = db.feedback_logs.filter((f) => f.trainer_id === t.id && f.overall_rating && inPeriod(f.date));
    const mine = notes.filter((n) => n.trainer_id === t.id).sort((a, b) => b.date.localeCompare(a.date));
    const next = mine.filter((n) => n.status !== 'Done' && n.follow_up_date).sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date))[0];
    return {
      t,
      logs: logs.filter((l) => inPeriod(l.date)).length,
      overdue: logs.filter(isOverdueLog).length,
      plans: plans.length,
      steps: db.action_plan_milestones.filter((m) => !m.is_completed && m.due_date && m.due_date < today && plans.some((p) => p.id === m.action_plan_id)).length,
      feedback: fb.length ? fb.reduce((a, f) => a + Number(f.overall_rating), 0) / fb.length : null,
      fbN: fb.length,
      flags: db.trainee_flags.filter((f) => f.owner_trainer_id === t.id && f.status !== 'Resolved').length,
      tasks: teamTasks(db).filter((x) => x.assigned_to_id === t.id && x.status !== 'Done' && x.due_date && x.due_date < today).length,
      last: mine[0],
      next,
      focus: FOCUS_METRICS.map((f) => logs.filter((l) => inPeriod(l.date) && l.focus_metric === f).length),
    };
  });
  const avgLogs = rows.length ? rows.reduce((a, r) => a + r.logs, 0) / rows.length : 0;
  const queue = db.coaching_logs.filter((l) => l.needs_calibration).sort((a, b) => b.date.localeCompare(a.date));
  const shown = notes.filter((n) => who === 'all' || n.trainer_id === who).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const dueNotes = notes.filter((n) => n.status !== 'Done' && n.follow_up_date && n.follow_up_date <= today).length;
  const cell = (v: number, bad = v > 0) => <td className="num">{bad ? <Badge t="bad">{v}</Badge> : v}</td>;
  const review = (l: Row) => s.openForm('trainerCoaching', { trainer_id: l.trainer_id, session_type: 'Calibration Review', focus: 'Scoring Consistency', coaching_log_id: l.id, notes: `${traineeName(db, l.trainee_id)} · ${l.focus_metric || ''}: ` });

  return (
    <>
      <div className="section-title mt">Trainer Calibration &amp; Coaching</div>
      <div className="card mb">
        <div className="card-head">
          <h2><Scale size={17} /> Trainer Scorecard</h2>
          <span className="row">
            <Seg options={PERIODS} value={period} onChange={setPeriod} />
            <button className="btn btn-primary btn-sm" onClick={() => s.openForm('trainerCoaching')}><Plus size={14} /> Log Trainer Coaching</button>
          </span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr>
              <th>Trainer</th><th className="num">Coaching Logs</th><th className="num">Overdue Follow-ups</th><th className="num">Active Plans</th><th className="num">Overdue Plan Steps</th>
              <th className="num">Trainee Feedback</th><th className="num">Open Red Flags</th><th className="num">Overdue Tasks</th><th>Last Coached</th><th>Next Follow-up</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.t.id}>
                  <td className="nowrap"><span className="dot" style={{ background: r.t.color_code }} /> <b>{r.t.name}</b></td>
                  <td className="num">{avgLogs > 0 && r.logs < avgLogs * 0.5 ? <Badge t="warn" title={`Team average ${avgLogs.toFixed(1)}`}>{r.logs}</Badge> : r.logs}</td>
                  {cell(r.overdue)}
                  <td className="num">{r.plans}</td>
                  {cell(r.steps)}
                  <td className="num">{r.feedback === null ? <span className="faint">—</span> : r.feedback < 3.5 ? <Badge t="warn">{r.feedback.toFixed(1)} / 5</Badge> : `${r.feedback.toFixed(1)} / 5`}{r.fbN ? <div className="small faint">{r.fbN} rating{r.fbN === 1 ? '' : 's'}</div> : null}</td>
                  {cell(r.flags, false)}
                  {cell(r.tasks)}
                  <td className="nowrap">{r.last ? <>{fmtDate(r.last.date)}<div className="small muted">{r.last.session_type}</div></> : <span className="faint">Not yet</span>}</td>
                  <td className="nowrap">{r.next ? (r.next.follow_up_date < today ? <Badge t="bad">{fmtDate(r.next.follow_up_date)}</Badge> : fmtDate(r.next.follow_up_date)) : <span className="faint">—</span>}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={10} className="muted">No trainers to show.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card-body small muted">Coaching logs and feedback count for the last {period === 'This Year' ? 'year to date' : period.toLowerCase()}; overdue items are as of today. A yellow coaching count is under half the team average.</div>
      </div>

      <div className="grid-2 mb">
        <div className="card">
          <div className="card-head"><h2><ClipboardCheck size={17} /> Calibration Queue</h2>{queue.length > 0 && <Badge t="warn">{queue.length} to review</Badge>}</div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>Trainee</th><th>Trainer</th><th>Focus</th><th /></tr></thead>
              <tbody>
                {queue.map((l) => (
                  <tr key={l.id}>
                    <td className="nowrap">{fmtDate(l.date)}</td>
                    <td><b>{traineeName(db, l.trainee_id)}</b>{l.observation ? <div className="small muted">{String(l.observation).slice(0, 90)}</div> : null}</td>
                    <td className="nowrap">{trainerName(db, l.trainer_id)}</td>
                    <td className="nowrap">{l.focus_metric}</td>
                    <td><button className="btn btn-sm" onClick={() => review(l)}>Review</button></td>
                  </tr>
                ))}
                {!queue.length && <tr><td colSpan={5} className="muted">No cases flagged “Needs Team Calibration”. Trainers flag them on a coaching log.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h2><Scale size={17} /> What Each Trainer Coaches On</h2><span className="small muted">{period}</span></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Trainer</th>{FOCUS_METRICS.map((f) => <th key={f} className="num">{f}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const max = Math.max(...r.focus);
                  return (
                    <tr key={r.t.id}>
                      <td className="nowrap"><b>{r.t.name}</b></td>
                      {r.focus.map((n, i) => <td key={i} className="num">{n ? (n === max ? <b>{n}</b> : n) : <span className="faint">0</span>}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card mb">
        <div className="card-head">
          <h2><MessageSquareHeart size={17} /> Coaching Notes</h2>
          <span className="row">
            {dueNotes > 0 && <Badge t="bad">{dueNotes} follow-up{dueNotes === 1 ? '' : 's'} due</Badge>}
            <select className="input sm" value={who} onChange={(e) => setWho(e.target.value === 'all' ? 'all' : Number(e.target.value))} aria-label="Show notes for">
              <option value="all">All trainers</option>
              {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Trainer</th><th>Type</th><th>Notes</th><th>Next Steps</th><th>Follow-up</th><th>Status</th><th>Sharing</th><th /></tr></thead>
            <tbody>
              {shown.map((n) => (
                <tr key={n.id}>
                  <td className="nowrap">{fmtDate(n.date)}</td>
                  <td className="nowrap"><b>{trainerName(db, n.trainer_id)}</b></td>
                  <td className="nowrap">{n.session_type}<div className="small muted">{n.focus}{n.rating ? ` · ${n.rating}/5` : ''}</div></td>
                  <td>{n.notes}</td>
                  <td className="muted">{n.agreed_actions || '—'}</td>
                  <td className="nowrap">{n.follow_up_date ? (n.status !== 'Done' && n.follow_up_date < today ? <Badge t="bad">{fmtDate(n.follow_up_date)}</Badge> : fmtDate(n.follow_up_date)) : '—'}</td>
                  <td><Badge t={n.status === 'Done' ? 'good' : undefined}>{n.status}</Badge></td>
                  <td className="nowrap"><ShareBadge n={n} /></td>
                  <td><button className="btn btn-sm" onClick={() => s.openForm('trainerCoaching', n)}>Edit</button></td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={9} className="muted">No coaching notes yet. Use “Log Trainer Coaching” after a 1:1, an observation or a calibration review.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card-body small muted">Notes are private to you until you choose “Share with this trainer” or “Share with the whole team”.</div>
      </div>
    </>
  );
}

/** A trainer's workspace: coaching notes the Lead shared with them or with the team. */
export function SharedCoaching({ trainerId }: { trainerId: number }) {
  const s = useStore();
  const { db } = s;
  const notes = ((db.trainer_coaching || []) as Row[])
    .filter((n) => n.visibility === 'Team' || (n.visibility === 'Trainer' && n.trainer_id === trainerId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  if (!notes.length) return null;
  const lead = activeTrainers(db).find(isLeadRole)?.name || 'the Lead';
  const unread = notes.filter((n) => n.visibility === 'Trainer' && !n.acknowledged_at).length;
  return (
    <div className="card mb">
      <div className="card-head"><h2><MessageSquareHeart size={17} /> Coaching From {lead}</h2>{unread > 0 && <Badge t="warn">{unread} new</Badge>}</div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Type</th><th>Notes</th><th>Next Steps</th><th>Follow-up</th><th /></tr></thead>
          <tbody>
            {notes.map((n) => (
              <tr key={n.id}>
                <td className="nowrap">{fmtDate(n.date)}</td>
                <td className="nowrap">{n.session_type}<div className="small muted">{n.focus}{n.visibility === 'Team' ? ` · Team note${n.trainer_id !== trainerId ? ` (${trainerName(db, n.trainer_id)})` : ''}` : ''}</div></td>
                <td>{n.notes}</td>
                <td className="muted">{n.agreed_actions || '—'}</td>
                <td className="nowrap">{n.follow_up_date ? fmtDate(n.follow_up_date) : '—'}</td>
                <td className="nowrap">{n.visibility === 'Trainer' && n.trainer_id === trainerId && (n.acknowledged_at
                  ? <Badge t="good"><CheckCheck size={12} /> Read</Badge>
                  : <button className="btn btn-sm" onClick={() => s.update('trainer_coaching', n.id, { acknowledged_at: new Date().toISOString() }, { toast: 'Marked as read' })}>Mark as Read</button>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
