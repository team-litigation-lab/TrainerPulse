import { AlertTriangle, CalendarClock, Check, ExternalLink, Megaphone, Pencil, Pin, Plus, Sparkles, Sunrise, Target, Zap } from 'lucide-react';
import { useStore } from '../store';
import { NeedsStatusPanel } from './AttendanceDiscord';
import { Avatar, Badge, Card, Empty, Kpi } from '../components/ui';
import { activeTrainers, assigneeLabel, byId, catOf, cohortName, consecutiveAbsences, currentStatus, eventsOn, matt, missingStamps, spotlight, traineeName, trainerName, type Row } from '../lib/metrics';
import { addDays, fmtDate, fmtDow, fmtTime, relTime, todayStr, tomorrowStr } from '../lib/util';

export default function Home() {
  const s = useStore();
  const { db, filters } = s;
  const today = todayStr();
  const tomorrow = tomorrowStr();
  const lead = matt(db);

  const notes = (col: string) =>
    db.daily_pulse_updates
      .filter((u) => u.column_type === col)
      .filter((u) => (col === 'whats_tomorrow' ? u.target_date >= tomorrow || (u.target_date === today && !u.is_resolved) : col === 'whats_new' ? u.target_date >= addDays(today, -2) && u.target_date <= today : u.target_date === today || (u.target_date < today && !u.is_resolved && u.target_date >= addDays(today, -3))))
      .sort((a, b) => b.is_pinned - a.is_pinned || a.is_resolved - b.is_resolved || b.id - a.id);

  // ---- auto-pulled items ----
  const urgentTasks = db.tasks.filter((t) => t.priority === 'Urgent' && t.assigned_by_id === lead?.id && t.status !== 'Done');
  const syncAlerts = db.portal_sync_logs.filter((l) => l.status !== 'success' && Date.now() - new Date(l.synced_at).getTime() < 86400000).slice(-2);
  const freshUpdates = db.resources.filter((r) => r.category === 'Management Update' && Date.now() - new Date(r.updated_at.replace(' ', 'T') + (r.updated_at.includes('Z') ? '' : 'Z')).getTime() < 3 * 86400000);
  const tomorrowEvents = Object.values(
    eventsOn(db, tomorrow).reduce((acc: Record<string, { e: Row; who: string[] }>, e) => {
      const k = `${e.title}|${e.start_datetime}`;
      (acc[k] ||= { e, who: [] }).who.push(trainerName(db, e.trainer_id));
      return acc;
    }, {}),
  );
  const tasksTomorrow = db.tasks.filter((t) => t.due_date === tomorrow && t.status !== 'Done');
  const followUps = db.coaching_logs.filter((l) => l.follow_up_date === tomorrow && l.status !== 'Resolved');
  const milestonesTomorrow = db.action_plan_milestones.filter((m) => m.due_date === tomorrow && !m.is_completed && ['Active', 'Escalated'].includes(byId(db.trainee_action_plans, m.action_plan_id)?.status));

  // ---- attendance snapshot ----
  const roster = db.trainees.filter((t) => t.deployment_status === 'In Training' && (filters.cohortId === 'all' || t.cohort_id === filters.cohortId));
  const todays = db.attendance_records.filter((a) => a.date === today && roster.some((t) => t.id === a.trainee_id));
  const count = (st: string) => todays.filter((a) => a.status === st).length;
  const streaks = roster.map((t) => ({ t, n: consecutiveAbsences(db, t.id) })).filter((x) => x.n >= 2);
  const spot = spotlight(db, filters.cohortId);
  const pinnedUpdates = db.resources.filter((r) => r.category === 'Management Update' && r.is_pinned);

  const Note = ({ u }: { u: Row }) => (
    <div className={`pulse-note ${u.is_pinned ? 'pinned' : ''} ${u.is_resolved ? 'resolved' : ''}`}>
      <div className="txt">{u.content}</div>
      <div className="row between" style={{ marginTop: 6 }}>
        <span className="row small muted"><Avatar name={trainerName(db, u.author_trainer_id)} color={byId(db.trainers, u.author_trainer_id)?.color_code} /> {trainerName(db, u.author_trainer_id)} · {fmtDate(u.target_date)}</span>
        <span className="row" style={{ gap: 0 }}>
          <button className="icon-btn" title={u.is_pinned ? 'Unpin' : 'Pin'} onClick={() => s.update('daily_pulse_updates', u.id, { is_pinned: u.is_pinned ? 0 : 1 }, { silent: true })}><Pin size={13} fill={u.is_pinned ? 'currentColor' : 'none'} /></button>
          <button className="icon-btn" title={u.is_resolved ? 'Reopen' : 'Mark resolved'} onClick={() => s.update('daily_pulse_updates', u.id, { is_resolved: u.is_resolved ? 0 : 1 }, { silent: true })}><Check size={13} /></button>
          <button className="icon-btn" title="Edit" onClick={() => s.openForm('pulse', u)}><Pencil size={13} /></button>
        </span>
      </div>
    </div>
  );
  const Auto = ({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick?: () => void }) => (
    <div className="auto-item" style={onClick ? { cursor: 'pointer' } : undefined} onClick={onClick}><span className="faint" style={{ flex: 'none' }}>{icon}</span><span>{children}</span></div>
  );
  const Column = ({ col, cls, title, icon, sub, date, children }: { col: string; cls: string; title: string; icon: React.ReactNode; sub: string; date: string; children?: React.ReactNode }) => {
    const list = notes(col);
    return (
      <section className={`card pulse-col ${cls}`}>
        <div className="card-head">
          <div>
            <h2>{icon}{title}</h2>
            <div className="small muted">{sub}</div>
          </div>
          <button className="btn btn-sm" onClick={() => s.openForm('pulse', { column_type: col, target_date: date })}><Plus size={13} /> Add Update</button>
        </div>
        <div className="card-body col">
          {list.map((u) => <Note key={u.id} u={u} />)}
          {!list.length && !children && <Empty>No updates yet — post the first note for the huddle.</Empty>}
          {children}
        </div>
      </section>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Daily Calibration Hub</h1>
          <p>Morning huddle pulse — what's new, what's up today, and what's coming tomorrow.</p>
        </div>
      </div>

      {missingStamps(db).length > 0 && <NeedsStatusPanel limit={5} />}

      <div className="grid g3 mb">
        <Column col="whats_new" cls="new" title="What's New" icon={<Sparkles size={15} />} sub="Fresh updates & announcements" date={today}>
          {(syncAlerts.length > 0 || freshUpdates.length > 0) && (
            <div>
              <div className="small faint strong" style={{ margin: '4px 0' }}>AUTO-PULLED</div>
              {syncAlerts.map((l) => <Auto key={l.id} icon={<AlertTriangle size={13} />} onClick={() => s.navigate('/portal')}><b>Portal sync {l.status}:</b> {l.message} <span className="faint">· {relTime(l.synced_at)}</span></Auto>)}
              {freshUpdates.map((r) => <Auto key={r.id} icon={<Megaphone size={13} />} onClick={() => s.navigate('/links')}><b>Management update:</b> {r.title}</Auto>)}
            </div>
          )}
        </Column>

        <Column col="whats_up" cls="up" title="What's Up" icon={<Zap size={15} />} sub="Today's focus & live lineup" date={today}>
          <div>
            {urgentTasks.length > 0 && <div className="small faint strong" style={{ margin: '4px 0' }}>URGENT FROM {lead?.name.toUpperCase()}</div>}
            {urgentTasks.map((t) => (
              <Auto key={t.id} icon={<Target size={13} />} onClick={() => s.openForm('task', t)}>
                <b>{trainerName(db, t.assigned_to_id)}:</b> {t.title} <Badge>{t.status}</Badge>
              </Auto>
            ))}
            <div className="small faint strong" style={{ margin: '10px 0 4px' }}>TRAINER LINEUP · NOW</div>
            <div className="col" style={{ gap: 5 }}>
              {activeTrainers(db).map((t) => {
                const st = currentStatus(db, t.id);
                return (
                  <div key={t.id} className="row between" style={{ cursor: 'pointer' }} onClick={() => s.navigate(`/workspace/${t.id}`)}>
                    <span className="row"><Avatar name={t.name} color={t.color_code} /> <b>{t.name}</b></span>
                    <span className={`cal-chip ${st.cls}`} style={{ margin: 0, cursor: 'pointer' }} title={st.event ? `${st.event.title} · ${fmtTime(st.event.start_datetime)}–${fmtTime(st.event.end_datetime)}` : undefined}>
                      {st.label}{st.event ? ` · ${fmtTime(st.event.start_datetime)}` : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </Column>

        <Column col="whats_tomorrow" cls="tomorrow" title="What's for Tomorrow" icon={<Sunrise size={15} />} sub={`Preview & prep · ${fmtDow(tomorrow)}`} date={tomorrow}>
          <div>
            <div className="small faint strong" style={{ margin: '4px 0' }}>AUTO-PULLED FOR {fmtDate(tomorrow).toUpperCase()}</div>
            {tomorrowEvents.filter(({ e }) => e.title !== 'Morning Huddle').map(({ e, who }) => (
              <Auto key={e.id} icon={<span className="dot" style={{ background: catOf(e.category).color }} />}><b>{fmtTime(e.start_datetime)}</b> {e.title} <span className="faint">· {who.join(', ')}</span></Auto>
            ))}
            {tasksTomorrow.map((t) => <Auto key={`t${t.id}`} icon={<Target size={13} />} onClick={() => s.openForm('task', t)}><b>Task due:</b> {t.title} <span className="faint">· {trainerName(db, t.assigned_to_id)}</span></Auto>)}
            {followUps.map((l) => <Auto key={`l${l.id}`} icon={<CalendarClock size={13} />} onClick={() => s.openForm('log', l)}><b>Coaching follow-up:</b> {traineeName(db, l.trainee_id)} ({l.focus_metric}) <span className="faint">· {trainerName(db, l.trainer_id)}</span></Auto>)}
            {milestonesTomorrow.map((m) => <Auto key={`m${m.id}`} icon={<Check size={13} />} onClick={() => s.openPlan(m.action_plan_id)}><b>Plan milestone:</b> {m.step_description} <span className="faint">· {assigneeLabel(db, m)}</span></Auto>)}
            {!tomorrowEvents.length && !tasksTomorrow.length && !followUps.length && !milestonesTomorrow.length && <div className="small faint">Nothing scheduled or due tomorrow.</div>}
          </div>
        </Column>
      </div>

      <div className="row between mb">
        <h2>Attendance Snapshot · Today</h2>
        <div className="row">
          {streaks.map(({ t, n }) => <a key={t.id} className="badge bad" style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><AlertTriangle size={12} /> {t.full_name}: {n} consecutive absences</a>)}
          <button className="btn btn-sm" onClick={() => s.openForm('attendance')}><Plus size={13} /> Mark Attendance</button>
        </div>
      </div>
      <div className="kpi-strip mb">
        <Kpi label="Present" value={count('Present')} toneCls="good" hint={`of ${roster.length} active trainees`} />
        <Kpi label="Late" value={count('Late')} toneCls="warn" />
        <Kpi label="Absent" value={count('Absent')} toneCls="bad" />
        <Kpi label="Excused" value={count('Excused')} toneCls="info" />
        <Kpi label="Not yet marked" value={roster.length - todays.length} hint={<a style={{ cursor: 'pointer' }} onClick={() => s.navigate('/attendance')}>Open attendance sheet</a>} />
      </div>

      <div className="grid g2">
        <Card title="At-Risk / Spotlight VAs" icon={<AlertTriangle size={15} />} actions={<span className="badge bad">{spot.length}</span>}>
          {spot.length === 0 && <Empty>No trainees need the spotlight right now.</Empty>}
          {spot.map(({ trainee: t, reasons }) => (
            <div key={t.id} className="list-item" style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}>
              <div className="grow">
                <div className="row"><b>{t.full_name}</b> <span className="small faint">{cohortName(db, t.cohort_id).split(' - ')[0]}</span></div>
                <div className="row wrap" style={{ marginTop: 4, gap: 5 }}>{reasons.map((r, i) => <Badge key={i} t={r.tone}>{r.text}</Badge>)}</div>
              </div>
            </div>
          ))}
        </Card>

        <Card title="Urgent Department Directives" icon={<Megaphone size={15} />} className={urgentTasks.length ? 'urgent' : ''}>
          {!urgentTasks.length && !pinnedUpdates.length && <Empty>No urgent directives. Enjoy the calm.</Empty>}
          {urgentTasks.map((t) => (
            <div key={t.id} className="list-item" style={{ cursor: 'pointer' }} onClick={() => s.openForm('task', t)}>
              <Badge>Urgent</Badge>
              <div className="grow">
                <b>{t.title}</b>
                <div className="small muted">Assigned to {trainerName(db, t.assigned_to_id)} by {trainerName(db, t.assigned_by_id)} · due {fmtDate(t.due_date)} {t.due_date < today && <Badge t="bad">Overdue</Badge>}</div>
              </div>
              <Badge>{t.status}</Badge>
            </div>
          ))}
          {pinnedUpdates.map((r) => {
            const acks = db.resource_acknowledgments.filter((a) => a.resource_id === r.id).length;
            return (
              <div key={r.id} className="list-item">
                <Pin size={14} style={{ marginTop: 3, color: 'var(--accent)' }} />
                <div className="grow">
                  <a href={r.url} target="_blank" rel="noreferrer"><b>{r.title}</b> <ExternalLink size={11} /></a>
                  <div className="small muted">{r.description}</div>
                </div>
                <Badge t={acks >= activeTrainers(db).length ? 'good' : 'warn'}>{acks}/{activeTrainers(db).length} read</Badge>
              </div>
            );
          })}
        </Card>
      </div>
    </>
  );
}
