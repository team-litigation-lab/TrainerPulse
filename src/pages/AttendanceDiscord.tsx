import { useMemo, useState } from 'react';
import { BellRing, Clock, Upload } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Modal } from '../components/ui';
import { cohortName, missingStamps, nowIn, trainerName, type Row } from '../lib/metrics';
import { fmtDate, todayStr } from '../lib/util';
import { extractStamps, type SheetRow } from '../lib/attendance';
import { overridesOf, stageOn, statusPatch, type TraineeStatus } from '../lib/program';

/** The only statuses a trainer sets by hand; everything else comes from the Discord time stamps (no stamp = NCNS). */
export const MANUAL_STATUSES = ['Sick Leave', 'RL', 'EOP', 'Endorsed to Client'] as const;

/** Changes a day counted NCNS (or any day) to Sick Leave, RL, EOP or Endorsed to Client. RL, EOP and Endorsed also end the trainee's training. */
export function StatusPicker({ trainee, date, record, compact }: { trainee: Row; date: string; record: Row | null; compact?: boolean }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const set = async (st: string) => {
    if (!st) return;
    const leaves = st !== 'Sick Leave';
    if (leaves && !window.confirm(`${trainee.full_name}: ${st} from ${fmtDate(date)}? This ends their training in TrainerPulse.`)) return;
    setBusy(true);
    let ok = true;
    if (st === 'Endorsed to Client') {
      // Endorsed: no longer expected in training, so an automatic NCNS for that day goes away.
      if (record?.source === 'auto') ok = await http('DELETE', `/api/attendance_records/${record.id}`).then(() => true, (e) => { s.toast(e.message, 'error'); return false; });
    } else {
      const data = { status: 'Absent', org_status: st, source: 'manual', logged_by_trainer_id: s.me || null };
      ok = !!(record ? await s.update('attendance_records', record.id, data, { silent: true }) : await s.create('attendance_records', { trainee_id: trainee.id, date, ...data }, { silent: true }));
    }
    if (ok && leaves) {
      const c = s.db.cohorts.find((x) => x.id === trainee.cohort_id);
      ok = !!(await s.update('trainees', trainee.id, { ...statusPatch(trainee, c, st as TraineeStatus), exit_date: date }, { silent: true }));
    }
    if (ok) s.toast(`${trainee.full_name} · ${fmtDate(date)}: ${st}`);
    if (ok && st === 'Endorsed to Client') await s.refresh();
    setBusy(false);
  };
  return (
    <select className="input" style={{ maxWidth: compact ? 190 : 240 }} value="" disabled={busy} onChange={(e) => set(e.target.value)} aria-label={`Change status for ${trainee.full_name} on ${date}`}>
      <option value="">Change to…</option>
      {MANUAL_STATUSES.map((o) => <option key={o}>{o}</option>)}
    </select>
  );
}

/** Training days with no Discord time stamp: counted NCNS automatically; a trainer changes one only for Sick Leave, RL, EOP or Endorsed. */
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
          <span className="small muted">Change one only if it was Sick Leave, RL, EOP or Endorsed to Client.</span>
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

