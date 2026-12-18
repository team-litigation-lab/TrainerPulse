import { useMemo, useState } from 'react';
import { BellRing, Upload } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Modal } from '../components/ui';
import { cohortName, missingStamps, trainerName, type Row } from '../lib/metrics';
import { fmtDate } from '../lib/util';
import { ORG_STATUSES, extractStamps, statusOfOrg, type SheetRow } from '../lib/attendance';

/** The status dropdown for a day with no Discord time stamp: the org sheet's absences first. */
export function StatusPicker({ trainee, date, record, compact }: { trainee: Row; date: string; record: Row | null; compact?: boolean }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const set = async (org: string) => {
    if (!org) return;
    setBusy(true);
    const data = { status: statusOfOrg(org) || 'Absent', org_status: org, source: 'manual', logged_by_trainer_id: s.me };
    const ok = record ? await s.update('attendance_records', record.id, data, { silent: true }) : await s.create('attendance_records', { trainee_id: trainee.id, date, ...data }, { silent: true });
    if (ok) s.toast(`${trainee.full_name} · ${fmtDate(date)}: ${org}`);
    setBusy(false);
  };
  return (
    <select className="input" style={{ maxWidth: compact ? 190 : 240, borderColor: 'var(--bad)' }} value="" disabled={busy} onChange={(e) => set(e.target.value)} aria-label={`Status for ${trainee.full_name} on ${date}`}>
      <option value="">Set status…</option>
      <optgroup label="Absent">{ORG_STATUSES.Absent.map((o) => <option key={o}>{o}</option>)}</optgroup>
      <optgroup label="Was there (no time stamp)">{[...ORG_STATUSES.Present, ...ORG_STATUSES.Late].map((o) => <option key={o}>{o}</option>)}</optgroup>
    </select>
  );
}

