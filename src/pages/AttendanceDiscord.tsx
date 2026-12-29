import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { http, useStore } from '../store';
import { LateNotice, StatusPicker } from '../components/DayStatus';
import { CheckBar } from '../components/ModuleHealth';
import { Badge, Modal } from '../components/ui';
import { cohortName, missingStamps, trainerName, type Row } from '../lib/metrics';
import { useContact } from '../lib/fresh';
import { fmtDate, nowIn, relTime, toMinutes } from '../lib/util';
import { noShowAt } from '../lib/attendance';
import { savedMark } from '../lib/dayMarks';
import { awayOn, joinedOn } from '../lib/moves';

/** Training days with no Discord time stamp: counted NCNS automatically; a trainer changes one that had another reason. */
export function NeedsStatusPanel({ limit }: { limit?: number }) {
  const s = useStore();
  const { db } = s;
  const [all, setAll] = useState(false);
  const items = missingStamps(db).filter((m) => s.filters.cohortId === 'all' || m.trainee.cohort_id === s.filters.cohortId);
  if (!db.settings.discord_since) {
    return (
      <div className="card mb" style={{ borderLeft: '3px solid var(--info)', padding: '12px 14px' }}>
        <div className="row wrap"><BellRing size={16} /> <b>Discord time stamps are not connected yet.</b>
        </div>
      </div>
    );
  }
  if (!items.length) return null;
  const leadOf = (m: { trainee: Row }) => db.cohorts.find((c) => c.id === m.trainee.cohort_id)?.lead_trainer_id;
  const mine = items.filter((m) => leadOf(m) === s.me);
  const sorted = [...mine, ...items.filter((m) => leadOf(m) !== s.me)];
  const shown = all || !limit ? sorted : sorted.slice(0, limit);
  return (
    <div className="card mb" style={{ borderLeft: '3px solid var(--warn)', padding: '12px 14px' }}>
      <div className="row between wrap mb">
        <div className="row wrap">
          <BellRing size={16} color="var(--warn)" />
          <b>{items.length} trainee day{items.length === 1 ? '' : 's'} with no Discord time stamp — counted as NCNS automatically</b>
          <span className="small muted">Change any that had another reason.</span>
          {mine.length > 0 && <Badge t="bad">{mine.length} in your cohorts</Badge>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Trainee</th><th>Cohort</th><th>Lead Trainer</th><th>Status</th><th>Change</th></tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={`${m.trainee.id}|${m.date}`}>
                <td className="nowrap">{fmtDate(m.date, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(m.trainee.id)}><b>{m.trainee.full_name}</b></a>{m.trainee.discord_name ? <span className="small muted"> · {m.trainee.discord_name}</span> : null}</td>
                <td className="muted">{cohortName(db, m.trainee.cohort_id)}</td>
                <td>{trainerName(db, leadOf(m))}{leadOf(m) === s.me ? <Badge t="info">You</Badge> : null}</td>
                <td><Badge t="bad">NCNS</Badge>{!m.record && <span className="small muted"> pending</span>}</td>
                <td><StatusPicker trainee={m.trainee} date={m.date} record={m.record} compact /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit && sorted.length > limit && <button className="btn btn-sm mt" onClick={() => setAll(!all)}>{all ? 'Show Less' : `Show All (${sorted.length})`}</button>}
    </div>
  );
}

// ---- Auto-sync from the Discord sheet ------------------------------------------------------------
/** Attendance page: is the Discord sheet syncing on its own, and what needs a trainer today. */
export function AutoSyncBar() {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const [setup, setSetup] = useState(false);
  const last = st.discord_last_sync || '';
  const connected = !!last;
  // Minutes from a reading of the sheet to the time this page's data is from, both by the server's clock. Never to the time
  // now: on a page left open, that counts the hours since it last loaded, and says the sync has stopped when it has not.
  const contact = useContact(db);
  const age = (iso?: string) => (contact.at - Date.parse(iso || '')) / 60000; // NaN = never
  // It is read every 15 minutes, and when that fails the pages that are open start it again: it has stopped after 40.
  const state = !last ? 'off' : age(last) > 40 ? 'stale' : 'live';
  const reading = state === 'stale' && contact.catchingUp && !st.discord_error && !setup;
  const needs = missingStamps(db).length;
  // Set up once: while everything works, nothing shows here; it appears only when something fails.
  // One missed read of the log-outs is made up 15 minutes later, so they count as stopped after an hour without one.
  const noOuts = state === 'live' && !!st.discord_log_error && !(age(st.discord_log_last) < 60);
  if (state === 'live' && !noOuts) return <CheckBar of={['Records Crawler', 'App Crawler', 'Refreshers Crawler']} />; // what the Discord Sheet Crawler finds is what this bar says
  if (reading) return <div className="sync-bar live"><span className="sb-dot" /><div className="sb-main"><b>Reading The Discord Sheet Now</b><span>Last read {relTime(last)}. New times show here in a moment.</span></div></div>;
  return (
    <>
      <div className={`sync-bar ${noOuts ? 'stale' : state}`}>
        <span className="sb-dot" />
        <div className="sb-main">
          <b>{noOuts ? 'Log-Outs Are Not Coming In' : state === 'stale' ? 'Discord Sheet Sync Has Stopped' : 'Discord Sheet Is Not Connected'}</b>
          <span>
            {noOuts && st.discord_log_error}
            {state === 'stale' && <>Last read {relTime(last)}. {st.discord_error}</>}
            {state === 'off' && <>{st.discord_error || 'Add TrainerPulse\'s robot email to the Discord sheet as a Viewer once; it then reads each trainee\'s Time In and Time Out every 15 minutes.'}</>}
          </span>
        </div>
        {needs > 0 && <button className="sb-needs" onClick={() => document.getElementById('needs-status')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{needs} counted NCNS</button>}
        <button className="btn btn-primary" onClick={() => setSetup(true)}>{connected ? 'Fix It' : 'How To Connect'}</button>
      </div>
      {setup && <AutoSyncSetup onClose={() => setSetup(false)} />}
    </>
  );
}

const SHEET_ZONES: [string, string][] = [['America/Los_Angeles', 'Pacific (PST)'], ['America/Denver', 'Mountain (MST)'], ['America/Chicago', 'Central (CST)'], ['America/New_York', 'Eastern (EST)'], ['Asia/Manila', 'Philippines (PHT)']];
const tzName = (z: string) => SHEET_ZONES.find(([k]) => k === z)?.[1] || z;

/** Connect once: a Google service account key, then share the sheet with its email (Viewer). No script in the sheet. */
export function AutoSyncSetup({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const st = s.db.settings;
  const [key, setKey] = useState('');
  const [tabLink, setTabLink] = useState('');
  const [looked, setLooked] = useState<string[]>([]);
  const [noneSaved, setNoneSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [err, setErr] = useState('');
  const email = st.google_sa_email || '';
  const sheetUrl = `https://docs.google.com/spreadsheets/d/${st.discord_sheet_id || '1s2919BfaxPvt3y5EeEfuxJeWpvn2Z0NVoo_tAXOfNOs'}/edit`;
  const saveKey = async () => {
    setErr('');
    try { JSON.parse(key); } catch { return setErr('Paste the whole JSON key file (it starts with {).'); }
    setBusy(true);
    try { await s.saveSettings({ google_sa_key: key.trim() }, 'Service account saved'); setKey(''); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  const saveTab = async () => {
    setErr('');
    const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(tabLink)?.[1];
    const gid = /[#&?]gid=(\d+)/.exec(tabLink)?.[1];
    if (!id || !gid) return setErr('Open the time stamps tab in the sheet, copy the link from the address bar (it ends with #gid=…), and paste it here.');
    try { await s.saveSettings({ discord_sheet_id: id, timesheet_gid: gid, timesheet_tab: '', timesheet_manual: '1' }, 'Time stamps tab saved'); setTabLink(''); } catch (e: any) { setErr(e.message); }
  };
  const pull = async () => {
    setErr(''); setResult(''); setBusy(true);
    try {
      const r = await http<any>('POST', '/api/discord/pull');
      setLooked(r.looked || []); setNoneSaved(!r.saved);
      setResult(`${r.tab ? `Read the "${r.tab}" tab, ` : 'Read '}${r.rows} row(s): ${r.saved} trainee-day time stamp(s) saved${r.skipped_names ? `, ${r.skipped_names} non-trainee name(s) skipped` : ''}.${r.sheet_tz ? ` Times read as ${tzName(r.sheet_tz)} time.` : ''}${r.ncns ? ` ${r.ncns} day(s) with no time stamp counted as NCNS.` : ''}${r.history ? ` ${r.history}` : ''}${r.candidates?.length > 1 ? ` Tabs with time columns: ${r.candidates.join(', ')}.` : ''}`);
      await s.refresh();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Modal title="Connect The Discord Sheet" onClose={onClose} wide footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      <div className="modal-body">
        <p style={{ marginTop: 0 }}>The sheet stays private. TrainerPulse reads it as a read-only Google robot account that you add to the sheet as a <b>Viewer</b>, like adding a person.</p>
        <ol className="setup-steps">
          <li>
            <b>Paste the robot account's key</b>
            {email ? <span><Badge t="good">Saved</Badge> <code>{email}</code>. Paste a new key only to replace it.</span>
              : <span>In Google Cloud (console.cloud.google.com): turn on the <i>Google Sheets API</i>, then <i>IAM &amp; Admin → Service Accounts → Create</i>, open it → <i>Keys → Add key → JSON</i>. Open the downloaded file in Notepad, copy everything, paste it here. The Training Portal's key file works too.</span>}
            <textarea className="input mt" rows={3} placeholder='{"type": "service_account", ...}' value={key} onChange={(e) => setKey(e.target.value)} style={{ fontFamily: 'monospace', fontSize: 13 }} />
            <div className="row mt"><button className="btn btn-primary btn-sm" onClick={saveKey} disabled={busy || !key.trim()}>Save Key</button></div>
          </li>
          <li>
            <b>Add its email to the Discord sheet as Viewer</b>
            <span>The team litigation account opens the sheet → <i>Share</i> → pastes {email ? <code>{email}</code> : 'the email shown after step 1'} → <b>Viewer</b> → untick "Notify people" → Share. General access stays Restricted.</span>
            <div className="row wrap mt">
              {email && <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(email).then(() => s.toast('Email copied'))}>Copy Email</button>}
              <a className="btn btn-sm" href={sheetUrl} target="_blank" rel="noopener">Open Discord Sheet</a>
            </div>
          </li>
          <li>
            <b>Point it at the time stamps tab</b>
            <span>{st.timesheet_gid ? <><Badge t="good">Saved</Badge> {st.timesheet_tab ? `“${st.timesheet_tab}” tab. ` : 'Tab saved. '}Paste a new link only to change it. </> : null}
              Open the Discord sheet, click the tab with the <b>Time In / Time Out</b> time stamps, copy the address bar link and paste it here. TrainerPulse reads that tab and the Discord log.</span>
            <div className="row mt" style={{ flexWrap: 'nowrap' }}>
              <input className="input" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…" value={tabLink} onChange={(e) => setTabLink(e.target.value)} />
              <button className="btn btn-primary btn-sm" onClick={saveTab} disabled={!tabLink.trim()}>Save Tab</button>
            </div>
          </li>
          <li>
            <b>Check it</b>
            <span>After this, TrainerPulse reads the sheet every 15 minutes on its own.</span>
            <div className="row wrap mt">
              <button className="btn btn-primary btn-sm" onClick={pull} disabled={busy || !email}>{busy ? 'Reading…' : 'Check Now'}</button>
              <button className="btn btn-sm" disabled={busy || !email} title="Reads the Discord log tab again from each batch's first day" onClick={async () => { await s.saveSettings({ history_done: '' }, 'Loading history…'); await pull(); }}>Load History Again</button>
              <label className="row small">The sheet's times are in
                <select className="input sm" value={st.sheet_tz || ''} onChange={(e) => s.saveSettings({ sheet_tz: e.target.value }, 'Sheet time zone saved')}>
                  <option value="">Auto (Pacific unless the tab says)</option>
                  {SHEET_ZONES.map(([z, n]) => <option key={z} value={z}>{n}</option>)}
                </select>
              </label>
            </div>
            {st.history_note && !result && <div className="small muted mt">{st.history_note}</div>}
            {result && <div className="mt"><Badge t="good">Connected</Badge> {result}</div>}
            {looked.length > 0 && <details className="mt" open={noneSaved}><summary className="small"><b>What TrainerPulse found in each tab</b></summary>
              <ul className="small muted" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{looked.map((l) => <li key={l}>{l}</li>)}</ul></details>}
          </li>
        </ol>
        {err && <div style={{ color: 'var(--bad)', fontWeight: 700 }}>{err}</div>}
        <p className="small muted">Read-only: TrainerPulse never changes the sheet. Only trainees are kept; staff rows are ignored.</p>
      </div>
    </Modal>
  );
}

// ---- Today's watch: who came in late and who did not come in -------------------------------------
const hm12 = (hm: string) => { const m = toMinutes(hm); if (Number.isNaN(m)) return hm; const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`; };

/** Attendance page: late arrivals and no-shows for today, measured against each batch's hours and the time for a no-show (noShowAt). */
export function TodayWatch({ isTrainingDay, shiftOf }: { isTrainingDay: (cohort: Row | undefined, date: string) => boolean; shiftOf: (cohort: Row | undefined, date: string) => { from: string; to: string; stage: string } | null }) {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const tz = st.attendance_tz || 'America/New_York';
  let now: { date: string; hm: string };
  try { now = nowIn(tz); } catch { now = nowIn('America/New_York'); }
  const grace = Number(st.late_grace) || 0;
  const lateAfter = /^\d{2}:\d{2}$/.test(st.late_after || '') ? st.late_after : '';

  const cohorts = new Map(db.cohorts.map((c) => [c.id, c]));
  const people = db.trainees
    .filter((t) => t.deployment_status === 'In Training' && (s.filters.cohortId === 'all' || t.cohort_id === s.filters.cohortId))
    .filter((t) => isTrainingDay(cohorts.get(t.cohort_id), now.date) && !awayOn(t, now.date));
  const hoursOf = new Map(db.cohorts.map((c) => [c.id, shiftOf(c, now.date)])), by = (t: Row) => noShowAt(st, hoursOf.get(t.cohort_id)?.from);
  const cutoff = people.map(by).sort()[0] || '', past = now.hm >= cutoff;
  const rec = (t: Row) => db.attendance_records.find((a) => a.trainee_id === t.id && a.date === now.date) || null;
  /** Moved here from another batch, with no log-in here yet: which day they start is not known, so nothing is assumed. */
  const starting = (t: Row) => !!joinedOn(t) && !db.attendance_records.some((a) => a.trainee_id === t.id && a.time_in && a.date >= joinedOn(t));

  const late: { t: Row; r: Row; mins: number }[] = [], noShow: { t: Row; r: Row | null }[] = [], notYet: Row[] = [], absent: { t: Row; r: Row }[] = [];
  let onTime = 0;
  for (const t of people) {
    const r = rec(t);
    if (!r || (r.status === 'Absent' && !r.org_status && !r.time_in)) { if (now.hm >= by(t) && (r || !starting(t))) noShow.push({ t, r }); else notYet.push(t); continue; }
    if (r.status === 'Absent' || r.status === 'Excused') { absent.push({ t, r }); continue; } // NCNS, sick leave, OOO, an outage
    const from = hoursOf.get(t.cohort_id)?.from, start = from || lateAfter;
    const mins = r.time_in && start ? toMinutes(r.time_in) - toMinutes(start) - (from ? grace : 0) : 0;
    if (r.status === 'Late' || (mins > 0 && r.source !== 'manual')) late.push({ t, r, mins: Math.max(mins, 0) });
    else onTime++;
  }
  late.sort((a, b) => b.mins - a.mins);

  if (!people.length) return null;

  return (
    <div className="card mb watch">
      <div className="card-head">
        <h2><BellRing size={17} /> Today's Watch · Late &amp; Did Not Come In</h2>
      </div>
      <div className="watch-grid">
        <div className="watch-col bad">
          <div className="wc-head"><span className="wc-n">{noShow.length + absent.length}</span> Did Not Come In{!past && <span className="small muted"> · checked after {hm12(cutoff)}</span>}</div>
          {noShow.map(({ t, r }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)} · no time stamp · NCNS</div></span>
              <StatusPicker trainee={t} date={now.date} record={r} compact />
            </div>
          ))}
          {absent.map(({ t, r }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}</div></span>
              <Badge t={r.status === 'Excused' ? 'info' : 'bad'}>{savedMark(r).value}</Badge>
              {r.source === 'auto' && <StatusPicker trainee={t} date={now.date} record={r} compact />}
            </div>
          ))}
          {!noShow.length && !absent.length && <div className="small muted">{past && !notYet.length ? 'Everyone came in.' : 'Nobody yet.'}</div>}
        </div>
        <div className="watch-col warn">
          <div className="wc-head"><span className="wc-n">{late.length}</span> Late</div>
          {late.map(({ t, r, mins }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}{r.time_in ? ` · in at ${hm12(r.time_in)}` : ''}</div></span>
              <Badge t="warn">{mins ? `${mins >= 60 ? `${Math.floor(mins / 60)}h ` : ''}${mins % 60}m late` : 'Late'}</Badge>
              <LateNotice trainee={t} record={r} />
            </div>
          ))}
          {!late.length && <div className="small muted">No late arrivals.</div>}
        </div>
        <div className="watch-col">
          <div className="wc-head"><span className="wc-n">{notYet.length}</span> Not In Yet</div>
          {notYet.map((t) => (
            <div key={t.id} className="wc-row"><span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}{now.hm >= by(t) ? ' · no log-in in this batch yet' : ''}</div></span></div>
          ))}
          {!notYet.length && <div className="small muted">{past ? 'Anyone missing is under Did Not Come In.' : 'Everyone is in.'}</div>}
          <div className="wc-ok"><b>{onTime}</b> on time</div>
        </div>
      </div>
    </div>
  );
}
