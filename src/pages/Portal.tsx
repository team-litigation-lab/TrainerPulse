import { useState } from 'react';
import { RefreshCw, RotateCw, Save, ShieldCheck } from 'lucide-react';
import { http, useStore } from '../store';
import { five } from '../lib/scorecard';
import { TeamAccess } from './Auth';
import { ModuleHealth } from '../components/ModuleHealth';
import { Badge, Card, Empty } from '../components/ui';
import { fmtStamp, relTime } from '../lib/util';

export default function Portal() {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const [filter, setFilter] = useState('');
  const logs = [...db.portal_sync_logs].filter((l) => !filter || l.status === filter).sort((a, b) => b.synced_at.localeCompare(a.synced_at)).slice(0, 50);
  const lsh = st.portal_api_mode === 'lsh';
  const [ignore, setIgnore] = useState<string>(st.portal_ignore ?? 'matt, mitch, matt2, lei2');
  const [gen, setGen] = useState({ passing_threshold: st.passing_threshold || '80', currency_symbol: st.currency_symbol || '$' });
  const [dis, setDis] = useState({ attendance_tz: st.attendance_tz || 'America/New_York', late_grace: st.late_grace || '0', no_stamp_after: st.no_stamp_after || '10:00' });
  const discordOk = !!st.discord_last_sync && !st.discord_error;

  const saveDiscord = async () => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: dis.attendance_tz }); } catch { return s.toast('Time zone must be like America/New_York or Asia/Manila', 'error'); }
    if (!/^\d{1,3}$/.test(dis.late_grace)) return s.toast('Grace is a number of minutes', 'error');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dis.no_stamp_after)) return s.toast('No-show time is HH:MM, 24-hour', 'error');
    await s.saveSettings(dis, 'Attendance settings saved');
  };
  const readNow = async () => {
    try { await http('POST', '/api/discord/pull'); await s.refresh(); s.toast('Discord sheet read'); } catch (e: any) { s.toast(e.message, 'error'); await s.refresh(); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Setup</div>
          <h1>Portal Sync &amp; Settings</h1>
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={() => s.syncNow()} disabled={s.syncing}><RefreshCw size={14} className={s.syncing ? 'spin' : ''} /> {s.syncing ? 'Syncing…' : 'Sync Now'}</button>
        </div>
      </div>

      <TeamAccess />

      <div className="grid g2 mb">
        <Card title="Training Portal" icon={<RotateCw size={15} />} actions={<Badge t={lsh && st.portal_connected === '1' ? 'good' : 'warn'}>{lsh ? (st.portal_connected === '1' ? 'Syncing automatically' : 'Waiting for first sync') : 'Not connected'}</Badge>}>
          <p style={{ marginTop: 0 }}>Approved trainees and their batches come from the Training Portal every 15 minutes. Nothing to set up.</p>
          {st.portal_last_sync && <p className="small muted">Last synced {relTime(st.portal_last_sync)}</p>}
          <label className="field"><span>Portal logins to leave out (trainer test accounts)</span>
            <span className="row" style={{ flexWrap: 'nowrap' }}>
              <input className="input" value={ignore} onChange={(e) => setIgnore(e.target.value)} />
              <button className="btn" onClick={() => s.saveSettings({ portal_ignore: ignore }, 'Saved')}><Save size={14} /> Save</button>
            </span>
          </label>
        </Card>

        <Card title="Discord Attendance Sheet" icon={<RotateCw size={15} />} actions={<Badge t={discordOk ? 'good' : 'warn'}>{discordOk ? 'Reading automatically' : 'Not readable yet'}</Badge>}>
          {discordOk
            ? <p style={{ marginTop: 0 }}>Time In and Time Out are read every 15 minutes{st.timesheet_tab ? <> from the <b>{st.timesheet_tab}</b> tab</> : ''}. Last read {relTime(st.discord_last_sync)}.</p>
            : <div className="watch-note" style={{ margin: '0 0 12px', borderRadius: 8 }}>{st.discord_error || 'Not read yet.'}</div>}
          <div className="form-grid">
            <label className="field"><span>Sheet time zone</span><input className="input" value={dis.attendance_tz} onChange={(e) => setDis({ ...dis, attendance_tz: e.target.value })} /></label>
            <label className="field"><span>Grace minutes before Late</span><input className="input" inputMode="numeric" value={dis.late_grace} onChange={(e) => setDis({ ...dis, late_grace: e.target.value })} /></label>
            <label className="field"><span>Did not come in after (HH:MM)</span><input className="input" value={dis.no_stamp_after} onChange={(e) => setDis({ ...dis, no_stamp_after: e.target.value })} /></label>
          </div>
          <p className="small muted">Late is measured from each batch's shift: 8:00–5:00 in Foundational, 8:00–12:00 from Litigation on. Change them in Attendance → Expected Hours, or for one batch in Training Days.</p>
          <div className="row"><button className="btn btn-primary" onClick={saveDiscord}><Save size={14} /> Save</button><button className="btn" onClick={readNow}><RefreshCw size={14} /> Read Now</button></div>
        </Card>
      </div>

      <Card title="General" icon={<ShieldCheck size={15} />} className="mb">
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <label className="field"><span>Passing score (%), {five(Number(gen.passing_threshold) || 0)} out of 5</span><input className="input" type="number" min={0} max={100} style={{ width: 120 }} value={gen.passing_threshold} onChange={(e) => setGen({ ...gen, passing_threshold: e.target.value })} /></label>
          <label className="field"><span>Currency symbol</span><input className="input" maxLength={4} style={{ width: 120 }} value={gen.currency_symbol} onChange={(e) => setGen({ ...gen, currency_symbol: e.target.value })} /></label>
          <button className="btn btn-primary" onClick={() => s.saveSettings(gen, 'Saved')}><Save size={14} /> Save</button>
        </div>
      </Card>

      <ModuleHealth of="att_crawl_results" />

      <Card flush title="Sync History" actions={
        <select className="input sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter log">
          <option value="">All</option><option value="success">Success</option><option value="partial">Partial</option><option value="error">Error</option>
        </select>}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>What</th><th className="num">Records</th><th>Status</th><th>Details</th></tr></thead>
            <tbody>
              {!logs.length && <tr><td colSpan={5}><Empty>No syncs yet.</Empty></td></tr>}
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{fmtStamp(l.synced_at)} <span className="small faint">· {relTime(l.synced_at)}</span></td>
                  <td>{l.entity_type}</td>
                  <td className="num">{l.records_processed}</td>
                  <td><Badge t={{ success: 'good', partial: 'warn', error: 'bad' }[l.status as string]}>{l.status[0].toUpperCase() + l.status.slice(1)}</Badge></td>
                  <td style={l.status === 'error' ? { color: 'var(--bad)' } : undefined}>{l.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
