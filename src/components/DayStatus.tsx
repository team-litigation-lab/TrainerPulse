import { useState } from 'react';
import { useStore } from '../store';
import { Seg } from './ui';
import { cohortName, type Row } from '../lib/metrics';
import { DAY_MARKS, LEFT, savedMark, statusWith } from '../lib/dayMarks';
import { TO_NEXT } from '../lib/moves';
import { markOf } from '../lib/overtime';
import { statusPatch, traineeStatus, type TraineeStatus } from '../lib/program';
import { isRefresher, onRefresher, standingOn } from '../lib/refreshers';
import { addDays, fmtDate, todayStr } from '../lib/util';

const BACK = 'Return to Training';
/** Leaving the training from a day on. The first three are an absence that day; for the others the day keeps what it was. */
const LEAVING: TraineeStatus[] = ['RL', 'EOP', 'No Response to Job Offer', 'Endorsed to Client', 'Endorsed to VLF', TO_NEXT];
const ABSENT_TOO = LEAVING.slice(0, 3);
/** For a VA on a refresher, whose own training is over. */
const REFRESHER_LEAVING: TraineeStatus[] = ['RL', 'EOP', 'Endorsed to Client', 'Endorsed to VLF'];

/** Saves a trainee's standing: from its color-coded menu as of today, or from a day's list as of that day. `first`: what to save before it, once it is confirmed. */
export function useStatus() {
  const s = useStore();
  return async (t: Row, st: TraineeStatus, day?: string, first?: () => Promise<boolean>): Promise<boolean> => {
    const was = traineeStatus(t), date = day || todayStr(), name = t.full_name, left = t.exit_date || t.deployment_date;
    if (st === was && (!day || day === t.exit_date)) return false;
    const ask = st === 'In Training'
      ? isRefresher(t) ? `${name}: In Training? The training days of their refresher are cleared, and they are tracked with ${cohortName(s.db, t.cohort_id)} again.`
        : !day ? '' : `${name}: back in training from ${fmtDate(date)}?${was === st || !left ? '' : date > left ? ` They stay marked ${was} from ${fmtDate(left)} to ${fmtDate(addDays(date, -1))}.` : ` ${was} is taken back.`}`
      : st === TO_NEXT ? `${name}: ${st} from ${fmtDate(date)}?\n\nTheir training in ${cohortName(s.db, t.cohort_id)} ends here, with no NCNS after it. They join the next batch by themselves once the Portal has them in it, or when you add their name to it in TrainerPulse.`
      : day ? `${name}: ${st} from ${fmtDate(date)}? This ends their ${onRefresher(t, date) ? 'refresher' : 'training'} in TrainerPulse.` : '';
    if (ask && !window.confirm(ask)) return false;
    if (first && !await first()) return false;
    const ok = await s.update('trainees', t.id, statusPatch(t, s.db.cohorts.find((c) => c.id === t.cohort_id), st, date), { toast: `${name}: ${st}${day ? ` from ${fmtDate(date)}` : ''}` });
    if (ok) await s.refresh(); // absences that were only assumed are gone, and so is the mark of a day they did not leave on
    return !!ok;
  };
}

/** Saves a day's mark, set by hand. */
function useMark() {
  const s = useStore();
  return async (t: Row, date: string, record: Row | null, value: string, quiet?: boolean): Promise<boolean> => {
    const data = { status: statusWith(value, record), org_status: value, source: 'manual', logged_by_trainer_id: s.me || null };
    const ok = record ? await s.update('attendance_records', record.id, data, { silent: true }) : await s.create('attendance_records', { trainee_id: t.id, date, ...data }, { silent: true });
    if (ok && !quiet) s.toast(`${t.full_name} · ${fmtDate(date)}: ${value}`);
    return !!ok;
  };
}

/**
 * What a day can be changed to: another mark for that day only, or a change of the trainee's standing from that day on.
 * Whether they came in is the Discord sheet's to say, so Present is offered only on a refresher's day, where nothing is
 * assumed, and against an Early Out; NCNS only when there is no log-in.
 */
export function StatusPicker({ trainee: t, date, record, compact, wide }: { trainee: Row; date: string; record: Row | null; compact?: boolean; wide?: boolean }) {
  const s = useStore();
  const setStatus = useStatus(), mark = useMark();
  const [busy, setBusy] = useState(false);
  const back = onRefresher(t, date), { away, canReturn, canLeave } = standingOn(t, date);
  const now = record ? markOf(s.db, record).value : '';
  const marks = DAY_MARKS.filter((m) => m.group !== LEFT && m.value !== 'Late' && (m.value === 'Present' ? back || now === 'Early Out' : m.value === 'NCNS' ? !record?.time_in : true));
  const leaving = !canLeave ? [] : back ? REFRESHER_LEAVING : LEAVING;
  const set = async (v: string) => {
    if (!v) return;
    setBusy(true);
    if (v === BACK) await setStatus(t, 'In Training', date);
    else if ((LEAVING as string[]).includes(v)) await setStatus(t, v as TraineeStatus, date, (ABSENT_TOO as string[]).includes(v) ? () => mark(t, date, record, v, true) : undefined);
    else await mark(t, date, record, v);
    setBusy(false);
  };
  return (
    <select className="input" style={{ maxWidth: wide ? undefined : compact ? 190 : 240 }} value="" disabled={busy} onChange={(e) => set(e.target.value)} aria-label={`Change status for ${t.full_name} on ${date}`}>
      <option value="">Change to…</option>
      {!(away && !record) && <optgroup label="This Day">{marks.map((m) => <option key={m.value} disabled={m.value === now}>{m.value}</option>)}</optgroup>}
      {(leaving.length > 0 || canReturn) && (
        <optgroup label="From This Day On">
          {leaving.map((o) => <option key={o} disabled={o === traineeStatus(t) && date === t.exit_date}>{o}</option>)}
          {!back && <option disabled={!canReturn}>{BACK}</option>}
        </optgroup>
      )}
    </select>
  );
}

const NOTICE = { 'With Notice': 'Late with Notice', 'Without Notice': 'Late without Notice' };
type Notice = keyof typeof NOTICE;
/** On a day someone was late: whether they had told their trainer. Until a trainer says so, the day is only Late. */
export function LateNotice({ trainee, record }: { trainee: Row; record: Row }) {
  const mark = useMark();
  const [busy, setBusy] = useState(false);
  const all = Object.keys(NOTICE) as Notice[], now = all.find((x) => NOTICE[x] === savedMark(record).value);
  return (
    <span className={`late-notice ${busy ? 'busy' : ''}`} title="Did they give notice that they would be late?">
      <Seg options={all} value={now as Notice} onChange={async (v) => {
        if (busy || v === now) return;
        setBusy(true);
        await mark(trainee, record.date, record, NOTICE[v]);
        setBusy(false);
      }} />
    </span>
  );
}
