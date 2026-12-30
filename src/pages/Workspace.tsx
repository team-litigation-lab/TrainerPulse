import { useRef, useState, type ReactNode } from 'react';
import {
  AlarmClock, CalendarClock, CalendarDays, Check, CheckSquare, ChevronDown, ChevronRight, ClipboardList, Flame, ListTodo, MessageSquarePlus,
  Lock, LogOut, Pencil, Plus, Redo2, RotateCcw, Search, Target, Trash2, UserRound,
} from 'lucide-react';
import { http, useStore } from '../store';
import { signOut } from './Auth';
import { LeadDesk } from './LeadDesk';
import { SharedCoaching, TrainerCoachingDesk } from '../components/TrainerCoaching';
import { Badge, Empty, Modal, Seg } from '../components/ui';
import { byId, canOpenWorkspace, catOf, cohortName, eventsOn, matt, planDone, trainerName, workspaceAccess, type Row } from '../lib/metrics';
import { openDays } from '../lib/planShape';
import { addDays, fmtDate, fmtDow, fmtTime, initials, relTime, todayStr } from '../lib/util';
import { stageLabel } from '../lib/program';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good Morning' : h < 18 ? 'Good Afternoon' : 'Good Evening'; };

/** A due date as a coloured chip: overdue red, today amber, soon blue. */
function Due({ d, today }: { d?: string | null; today: string }) {
  if (!d) return <span className="faint">—</span>;
  const cls = d < today ? 'bad' : d === today ? 'warn' : d <= addDays(today, 3) ? 'info' : '';
  const word = d < today ? `Overdue · ${fmtDate(d)}` : d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : fmtDow(d);
  return <span className={`due ${cls}`}>{word}</span>;
}

