import { useEffect, useState } from 'react';
import { Activity, KeyRound, LogOut, MonitorSmartphone } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge } from '../components/ui';
import { relTime } from '../lib/util';
import type { Row } from '../lib/metrics';

const Err = ({ msg }: { msg: string }) => (msg ? <div style={{ color: 'var(--bad)', fontWeight: 600, marginBottom: 12 }}>{msg}</div> : null);

/** The only gate: the shared team password. The device then stays signed in until it is signed out in Settings. */
export function TeamPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try { await http('POST', '/api/auth/enter', { password }); onDone(); } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--bg)' }}>
      <form className="card" style={{ width: '100%', maxWidth: 400, padding: 28 }} onSubmit={submit}>
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <span className="brand-logo"><Activity size={18} strokeWidth={2.6} /></span>
          <b style={{ fontSize: 20 }}>TrainerPulse</b>
        </div>
        <label className="field" style={{ marginBottom: 12 }}>
          <span>Team password</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus required />
        </label>
        <Err msg={err} />
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Opening…' : 'Open TrainerPulse'}</button>
        <p className="small muted" style={{ marginTop: 12 }}>Enter it once on this device. It stays open until it's signed out in Settings.</p>
      </form>
    </div>
  );
}

export async function signOut() {
  if (!window.confirm('Sign this device out? The team password will be needed to open TrainerPulse again.')) return;
  await http('POST', '/api/auth/logout').catch(() => {});
  window.location.reload();
}
export const SignOutButton = () => (
  <button className="icon-btn" onClick={signOut} title="Sign this device out" aria-label="Sign this device out"><LogOut size={16} /></button>
);

/** Portal Sync & Settings: signed-in devices (sign any of them out) and the team password. */
export function TeamAccess() {
  const s = useStore();
  const [devices, setDevices] = useState<Row[] | null>(null);
  const [pw, setPw] = useState<Row>({ current: '', password: '', confirm: '' });
  const [err, setErr] = useState('');
  useEffect(() => { http<Row[]>('GET', '/api/auth/devices').then(setDevices).catch((e) => setErr(e.message)); }, []);

  const signOutDevice = async (device: string, label: string) => {
    const password = window.prompt(`Sign out ${label}?\n\nEnter the team password to confirm:`);
    if (!password) return;
    try { setDevices(await http<Row[]>('POST', '/api/auth/revoke', { device, password })); s.toast('Signed out'); } catch (x: any) { s.toast(x.message, 'error'); }
  };
  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (pw.password !== pw.confirm) return setErr('The two new passwords are different.');
    try {
      await http('POST', '/api/auth/team-password', { current: pw.current, password: pw.password });
      setPw({ current: '', password: '', confirm: '' });
      setDevices(await http<Row[]>('GET', '/api/auth/devices'));
      s.toast('Team password changed. Every other device is signed out.');
    } catch (x: any) { setErr(x.message); }
  };
  const others = (devices || []).filter((d) => !d.current).length;

  return (
    <div className="card mb">
      <div className="card-head"><h2><MonitorSmartphone size={17} /> Team access</h2></div>
      <div className="card-body">
        <div className="section-head row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <b>Signed-in devices</b>
          {others > 0 && <button className="btn btn-sm" onClick={() => signOutDevice('others', `all ${others} other device(s)`)}>Sign out all other devices</button>}
        </div>
        <div className="table-wrap mb">
          <table className="table">
            <thead><tr><th>Device</th><th>Signed in</th><th>Last used</th><th /></tr></thead>
            <tbody>
              {(devices || []).map((d) => (
                <tr key={d.id}>
                  <td><b>{d.device || 'Device'}</b> {d.current && <Badge t="good">This device</Badge>}</td>
                  <td>{d.created_at ? new Date(d.created_at).toLocaleString() : '—'}</td>
                  <td className="muted">{d.last_seen ? relTime(d.last_seen) : '—'}</td>
                  <td className="nowrap">{!d.current && <button className="btn btn-sm" onClick={() => signOutDevice(d.id, d.device || 'this device')}>Sign out</button>}</td>
                </tr>
              ))}
              {devices && !devices.length && <tr><td colSpan={4} className="muted">No devices signed in (sign-in is off on this test server).</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="section-head" style={{ marginBottom: 8 }}><b><KeyRound size={15} /> Change the team password</b></div>
        <p className="small muted" style={{ marginBottom: 10 }}>Every other device is signed out and needs the new password.</p>
        <form onSubmit={change} className="form-grid">
          <label className="field"><span>Current team password</span><input className="input" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" required /></label>
          <label className="field"><span>New password (10+ characters)</span><input className="input" type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoComplete="new-password" required /></label>
          <label className="field"><span>New password again</span><input className="input" type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" required /></label>
          {err && <div className="full" style={{ color: 'var(--bad)', fontWeight: 600 }}>{err}</div>}
          <div className="full"><button className="btn btn-primary">Change team password</button></div>
        </form>
      </div>
    </div>
  );
}
