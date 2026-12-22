import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Circle, CircleCheck, Flame, ListTodo, Loader, OctagonAlert, Pencil, Plus, Users } from 'lucide-react';
import { useStore } from '../store';
import { Avatar, Badge, Empty, Seg } from '../components/ui';
import { TASK_STATUSES } from '../components/forms';
import { activeTrainers, byId, catOf, SCHEDULE_CATS, teamTasks, trainerName, type Row } from '../lib/metrics';
import { addDays, fmtDate, fmtDow, fmtTime, initials, parseDate, startOfWeek, todayStr } from '../lib/util';

/** Dept. Tasks: delegate and track the department's tasks. */
export default function Operations() {
  return <Tasks />;
}

const PRI: Record<string, number> = { Urgent: 0, High: 1, Normal: 2 };
const COL: Record<string, { icon: typeof Circle; cls: string; hint: string }> = {
  'To Do': { icon: Circle, cls: 'todo', hint: 'Nothing waiting. Add a task to get started.' },
  'In Progress': { icon: Loader, cls: 'doing', hint: 'Drag a task here when work starts.' },
  Blocked: { icon: OctagonAlert, cls: 'blocked', hint: 'Nothing is stuck.' },
  Done: { icon: CircleCheck, cls: 'done', hint: 'Finished tasks land here.' },
};
const dayDiff = (a: string, b: string) => Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / 864e5);