function Panel({ title, icon, actions, children, className = '' }: { title: ReactNode; icon: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ws-panel ${className}`}>
      <header><span className="ws-ico">{icon}</span><h2>{title}</h2><span className="grow" />{actions}</header>
      <div className="ws-panel-body">{children}</div>
    </section>
  );
}

type AgendaItem = { key: string; when: string; kind: string; title: ReactNode; sub?: string; late?: boolean; onClick: () => void };
const Agenda = ({ items, className = '' }: { items: AgendaItem[]; className?: string }) => (
  <ol className={`agenda ${className}`}>
    {items.map((a) => (
      <li key={a.key} className={a.late ? 'late' : ''} onClick={a.onClick}>
        <span className="ag-when">{a.when}</span>
        <span className="ag-dot" />
        <span className="grow"><span className="ag-kind">{a.kind}</span> <b>{a.title}</b>{a.sub && <span className="small muted"> · {a.sub}</span>}</span>
        <ChevronRight size={16} className="faint" />
      </li>
    ))}
  </ol>
);

/** The trainer's photo from LSH Nexus over their initials, which show while it loads and when there is none. */
function Face({ t }: { t: Row }) {
  const [photo, setPhoto] = useState(true);
  return (
    <span className="ws-avatar ws-face" title={photo ? 'The photo from "Meet the training team" on LSH Nexus. A new one there shows here within a day.' : undefined}>
      {initials(t.name)}
      {photo && <img src={`/api/trainers/${t.id}/photo?${encodeURIComponent(t.name)}`} alt="" onError={() => setPhoto(false)} />}
    </span>
  );
}

function WorkspaceLocked() {
  const s = useStore();
  const own = workspaceAccess(s.db) === 'own';
  return (
    <div className="card"><Empty action={own
      ? <button className="btn btn-primary" onClick={() => s.navigate(`/workspace/${s.me}`)}>Open My Workspace</button>
      : <button className="btn btn-primary" onClick={signOut}><LogOut size={15} /> Sign Out to Switch</button>}>
      <b><Lock size={16} /> Personal workspaces are private.</b><br />
      {own ? 'Each trainer can only open their own workspace.' : 'Sign in with your name and your own password to open your workspace. The team password does not open personal workspaces.'}
    </Empty></div>
  );
}

export default function Workspace({ trainerId }: { trainerId: number }) {
  const s = useStore();
  const { db } = s;
  const t = byId(db.trainers, trainerId);
  const [picked, setDate] = useState(''); // another day than today
  const date = picked || todayStr();
  const [goal, setGoal] = useState('');
  const adding = useRef(false);
  const [all, setAll] = useState(false);
  const today = todayStr();
  if (!canOpenWorkspace(db, trainerId)) return <WorkspaceLocked />;
  if (!t) return <div className="card"><Empty action={<button className="btn" onClick={() => s.navigate('/home')}>Go to Home</button>}>This workspace does not exist.</Empty></div>;
  const lead = matt(db);
  const week = addDays(today, 7);

  const open = db.tasks.filter((x) => x.assigned_to_id === t.id && x.status !== 'Done');
  const isUrgent = (x: Row) => x.assigned_by_id === lead?.id && x.priority === 'Urgent';
  const tasks = [...open].sort((a, b) => Number(isUrgent(b)) - Number(isUrgent(a)) || (a.due_date || '9').localeCompare(b.due_date || '9'));
  const followUps = db.coaching_logs.filter((l) => l.trainer_id === t.id && l.status !== 'Resolved' && l.follow_up_date);
  const myPlans = db.trainee_action_plans.filter((p) => p.owner_trainer_id === t.id && ['Active', 'Escalated'].includes(p.status));
  const steps = db.action_plan_milestones.filter((m) => !m.is_completed && !m.days && m.due_date && myPlans.some((p) => p.id === m.action_plan_id));
  // A plan from the builder has a drill a day: one line for it, as long as a day up to today has no result.
  const drills = myPlans.map((p) => ({ p, days: openDays(p, today) })).filter((x) => x.days.length);
  const goals = db.personal_goals.filter((g) => g.trainer_id === t.id && g.date === date);
  const reminders = db.personal_reminders.filter((r) => r.trainer_id === t.id).sort((a, b) => a.is_done - b.is_done || (a.remind_at || '9').localeCompare(b.remind_at || '9'));
  const schedule = eventsOn(db, today, t.id);

  const dueToday = [...open.filter((x) => x.due_date === today), ...followUps.filter((l) => l.follow_up_date === today), ...steps.filter((m) => m.due_date === today), ...drills.filter((x) => x.days.some((y) => y.d === today))].length;
  const overdue = [...open.filter((x) => x.due_date && x.due_date < today), ...followUps.filter((l) => l.follow_up_date < today), ...steps.filter((m) => m.due_date < today), ...drills.filter((x) => x.days[0].d < today)].length;
  const fuWeek = followUps.filter((l) => l.follow_up_date <= week).length + steps.filter((m) => m.due_date <= week).length;
  const goalsDone = goals.filter((g) => g.is_completed).length;

  const addGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adding.current) return;
    if (!goal.trim()) return s.toast('Type a goal first', 'error');
    adding.current = true;
    if (await s.create('personal_goals', { trainer_id: t.id, date, goal_text: goal.trim() }, { silent: true })) setGoal('');
    adding.current = false;
  };
  const resetDay = async () => {
    if (!goals.length) return s.toast('No goals to clear for this day', 'error');
    if (!window.confirm(`Clear all ${goals.length} goal(s) for ${fmtDate(date)}?`)) return;
    const failed = await Promise.all(goals.map((g) => http('DELETE', `/api/personal_goals/${g.id}`))).then(() => '', (e) => e.message);
    await s.refresh();
    s.toast(failed || 'Goals cleared for a new day', failed ? 'error' : 'ok');
  };

  const from = (x: Row) => (x.personal ? 'only you see this' : `from ${trainerName(db, x.assigned_by_id)}`);
  const event = (e: Row, when: string, sub?: string): AgendaItem => ({ key: `e${e.id}`, when, kind: catOf(e.category).name || 'Event', title: e.title, sub, onClick: () => s.openForm('event', e) });
  const task = (x: Row, when: string): AgendaItem => ({ key: `t${x.id}`, when, late: when === 'Overdue', kind: isUrgent(x) ? 'Urgent Task' : 'Task', title: x.title, sub: from(x), onClick: () => s.openForm('task', x) });
  // Today's agenda: calendar + everything that falls due today or earlier
  const agenda: AgendaItem[] = [
    ...schedule.map((e) => event(e, fmtTime(e.start_datetime))),
    ...followUps.filter((l) => l.follow_up_date <= today).map((l) => ({ key: `l${l.id}`, when: l.follow_up_date < today ? 'Overdue' : 'Today', late: l.follow_up_date < today, kind: 'Follow-Up', title: byId(db.trainees, l.trainee_id)?.full_name || 'Trainee', sub: l.focus_metric, onClick: () => s.openForm('log', l) })),
    ...steps.filter((m) => m.due_date <= today).map((m) => { const p = byId(db.trainee_action_plans, m.action_plan_id); return { key: `m${m.id}`, when: m.due_date < today ? 'Overdue' : 'Today', late: m.due_date < today, kind: 'Plan Step', title: m.step_description, sub: byId(db.trainees, p?.trainee_id)?.full_name, onClick: () => s.openPlan(m.action_plan_id) }; }),
    ...drills.map(({ p, days }) => { const x = days[days.length - 1], before = days.filter((y) => y.d < today).length, now = x.d === today; return { key: `d${p.id}`, when: now ? 'Today' : 'Overdue', late: before > 0, kind: 'Daily Drill', title: `Day ${x.n}: ${x.t}`, sub: `${byId(db.trainees, p.trainee_id)?.full_name}${now && before ? ` · ${before} earlier day${before > 1 ? 's' : ''} without a result` : before > 1 ? ` · ${before} days without a result` : ''}`, onClick: () => s.openPlan(p.id) }; }),
    ...open.filter((x) => x.due_date && x.due_date <= today).map((x) => task(x, x.due_date < today ? 'Overdue' : 'Today')),
  ];
  // Coming up: the tasks and events added for a later day. Without them, something just added here seems to be lost.
  const day = (d: string) => (d.slice(0, 10) === addDays(today, 1) ? 'Tomorrow' : fmtDow(d));
  const coming = [
    ...open.filter((x) => !x.due_date || x.due_date > today).map((x) => ({ date: x.due_date || '9', item: task(x, x.due_date ? day(x.due_date) : 'No Date') })),
    ...db.schedule_events.filter((e) => e.trainer_id === t.id && e.source !== 'gcal' && e.start_datetime.slice(0, 10) > today).map((e) => ({ date: e.start_datetime, item: event(e, day(e.start_datetime), fmtTime(e.start_datetime)) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).map((x) => x.item);
  const SHOWN = 5;

  return (
    <>
      <div className="ws-hero ws-own" style={{ ['--me' as any]: t.color_code || '#e8b54a' }}>
        <div className="ws-hero-top">
          <Face key={`${t.id} ${t.name}`} t={t} />
          <div className="grow">
            <div className="ws-eyebrow">Personal Workspace · {fmtDate(today, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            <h1>{greeting()}, {t.name}</h1>
            <div className="ws-role">{t.role || 'Trainer'}</div>
          </div>
          <div className="ws-actions">
            <button className="btn ws-ghost" onClick={() => s.openForm('log', { trainer_id: t.id })}><MessageSquarePlus size={16} /> Log Coaching</button>
            <button className="btn ws-ghost" onClick={() => s.openForm('build', { owner_trainer_id: t.id })}><Target size={16} /> New Action Plan</button>
            <button className="btn ws-ghost" onClick={() => s.openForm('reminder', { trainer_id: t.id })}><AlarmClock size={16} /> Reminder</button>
            <button className="btn ws-ghost icon-only" title="Edit profile" onClick={() => s.openForm('trainer', t)}><Pencil size={16} /></button>
            <button className="btn ws-gold" onClick={() => s.openForm('task', { assigned_to_id: t.id })}><Plus size={16} /> Assign Task</button>
          </div>
        </div>
        <div className="ws-stats">
          <Stat n={dueToday} label="Due Today" tone={dueToday ? 'warn' : ''} />
          <Stat n={overdue} label="Overdue" tone={overdue ? 'bad' : 'good'} />
          <Stat n={fuWeek} label="Follow-Ups This Week" />
          <Stat n={myPlans.length} label="Active Action Plans" />
          <div className="ws-stat">
            <div className="ws-stat-n">{goalsDone}<small>/{goals.length}</small></div>
            <div className="ws-stat-l">Goals Done</div>
            <div className="ws-meter"><i style={{ width: `${goals.length ? (goalsDone / goals.length) * 100 : 0}%` }} /></div>
          </div>
        </div>
      </div>

      <div className="ws-grid">
        <Panel title="Today's Agenda" icon={<CalendarDays size={18} />} actions={<>
          <button className="btn btn-sm" onClick={() => s.openForm('task', { assigned_to_id: t.id, due_date: today })} title="Add a task due today"><Plus size={13} /> Task</button>
          <button className="btn btn-sm" onClick={() => s.openForm('event', { trainer_id: t.id })} title="Add something to today's schedule"><Plus size={13} /> Event</button>
          <span className="ws-count" title="Today and overdue">{agenda.length}</span>
        </>}>
          <CalendarLink trainerId={t.id} />
          {!agenda.length && (coming.length ? <div className="faint small" style={{ padding: '10px 4px' }}>Nothing scheduled or due today.</div> : <Empty>Nothing scheduled or due today.</Empty>)}
          <Agenda items={agenda} />
          {!!coming.length && <>
            <h3 className="ag-next">Coming Up</h3>
            <Agenda items={all ? coming : coming.slice(0, SHOWN)} className="next" />
            {coming.length > SHOWN && <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show Less' : `Show ${coming.length - SHOWN} More`}</button>}
          </>}
        </Panel>

        <Panel title="Day-To-Day Goals" icon={<CheckSquare size={18} />} actions={<>
          <input type="date" className="input sm" value={date} onChange={(e) => setDate(e.target.value === today ? '' : e.target.value)} aria-label="Goals date" />
          <button className="btn btn-sm" onClick={resetDay} title="Clear this day's checklist"><RotateCcw size={13} /> Clear</button>
        </>}>
          <form className="goal-add" onSubmit={addGoal}>
            <Plus size={18} className="faint" />
            <input placeholder={`Add a focus item for ${date === today ? 'today' : fmtDate(date)}…`} value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="New goal" />
            <button type="submit" className="btn btn-primary btn-sm" disabled={!goal.trim()}><Plus size={13} /> Add</button>
          </form>
          {!goals.length && <div className="faint small" style={{ padding: '10px 4px' }}>No goals yet. Three focus items a day is a good rhythm.</div>}
          {goals.map((g) => (
            <div key={g.id} className={`goal ${g.is_completed ? 'done' : ''}`}>
              <button className="goal-check" aria-label="Toggle done" onClick={() => s.update('personal_goals', g.id, { is_completed: g.is_completed ? 0 : 1 }, { silent: true })}>{g.is_completed ? <Check size={14} /> : null}</button>
              <span className="grow">{g.goal_text}</span>
              <button className="icon-btn" title="Delete goal" onClick={() => s.remove('personal_goals', g.id, { toast: 'Goal removed' })}><Trash2 size={14} /></button>
            </div>
          ))}
        </Panel>
      </div>

      <TraineeTracks trainerId={t.id} />

      <div className="ws-grid">
        <Panel title="My Tasks" icon={<ListTodo size={18} />} actions={<span className="row"><span className="ws-count">{tasks.length}</span><button className="btn btn-primary btn-sm" onClick={() => s.openForm('task', { assigned_to_id: t.id, assigned_by_id: s.me || t.id })}><Plus size={13} /> Add</button></span>}>
          {!tasks.length && <Empty>All caught up.</Empty>}
          {tasks.map((x) => (
            <div key={x.id} className={`ws-row ${isUrgent(x) ? 'urgent' : ''}`}>
              <button className="goal-check" title="Mark done" onClick={() => s.update('tasks', x.id, { status: 'Done' }, { toast: 'Task completed' })} />
              <div className="grow" style={{ cursor: 'pointer' }} onClick={() => s.openForm('task', x)}>
                <b>{isUrgent(x) && <Flame size={14} className="flame" />} {x.title}</b>
                <div className="small muted">{x.status} · {from(x)}</div>
              </div>
              <Due d={x.due_date} today={today} />
            </div>
          ))}
        </Panel>

        <Panel title="Reminders & Scratchpad" icon={<AlarmClock size={18} />} actions={<button className="btn btn-sm" onClick={() => s.openForm('reminder', { trainer_id: t.id })}><Plus size={13} /> New</button>}>
          {!reminders.length && <Empty>No notes or reminders yet.</Empty>}
          {reminders.map((r) => (
            <div key={r.id} className={`goal ${r.is_done ? 'done' : ''}`}>
              <button className="goal-check" aria-label="Toggle done" onClick={() => s.update('personal_reminders', r.id, { is_done: r.is_done ? 0 : 1 }, { silent: true })}>{r.is_done ? <Check size={14} /> : null}</button>
              <span className="grow">{r.content}</span>
              {r.remind_at && <Due d={r.remind_at} today={today} />}
              <button className="icon-btn" title="Edit" onClick={() => s.openForm('reminder', r)}><Pencil size={14} /></button>
            </div>
          ))}
        </Panel>
      </div>
      {t.id === lead?.id ? <><LeadDesk /><TrainerCoachingDesk /></> : <SharedCoaching trainerId={t.id} />}
    </>
  );
}

/** Google Calendar: connect once with the calendar's secret iCal address; events then sync every 15 minutes. */
function CalendarLink({ trainerId }: { trainerId: number }) {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const cal = ((s.db as any).calendars || []).find((c: Row) => c.trainer_id === trainerId);
  const sync = async () => {
    setBusy(true);
    try { await http('POST', '/api/calendar/sync', { trainer_id: trainerId }); await s.refresh(); s.toast('Calendar synced'); } catch (e: any) { s.toast(e.message, 'error'); }
    setBusy(false);
  };
  return (
    <>
      <div className="cal-link">
        <CalendarClock size={15} />
        {cal ? (
          <span className="grow small">Google Calendar · {cal.last_error ? <b style={{ color: 'var(--bad)' }}>{cal.last_error}</b> : <>synced {cal.last_sync ? relTime(cal.last_sync) : '—'} · {cal.events} upcoming event{cal.events === 1 ? '' : 's'}</>}</span>
        ) : <span className="grow small">Connect your Google Calendar so scheduled training shows here on its own.</span>}
        {cal && <button className="btn btn-sm" onClick={sync} disabled={busy}>{busy ? 'Syncing…' : 'Sync Now'}</button>}
        <button className="btn btn-sm" onClick={() => setOpen(true)}>{cal ? 'Settings' : 'Connect'}</button>
      </div>
      {open && <CalendarConnect trainerId={trainerId} connected={!!cal} onClose={() => setOpen(false)} />}
    </>
  );
}

function CalendarConnect({ trainerId, connected, onClose }: { trainerId: number; connected: boolean; onClose: () => void }) {
  const s = useStore();
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await http('POST', '/api/calendar', { ics_url: url, trainer_id: trainerId }); await s.refresh(); s.toast('Google Calendar connected'); onClose(); } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  const disconnect = async () => {
    if (!window.confirm('Disconnect your Google Calendar? Its upcoming events are removed from TrainerPulse.')) return;
    try { await http('DELETE', '/api/calendar', { trainer_id: trainerId }); await s.refresh(); s.toast('Calendar disconnected'); onClose(); } catch (x: any) { s.toast(x.message, 'error'); }
  };
  return (
    <Modal title="Connect Your Google Calendar" onClose={onClose}>
      <form className="modal-body" onSubmit={save}>
        <ol className="setup-steps">
          <li><b>Open Google Calendar on a computer</b><span>Click the gear → <i>Settings</i>. On the left, under <i>Settings for my calendars</i>, click your calendar (or the team training calendar).</span></li>
          <li><b>Copy the secret address</b><span>Scroll to <i>Integrate calendar</i> → copy <b>Secret address in iCal format</b> (it ends with <code>.ics</code>).</span></li>
          <li><b>Paste it here</b>
            <input className="input mt" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" value={url} onChange={(e) => setUrl(e.target.value)} required />
          </li>
        </ol>
        <p className="small muted">TrainerPulse reads timed events from yesterday to 30 days ahead every 15 minutes and shows them in your agenda and on the Training Schedule. It never changes your calendar. Private events show as “Busy”. Keep the address secret like a password; you can reset it in Google Calendar at any time.</p>
        {err && <div style={{ color: 'var(--bad)', fontWeight: 700 }}>{err}</div>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          {connected ? <button type="button" className="btn" onClick={disconnect}>Disconnect</button> : <span />}
          <span className="row"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !url.trim()}>{busy ? 'Connecting…' : connected ? 'Replace & Sync' : 'Connect & Sync'}</button></span>
        </div>
      </form>
    </Modal>
  );
}

function Stat({ n, label, tone = '' }: { n: number; label: string; tone?: string }) {
  return <div className={`ws-stat ${tone}`}><div className="ws-stat-n">{n}</div><div className="ws-stat-l">{label}</div></div>;
}

/* ---------------- Trainee Tracks: follow-ups, coaching and action plans per trainee ---------------- */

type Track = {
  t: Row; logs: Row[]; plans: Row[]; steps: Row[];
  lastLog?: Row; nextFu?: Row; plan?: Row; nextStep?: Row; done: number; total: number; of: string; attention: number;
};

function TraineeTracks({ trainerId }: { trainerId: number }) {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const [view, setView] = useState<'Needs Attention' | 'My Trainees' | 'All Trainees'>('Needs Attention');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);

  const mine = (t: Row) =>
    byId(db.cohorts, t.cohort_id)?.lead_trainer_id === trainerId ||
    db.coaching_logs.some((l) => l.trainee_id === t.id && l.trainer_id === trainerId) ||
    db.trainee_action_plans.some((p) => p.trainee_id === t.id && p.owner_trainer_id === trainerId);

  const tracks: Track[] = db.trainees
    .filter((t) => t.deployment_status === 'In Training' || db.coaching_logs.some((l) => l.trainee_id === t.id && l.status !== 'Resolved'))
    .map((t) => {
      const logs = db.coaching_logs.filter((l) => l.trainee_id === t.id).sort((a, b) => b.date.localeCompare(a.date));
      const plans = db.trainee_action_plans.filter((p) => p.trainee_id === t.id).sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
      const live = plans.filter((p) => ['Active', 'Escalated'].includes(p.status));
      const plan = live[0] || plans[0];
      const steps = db.action_plan_milestones.filter((m) => plans.some((p) => p.id === m.action_plan_id));
      const openFu = logs.filter((l) => l.status !== 'Resolved' && l.follow_up_date).sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date));
      const nextStep = steps.filter((m) => !m.is_completed && !m.days && live.some((p) => p.id === m.action_plan_id)).sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'))[0];
      const soon = addDays(today, 2);
      const attention =
        openFu.filter((l) => l.follow_up_date <= soon).length +
        steps.filter((m) => !m.is_completed && !m.days && m.due_date && m.due_date <= soon && live.some((p) => p.id === m.action_plan_id)).length +
        live.filter((p) => openDays(p, today).length).length +
        (['At Risk', 'Needs Coaching'].includes(t.overall_status) && !live.length ? 1 : 0);
      return { t, logs, plans, steps, lastLog: logs[0], nextFu: openFu[0], plan, nextStep, ...planDone(db, plan), attention };
    });

  const shown = tracks
    .filter((x) => (view === 'All Trainees' ? true : mine(x.t)))
    .filter((x) => view !== 'Needs Attention' || x.attention > 0)
    .filter((x) => !q || `${x.t.full_name} ${cohortName(db, x.t.cohort_id)}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.attention - a.attention || (a.nextFu?.follow_up_date || '9').localeCompare(b.nextFu?.follow_up_date || '9') || a.t.full_name.localeCompare(b.t.full_name));

  const fuDone = (l: Row) => s.update('coaching_logs', l.id, { status: 'Resolved' }, { toast: 'Follow-up done' });
  const fuLater = (l: Row) => s.update('coaching_logs', l.id, { follow_up_date: addDays(l.follow_up_date < today ? today : l.follow_up_date, 3), status: 'In Progress' }, { toast: 'Follow-up moved 3 days' });
  const stepDone = (m: Row) => s.update('action_plan_milestones', m.id, { is_completed: 1, completed_at: new Date().toISOString() }, { toast: 'Step followed through' });

  return (
    <section className="ws-panel tracks">
      <header>
        <span className="ws-ico"><ClipboardList size={18} /></span>
        <h2>Trainee Tracks</h2>
        <span className="small muted">Follow-ups · coaching · action plans</span>
        <span className="grow" />
        <button className="btn btn-sm" onClick={() => s.openForm('log', { trainer_id: trainerId })}><Plus size={13} /> Coaching</button>
        <button className="btn btn-sm" onClick={() => s.openForm('build', { owner_trainer_id: trainerId })}><Plus size={13} /> Plan</button>
        <label className="ws-search"><Search size={15} /><input placeholder="Find a trainee or batch" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <Seg options={['Needs Attention', 'My Trainees', 'All Trainees'] as const} value={view} onChange={setView} />
      </header>
      <div className="table-wrap">
        <table className="table tracks-table">
          <thead>
            <tr><th>Trainee</th><th>Last Coaching</th><th>Follow-Up</th><th>Action Plan</th><th>Next Step</th><th /></tr>
          </thead>
          <tbody>
            {!shown.length && <tr><td colSpan={6}><Empty>{view === 'Needs Attention' ? 'No trainee needs attention right now.' : 'No trainees here yet.'}</Empty></td></tr>}
            {shown.map((x) => {
              const isOpen = openId === x.t.id;
              const c = byId(db.cohorts, x.t.cohort_id);
              return [
                <tr key={x.t.id} className={`track-row ${isOpen ? 'open' : ''} ${x.attention ? 'attn' : ''}`} onClick={() => setOpenId(isOpen ? null : x.t.id)}>
                  <td>
                    <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                      {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <span className="tr-avatar">{initials(x.t.full_name)}</span>
                      <div>
                        <b className="link" onClick={(e) => { e.stopPropagation(); s.openTrainee(x.t.id); }}>{x.t.full_name}</b>
                        <div className="small muted">{c?.name}</div>
                        {stageLabel(c) && <span className="stage-chip">{stageLabel(c)}</span>}
                      </div>
                    </div>
                  </td>
                  <td>{x.lastLog ? <><b className="nowrap">{fmtDate(x.lastLog.date)}</b><div className="small muted">{x.lastLog.focus_metric}</div></> : <span className="faint">No coaching yet</span>}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {x.nextFu ? (
                      <div className="fu">
                        <Due d={x.nextFu.follow_up_date} today={today} />
                        <span className="fu-btns">
                          <button className="btn btn-sm good" title="Mark this follow-up done" onClick={() => fuDone(x.nextFu!)}><Check size={13} /> Done</button>
                          <button className="btn btn-sm" title="Move 3 days later" onClick={() => fuLater(x.nextFu!)}><Redo2 size={13} /> +3d</button>
                        </span>
                      </div>
                    ) : <span className="faint">None open</span>}
                  </td>
                  <td onClick={(e) => { e.stopPropagation(); x.plan && s.openPlan(x.plan.id); }} style={{ cursor: x.plan ? 'pointer' : undefined }}>
                    {x.plan ? (
                      <div style={{ minWidth: 140 }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><b className="clip">{x.plan.title}</b><Badge>{x.plan.status}</Badge></div>
                        <div className="progress"><i style={{ width: `${x.total ? (x.done / x.total) * 100 : 0}%` }} /></div>
                        <div className="small muted">{x.done} of {x.total} {x.of} done</div>
                      </div>
                    ) : <span className="faint">No plan</span>}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {x.nextStep ? (
                      <div className="fu">
                        <div><div className="clip" style={{ maxWidth: 150 }}>{x.nextStep.step_description}</div><Due d={x.nextStep.due_date} today={today} /></div>
                        <button className="btn btn-sm good" title="Mark this step followed through" onClick={() => stepDone(x.nextStep!)}><Check size={13} /></button>
                      </div>
                    ) : <span className="faint">—</span>}
                  </td>
                  <td onClick={(e) => e.stopPropagation()} className="nowrap tr-acts">
                    <button className="btn btn-sm" title="Log a coaching session" onClick={() => s.openForm('log', { trainee_id: x.t.id, trainer_id: trainerId })}><MessageSquarePlus size={15} /></button>
                    {!x.plan || !['Active', 'Escalated'].includes(x.plan.status)
                      ? <button className="btn btn-sm" title="Start an action plan" onClick={() => s.openForm('build', { trainee_id: x.t.id, owner_trainer_id: trainerId })}><Target size={15} /></button>
                      : null}
                  </td>
                </tr>,
                isOpen && (
                  <tr key={`d${x.t.id}`} className="track-detail">
                    <td colSpan={6}><Timeline x={x} /></td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Everything that happened with one trainee, newest first. */
function Timeline({ x }: { x: Track }) {
  const s = useStore();
  const { db } = s;
  const today = todayStr();
  const items = [
    ...x.logs.map((l) => ({ d: l.date, icon: <MessageSquarePlus size={14} />, cls: 'coach', title: `Coaching · ${l.focus_metric}`, body: [l.observation, l.action_plan && `Plan: ${l.action_plan}`].filter(Boolean).join(' — '), meta: `${trainerName(db, l.trainer_id)} · follow up ${fmtDate(l.follow_up_date)} · ${l.status}`, onClick: () => s.openForm('log', l) })),
    ...x.plans.map((p) => ({ d: p.start_date || '', icon: <Target size={14} />, cls: 'plan', title: `Action Plan · ${p.title}`, body: p.target_metric, meta: `${trainerName(db, p.owner_trainer_id)} · target ${fmtDate(p.target_date)} · ${p.status}`, onClick: () => s.openPlan(p.id) })),
    ...x.steps.map((m) => ({ d: (m.completed_at || '').slice(0, 10) || m.due_date || '', icon: m.is_completed ? <Check size={14} /> : <CalendarClock size={14} />, cls: m.is_completed ? 'done' : m.due_date && m.due_date < today ? 'late' : 'step', title: m.is_completed ? 'Step Followed Through' : 'Step Due', body: m.step_description, meta: `${m.assigned_to === 'trainee' ? 'Trainee step' : 'Trainer step'}${m.check_in_note ? ` · ${m.check_in_note}` : ''}`, onClick: () => s.openPlan(m.action_plan_id) })),
  ].sort((a, b) => b.d.localeCompare(a.d));
  return (
    <div className="timeline">
      {!items.length && <div className="faint"><UserRound size={14} /> No coaching or plans yet. Use Coach or Plan to start this trainee's track.</div>}
      {items.map((it, i) => (
        <div key={i} className={`tl-item ${it.cls}`} onClick={it.onClick}>
          <span className="tl-dot">{it.icon}</span>
          <div className="grow">
            <div className="row between"><b>{it.title}</b><span className="small muted nowrap">{it.d ? fmtDate(it.d, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</span></div>
            {it.body && <div className="tl-body">{it.body}</div>}
            <div className="small muted">{it.meta}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