// ---- Import from the Discord sheet ---------------------------------------------------------------
/** Splits pasted cells (tab-separated, as copied from Google Sheets) or a CSV file into rows. */
function parseTable(text: string): string[][] {
  const tab = text.split(/\r?\n/, 1)[0].includes('\t');
  if (tab) return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t'));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
const GUESS: Record<string, RegExp> = {
  name: /^(trainee ?)?(full ?)?name$|display ?name|user ?name|member|author|discord ?name|nickname|^user$/i,
  timestamp: /time ?stamp|date ?time|^date$|^time$|logged ?at|posted|sent/i,
  text: /message|content|^text$|activity|action|remarks|^status$|log ?type|in ?\/ ?out/i,
  role: /^role$|position|designation|^type$|department|^team$/i,
};

export function DiscordImport({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const { db } = s;
  const [raw, setRaw] = useState('');
  const [map, setMap] = useState<Record<string, number | ''>>({});
  const [busy, setBusy] = useState(false);
  const table = useMemo(() => (raw.trim() ? parseTable(raw) : []), [raw]);
  const head = table[0] || [];
  const col = (k: string): number | '' => (k in map ? map[k] : (() => { const i = head.findIndex((h) => GUESS[k].test(String(h).trim())); return i < 0 ? '' : i; })());
  const rows: SheetRow[] = useMemo(() => {
    const n = col('name'), t = col('timestamp'), x = col('text'), r = col('role');
    if (n === '' || t === '') return [];
    return table.slice(1).map((c) => ({ name: c[n] ?? '', timestamp: c[t] ?? '', ...(x !== '' ? { text: c[x] ?? '' } : {}), ...(r !== '' ? { role: c[r] ?? '' } : {}) }));
  }, [table, map]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(() => (rows.length ? extractStamps(rows, db.trainees as any, db.settings.attendance_tz || 'America/New_York') : null), [rows, db.trainees, db.settings.attendance_tz]);

  const readFile = (f?: File) => f && f.text().then((t) => { setRaw(t); setMap({}); });
  const save = async () => {
    setBusy(true);
    try {
      const r = await http<Row>('POST', '/api/attendance/discord', { rows });
      await s.refresh();
      s.toast(`Saved ${r.saved} trainee time stamp day${r.saved === 1 ? '' : 's'} from the Discord sheet${r.skipped_names ? ` · ${r.skipped_names} non-trainee name(s) skipped` : ''}`);
      onClose();
    } catch (e: any) { s.toast(e.message, 'error'); }
    setBusy(false);
  };
  const pick = (k: string, label: string, optional?: boolean) => (
    <label className="field">
      <span>{label}{optional ? ' (optional)' : ''}</span>
      <select className="input" value={col(k)} onChange={(e) => setMap({ ...map, [k]: e.target.value === '' ? '' : Number(e.target.value) })}>
        <option value="">{optional ? '— None —' : '— Choose a column —'}</option>
        {head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    </label>
  );

  return (
    <Modal title="Import time stamps from the Discord attendance sheet" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !preview?.days.length} onClick={save}>{busy ? 'Saving…' : `Save ${preview?.days.length || 0} trainee day${preview?.days.length === 1 ? '' : 's'}`}</button></>}>
      <div className="modal-body" style={{ maxHeight: '70vh', overflow: 'auto' }}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Open the Discord sheet, select the rows (with the header row) and copy, then paste here — or use File → Download → CSV and upload it.
        Only <b>trainees</b> are kept: a name must match a trainee in TrainerPulse (or their Discord Name). Each trainee's exact first time stamp of the day becomes Time In; a log-out message (or the day's last time stamp) becomes Time Out.
      </p>
      <div className="row wrap mb">
        <label className="btn"><Upload size={14} /> Upload CSV<input type="file" accept=".csv,text/csv,.tsv,text/plain" hidden onChange={(e) => readFile(e.target.files?.[0])} /></label>
        {raw && <button className="btn btn-sm" onClick={() => { setRaw(''); setMap({}); }}>Clear All</button>}
      </div>
      <textarea className="input" rows={6} placeholder="Paste the copied cells here…" value={raw} onChange={(e) => { setRaw(e.target.value); setMap({}); }} style={{ fontFamily: 'monospace', fontSize: 12 }} />
      {head.length > 0 && (
        <div className="form-grid mt">
          {pick('name', 'Name column')}
          {pick('timestamp', 'Time stamp column')}
          {pick('text', 'Message column', true)}
          {pick('role', 'Role column', true)}
        </div>
      )}
      {preview && (
        <div className="mt">
          <div className="row wrap">
            <Badge t="good">{preview.days.length} trainee day{preview.days.length === 1 ? '' : 's'}</Badge>
            <Badge t="info">{preview.used} trainee row{preview.used === 1 ? '' : 's'}</Badge>
            {preview.skipped.length > 0 && <Badge t="warn">{preview.skipped.length} non-trainee name{preview.skipped.length === 1 ? '' : 's'} skipped</Badge>}
            {preview.notTrainees > 0 && <Badge>{preview.notTrainees} row(s) with a non-trainee role</Badge>}
            {preview.unreadable > 0 && <Badge t="bad">{preview.unreadable} unreadable time stamp(s)</Badge>}
          </div>
          {preview.skipped.length > 0 && (
            <p className="small muted">
              Skipped (not matched to a trainee): {preview.skipped.slice(0, 12).map((x) => x.name).join(', ')}{preview.skipped.length > 12 ? ', …' : ''}.
              If one of these is a trainee, add it as their <b>Discord Name</b> on the trainee's record.
            </p>
          )}
          {preview.days.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 220 }}>
              <table className="table">
                <thead><tr><th>Date</th><th>Trainee</th><th>Time In</th><th>Time Out</th></tr></thead>
                <tbody>
                  {[...preview.days].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60).map((d) => (
                    <tr key={`${d.trainee_id}|${d.date}`}><td>{d.date}</td><td>{db.trainees.find((t) => t.id === d.trainee_id)?.full_name}</td><td>{d.time_in}</td><td>{d.time_out || '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      </div>
    </Modal>
  );
}

// ---- Settings: the Discord sheet's 15-minute sync -------------------------------------------------
export function DiscordSheetCard() {
  const s = useStore();
  const st = s.db.settings;
  const [form, setForm] = useState({ attendance_tz: st.attendance_tz || 'America/New_York', late_after: st.late_after || '', no_stamp_after: st.no_stamp_after || '10:00' });
  const [setup, setSetup] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: form.attendance_tz }); } catch { return setErr('Time zone must be an IANA name, e.g. America/New_York or Asia/Manila.'); }
    for (const k of ['late_after', 'no_stamp_after'] as const) if (form[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(form[k])) return setErr('Times are HH:MM, 24-hour (e.g. 08:00).');
    setErr('');
    await s.saveSettings(form, 'Discord sheet settings saved');
  };

  return (
    <div className="card mb">
      <div className="card-head"><h2>Discord attendance sheet</h2>{st.google_sa_email && st.discord_last_sync ? <Badge t="good">Auto-sync on</Badge> : st.discord_last_import ? <Badge t="warn">Manual imports only</Badge> : <Badge t="warn">Not connected yet</Badge>}</div>
      <div className="card-body">
        <div className="row wrap mb">
          <button className="btn btn-primary" onClick={() => setSetup(true)}>{st.google_sa_email ? 'Discord Sheet Connection' : 'Connect Discord Sheet'}</button>
          {st.discord_last_sync && <span className="small muted">Last auto-sync {new Date(st.discord_last_sync).toLocaleString()}</span>}
          {st.google_sa_email && <span className="small muted">Reads as {st.google_sa_email}</span>}
        </div>
        <div className="form-grid">
          <label className="field"><span>Sheet time zone</span><input className="input" value={form.attendance_tz} onChange={(e) => setForm({ ...form, attendance_tz: e.target.value })} /></label>
          <label className="field"><span>Late after (HH:MM, blank = never)</span><input className="input" value={form.late_after} placeholder="08:00" onChange={(e) => setForm({ ...form, late_after: e.target.value })} /></label>
          <label className="field"><span>Flag "no time stamp" after (HH:MM)</span><input className="input" value={form.no_stamp_after} placeholder="10:00" onChange={(e) => setForm({ ...form, no_stamp_after: e.target.value })} /></label>
        </div>
        {err && <div className="small" style={{ color: 'var(--bad)', marginTop: 8 }}>{err}</div>}
        <button className="btn btn-primary mt" onClick={save}>Save Changes</button>
      </div>
      {setup && <AutoSyncSetup onClose={() => setSetup(false)} />}
    </div>
  );
}

// ---- Auto-sync from the Discord sheet ------------------------------------------------------------
const ago = (iso?: string) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** Attendance page: is the Discord sheet syncing on its own, and what needs a trainer today. */
export function AutoSyncBar({ onManual }: { onManual: () => void }) {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const [setup, setSetup] = useState(false);
  const last = st.discord_last_sync || '';
  const mins = last ? (Date.now() - Date.parse(last)) / 60000 : Infinity;
  const connected = !!last;
  const state = !last ? 'off' : st.discord_error || mins > 40 ? 'stale' : 'live';
  const needs = missingStamps(db).length;
  // Set up once: while the sheet syncs, nothing shows here (the connection lives in Portal Sync & Settings); it appears only if syncing stops.
  if (state === 'live') return null;
  return (
    <>
      <div className={`sync-bar ${state}`}>
        <span className="sb-dot" />
        <div className="sb-main">
          <b>{state === 'stale' ? 'Discord Sheet Sync Has Stopped' : 'Discord Sheet Is Not Connected'}</b>
          <span>
            {state === 'stale' && <>{st.discord_error || `Last read ${ago(last)}.`}</>}
            {state === 'off' && <>{st.discord_error || 'Add TrainerPulse\'s robot email to the Discord sheet as a Viewer once; it then reads each trainee\'s Time In and Time Out every 15 minutes.'}</>}
          </span>
        </div>
        {needs > 0 && <button className="sb-needs" onClick={() => document.getElementById('needs-status')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{needs} counted NCNS</button>}
        {<button className="btn btn-primary" onClick={() => setSetup(true)}>{connected ? 'Fix It' : 'How To Connect'}</button>}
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
              Open the Discord sheet, click the tab with the <b>Time In / Time Out</b> time stamps, copy the address bar link and paste it here. TrainerPulse reads only that tab.</span>
            <div className="row mt" style={{ flexWrap: 'nowrap' }}>
              <input className="input" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…" value={tabLink} onChange={(e) => setTabLink(e.target.value)} />
              <button className="btn btn-primary btn-sm" onClick={saveTab} disabled={!tabLink.trim()}>Save Tab</button>
            </div>
          </li>
          <li>
            <b>Check it</b>
            <span>After this, TrainerPulse reads the time stamps tab every 15 minutes on its own.</span>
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
const toMin = (hm: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const hm12 = (hm: string) => { const m = toMin(hm); if (Number.isNaN(m)) return hm; const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`; };

/** Attendance page: late arrivals and no-shows for today, measured against the late and no-show cut-offs. */
export function TodayWatch({ isTrainingDay, shiftOf }: { isTrainingDay: (cohort: Row | undefined, date: string) => boolean; shiftOf: (cohort: Row | undefined, date: string) => { from: string; to: string; stage: string } | null }) {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const tz = st.attendance_tz || 'America/New_York';
  let now: { date: string; hm: string };
  try { now = nowIn(tz); } catch { now = nowIn('America/New_York'); }
  const grace = Number(st.late_grace) || 0;
  const lateAfter = /^\d{2}:\d{2}$/.test(st.late_after || '') ? st.late_after : '';
  const cutoff = /^\d{2}:\d{2}$/.test(st.no_stamp_after || '') ? st.no_stamp_after : '10:00';
  const past = now.hm >= cutoff;

  const cohorts = new Map(db.cohorts.map((c) => [c.id, c]));
  const people = db.trainees
    .filter((t) => t.deployment_status === 'In Training' && (s.filters.cohortId === 'all' || t.cohort_id === s.filters.cohortId))
    .filter((t) => isTrainingDay(cohorts.get(t.cohort_id), now.date));
  const rec = (t: Row) => db.attendance_records.find((a) => a.trainee_id === t.id && a.date === now.date) || null;

  const late: { t: Row; r: Row; mins: number }[] = [], noShow: { t: Row; r: Row | null }[] = [], notYet: Row[] = [], absent: { t: Row; r: Row }[] = [];
  let onTime = 0;
  for (const t of people) {
    const r = rec(t);
    if (r?.time_in) {
      const start = shiftOf(cohorts.get(t.cohort_id), now.date)?.from || lateAfter;
      const mins = start ? toMin(r.time_in) - toMin(start) - (start === lateAfter ? 0 : grace) : 0;
      if (mins > 0 || r.status === 'Late') late.push({ t, r, mins: Math.max(mins, 0) });
      else onTime++;
    } else if (r && (r.org_status || r.status !== 'Absent')) {
      if (r.status === 'Absent') absent.push({ t, r }); else if (r.status === 'Late') late.push({ t, r, mins: 0 }); else onTime++;
    } else if (past) noShow.push({ t, r });
    else notYet.push(t);
  }
  late.sort((a, b) => b.mins - a.mins);


  if (!people.length) return null;

  return (
    <div className="card mb watch">
      <div className="card-head">
        <h2><BellRing size={17} /> Today's Watch · Late &amp; Did Not Come In</h2>
        <span className="row small">
          <ShiftMenu />
        </span>
      </div>
      <div className="watch-grid">
        <div className="watch-col bad">
          <div className="wc-head"><span className="wc-n">{noShow.length}</span> Did Not Come In{!past && <span className="small muted"> · checked after {hm12(cutoff)}</span>}</div>
          {noShow.map(({ t, r }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)} · no time stamp · NCNS</div></span>
              <StatusPicker trainee={t} date={now.date} record={r} compact />
            </div>
          ))}
          {absent.map(({ t, r }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}</div></span>
              <Badge t="bad">{r.org_status || 'Absent'}</Badge>
              {r.source === 'auto' && <StatusPicker trainee={t} date={now.date} record={r} compact />}
            </div>
          ))}
          {!noShow.length && !absent.length && <div className="small muted">{past ? 'Everyone came in.' : 'Nobody yet.'}</div>}
        </div>
        <div className="watch-col warn">
          <div className="wc-head"><span className="wc-n">{late.length}</span> Late</div>
          {late.map(({ t, r, mins }) => (
            <div key={t.id} className="wc-row">
              <span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}{r.time_in ? ` · in at ${hm12(r.time_in)}` : ''}</div></span>
              <Badge t="warn">{mins ? `${mins >= 60 ? `${Math.floor(mins / 60)}h ` : ''}${mins % 60}m late` : r.org_status || 'Late'}</Badge>
            </div>
          ))}
          {!late.length && <div className="small muted">No late arrivals.</div>}
        </div>
        <div className="watch-col">
          <div className="wc-head"><span className="wc-n">{notYet.length}</span> Not In Yet</div>
          {notYet.map((t) => (
            <div key={t.id} className="wc-row"><span className="grow"><b className="link" onClick={() => s.openTrainee(t.id)}>{t.full_name}</b><div className="small muted">{cohortName(db, t.cohort_id)}</div></span></div>
          ))}
          {!notYet.length && <div className="small muted">{past ? 'Cut-off passed: anyone missing is under Did Not Come In.' : 'Everyone is in.'}</div>}
          <div className="wc-ok"><b>{onTime}</b> on time</div>
        </div>
      </div>
    </div>
  );
}

const SHIFT_TIMES = Array.from({ length: 37 }, (_, i) => { const m = 300 + i * 30; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }); // 5:00 AM – 11:00 PM

/** "Edit Shift": a dropdown with each active batch's module today and its start / end times (Eastern), saved to that batch's Training Days. */
function ShiftMenu() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const today = nowIn(s.db.settings.attendance_tz || 'America/New_York').date;
  const rows = s.db.cohorts.filter((c) => c.status === 'Active').map((c) => ({ c, at: stageOn(c, today) })).filter((x) => x.at);
  const save = async (c: Row, key: string, patch: { from?: string; to?: string }) => {
    const ov: any = overridesOf(c);
    await s.update('cohorts', c.id, { schedule: JSON.stringify({ ...ov, [key]: { ...(ov[key] || {}), ...patch } }) }, { toast: `${c.name}: shift saved` });
  };
  return (
    <span style={{ position: 'relative' }}>
      <button className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}><Clock size={13} /> Edit Shift</button>
      {open && (
        <div className="popover" style={{ width: 340, padding: 12 }}>
          <div className="small muted mb">Today's shift per batch (Eastern). Late counts after the start time. Saved in that batch's Training Days.</div>
          {!rows.length && <div className="small muted">No batch has training today.</div>}
          {rows.map(({ c, at }) => (
            <div key={c.id} style={{ marginBottom: 10 }}>
              <div><b>{c.name}</b> <span className="small muted">· {at!.stage.name}</span></div>
              <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <select className="input sm" aria-label={`${c.name} shift start`} value={at!.stage.from} onChange={(e) => save(c, at!.stage.key, { from: e.target.value })}>
                {SHIFT_TIMES.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}
              </select>
              <span className="small">to</span>
              <select className="input sm" aria-label={`${c.name} shift end`} value={at!.stage.to} onChange={(e) => save(c, at!.stage.key, { to: e.target.value })}>
                {SHIFT_TIMES.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}
              </select>
              </div>
            </div>
          ))}
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm" onClick={() => setOpen(false)}>Done</button></div>
        </div>
      )}
    </span>
  );
}
