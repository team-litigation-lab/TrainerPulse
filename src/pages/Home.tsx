import { Activity, AlertTriangle, CalendarClock, Check, ChevronRight, ClipboardCheck, ExternalLink, Megaphone, MessageSquarePlus, Pencil, Pin, Plus, Sparkles, Sunrise, Target, UserCheck, Users, Zap } from 'lucide-react';
import { useState } from 'react';
import { AttentionWindow, hoursBack } from '../components/Attention';
import { inShort, resolvedSince, spotlight } from '../lib/attention';
import { dayText, isWorkday, shiftOn, stageOn } from '../lib/program';
import { awayOn } from '../lib/moves';
import { isRefresher } from '../lib/refreshers';
import { useStore } from '../store';
import { NeedsStatusPanel } from './AttendanceDiscord';
import { Avatar, Badge, Empty } from '../components/ui';
import { activeTrainers, assigneeLabel, canOpenWorkspace, byId, catOf, cohortName, currentStatus, eventsOn, matt, missingStamps, teamTasks, traineeName, trainerName, type Row } from '../lib/metrics';
import { addDays, fmtDate, fmtDow, fmtTime, initials, relTime, todayStr, tomorrowStr } from '../lib/util';

const fmt12 = (hm: string) => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`; };
function HeroStat({ n, label, tone = '', onClick }: { n: number; label: string; tone?: string; onClick?: () => void }) {
  return <div className={`ws-stat ${tone} ${onClick ? 'link' : ''}`} onClick={onClick}><div className="ws-stat-n">{n}</div><div className="ws-stat-l">{label}</div></div>;
}

export default function Home() {
  const s = useStore();
  const { db, filters } = s;
  const [why, setWhy] = useState(false);
  const today = todayStr();
  const tomorrow = tomorrowStr();
  const lead = matt(db);

  const notes = (col: string) =>
    db.daily_pulse_updates
      .filter((u) => u.column_type === col)
      .filter((u) => (col === 'whats_tomorrow' ? u.target_date >= tomorrow || (u.target_date === today && !u.is_resolved) : col === 'whats_new' ? u.target_date >= addDays(today, -2) && u.target_date <= today : u.target_date === today || (u.target_date < today && !u.is_resolved && u.target_date >= addDays(today, -3))))
      .sort((a, b) => b.is_pinned - a.is_pinned || a.is_resolved - b.is_resolved || b.id - a.id);

  // ---- auto-pulled items ----
  const urgentTasks = teamTasks(db).filter((t) => t.priority === 'Urgent' && t.assigned_by_id === lead?.id && t.status !== 'Done');
  // Only while it lasts: once the same sync has worked again, there is nothing to look at.
  const syncAlerts = db.portal_sync_logs.filter((l, i, all) => l.status !== 'success' && Date.now() - new Date(l.synced_at).getTime() < 86400000 && !all.slice(i + 1).some((x) => x.entity_type === l.entity_type && x.status === 'success')).slice(-2);
  const freshUpdates = db.resources.filter((r) => r.category === 'Management Update' && Date.now() - new Date(r.updated_at.replace(' ', 'T') + (r.updated_at.includes('Z') ? '' : 'Z')).getTime() < 3 * 86400000);
  const tomorrowEvents = Object.values(
    eventsOn(db, tomorrow).reduce((acc: Record<string, { e: Row; who: string[] }>, e) => {
      const k = `${e.title}|${e.start_datetime}`;
      (acc[k] ||= { e, who: [] }).who.push(trainerName(db, e.trainer_id));
      return acc;
    }, {}),
  );
  const tasksTomorrow = teamTasks(db).filter((t) => t.due_date === tomorrow && t.status !== 'Done');
  const followUps = db.coaching_logs.filter((l) => l.follow_up_date === tomorrow && l.status !== 'Resolved');
  const milestonesTomorrow = db.action_plan_milestones.filter((m) => m.due_date === tomorrow && !m.is_completed && ['Active', 'Escalated'].includes(byId(db.trainee_action_plans, m.action_plan_id)?.status));

  // ---- attendance snapshot ----
  const roster = db.trainees.filter((t) => t.deployment_status === 'In Training' && (filters.cohortId === 'all' || t.cohort_id === filters.cohortId));
  const back = db.trainees.filter((t) => isRefresher(t) && (filters.cohortId === 'all' || t.cohort_id === filters.cohortId)).length;
  const todays = db.attendance_records.filter((a) => a.date === today && roster.some((t) => t.id === a.trainee_id));
  const count = (st: string) => todays.filter((a) => a.status === st).length;
  const spot = spotlight(db, filters.cohortId);
  const solved = resolvedSince(db, filters.cohortId, hoursBack(14 * 24)).length;
  const streaks = spot.flatMap(({ trainee: t, reasons }) => reasons.filter((r) => r.kind === 'absences').map((r) => ({ t, text: r.short })));
  const pinnedUpdates = db.resources.filter((r) => r.category === 'Management Update' && r.is_pinned);

  const Note = ({ u }: { u: Row }) => (
    <div className={`pulse-note ${u.is_pinned ? 'pinned' : ''} ${u.is_resolved ? 'resolved' : ''}`}>
      <div className={`txt ${u.text_color ? `tc-${String(u.text_color).toLowerCase()}` : ''}`}>{u.content}</div>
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
      <section className={`ws-panel pulse-panel ${cls}`}>
        <header>
          <span className="ws-ico">{icon}</span>
          <div className="grow"><h2>{title}</h2><div className="small faint">{sub}</div></div>
          <button className="btn btn-sm" onClick={() => s.openForm('pulse', { column_type: col, target_date: date })}><Plus size={13} /> New</button>
        </header>
        <div className="ws-panel-body col">
          {list.map((u) => <Note key={u.id} u={u} />)}
          {!list.length && !children && <div className="muted">No updates yet.</div>}
          {children}
        </div>
      </section>
    );
  };

  // ---- hero numbers ----
  const presentN = count('Present') + count('Late');
  const absentN = count('Absent');
  // Expected today: whoever has a training today, or a record. On a weekend, or between two trainings, that is nobody.
  const due = roster.filter((t) => (stageOn(byId(db.cohorts, t.cohort_id), today) && !awayOn(t, today)) || todays.some((a) => a.trainee_id === t.id));
  const notIn = Math.max(0, due.length - todays.length);
  const batches = db.cohorts.filter((c) => c.status !== 'Completed' && (filters.cohortId === 'all' || c.id === filters.cohortId) && db.trainees.some((t) => t.cohort_id === c.id && t.deployment_status === 'In Training'));
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good Morning' : hour < 18 ? 'Good Afternoon' : 'Good Evening';

  return (
    <>
      {why && <AttentionWindow cohortId={filters.cohortId} onClose={() => setWhy(false)} />}
      <div className="ws-hero home-hero">
        <div className="ws-hero-top">
          <span className="ws-avatar home-mark"><Activity size={30} /></span>
          <div className="grow">
            <div className="ws-eyebrow">Daily Pulse · {fmtDate(today, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            <h1>{hello}, Training Team</h1>
            <div className="ws-role">{roster.length} trainee{roster.length === 1 ? '' : 's'} in training across {batches.length} batch{batches.length === 1 ? '' : 'es'}{back ? ` · ${back} on a refresher` : ''}</div>
          </div>
          <div className="ws-actions">
            <button className="btn ws-ghost" onClick={() => s.navigate('/attendance')}><ClipboardCheck size={16} /> Attendance</button>
            <button className="btn ws-ghost" onClick={() => s.openForm('log')}><MessageSquarePlus size={16} /> Log Coaching</button>
            <button className="btn ws-gold" onClick={() => s.openForm('pulse', { column_type: 'whats_new', target_date: today })}><Plus size={16} /> Post Update</button>
          </div>
        </div>
        <div className="ws-stats">
          <div className="ws-stat good link" onClick={() => s.navigate('/attendance')}>
            <div className="ws-stat-n">{presentN}{due.length > 0 && <small>/{due.length}</small>}</div>
            <div className="ws-stat-l">In Today</div>
            <div className="ws-meter"><i style={{ width: `${due.length ? (presentN / due.length) * 100 : 0}%` }} /></div>
          </div>
          <HeroStat n={count('Late')} label="Late" tone={count('Late') ? 'warn' : ''} onClick={() => s.navigate('/attendance')} />
          <HeroStat n={absentN} label="Did Not Come In" tone={absentN ? 'bad' : ''} onClick={() => s.navigate('/attendance')} />
          <HeroStat n={notIn} label="Not In Yet" onClick={() => s.navigate('/attendance')} />
          <HeroStat n={spot.length} label="Need Attention" tone={spot.length ? 'bad' : 'good'} onClick={() => setWhy(true)} />
        </div>
      </div>

      {missingStamps(db).length > 0 && <NeedsStatusPanel limit={5} />}

      {batches.length > 0 && (
        <div className="home-batches mb">
          {batches.map((c) => {
            const at = stageOn(c, today);
            const sh = shiftOn(c, today);
            const kids = roster.filter((t) => t.cohort_id === c.id);
            const recs = todays.filter((a) => kids.some((k) => k.id === a.trainee_id));
            const inN = recs.filter((a) => a.status === 'Present' || a.status === 'Late').length;
            const lateN = recs.filter((a) => a.status === 'Late').length;
            const outN = recs.filter((a) => a.status === 'Absent').length;
            const pct = at ? Math.round((at.day / at.stage.days.length) * 100) : 0;
            return (
              <button key={c.id} className="home-batch" onClick={() => s.navigate('/attendance')}>
                <div className="row between">
                  <b className="hb-name">{c.name}</b>
                  <span className="hb-count"><Users size={14} /> {kids.length}</span>
                </div>
                <div className="hb-stage">{at ? at.stage.name : 'No training today'}</div>
                <div className="small muted">{at ? dayText(at.day, at.stage.days.length) : isWorkday(today) ? 'None in its Training Days' : 'Weekend, holiday or off day'}{sh?.from ? ` · ${fmt12(sh.from)}–${fmt12(sh.to)}` : ''}</div>
                <div className="hb-meter"><i style={{ width: `${pct}%` }} /></div>
                <div className="hb-pills">
                  <span className="hb-pill good">{inN} in</span>
                  {lateN > 0 && <span className="hb-pill warn">{lateN} late</span>}
                  {outN > 0 && <span className="hb-pill bad">{outN} out</span>}
                  {at && kids.length - recs.length > 0 && <span className="hb-pill">{kids.length - recs.length} not in yet</span>}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <section className="ws-panel mb">
        <header><span className="ws-ico"><UserCheck size={18} /></span><h2 className="grow">Trainer Lineup · Now</h2></header>
        <div className="lineup">
          {activeTrainers(db).map((t) => {
            const st = currentStatus(db, t.id);
            const open = teamTasks(db).filter((x) => x.assigned_to_id === t.id && x.status !== 'Done').length;
            return (
              <button key={t.id} className="lineup-card" style={{ ['--me' as any]: t.color_code || '#e8b54a', cursor: canOpenWorkspace(db, t.id) ? undefined : 'default' }} onClick={() => canOpenWorkspace(db, t.id) && s.navigate(`/workspace/${t.id}`)}>
                <span className="tr-avatar">{initials(t.name)}</span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <b>{t.name}</b>
                  <span className={`lineup-st ${st.cls}`}>{st.label}{st.event ? ` · ${fmtTime(st.event.start_datetime)}` : ''}</span>
                  <span className="small faint">{open} open task{open === 1 ? '' : 's'}</span>
                </span>
                {canOpenWorkspace(db, t.id) ? <ChevronRight size={16} className="faint" /> : null}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid g3 mb">
        <Column col="whats_new" cls="new" title="What's New" icon={<Sparkles size={18} />} sub="Fresh updates & announcements" date={today}>
          {(syncAlerts.length > 0 || freshUpdates.length > 0) && (
            <div>
              <div className="auto-head">Auto-Pulled</div>
              {syncAlerts.map((l) => <Auto key={l.id} icon={<AlertTriangle size={14} />} onClick={() => s.navigate('/portal')}><b>Portal sync {l.status}:</b> {l.message} <span className="faint">· {relTime(l.synced_at)}</span></Auto>)}
              {freshUpdates.map((r) => <Auto key={r.id} icon={<Megaphone size={14} />} onClick={() => s.navigate('/links')}><b>Management update:</b> {r.title}</Auto>)}
            </div>
          )}
        </Column>

        <Column col="whats_up" cls="up" title="What's Up" icon={<Zap size={18} />} sub="Today's focus" date={today}>
          {urgentTasks.length > 0 && (
            <div>
              <div className="auto-head">Urgent From {lead?.name}</div>
              {urgentTasks.map((t) => (
                <Auto key={t.id} icon={<Target size={14} />} onClick={() => s.openForm('task', t)}>
                  <b>{trainerName(db, t.assigned_to_id)}:</b> {t.title} <Badge>{t.status}</Badge>
                </Auto>
              ))}
            </div>
          )}
        </Column>

        <Column col="whats_tomorrow" cls="tomorrow" title="Tomorrow" icon={<Sunrise size={18} />} sub={`Preview & prep · ${fmtDow(tomorrow)}`} date={tomorrow}>
          <div>
            <div className="auto-head">Coming Up {fmtDate(tomorrow)}</div>
            {tomorrowEvents.map(({ e, who }) => (
              <Auto key={e.id} icon={<span className="dot" style={{ background: catOf(e.category).color }} />}><b>{fmtTime(e.start_datetime)}</b> {e.title} <span className="faint">· {who.join(', ')}</span></Auto>
            ))}
            {tasksTomorrow.map((t) => <Auto key={`t${t.id}`} icon={<Target size={14} />} onClick={() => s.openForm('task', t)}><b>Task due:</b> {t.title} <span className="faint">· {trainerName(db, t.assigned_to_id)}</span></Auto>)}
            {followUps.map((l) => <Auto key={`l${l.id}`} icon={<CalendarClock size={14} />} onClick={() => s.openForm('log', l)}><b>Coaching follow-up:</b> {traineeName(db, l.trainee_id)} ({l.focus_metric}) <span className="faint">· {trainerName(db, l.trainer_id)}</span></Auto>)}
            {milestonesTomorrow.map((m) => <Auto key={`m${m.id}`} icon={<Check size={14} />} onClick={() => s.openPlan(m.action_plan_id)}><b>Plan milestone:</b> {m.step_description} <span className="faint">· {assigneeLabel(db, m)}</span></Auto>)}
            {!tomorrowEvents.length && !tasksTomorrow.length && !followUps.length && !milestonesTomorrow.length && <div className="small faint">Nothing scheduled or due tomorrow.</div>}
          </div>
        </Column>
      </div>

      {streaks.length > 0 && (
        <div className="row wrap mb">
          {streaks.map(({ t, text }) => <a key={t.id} className="badge bad" style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><AlertTriangle size={12} /> {t.full_name}: {text}</a>)}
        </div>
      )}

      <div className="grid g2">
        <section className="ws-panel">
          <header><span className="ws-ico bad"><AlertTriangle size={18} /></span><h2 className="grow">Need Attention</h2>
            {(spot.length > 0 || solved > 0) && <button className="btn btn-sm" onClick={() => setWhy(true)}>{spot.length ? 'Review & Resolve' : 'Resolved Lately'}</button>}
            <span className="ws-count">{spot.length}</span></header>
          <div className="ws-panel-body">
          {spot.length === 0 && <Empty>No trainees need the spotlight right now.</Empty>}
          {spot.map(({ trainee: t, reasons }) => (
            <div key={t.id} className="list-item" style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}>
              <div className="grow">
                <div className="row"><b>{t.full_name}</b> <span className="small faint">{cohortName(db, t.cohort_id).split(' - ')[0]}</span></div>
                <div className="row wrap" style={{ marginTop: 4, gap: 5 }}>{inShort(reasons).map((r) => <Badge key={r.text} t={r.tone}>{r.text}</Badge>)}</div>
              </div>
            </div>
          ))}
          </div>
        </section>

        <section className="ws-panel">
          <header><span className="ws-ico"><Megaphone size={18} /></span><h2 className="grow">Urgent Directives</h2><span className="ws-count">{urgentTasks.length + pinnedUpdates.length}</span></header>
          <div className="ws-panel-body">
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
          </div>
        </section>
      </div>
    </>
  );
}