/** Trainees with no Discord time stamp and no status: every trainer sees them, their own cohorts first. */
export function NeedsStatusPanel({ limit }: { limit?: number }) {
  const s = useStore();
  const { db } = s;
  const [all, setAll] = useState(false);
  const items = missingStamps(db).filter((m) => s.filters.cohortId === 'all' || m.trainee.cohort_id === s.filters.cohortId);
  if (!db.settings.discord_since) {
    return (
      <div className="card mb" style={{ borderLeft: '3px solid var(--info)', padding: '12px 14px' }}>
        <div className="row wrap"><BellRing size={16} /> <b>Discord time stamps are not connected yet.</b>
          <span className="muted small">Import the Discord attendance sheet (button above) or set up its 15-minute sync in Portal Sync &amp; Settings. Then any trainee with no time stamp is flagged here for a status.</span>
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
    <div className="card mb" style={{ borderLeft: '3px solid var(--bad)', padding: '12px 14px' }}>
      <div className="row between wrap mb">
        <div className="row wrap">
          <BellRing size={16} color="var(--bad)" />
          <b>{items.length} trainee day{items.length === 1 ? '' : 's'} with no Discord time stamp — set a status</b>
          {mine.length > 0 && <Badge t="bad">{mine.length} in your cohorts</Badge>}
        </div>
        <span className="small muted">No time in on the Discord sheet by {db.settings.no_stamp_after || '10:00'} ({(db.settings.attendance_tz || 'America/New_York').replace('America/New_York', 'Eastern')}). Choose NCNS, RL, EOP, Sick Leave or Absent with Notif — or Present / Late if they forgot to post.</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Trainee</th><th>Cohort</th><th>Lead Trainer</th><th>Status</th></tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={`${m.trainee.id}|${m.date}`}>
                <td className="nowrap">{fmtDate(m.date, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(m.trainee.id)}><b>{m.trainee.full_name}</b></a>{m.trainee.discord_name ? <span className="small muted"> · {m.trainee.discord_name}</span> : null}</td>
                <td className="muted">{cohortName(db, m.trainee.cohort_id)}</td>
                <td>{trainerName(db, leadOf(m))}{leadOf(m) === s.me ? <Badge t="info">You</Badge> : null}</td>
                <td><StatusPicker trainee={m.trainee} date={m.date} record={m.record} compact /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit && sorted.length > limit && <button className="btn btn-sm mt" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${sorted.length}`}</button>}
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
        {raw && <button className="btn btn-sm" onClick={() => { setRaw(''); setMap({}); }}>Clear</button>}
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
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const hookUrl = `${window.location.origin}/api/hooks/discord-attendance`;
  const save = async () => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: form.attendance_tz }); } catch { return setErr('Time zone must be an IANA name, e.g. America/New_York or Asia/Manila.'); }
    for (const k of ['late_after', 'no_stamp_after'] as const) if (form[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(form[k])) return setErr('Times are HH:MM, 24-hour (e.g. 08:00).');
    setErr('');
    await s.saveSettings(form, 'Discord sheet settings saved');
  };
  const generate = async () => {
    if (st.discord_sheet_key_masked && !window.confirm('Make a new sheet key? The old key stops working, so the Google script needs the new one.')) return;
    try {
      const r = await http<{ key: string }>('POST', '/api/settings/discord-key');
      setKey(r.key);
      await s.refresh();
    } catch (e: any) { s.toast(e.message, 'error'); }
  };
  return (
    <div className="card mb">
      <div className="card-head"><h2>Discord attendance sheet</h2>{st.discord_last_import ? <Badge t="good">Last import {new Date(st.discord_last_import).toLocaleString()}</Badge> : <Badge t="warn">Not connected yet</Badge>}</div>
      <div className="card-body">
        <p className="small muted" style={{ marginTop: 0 }}>
          Trainees' exact time stamps come from the Discord attendance sheet. You only need <b>view</b> access to it: a small Google script in <b>your own</b> Google account reads it every 15 minutes and sends the rows here (nothing in the sheet changes).
          Only trainees are kept. Anyone in training with no time stamp by the cut-off is flagged on Home and Attendance so a trainer sets NCNS, RL, EOP, Sick Leave or Absent with Notif.
        </p>
        <ol className="small" style={{ paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Click <b>Generate sheet key</b> below and copy the key (it's shown once).</li>
          <li>Open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → New project</a> and paste <a href="/discord-attendance-sync.gs" target="_blank" rel="noopener">this script</a> (it already points at the Discord sheet and at this TrainerPulse).</li>
          <li>⚙ Project Settings → Script properties → add <code>TRAINERPULSE_KEY</code> = the key.</li>
          <li>Run <code>setUp</code> once and allow the permissions. It syncs now, then every 15 minutes.</li>
        </ol>
        <div className="row wrap mb">
          <button className="btn" onClick={generate}><KeyIcon /> {st.discord_sheet_key_masked ? 'Make a new sheet key' : 'Generate sheet key'}</button>
          {st.discord_sheet_key_masked && !key && <span className="small muted">Current key {st.discord_sheet_key_masked}</span>}
          {key && <span className="row"><code style={{ userSelect: 'all', padding: '4px 8px', background: 'var(--surface-2)', borderRadius: 6 }}>{key}</code><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(key).then(() => s.toast('Key copied'))}>Copy</button></span>}
        </div>
        <div className="small muted mb">The script sends to <code>{hookUrl}</code></div>
        <div className="form-grid">
          <label className="field"><span>Sheet time zone</span><input className="input" value={form.attendance_tz} onChange={(e) => setForm({ ...form, attendance_tz: e.target.value })} /></label>
          <label className="field"><span>Late after (HH:MM, blank = never)</span><input className="input" value={form.late_after} placeholder="08:00" onChange={(e) => setForm({ ...form, late_after: e.target.value })} /></label>
          <label className="field"><span>Flag "no time stamp" after (HH:MM)</span><input className="input" value={form.no_stamp_after} placeholder="10:00" onChange={(e) => setForm({ ...form, no_stamp_after: e.target.value })} /></label>
        </div>
        {err && <div className="small" style={{ color: 'var(--bad)', marginTop: 8 }}>{err}</div>}
        <button className="btn btn-primary mt" onClick={save}>Save</button>
      </div>
    </div>
  );
}
const KeyIcon = () => <span aria-hidden>🔑</span>;
