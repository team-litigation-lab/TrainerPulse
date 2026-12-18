import { useState } from 'react';
import { AlarmClock, CalendarDays, CheckSquare, Flame, ListTodo, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { Avatar, Badge, Card, Empty } from '../components/ui';
import { byId, catOf, eventsOn, matt, traineeName, trainerName } from '../lib/metrics';
import { addDays, fmtDate, fmtDow, fmtTime, todayStr } from '../lib/util';

export default function Workspace({ trainerId }: { trainerId: number }) {
  const s = useStore();
  const { db } = s;
  const t = byId(db.trainers, trainerId);
  const [date, setDate] = useState(todayStr());
  const [goal, setGoal] = useState('');
  const today = todayStr();
  if (!t) return <div className="card"><Empty action={<button className="btn" onClick={() => s.navigate('/home')}>Back to Home</button>}>This workspace does not exist.</Empty></div>;
  const lead = matt(db);

  const urgent = db.tasks.filter((x) => x.assigned_to_id === t.id && x.assigned_by_id === lead?.id && x.priority === 'Urgent' && x.status !== 'Done');
  const pending = db.tasks.filter((x) => x.assigned_to_id === t.id && x.status !== 'Done' && !urgent.includes(x)).sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
  const checkins = db.action_plan_milestones
    .filter((m) => !m.is_completed && (m.assigned_to === String(t.id) || byId(db.trainee_action_plans, m.action_plan_id)?.owner_trainer_id === t.id))
    .map((m) => ({ m, plan: byId(db.trainee_action_plans, m.action_plan_id)! }))
    .filter((x) => x.plan && ['Active', 'Escalated'].includes(x.plan.status) && x.m.due_date <= addDays(today, 7))
    .sort((a, b) => a.m.due_date.localeCompare(b.m.due_date));
  const goals = db.personal_goals.filter((g) => g.trainer_id === t.id && g.date === date);
  const reminders = db.personal_reminders.filter((r) => r.trainer_id === t.id).sort((a, b) => a.is_done - b.is_done || (a.remind_at || '9').localeCompare(b.remind_at || '9'));
  const schedule = eventsOn(db, today, t.id);

  const addGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return s.toast('Type a goal first', 'error');
    await s.create('personal_goals', { trainer_id: t.id, date, goal_text: goal.trim() }, { silent: true });
    setGoal('');
  };
  const resetDay = async () => {
    if (!goals.length) return s.toast('No goals to reset for this day', 'error');
    if (!window.confirm(`Reset for a new day? This clears all ${goals.length} goal(s) for ${fmtDate(date)}.`)) return;
    await Promise.all(goals.map((g) => fetch(`/api/personal_goals/${g.id}`, { method: 'DELETE' })));
    await s.refresh();
    s.toast('Goals reset for a new day');
  };

  return (
    <>
      <div className="page-head">
        <div className="row">
          <span className="avatar" style={{ background: t.color_code, width: 40, height: 40, fontSize: 16 }}>{t.name[0]}</span>
          <div>
            <h1>{t.name}'s Workspace</h1>
            <p>{t.role} · {t.email}{!t.is_active && ' · inactive'}</p>
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => s.openForm('trainer', t)}><Pencil size={14} /> Edit Trainer</button>
          <button className="btn btn-primary" onClick={() => s.openForm('task', { assigned_to_id: t.id })}><Plus size={14} /> Assign Task</button>
        </div>
      </div>

      <div className="card mb">
        <div className="card-body row wrap">
          <CalendarDays size={15} className="faint" /> <b>Today:</b>
          {!schedule.length && <span className="faint">Nothing scheduled.</span>}
          {schedule.map((e) => <span key={e.id} className={`cal-chip ${catOf(e.category).cls}`} style={{ margin: 0, cursor: 'pointer' }} onClick={() => s.openForm('event', e)}>{fmtTime(e.start_datetime)} {e.title}</span>)}
        </div>
      </div>

      <div className="grid g2">
        <Card className="urgent" title={`Urgent Tasks Assigned by ${lead?.name}`} icon={<Flame size={15} />} actions={<span className="badge bad">{urgent.length}</span>}>
          {!urgent.length && <Empty>No urgent tasks from {lead?.name}. 🎉</Empty>}
          {urgent.map((x) => (
            <div key={x.id} className="list-item">
              <input type="checkbox" title="Mark done" style={{ marginTop: 3, width: 16, height: 16 }} onChange={() => s.update('tasks', x.id, { status: 'Done' }, { toast: 'Urgent task completed' })} />
              <div className="grow" style={{ cursor: 'pointer' }} onClick={() => s.openForm('task', x)}>
                <b>{x.title}</b>
                {x.description && <div className="small muted">{x.description}</div>}
                <div className="small muted">Due {fmtDow(x.due_date)} {x.due_date < today && <Badge t="bad">Overdue</Badge>}</div>
              </div>
              <Badge>{x.status}</Badge>
            </div>
          ))}
        </Card>

        <Card
          title="Day-to-Day Goals"
          icon={<CheckSquare size={15} />}
          actions={
            <>
              <input type="date" className="input sm" value={date} onChange={(e) => setDate(e.target.value || today)} aria-label="Goals date" />
              <button className="btn btn-sm" onClick={resetDay} title="Clear this day's checklist"><RotateCcw size={12} /> Reset for New Day</button>
            </>
          }
        >
          {!goals.length && <Empty>No goals for {date === today ? 'today' : fmtDate(date)} yet.</Empty>}
          {goals.map((g) => (
            <div key={g.id} className="list-item" style={{ alignItems: 'center' }}>
              <label className="check grow">
                <input type="checkbox" checked={!!g.is_completed} onChange={() => s.update('personal_goals', g.id, { is_completed: g.is_completed ? 0 : 1 }, { silent: true })} />
                <span className={g.is_completed ? 'strike' : ''}>{g.goal_text}</span>
              </label>
              <button className="icon-btn" title="Delete goal" onClick={() => s.remove('personal_goals', g.id, { toast: 'Goal removed' })}><Trash2 size={13} /></button>
            </div>
          ))}
          <form className="row" style={{ marginTop: 10 }} onSubmit={addGoal}>
            <input className="input" placeholder="Add a focus item…" value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="New goal" />
            <button className="btn" type="submit"><Plus size={14} /> Add</button>
          </form>
          {goals.length > 0 && <div className="small muted" style={{ marginTop: 8 }}>{goals.filter((g) => g.is_completed).length} of {goals.length} done</div>}
        </Card>

        <Card title="My Pending Department Tasks & Action Plan Check-ins" icon={<ListTodo size={15} />}>
          {!pending.length && !checkins.length && <Empty>Nothing pending — all caught up.</Empty>}
          {pending.map((x) => (
            <div key={`t${x.id}`} className="list-item" style={{ cursor: 'pointer' }} onClick={() => s.openForm('task', x)}>
              <Badge outline>Task</Badge>
              <div className="grow"><b>{x.title}</b><div className="small muted">Due {fmtDate(x.due_date)} · from {trainerName(db, x.assigned_by_id)} {x.due_date < today && <Badge t="bad">Overdue</Badge>}</div></div>
              <Badge t={x.priority === 'Normal' ? '' : undefined}>{x.priority}</Badge><Badge>{x.status}</Badge>
            </div>
          ))}
          {checkins.map(({ m, plan }) => (
            <div key={`m${m.id}`} className="list-item" style={{ cursor: 'pointer' }} onClick={() => s.openPlan(plan.id)}>
              <Badge t="purple">Plan</Badge>
              <div className="grow"><b>{m.step_description}</b><div className="small muted">{traineeName(db, plan.trainee_id)} · {plan.title} · due {fmtDate(m.due_date)} {m.due_date < today && <Badge t="bad">Overdue</Badge>}</div></div>
              <Badge outline>{m.assigned_to === 'trainee' ? 'Trainee step' : 'My step'}</Badge>
            </div>
          ))}
        </Card>

        <Card title="Reminders & Scratchpad" icon={<AlarmClock size={15} />} actions={<button className="btn btn-sm" onClick={() => s.openForm('reminder', { trainer_id: t.id })}><Plus size={12} /> Add</button>}>
          {!reminders.length && <Empty>No notes or reminders yet.</Empty>}
          {reminders.map((r) => (
            <div key={r.id} className="list-item" style={{ alignItems: 'center' }}>
              <label className="check grow">
                <input type="checkbox" checked={!!r.is_done} onChange={() => s.update('personal_reminders', r.id, { is_done: r.is_done ? 0 : 1 }, { silent: true })} />
                <span className={r.is_done ? 'strike' : ''}>{r.content}</span>
              </label>
              {r.remind_at && <Badge t={!r.is_done && r.remind_at < today ? 'bad' : r.remind_at === today ? 'warn' : ''}>{fmtDate(r.remind_at)}</Badge>}
              <button className="icon-btn" title="Edit" onClick={() => s.openForm('reminder', r)}><Pencil size={13} /></button>
            </div>
          ))}
        </Card>
      </div>
      <div className="row small faint mt"><Avatar name={t.name} color={t.color_code} /> Workspace generated from the standard trainer template — all four widgets stay in sync with Dept. Tasks, the Trainer Schedule and Action Plans.</div>
    </>
  );
}
