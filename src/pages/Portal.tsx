import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, KeyRound, PlugZap, RefreshCw, RotateCw, Save, ShieldCheck, Webhook } from 'lucide-react';
import { useStore } from '../store';
import { DiscordSheetCard } from './AttendanceDiscord';
import { Badge, Card, Empty, Switch } from '../components/ui';
import { fmtStamp, relTime } from '../lib/util';

const RULES: { dir: 'Inbound (Portal → TrainerPulse)' | 'Outbound (TrainerPulse → Portal)'; key: string; label: string; hint: string }[] = [
  { dir: 'Inbound (Portal → TrainerPulse)', key: 'sync_in_rosters', label: 'Auto-import new Cohorts and Trainee Rosters', hint: 'Matched on external_portal_id — no manual double entry.' },
  { dir: 'Inbound (Portal → TrainerPulse)', key: 'sync_in_assessments', label: 'Pull LMS Assessment Scores', hint: 'Assessment, mock call / simulation and QA scores.' },
  { dir: 'Inbound (Portal → TrainerPulse)', key: 'sync_in_attendance', label: 'Pull portal Attendance / Check-ins', hint: 'Imported records are tagged with source = portal.' },
  { dir: 'Inbound (Portal → TrainerPulse)', key: 'sync_in_feedback', label: 'Ingest Trainee Feedback Form responses', hint: 'Responses land directly in the Feedback Logs.' },
  { dir: 'Outbound (TrainerPulse → Portal)', key: 'sync_out_deployment', label: 'Push trainee Deployment Status', hint: 'Ready for Production, Deployed and Dropped/Attrited.' },
  { dir: 'Outbound (TrainerPulse → Portal)', key: 'sync_out_action_plans', label: 'Publish approved Personalized Action Plans', hint: 'Only plans with “Visible on Trainee Portal” toggled ON.' },
  { dir: 'Outbound (TrainerPulse → Portal)', key: 'sync_out_resources', label: 'Push Management Updates / curriculum links', hint: 'Only resources flagged “Push to trainee-facing Portal”.' },
];

