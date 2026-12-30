import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ExternalLink, Pencil, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { inWords } from '../components/Attention';
import { TraineeProfile } from '../components/TraineeProfile';
import { useStore } from '../store';
import { Badge, Drawer, Empty, Kpi, Progress, Stars, Tabs } from '../components/ui';
import { ChartTip, Legend, SERIES } from '../components/charts';
import { attendanceFor, attendanceRate, cohortName, competencyDelta, consecutiveAbsences, isOverdueLog, planProgress, trainerName } from '../lib/metrics';
import { reasonOf } from '../lib/attention';
import { movesOf } from '../lib/moves';
import { fmtDate, fmtFull, isoDate, MONITORING, pct } from '../lib/util';
import { AttCell } from './Trainees';

type Tab = 'Overview & Trends' | 'Action Plans' | 'Coaching & Feedback' | 'Flags';

export default function TraineeDrawer({ id }: { id: number }) {
  const [profile, setProfile] = useState(false);
  const s = useStore();
  const { db } = s;
  const [tab, setTab] = useState<Tab>('Overview & Trends');
  const t = db.trainees.find((x) => x.id === id);
  if (!t) return null;
  const close = () => s.openTrainee(null);
  const att = attendanceFor(db, id);
  const rate = attendanceRate(db, id);
  const delta = competencyDelta(db, id);
  const comps = db.competency_scores.filter((c) => c.trainee_id === id);
  const plans = db.trainee_action_plans.filter((p) => p.trainee_id === id).sort((a, b) => b.id - a.id);
  const flags = db.trainee_flags.filter((f) => f.trainee_id === id).sort((a, b) => b.date.localeCompare(a.date));
  const feed = [
    ...db.coaching_logs.filter((l) => l.trainee_id === id).map((l) => ({ kind: 'log' as const, date: l.date, row: l })),
    ...db.feedback_logs.filter((f) => f.trainee_id === id).map((f) => ({ kind: 'feedback' as const, date: f.date, row: f })),
    ...(db.attention_resolved || []).filter((r) => r.trainee_id === id && r.note && r.kind !== 'flag' && reasonOf(db, r)).map((r) => ({ kind: 'solved' as const, date: isoDate(new Date(r.resolved_at)), row: r })), // a red flag has its note itself
  ].sort((a, b) => b.date.localeCompare(a.date));
  const trend = ['Pre', 'Mid', 'Post'].map((stage, i) => {
    const row: Record<string, any> = { stage };
    comps.forEach((c) => (row[c.category] = [c.pre_score, c.mid_score, c.post_score][i]));
    return row;
  });
  const counts = (st: string) => att.filter((a) => a.status === st).length;
  const abs = consecutiveAbsences(db, id);

  return (
    <>
    {profile && <TraineeProfile trainee={t} onClose={() => setProfile(false)} />}
    <Drawer
      onClose={close}
      head={
        <>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              <h1>{t.full_name}</h1>
              <div className="muted small">{cohortName(db, t.cohort_id)} · {t.email || 'no email'}</div>
            </div>
            <button className="btn btn-sm" onClick={close}>Close</button>
          </div>
          <div className="row wrap" style={{ margin: '10px 0' }}>
            <Badge>{t.overall_status}</Badge><Badge>{t.deployment_status}</Badge>
            {t.external_portal_id && <Badge outline>{t.external_portal_id}</Badge>}
            {abs >= 2 && <Badge t="bad">{abs} consecutive absences</Badge>}
            {t.retained_90_days !== null && <Badge t={t.retained_90_days ? 'good' : 'bad'}>{t.retained_90_days ? 'Retained 90 days' : 'Not retained at 90 days'}</Badge>}
            <span className="grow" />
            {t.external_portal_id && <a className="btn btn-sm" href={MONITORING} title="Open Trainee Monitoring on LSH Nexus" target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open in Portal</a>}
            {t.deployment_status === 'In Training' && <button className="btn btn-sm btn-primary" onClick={() => setProfile(true)}><Sparkles size={13} /> Trainee Profile</button>}
            <button className="btn btn-sm" onClick={() => s.openForm('trainee', t)}><Pencil size={13} /> Edit</button>
          </div>
          {movesOf(t).map((m) => <div key={m.back} className="muted small mb">{m.why} on {fmtFull(m.from)}{m.stage ? ` (${cohortName(db, m.cohort)}, ${m.stage})` : ` (${cohortName(db, m.cohort)})`}, in training again since {fmtFull(m.back)}</div>)}
          <Tabs tabs={['Overview & Trends', ['Action Plans', `Action Plans (${plans.length})`], ['Coaching & Feedback', `Coaching & Feedback (${feed.length})`], ['Flags', `Red Flags (${flags.length})`]] as const} value={tab} onChange={setTab} />
        </>
      }
    >
      {tab === 'Overview & Trends' && (
        <div className="col" style={{ gap: 14 }}>
          <div className="kpi-strip four">
            <Kpi label="Attendance" value={pct(rate)} hint={`${att.length} days logged`} />
            <Kpi label="Assessment" value={t.assessment_score !== null ? `${t.assessment_score}%` : '—'} hint={`Baseline ${t.pre_training_score ?? '—'}%`} />
            <Kpi label="Mock / QA" value={`${t.mock_score ?? '—'} · ${t.qa_score !== null ? `${t.qa_score}%` : '—'}`} hint="Mock (1–5) · QA" />
            <Kpi label="Competency Δ" value={delta ? `${delta.delta >= 0 ? '+' : ''}${delta.delta.toFixed(1)} pts` : '—'} hint={delta ? `${delta.pre.toFixed(0)}% → ${delta.post.toFixed(0)}%` : 'No scores yet'} toneCls={delta && delta.delta > 0 ? 'good' : undefined} />
          </div>

          <div className="card chart-card">
            <div className="card-head"><h2>Performance score trend by competency</h2><button className="btn btn-sm" onClick={() => s.openForm('competency', { trainee_id: id })}><Plus size={13} /> Record Score</button></div>
            <div className="card-body">
              {comps.length ? (
                <>
                  <Legend items={comps.map((c, i) => [c.category, SERIES[i % 4]])} />
                  <ResponsiveContainer width="100%" height={210}>
                    <LineChart data={trend} margin={{ top: 8, right: 20, left: -14, bottom: 0 }}>
                      <CartesianGrid stroke="var(--grid)" vertical={false} />
                      <XAxis dataKey="stage" tickLine={false} axisLine={{ stroke: 'var(--grid)' }} />
                      <YAxis domain={[30, 100]} tickLine={false} axisLine={false} unit="%" />
                      <Tooltip content={<ChartTip unit="%" />} />
                      {comps.map((c, i) => <Line key={c.id} dataKey={c.category} stroke={SERIES[i % 4]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)', fill: SERIES[i % 4] }} connectNulls={false} isAnimationActive={false} />)}
                    </LineChart>
                  </ResponsiveContainer>
                  <table className="table">
                    <thead><tr><th>Competency</th><th className="num">Pre</th><th className="num">Mid</th><th className="num">Post</th><th className="num">Δ</th><th /></tr></thead>
                    <tbody>
                      {comps.map((c) => {
                        const last = c.post_score ?? c.mid_score;
                        return (
                          <tr key={c.id}>
                            <td>{c.category}</td><td className="num">{c.pre_score ?? '—'}</td><td className="num">{c.mid_score ?? '—'}</td><td className="num">{c.post_score ?? '—'}</td>
                            <td className="num strong">{last !== null && c.pre_score !== null ? `${last - c.pre_score >= 0 ? '+' : ''}${last - c.pre_score}` : '—'}</td>
                            <td><button className="icon-btn" onClick={() => s.openForm('competency', c)}><Pencil size={12} /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              ) : <Empty>No competency scores recorded yet.</Empty>}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Attendance history</h2>
              <span className="row small"><Badge t="good">{counts('Present')} Present</Badge><Badge t="warn">{counts('Late')} Late</Badge><Badge t="bad">{counts('Absent')} Absent</Badge><Badge t="info">{counts('Excused')} OOO</Badge></span>
            </div>
            <div className="card-body">
              {att.length ? (
                <div className="row wrap" style={{ gap: 6 }}>
                  {att.map((a) => (
                    <div key={a.id} style={{ textAlign: 'center' }}>
                      <AttCell traineeId={id} date={a.date} />
                      <div className="faint" style={{ fontSize: 10 }}>{fmtDate(a.date, { month: 'numeric', day: 'numeric' })}</div>
                    </div>
                  ))}
                </div>
              ) : <Empty>No time stamps yet: they come in from the Discord sheet.</Empty>}
            </div>
          </div>
        </div>
      )}

      {tab === 'Action Plans' && (
        <div className="col">
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-primary btn-sm" onClick={() => s.openForm('build', { trainee_id: id })}><Plus size={13} /> New Action Plan</button></div>
          {!plans.length && <Empty>No action plans for this trainee yet.</Empty>}
          {plans.map((p) => (
            <div key={p.id} className="card">
              <div className="card-body col">
                <div className="row between">
                  <a style={{ cursor: 'pointer' }} onClick={() => s.openPlan(p.id)}><b>{p.title}</b></a>
                  <span className="row"><Badge>{p.status}</Badge><button className="icon-btn" onClick={() => s.openForm('plan', p)}><Pencil size={13} /></button></span>
                </div>
                <div className="small muted">{p.plan_type} · Owner: {trainerName(db, p.owner_trainer_id)} · {fmtDate(p.start_date)} → {fmtFull(p.target_date)}</div>
                <div className="small">🎯 {p.target_metric}</div>
                <Progress value={planProgress(db, p.id)} />
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'Coaching & Feedback' && (
        <div className="col">
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-sm" onClick={() => s.openForm('feedback', { trainee_id: id, cohort_id: t.cohort_id })}><Plus size={13} /> Log Feedback</button>
            <button className="btn btn-primary btn-sm" onClick={() => s.openForm('log', { trainee_id: id })}><Plus size={13} /> New Coaching Log</button>
          </div>
          {!feed.length && <Empty>No coaching logs or feedback linked to this trainee yet.</Empty>}
          {feed.map(({ kind, date, row }) =>
            kind === 'solved' ? (
              <div key={`s${row.id}`} className="card">
                <div className="card-body col" style={{ gap: 4 }}>
                  <span className="row wrap"><Badge t="good">Resolved</Badge><b>{inWords(reasonOf(db, row)!)}</b><span className="small muted">{fmtFull(date)} · {trainerName(db, row.resolved_by)}</span></span>
                  <div className="prewrap">{row.note}</div>
                </div>
              </div>
            ) : kind === 'log' ? (
              <div key={`l${row.id}`} className="card" style={{ cursor: 'pointer' }} onClick={() => s.openForm('log', row)}>
                <div className="card-body col" style={{ gap: 4 }}>
                  <div className="row between">
                    <span className="row"><Badge outline>Coaching</Badge><b>{row.focus_metric}</b><span className="small muted">{fmtFull(row.date)} · {trainerName(db, row.trainer_id)}</span></span>
                    <span className="row">{row.needs_calibration ? <Badge t="info">Needs Team Calibration</Badge> : null}{isOverdueLog(row) && <Badge t="bad">Overdue Follow-up</Badge>}<Badge>{row.status}</Badge></span>
                  </div>
                  <div><span className="muted">Observation:</span> {row.observation}</div>
                  <div><span className="muted">Action plan:</span> {row.action_plan}</div>
                  <div className="small muted">Follow-up: {fmtFull(row.follow_up_date)}</div>
                </div>
              </div>
            ) : (
              <div key={`f${row.id}`} className="card" style={{ cursor: 'pointer' }} onClick={() => s.openForm('feedback', row)}>
                <div className="card-body col" style={{ gap: 4 }}>
                  <div className="row between">
                    <span className="row"><Badge outline>Feedback</Badge><Stars value={row.overall_rating} /><span className="small muted">{fmtFull(row.date)} · via {row.source}</span></span>
                    <Badge>{row.status}</Badge>
                  </div>
                  <div><span className="muted">Takeaways:</span> {row.comments || '—'}</div>
                  <div><span className="muted">Suggestions:</span> {row.improvement_suggestions || '—'}</div>
                </div>
              </div>
            ),
          )}
        </div>
      )}

      {tab === 'Flags' && (
        <div className="col">
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-primary btn-sm" onClick={() => s.openForm('flag', { trainee_id: id })}><Plus size={13} /> New Red Flag</button></div>
          {!flags.length && <Empty>No tech, tools, compliance or other issues flagged for this trainee.</Empty>}
          {flags.map((f) => (
            <div key={f.id} className="card" style={{ cursor: 'pointer' }} onClick={() => s.openForm('flag', f)}>
              <div className="card-body col" style={{ gap: 4 }}>
                <div className="row between">
                  <span className="row"><Badge outline>{f.category}</Badge><b>{f.title}</b></span>
                  <span className="row"><Badge>{f.severity}</Badge><Badge>{f.status}</Badge></span>
                </div>
                <div className="small muted">{fmtFull(f.date)} · flagged by {trainerName(db, f.reported_by_trainer_id)} · owner {trainerName(db, f.owner_trainer_id)}</div>
                {f.description && <div>{f.description}</div>}
                {f.resolution_notes && <div><span className="muted">Resolution:</span> {f.resolution_notes}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </Drawer>
    </>
  );
}
