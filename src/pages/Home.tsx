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

  const SECTIONS: Record<string, { label: string; tone: string; date: string }> = {
    whats_new: { label: "What's New", tone: 'info', date: today },
    whats_up: { label: "What's Up Today", tone: 'purple', date: today },
    whats_tomorrow: { label: "What's for Tomorrow", tone: 'good', date: tomorrow },
  };
  const updates = Object.keys(SECTIONS).flatMap((k) => notes(k));
  const auto: { when: string; type: string; item: React.ReactNode; who: string; open?: () => void }[] = [
    ...syncAlerts.map((l) => ({ when: relTime(l.synced_at), type: `Portal sync ${l.status}`, item: l.message, who: '—', open: () => s.navigate('/portal') })),
    ...freshUpdates.map((r) => ({ when: 'Recent', type: 'Management update', item: r.title, who: '—', open: () => s.navigate('/links') })),
    ...urgentTasks.map((t) => ({ when: `Due ${fmtDate(t.due_date)}`, type: `Urgent from ${lead?.name ?? 'Lead'}`, item: t.title, who: trainerName(db, t.assigned_to_id), open: () => s.openForm('task', t) })),
    ...tomorrowEvents.filter(({ e }) => e.title !== 'Morning Huddle').map(({ e, who }) => ({ when: `Tomorrow ${fmtTime(e.start_datetime)}`, type: 'Schedule', item: e.title, who: who.join(', ') })),
    ...tasksTomorrow.map((t) => ({ when: 'Tomorrow', type: 'Task due', item: t.title, who: trainerName(db, t.assigned_to_id), open: () => s.openForm('task', t) })),
    ...followUps.map((l) => ({ when: 'Tomorrow', type: 'Coaching follow-up', item: `${traineeName(db, l.trainee_id)} (${l.focus_metric})`, who: trainerName(db, l.trainer_id), open: () => s.openForm('log', l) })),
    ...milestonesTomorrow.map((m) => ({ when: 'Tomorrow', type: 'Plan milestone', item: m.step_description, who: assigneeLabel(db, m), open: () => s.openPlan(m.action_plan_id) })),
  ];
  const Section = ({ title, icon, actions, children }: { title: string; icon: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) => (
    <section className="section">
      <div className="section-head"><h2>{icon}{title}</h2>{actions && <div className="actions">{actions}</div>}</div>
      <div className="card flush"><div className="table-wrap">{children}</div></div>
    </section>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Daily Calibration Hub</h1>
          <p>Morning huddle: what's new, what's up today, and what's coming tomorrow.</p>
        </div>
      </div>

      {missingStamps(db).length > 0 && <NeedsStatusPanel limit={5} />}

      <Section title="Daily Pulse Board" icon={<Sparkles size={17} />} actions={Object.entries(SECTIONS).map(([k, v]) => (
        <button key={k} className="btn btn-sm" onClick={() => s.openForm('pulse', { column_type: k, target_date: v.date })}><Plus size={13} /> {v.label}</button>
      ))}>
        <table className="table">
          <thead><tr><th style={{ width: 170 }}>Section</th><th>Update</th><th style={{ width: 130 }}>Posted by</th><th style={{ width: 110 }}>For</th><th style={{ width: 120 }}>Status</th><th style={{ width: 250 }}>Actions</th></tr></thead>
          <tbody>
            {!updates.length && <tr><td colSpan={6}><Empty>No updates yet. Use the buttons above to post the first note for the huddle.</Empty></td></tr>}
            {updates.map((u) => (
              <tr key={u.id}>
                <td><Badge t={SECTIONS[u.column_type]?.tone}>{SECTIONS[u.column_type]?.label}</Badge></td>
                <td style={u.is_resolved ? { textDecoration: 'line-through', color: 'var(--text-3)' } : undefined}>{u.is_pinned ? <Pin size={13} style={{ marginRight: 4 }} /> : null}{u.content}</td>
                <td>{trainerName(db, u.author_trainer_id)}</td>
                <td>{fmtDate(u.target_date)}</td>
                <td>{u.is_resolved ? <Badge t="good">Resolved</Badge> : u.is_pinned ? <Badge t="info">Pinned</Badge> : <Badge>Open</Badge>}</td>
                <td><div className="actions">
                  <button className="btn btn-sm" onClick={() => s.update('daily_pulse_updates', u.id, { is_pinned: u.is_pinned ? 0 : 1 }, { silent: true })}>{u.is_pinned ? 'Unpin' : 'Pin'}</button>
                  <button className="btn btn-sm" onClick={() => s.update('daily_pulse_updates', u.id, { is_resolved: u.is_resolved ? 0 : 1 }, { silent: true })}>{u.is_resolved ? 'Reopen' : 'Resolve'}</button>
                  <button className="btn btn-sm" onClick={() => s.openForm('pulse', u)}>Edit</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Today & Tomorrow (automatic)" icon={<CalendarClock size={17} />}>
        <table className="table">
          <thead><tr><th style={{ width: 170 }}>When</th><th style={{ width: 200 }}>Type</th><th>Item</th><th style={{ width: 180 }}>Who</th><th style={{ width: 110 }}>Action</th></tr></thead>
          <tbody>
            {!auto.length && <tr><td colSpan={5}><Empty>Nothing urgent, scheduled or due for today and tomorrow.</Empty></td></tr>}
            {auto.map((x, i) => (
              <tr key={i}><td>{x.when}</td><td><b>{x.type}</b></td><td>{x.item}</td><td>{x.who}</td><td>{x.open && <button className="btn btn-sm" onClick={x.open}>Open</button>}</td></tr>
            ))}
          </tbody>
        </table>
      </Section>

      <div className="grid g2">
        <Section title="Trainer Line-up · Now" icon={<Zap size={17} />}>
          <table className="table">
            <thead><tr><th>Trainer</th><th>Right now</th><th style={{ width: 130 }}>Action</th></tr></thead>
            <tbody>
              {activeTrainers(db).map((t) => {
                const st = currentStatus(db, t.id);
                return (
                  <tr key={t.id}>
                    <td><span className="row"><Avatar name={t.name} color={t.color_code} /> <b>{t.name}</b></span></td>
                    <td>{st.label}{st.event ? ` · ${fmtTime(st.event.start_datetime)}–${fmtTime(st.event.end_datetime)}` : ''}</td>
                    <td><button className="btn btn-sm" onClick={() => s.navigate(`/workspace/${t.id}`)}>Workspace</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>

        <Section title="Attendance · Today" icon={<AlertTriangle size={17} />} actions={<>
          <button className="btn btn-sm" onClick={() => s.openForm('attendance')}><Plus size={13} /> Mark Attendance</button>
          <button className="btn btn-sm" onClick={() => s.navigate('/attendance')}>Attendance Sheet</button>
        </>}>
          <table className="table">
            <thead><tr><th>Present</th><th>Late</th><th>Absent</th><th>Excused</th><th>Not yet marked</th><th>Active trainees</th></tr></thead>
            <tbody>
              <tr style={{ fontSize: '1.4em', fontWeight: 700 }}>
                <td style={{ color: 'var(--good)' }}>{count('Present')}</td><td style={{ color: 'var(--warn)' }}>{count('Late')}</td><td style={{ color: 'var(--bad)' }}>{count('Absent')}</td>
                <td style={{ color: 'var(--info)' }}>{count('Excused')}</td><td>{roster.length - todays.length}</td><td>{roster.length}</td>
              </tr>
              {streaks.map(({ t, n }) => (
                <tr key={t.id}><td colSpan={5}><Badge t="bad">{n} absences in a row</Badge> <b>{t.full_name}</b></td><td><button className="btn btn-sm" onClick={() => s.openTrainee(t.id)}>Open</button></td></tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>

      <Section title="At-Risk / Spotlight Trainees" icon={<AlertTriangle size={17} />}>
        <table className="table">
          <thead><tr><th style={{ width: 220 }}>Trainee</th><th style={{ width: 200 }}>Cohort</th><th>Why</th><th style={{ width: 110 }}>Action</th></tr></thead>
          <tbody>
            {!spot.length && <tr><td colSpan={4}><Empty>No trainees need the spotlight right now.</Empty></td></tr>}
            {spot.map(({ trainee: t, reasons }) => (
              <tr key={t.id}>
                <td><b>{t.full_name}</b></td><td>{cohortName(db, t.cohort_id)}</td>
                <td><div className="row wrap" style={{ gap: 5 }}>{reasons.map((r, i) => <Badge key={i} t={r.tone}>{r.text}</Badge>)}</div></td>
                <td><button className="btn btn-sm" onClick={() => s.openTrainee(t.id)}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Urgent Department Directives" icon={<Megaphone size={17} />}>
        <table className="table">
          <thead><tr><th style={{ width: 150 }}>Type</th><th>Directive</th><th style={{ width: 200 }}>Assigned</th><th style={{ width: 140 }}>Due / Read</th><th style={{ width: 120 }}>Status</th><th style={{ width: 110 }}>Action</th></tr></thead>
          <tbody>
            {!urgentTasks.length && !pinnedUpdates.length && <tr><td colSpan={6}><Empty>No urgent directives.</Empty></td></tr>}
            {urgentTasks.map((t) => (
              <tr key={`t${t.id}`}>
                <td><Badge t="bad">Urgent task</Badge></td><td><b>{t.title}</b></td>
                <td>{trainerName(db, t.assigned_to_id)} (by {trainerName(db, t.assigned_by_id)})</td>
                <td>{fmtDate(t.due_date)} {t.due_date < today && <Badge t="bad">Overdue</Badge>}</td><td><Badge>{t.status}</Badge></td>
                <td><button className="btn btn-sm" onClick={() => s.openForm('task', t)}>Open</button></td>
              </tr>
            ))}
            {pinnedUpdates.map((r) => {
              const acks = db.resource_acknowledgments.filter((a) => a.resource_id === r.id).length;
              return (
                <tr key={`r${r.id}`}>
                  <td><Badge t="info">Pinned update</Badge></td><td><b>{r.title}</b><div className="small muted">{r.description}</div></td><td>Everyone</td>
                  <td><Badge t={acks >= activeTrainers(db).length ? 'good' : 'warn'}>{acks}/{activeTrainers(db).length} read</Badge></td><td>—</td>
                  <td><a className="btn btn-sm" href={r.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>Open <ExternalLink size={12} /></a></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>
    </>
  );
}