function Tasks() {
  const s = useStore();
  const { db } = s;
  const [view, setView] = useState<'Board' | 'Table'>('Board');
  const [who, setWho] = useState(0);
  const [over, setOver] = useState('');
  const today = todayStr();
  const weekEnd = addDays(startOfWeek(today), 6);
  const trainers = activeTrainers(db);
  const all = teamTasks(db);
  const tasks = all.filter((t) => !who || t.assigned_to_id === who).sort((a, b) => PRI[a.priority] - PRI[b.priority] || (a.due_date || '9').localeCompare(b.due_date || '9'));
  const open = tasks.filter((t) => t.status !== 'Done');
  const overdue = open.filter((t) => t.due_date && t.due_date < today).length;
  const dueToday = open.filter((t) => t.due_date === today).length;
  const urgent = open.filter((t) => t.priority === 'Urgent').length;
  const doneN = tasks.filter((t) => t.status === 'Done').length;
  const move = (id: number, status: string) => {
    const t = byId(db.tasks, id);
    if (t && t.status !== status) s.update('tasks', id, { status }, { toast: `Moved to ${status}` });
  };
  const add = (status = 'To Do') => s.openForm('task', { status, ...(who ? { assigned_to_id: who } : {}) });
  const due = (t: Row) => {
    if (!t.due_date) return <span className="due">No due date</span>;
    if (t.status === 'Done') return <span className="due">{fmtDate(t.due_date)}</span>;
    const d = dayDiff(t.due_date, today);
    return d < 0 ? <span className="due bad">Overdue {-d}d</span> : d === 0 ? <span className="due warn">Due today</span> : d === 1 ? <span className="due info">Tomorrow</span> : <span className="due">{fmtDate(t.due_date)}</span>;
  };

  return (
    <>
      <div className="ws-hero">
        <div className="ws-hero-top">
          <span className="ws-avatar home-mark"><ListTodo size={30} /></span>
          <div className="grow">
            <div className="ws-eyebrow">Team · {fmtDate(today, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            <h1>Department Tasks</h1>
            <div className="ws-role">{open.length} open{who ? ` for ${trainerName(db, who)}` : ' across the team'} · {open.filter((t) => t.due_date && t.due_date <= weekEnd).length} due this week</div>
          </div>
          <div className="ws-actions">
            <button className="btn ws-gold" onClick={() => add()}><Plus size={16} /> New Task</button>
          </div>
        </div>
        <div className="ws-stats">
          <div className="ws-stat"><div className="ws-stat-n">{open.length}</div><div className="ws-stat-l">Open</div></div>
          <div className={`ws-stat ${dueToday ? 'warn' : ''}`}><div className="ws-stat-n">{dueToday}</div><div className="ws-stat-l">Due Today</div></div>
          <div className={`ws-stat ${overdue ? 'bad' : 'good'}`}><div className="ws-stat-n">{overdue}</div><div className="ws-stat-l">Overdue</div></div>
          <div className={`ws-stat ${urgent ? 'bad' : ''}`}><div className="ws-stat-n">{urgent}</div><div className="ws-stat-l">Urgent</div></div>
          <div className="ws-stat">
            <div className="ws-stat-n">{doneN}<small>/{tasks.length}</small></div>
            <div className="ws-stat-l">Done</div>
            <div className="ws-meter"><i style={{ width: `${tasks.length ? (doneN / tasks.length) * 100 : 0}%` }} /></div>
          </div>
        </div>
      </div>

      <div className="team-load mb">
        <button className={`load-card ${!who ? 'on' : ''}`} onClick={() => setWho(0)}>
          <span className="tr-avatar"><Users size={18} /></span>
          <span className="grow"><b>Everyone</b><span className="small faint">{all.filter((t) => t.status !== 'Done').length} open</span></span>
        </button>
        {trainers.map((t) => {
          const mine = all.filter((x) => x.assigned_to_id === t.id);
          const o = mine.filter((x) => x.status !== 'Done');
          const late = o.filter((x) => x.due_date && x.due_date < today).length;
          return (
            <button key={t.id} className={`load-card ${who === t.id ? 'on' : ''}`} style={{ ['--me' as any]: t.color_code || '#e8b54a' }} onClick={() => setWho(who === t.id ? 0 : t.id)}>
              <span className="tr-avatar">{initials(t.name)}</span>
              <span className="grow" style={{ minWidth: 0 }}>
                <b>{t.name}</b>
                <span className="small faint">{o.length} open{late ? <> · <span style={{ color: 'var(--bad)', fontWeight: 800 }}>{late} overdue</span></> : ''}</span>
                <span className="load-bar">{TASK_STATUSES.map((st) => { const n = mine.filter((x) => x.status === st).length; return n ? <i key={st} className={COL[st].cls} style={{ flex: n }} title={`${n} ${st}`} /> : null; })}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="row wrap mb">
        <Seg options={['Board', 'Table'] as const} value={view} onChange={setView} />
        <span className="grow" />
        <span className="small faint">Drag a card between columns to change its status</span>
      </div>

      {view === 'Board' ? (
        <div className="kanban">
          {TASK_STATUSES.map((st) => {
            const list = tasks.filter((t) => t.status === st);
            const C = COL[st];
            return (
              <div key={st} className={`kan-col ${C.cls} ${over === st ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(st); }} onDragLeave={() => setOver('')} onDrop={(e) => { setOver(''); move(Number(e.dataTransfer.getData('text/task')), st); }}>
                <div className="kan-head"><C.icon size={17} /><b className="grow">{st}</b><span className="ws-count">{list.length}</span><button className="icon-btn" title={`Add to ${st}`} onClick={() => add(st)}><Plus size={15} /></button></div>
                {!list.length && <div className="kan-empty"><C.icon size={26} /><span>{C.hint}</span>{st === 'To Do' && <button className="btn btn-sm" onClick={() => add()}><Plus size={13} /> Add Task</button>}</div>}
                {list.map((t) => {
                  const tr = byId(db.trainers, t.assigned_to_id);
                  return (
                    <div key={t.id} className={`kan-card p-${String(t.priority || 'Normal').toLowerCase()}`} draggable onDragStart={(e) => e.dataTransfer.setData('text/task', String(t.id))} onClick={() => s.openForm('task', t)}>
                      <div className="row between">{t.priority !== 'Normal' ? <span className={`prio ${t.priority === 'Urgent' ? 'bad' : 'warn'}`}>{t.priority === 'Urgent' && <Flame size={12} />}{t.priority}</span> : <span />}{due(t)}</div>
                      <div className="kan-title">{t.title}</div>
                      {t.description && <div className="small muted clamp">{t.description}</div>}
                      <div className="kan-foot">
                        <span className="row small"><span className="mini-av" style={{ background: tr?.color_code || '#1d3f86' }}>{initials(tr?.name || '?')}</span><b>{tr?.name || 'Unassigned'}</b></span>
                        <span className="small faint">from {trainerName(db, t.assigned_by_id)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card flush">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Task</th><th>Assigned To</th><th>Assigned By</th><th>Priority</th><th>Due</th><th>Status</th><th /></tr></thead>
              <tbody>
                {!tasks.length && <tr><td colSpan={7}><Empty>No tasks yet.</Empty></td></tr>}
                {tasks.map((t) => (
                  <tr key={t.id}>
                    <td><b>{t.title}</b>{t.description && <div className="small muted clamp">{t.description}</div>}</td>
                    <td>{trainerName(db, t.assigned_to_id)}</td>
                    <td>{trainerName(db, t.assigned_by_id)}</td>
                    <td><Badge t={t.priority === 'Normal' ? '' : undefined}>{t.priority}</Badge></td>
                    <td>{due(t)}</td>
                    <td><select className="input sm" value={t.status} onChange={(e) => move(t.id, e.target.value)} aria-label="Status">{TASK_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></td>
                    <td><button className="icon-btn" onClick={() => s.openForm('task', t)} title="Edit task"><Pencil size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Trainer schedule calendar (Day / Week / Month) with click-to-add and drag-and-drop
// ---------------------------------------------------------------------------
const H0 = 7, H1 = 19, SLOT = 24; // 30-minute slots, 24px tall
const mins = (dt: string) => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Roadmap sessions with times, as blocks on their facilitators' calendars (weekdays only). */
function roadmapBlocks(db: Row): Row[] {
  const out: Row[] = [];
  for (const r of db.roadmap_entries || []) {
    if (r.status === 'Cancelled' || !r.start_time || !r.end_time) continue;
    const who = [r.facilitator_id, r.co_facilitator_id].filter(Boolean);
    const end = r.end_date || r.start_date;
    for (let d = r.start_date, n = 0; d <= end && n < 120; d = addDays(d, 1), n++) {
      const wd = parseDate(d).getDay();
      if (wd === 0 || wd === 6) continue;
      for (const tid of who) out.push({ id: `rm${r.id}|${d}|${tid}`, _rm: r, trainer_id: tid, title: r.headline, category: 'Training / Facilitation', start_datetime: `${d}T${r.start_time}`, end_datetime: `${d}T${r.end_time}`, notes: `From the Training Roadmap · ${r.kind}${r.status && r.status !== 'Scheduled' ? ` · ${r.status}` : ''}` });
    }
  }
  return out;
}

export function Schedule({ onRoadmap }: { onRoadmap?: (r: Row) => void } = {}) {
  const s = useStore();
  const { db } = s;
  const trainers = activeTrainers(db);
  const [view, setView] = useState<'Day' | 'Week' | 'Month'>('Week');
  const [anchor, setAnchor] = useState(todayStr());
  const [hidden, setHidden] = useState<number[]>([]);
  const [over, setOver] = useState('');
  const [weekends, setWeekends] = useState(false);
  const today = todayStr();
  const shown = trainers.filter((t) => !hidden.includes(t.id));
  const events = useMemo(() => [...db.schedule_events, ...roadmapBlocks(db)].filter((e) => shown.some((t) => t.id === e.trainer_id)), [db.schedule_events, db.roadmap_entries, hidden, trainers.length]);
  const openEv = (e: Row) => (e._rm ? onRoadmap?.(e._rm) : s.openForm('event', e));

  const step = (dir: number) => {
    if (view === 'Month') {
      const d = parseDate(anchor);
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
      setAnchor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
    } else setAnchor(addDays(anchor, dir * (view === 'Week' ? 7 : 1)));
  };
  const moveEvent = (id: number, date: string, startMin?: number, trainerId?: number) => {
    const e = byId(db.schedule_events, id);
    if (!e) return;
    const dur = mins(e.end_datetime) - mins(e.start_datetime);
    const st = Math.min(startMin ?? mins(e.start_datetime), 24 * 60 - dur);
    const patch: Row = { start_datetime: `${date}T${hhmm(st)}`, end_datetime: `${date}T${hhmm(st + dur)}` };
    if (trainerId) patch.trainer_id = trainerId;
    if (patch.start_datetime === e.start_datetime && (!trainerId || trainerId === e.trainer_id)) return;
    s.update('schedule_events', id, patch, { toast: `Moved to ${fmtDow(date)} · ${fmtTime(patch.start_datetime)}` });
  };
  const addAt = (date: string, startMin: number, trainerId?: number) =>
    s.openForm('event', { start_datetime: `${date}T${hhmm(startMin)}`, end_datetime: `${date}T${hhmm(startMin + 60)}`, trainer_id: trainerId || (shown.some((t) => t.id === s.me) ? s.me : shown[0]?.id) });

  const weekStart = startOfWeek(anchor);
  const columns = view === 'Day' ? shown.map((t) => ({ key: `${anchor}|${t.id}`, date: anchor, trainerId: t.id as number | undefined, label: t.name })) : [...Array(7)].map((_, i) => ({ key: addDays(weekStart, i), date: addDays(weekStart, i), trainerId: undefined as number | undefined, label: fmtDow(addDays(weekStart, i)) })).filter((c, i) => i < 5 || weekends || events.some((e) => e.start_datetime.slice(0, 10) === c.date));
  const title = view === 'Month' ? fmtDate(anchor, { month: 'long', year: 'numeric' }) : view === 'Week' ? `${fmtDate(weekStart)} – ${fmtDate(addDays(weekStart, 6), { month: 'short', day: 'numeric', year: 'numeric' })}` : fmtDate(anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  return (
    <>
      <div className="row wrap mb">
        <Seg options={['Day', 'Week', 'Month'] as const} value={view} onChange={setView} />
        <button className="btn btn-sm" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={14} /></button>
        <button className="btn btn-sm" onClick={() => setAnchor(today)}>Today</button>
        <button className="btn btn-sm" onClick={() => step(1)} aria-label="Next"><ChevronRight size={14} /></button>
        <b>{title}</b>
        <span className="grow" />
        {view === 'Week' && <label className="check small"><input type="checkbox" checked={weekends} onChange={(e) => setWeekends(e.target.checked)} /> Weekends</label>}
        {trainers.map((t) => (
          <label key={t.id} className="check small">
            <input type="checkbox" checked={!hidden.includes(t.id)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== t.id) : [...hidden, t.id])} />
            <span className="dot" style={{ background: t.color_code }} /> {t.name}
          </label>
        ))}
      </div>
      <div className="legend" style={{ paddingLeft: 0 }}>
        {SCHEDULE_CATS.map((c) => <span key={c.name}><i style={{ background: c.color }} />{c.name}</span>)}
        <span className="faint">Click a slot to add · drag a block to reschedule · click a block to edit</span>
      </div>

      {view === 'Month' ? (
        <MonthGrid anchor={anchor} events={events} onOpen={openEv} over={over} setOver={setOver} onMove={moveEvent} onAdd={(d) => addAt(d, 9 * 60)} />
      ) : !columns.length ? (
        <div className="card"><Empty>Select at least one trainer to show the schedule.</Empty></div>
      ) : (
        <div className="cal" style={{ maxHeight: 'calc(100vh - 290px)', minHeight: 420 }}>
          <div className="cal-grid" style={{ gridTemplateColumns: `52px repeat(${columns.length}, minmax(${view === 'Week' ? Math.max(130, shown.length * 62) : 150}px, 1fr))` }}>
            <div className="cal-head" />
            {columns.map((c) => <div key={c.key} className={`cal-head ${c.date === today ? 'today' : ''}`} style={{ borderLeft: '1px solid var(--border)' }}>{c.label}</div>)}
            <div style={{ paddingTop: 0 }}>
              {[...Array(H1 - H0)].map((_, i) => <div key={i} className="cal-time">{i ? fmtTime(`0000-00-00T${hhmm((H0 + i) * 60)}`).replace(':00', '') : ''}</div>)}
            </div>
            {columns.map((c) => {
              const list = events.filter((e) => e.start_datetime.slice(0, 10) === c.date && (!c.trainerId || e.trainer_id === c.trainerId)).sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
              // lay out overlapping blocks side by side, per cluster of overlapping events
              const placed: { e: Row; lane: number; lanes: number }[] = [];
              let cluster: { e: Row; lane: number; lanes: number }[] = [], laneEnds: number[] = [], clusterEnd = -1;
              const flush = () => { cluster.forEach((x) => (x.lanes = laneEnds.length)); placed.push(...cluster); cluster = []; laneEnds = []; };
              for (const e of list) {
                if (mins(e.start_datetime) >= clusterEnd) flush();
                let lane = laneEnds.findIndex((end) => end <= mins(e.start_datetime));
                if (lane < 0) lane = laneEnds.length;
                laneEnds[lane] = mins(e.end_datetime);
                clusterEnd = Math.max(clusterEnd, mins(e.end_datetime));
                cluster.push({ e, lane, lanes: 1 });
              }
              flush();
              return (
                <div key={c.key} className="cal-day">
                  {[...Array((H1 - H0) * 2)].map((_, i) => {
                    const m = H0 * 60 + i * 30;
                    const k = `${c.key}|${m}`;
                    return (
                      <div
                        key={i}
                        className={`cal-slot ${over === k ? 'over' : ''}`}
                        style={{ height: SLOT, borderBottomStyle: i % 2 ? 'solid' : 'dotted' }}
                        onClick={() => addAt(c.date, m, c.trainerId)}
                        onDragOver={(ev) => { ev.preventDefault(); setOver(k); }}
                        onDragLeave={() => setOver('')}
                        onDrop={(ev) => { setOver(''); moveEvent(Number(ev.dataTransfer.getData('text/event')), c.date, m, c.trainerId); }}
                      />
                    );
                  })}
                  {placed.map(({ e, lane, lanes }) => {
                    const top = ((Math.max(mins(e.start_datetime), H0 * 60) - H0 * 60) / 30) * SLOT;
                    const height = Math.max(20, ((Math.min(mins(e.end_datetime), H1 * 60) - Math.max(mins(e.start_datetime), H0 * 60)) / 30) * SLOT - 2);
                    const tr = byId(db.trainers, e.trainer_id);
                    return (
                      <div
                        key={e.id}
                        className={`cal-ev ${catOf(e.category).cls} ${e._rm ? 'from-rm' : ''}`}
                        style={{ top, height, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
                        draggable={!e._rm}
                        onDragStart={(ev) => ev.dataTransfer.setData('text/event', String(e.id))}
                        onClick={(ev) => { ev.stopPropagation(); openEv(e); }}
                        title={`${e.title}\n${tr?.name} · ${e.category}\n${fmtTime(e.start_datetime)} – ${fmtTime(e.end_datetime)}${e.notes ? `\n${e.notes}` : ''}`}
                      >
                        {height > 34 ? (
                          <>
                            <b style={{ color: 'var(--text-2)', fontSize: 10.5 }}><span className="dot" style={{ background: tr?.color_code, marginRight: 4, width: 7, height: 7 }} />{tr?.name}</b>
                            <span style={{ overflowWrap: 'break-word' }}>{e.title}</span>
                          </>
                        ) : (
                          <b><span className="dot" style={{ background: tr?.color_code, marginRight: 4, width: 7, height: 7 }} />{lanes > 2 ? tr?.name : e.title}</b>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

function MonthGrid({ anchor, events, onOpen, over, setOver, onMove, onAdd }: { anchor: string; events: Row[]; onOpen: (e: Row) => void; over: string; setOver: (k: string) => void; onMove: (id: number, date: string) => void; onAdd: (date: string) => void }) {
  const s = useStore();
  const today = todayStr();
  const first = `${anchor.slice(0, 7)}-01`;
  const start = startOfWeek(first);
  const month = anchor.slice(0, 7);
  const weeks = Math.ceil((((parseDate(first).getDay() + 6) % 7) + new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()) / 7);
  return (
    <div className="cal">
      <div className="cal-month">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-head">{d}</div>)}
        {[...Array(weeks * 7)].map((_, i) => {
          const d = addDays(start, i);
          const list = events.filter((e) => e.start_datetime.slice(0, 10) === d && e.title !== 'Morning Huddle').sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
          const huddle = events.some((e) => e.start_datetime.slice(0, 10) === d && e.title === 'Morning Huddle');
          return (
            <div
              key={d}
              className={`cal-mcell ${d.slice(0, 7) !== month ? 'out' : ''} ${d === today ? 'today' : ''} ${over === d ? 'over' : ''}`}
              onClick={() => onAdd(d)}
              onDragOver={(ev) => { ev.preventDefault(); setOver(d); }}
              onDragLeave={() => setOver('')}
              onDrop={(ev) => { setOver(''); onMove(Number(ev.dataTransfer.getData('text/event')), d); }}
            >
              <span className="dnum">{Number(d.slice(8))}</span>
              {huddle && <span className="small faint"> · huddle</span>}
              {list.slice(0, 4).map((e) => (
                <div key={e.id} className={`cal-chip ${catOf(e.category).cls} ${e._rm ? 'from-rm' : ''}`} draggable={!e._rm} onDragStart={(ev) => ev.dataTransfer.setData('text/event', String(e.id))} onClick={(ev) => { ev.stopPropagation(); onOpen(e); }} title={`${e.title} · ${trainerName(s.db, e.trainer_id)} · ${fmtTime(e.start_datetime)}`}>
                  {fmtTime(e.start_datetime).replace(':00', '').replace(' ', '').toLowerCase()} {trainerName(s.db, e.trainer_id)}: {e.title}
                </div>
              ))}
              {list.length > 4 && <div className="small faint" style={{ padding: '1px 5px' }}>+{list.length - 4} more</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
