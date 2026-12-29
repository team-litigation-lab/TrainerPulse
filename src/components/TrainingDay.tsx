import { useState } from 'react';
import { CalendarCog, ClipboardCheck } from 'lucide-react';
import { useStore } from '../store';
import { fmtClock } from '../lib/attendance';
import { markOf } from '../lib/overtime';
import { dayText, scheduleOf } from '../lib/program';
import { batchTone, type TrainingDay } from '../lib/trainingDays';
import { fmtDate, fmtFull, todayStr } from '../lib/util';
import { ScheduleEditor } from '../pages/Attendance';
import { Modal } from './ui';

/** "5 of 5 logged in" for a day up to today; nothing for a day to come. */
export const cameOf = (d: TrainingDay) => (d.date > todayStr() || !d.team.length ? '' : d.came ? `${d.came} of ${d.team.length} logged in` : d.date === todayStr() ? 'No log-ins yet' : 'No log-ins');

/** What decided the day a training starts. */
function why({ stage, c }: TrainingDay): string {
  const stages = scheduleOf(c).filter((x) => x.days.length), before = stages[stages.findIndex((x) => x.key === stage.key) - 1];
  if (stage.key === 'orientation' && stage.by !== 'hand') return 'A new batch\'s first day is Orientation. Its first training counts from the next training day.';
  if (stage.key === 'litigation') return 'Litigation is taught from the deck and is not on the Portal yet, so it follows Foundational. A time stamp on these days means the trainee is in Litigation.';
  if (stage.by === 'hand') return 'This training\'s start date was set by hand in Training Days.';
  if (stage.by === 'portal') return `From the Portal: most of the batch started this course on ${fmtFull(stage.start)}.`;
  if (before?.key === 'orientation') return 'It starts on the next training day after Orientation.';
  return before ? `Planned: it starts when ${before.name} ends. If most of the batch starts the course on the Portal on another day, it moves to that day by itself.` : `It starts on the batch's start date, ${fmtFull(c.start_date)}.`;
}

/** A day of a batch's training, from the calendar: the training, who logged in, and what decided its dates. */
export function TrainingDayModal({ d, onClose }: { d: TrainingDay; onClose: () => void }) {
  const s = useStore();
  const [editing, setEditing] = useState(false);
  if (editing) return <ScheduleEditor c={d.c} onClose={onClose} />;
  const recordOf = (id: number) => s.db.attendance_records.find((a) => a.trainee_id === id && a.date === d.date);
  return (
    <Modal title={`${d.c.name} · ${d.stage.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={() => setEditing(true)}><CalendarCog size={14} /> Change Training Days</button>
      <button className="btn" onClick={() => { onClose(); s.navigate('/attendance'); }}><ClipboardCheck size={14} /> Open Attendance</button>
      <span className="grow" />
      <button className="btn btn-primary" onClick={onClose}>Close</button>
    </>}>
      <div className="modal-body">
        <p className="day-head">
          <span className={`dot of-batch ${batchTone(s.db, d.c)}`} /> <b>{dayText(d.day, d.stage.days.length)}</b> · {fmtDate(d.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}<br />
          {fmtClock(d.stage.from)} – {fmtClock(d.stage.to)}{cameOf(d) && <> · <b>{cameOf(d)}</b></>}
        </p>
        {!d.team.length ? <p className="muted">No trainees in this batch yet.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Trainee</th><th>Log In</th><th>Log Out</th><th>Attendance</th></tr></thead>
              <tbody>
                {d.team.map((t) => {
                  const r = recordOf(t.id);
                  return (
                    <tr key={`${t.id}|${t.past || ''}`}>
                      <td><b>{t.full_name}</b></td>
                      <td className="nowrap">{r?.time_in ? fmtClock(r.time_in.slice(0, 5)) : <span className="faint">—</span>}</td>
                      <td className="nowrap">{r?.time_out ? fmtClock(r.time_out.slice(0, 5)) : <span className="faint">—</span>}</td>
                      <td>{r ? markOf(s.db, r).value : <span className="faint">{d.date > todayStr() ? 'Not yet' : 'Not marked'}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted day-why">{why(d)}</p>
      </div>
    </Modal>
  );
}