export default function Portal() {
  const s = useStore();
  const { db } = s;
  const st = db.settings;
  const [form, setForm] = useState({ portal_base_url: st.portal_base_url || '', portal_api_token: '', portal_webhook_secret: '', passing_threshold: st.passing_threshold || '80', currency_symbol: st.currency_symbol || '$' });
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('');
  const logs = [...db.portal_sync_logs].filter((l) => !filter || l.status === filter || l.direction === filter).sort((a, b) => b.synced_at.localeCompare(a.synced_at));
  const connected = st.portal_connected === '1';
  const live = st.portal_api_mode === 'live';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^https?:\/\/\S+$/i.test(form.portal_base_url.trim())) return setErr('Portal Base URL must be a valid http(s) URL.');
    const th = Number(form.passing_threshold);
    if (!(th >= 0 && th <= 100)) return setErr('Passing threshold must be between 0 and 100.');
    if (!form.currency_symbol.trim()) return setErr('Currency symbol is required.');
    setErr('');
    await s.saveSettings({ ...form, portal_base_url: form.portal_base_url.trim() });
    setForm((f) => ({ ...f, portal_api_token: '', portal_webhook_secret: '' }));
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Portal Sync &amp; Settings</h1>
          <p>Keep TrainerPulse wired to the Company / Trainee Portal — connection, two-way sync rules and the audit log.</p>
        </div>
        <div className="row">
          <Badge t={connected ? 'good' : 'bad'}>{connected ? '● Connected' : '● Disconnected'}</Badge>
          <Badge t={live ? 'purple' : 'warn'} title="Set PORTAL_API_MODE to live in wrangler.jsonc to switch">{live ? 'Live API mode' : 'Mock adapter mode'}</Badge>
          <button className="btn" onClick={s.testConnection} disabled={s.syncing}><PlugZap size={14} /> Test Connection</button>
          <button className="btn btn-primary" onClick={() => s.syncNow()} disabled={s.syncing}><RefreshCw size={14} className={s.syncing ? 'spin' : ''} /> {s.syncing ? 'Syncing…' : 'Sync Now'}</button>
        </div>
      </div>

      <DiscordSheetCard />

      {!live && (
        <div className="card mb" style={{ borderColor: 'var(--warn)' }}>
          <div className="card-body small">
            <b>Mock adapter is active.</b> Sync, Test Connection and the audit log all work, but no data leaves TrainerPulse and inbound data is simulated. To connect the real portal, set <code>PORTAL_API_MODE</code> to <code>live</code> in <code>wrangler.jsonc</code> — the endpoints are defined in <code>worker/services/portalApi.ts</code>.
          </div>
        </div>
      )}

      <div className="grid g2 mb">
        <Card title="Connection & Auth" icon={<KeyRound size={15} />}>
          <form className="form-grid" onSubmit={save} noValidate>
            <div className="field full"><label htmlFor="p-url">Portal Base URL</label><input id="p-url" className="input" value={form.portal_base_url} onChange={(e) => setForm({ ...form, portal_base_url: e.target.value })} placeholder="https://portal.yourcompany.com" /></div>
            <div className="field"><label htmlFor="p-tok">API Key / Bearer Token</label><input id="p-tok" className="input" type="password" autoComplete="new-password" value={form.portal_api_token} onChange={(e) => setForm({ ...form, portal_api_token: e.target.value })} placeholder={st.portal_api_token_masked || 'Not set'} /><span className="small faint">Stored server-side and never sent back to the browser. Leave blank to keep the current key.</span></div>
            <div className="field"><label htmlFor="p-sec">Webhook Secret</label><input id="p-sec" className="input" type="password" autoComplete="new-password" value={form.portal_webhook_secret} onChange={(e) => setForm({ ...form, portal_webhook_secret: e.target.value })} placeholder={st.portal_webhook_secret_masked || 'Not set'} /><span className="small faint">Signs inbound webhooks (HMAC-SHA256).</span></div>
            <div className="field"><label htmlFor="p-th">Passing threshold (%)</label><input id="p-th" className="input" type="number" min={0} max={100} value={form.passing_threshold} onChange={(e) => setForm({ ...form, passing_threshold: e.target.value })} /></div>
            <div className="field"><label htmlFor="p-cur">Currency symbol</label><input id="p-cur" className="input" maxLength={4} value={form.currency_symbol} onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })} /></div>
            {err && <div className="full" style={{ color: 'var(--bad)' }} role="alert">{err}</div>}
            <div className="full row between">
              <label className="row"><Switch on={st.sso_enabled === '1'} label="SSO / Shared Login" onChange={(v) => s.saveSettings({ sso_enabled: v }, v ? 'Portal SSO enabled' : 'Portal SSO disabled')} /> <ShieldCheck size={14} /> SSO / Shared Login <span className="small faint">trainers sign in with their portal account</span></label>
              <button className="btn btn-primary" type="submit"><Save size={14} /> Save Settings</button>
            </div>
          </form>
        </Card>

        <Card title="Two-Way Sync Rules" icon={<RotateCw size={15} />}>
          {(['Inbound (Portal → TrainerPulse)', 'Outbound (TrainerPulse → Portal)'] as const).map((dir) => (
            <div key={dir} style={{ marginBottom: 10 }}>
              <div className="row small strong muted" style={{ margin: '2px 0 4px' }}>{dir.startsWith('In') ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />} {dir}</div>
              {RULES.filter((r) => r.dir === dir).map((r) => (
                <div key={r.key} className="row between" style={{ padding: '6px 0' }}>
                  <div><div>{r.label}</div><div className="small faint">{r.hint}</div></div>
                  <Switch on={st[r.key] === '1'} label={r.label} onChange={(v) => s.saveSettings({ [r.key]: v }, `${r.label}: ${v ? 'on' : 'off'}`)} />
                </div>
              ))}
            </div>
          ))}
          <div className="small muted row" style={{ alignItems: 'flex-start' }}><Webhook size={14} style={{ flex: 'none', marginTop: 2 }} /><span>Webhook endpoint for the portal: <code>POST {window.location.origin}/api/webhooks/portal</code> with header <code>x-portal-signature</code>.</span></div>
        </Card>
      </div>

      <Card
        flush
        title="Sync Health & Audit Log"
        actions={
          <select className="input sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter log">
            <option value="">All entries</option><option value="inbound">Inbound</option><option value="outbound">Outbound</option><option value="success">Success</option><option value="partial">Partial</option><option value="error">Error</option>
          </select>
        }
      >
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Timestamp</th><th>Direction</th><th>Entity Type</th><th className="num">Records Synced</th><th>Status</th><th>Details</th><th /></tr></thead>
            <tbody>
              {!logs.length && <tr><td colSpan={7}><Empty>No sync activity yet — press Sync Now to run the first sync.</Empty></td></tr>}
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{fmtStamp(l.synced_at)} <span className="small faint">· {relTime(l.synced_at)}</span></td>
                  <td><Badge t={l.direction === 'inbound' ? 'info' : 'purple'}>{l.direction === 'inbound' ? 'Inbound' : 'Outbound'}</Badge></td>
                  <td>{l.entity_type}</td>
                  <td className="num">{l.records_processed}</td>
                  <td><Badge t={{ success: 'good', partial: 'warn', error: 'bad' }[l.status as string]}>{l.status[0].toUpperCase() + l.status.slice(1)}</Badge></td>
                  <td style={l.status === 'error' ? { color: 'var(--bad)' } : undefined}>{l.message}</td>
                  <td>{l.status !== 'success' && <button className="btn btn-sm" disabled={s.syncing} onClick={() => s.syncNow(undefined, l.id)}><RotateCw size={12} /> Retry</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
