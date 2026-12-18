import { useEffect, useState } from 'react';
import { KeyRound, LogOut, MonitorSmartphone } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Modal } from '../components/ui';
import { relTime } from '../lib/util';
import type { Row } from '../lib/metrics';

const Err = ({ msg }: { msg: string }) => (msg ? <div style={{ color: 'var(--bad)', fontWeight: 600, marginBottom: 12 }}>{msg}</div> : null);

/** The only gate: the shared team password. The device then stays signed in until it is signed out in Settings. */
export function TeamPassword({ onDone }: { onDone: () => void }) {
  // Trainers sign in with their Training Portal username and password; the team password is for admins.
  const [mode, setMode] = useState<'portal' | 'team'>('portal');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (mode === 'portal') await http('POST', '/api/auth/portal', { username, password });
      else await http('POST', '/api/auth/enter', { password });
      onDone();
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  const flip = () => { setMode(mode === 'portal' ? 'team' : 'portal'); setErr(''); setPassword(''); };
  return (
    <div className="gate-page">
      <form className="card gate-card" onSubmit={submit}>
        <div className="row" style={{ gap: 14, marginBottom: 20 }}>
          <span className="brand-plate gate"><img src="/lsh-mark.png" alt="LSH" /></span>
          <span className="brand-title dark"><span className="bt-top">Legal Support Help</span><span className="bt-main">TrainerPulse</span></span>
        </div>
        {mode === 'portal' ? (
          <>
            <div className="muted" style={{ marginBottom: 12 }}>Use your Training Portal log in.</div>
            <label className="field" style={{ marginBottom: 12 }}>
              <span>Portal Username</span>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
            </label>
            <label className="field" style={{ marginBottom: 12 }}>
              <span>Portal Password</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
          </>
        ) : (
          <label className="field" style={{ marginBottom: 12 }}>
            <span>Team password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus required />
          </label>
        )}
        <Err msg={err} />
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign In'}</button>
        <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={flip}>
          {mode === 'portal' ? 'Admin? Use the team password' : 'Trainer? Use your Portal log in'}
        </button>
      </form>
    </div>
  );
}

export async function signOut() {
  if (!window.confirm('Sign out of TrainerPulse on this device?')) return;
  await http('POST', '/api/auth/logout').catch(() => {});
  window.location.reload();
}
export const SignOutButton = () => (
  <button className="icon-btn" onClick={signOut} title="Sign this device out" aria-label="Sign this device out"><LogOut size={16} /></button>
);

/** Portal Sync & Settings: who is signed in, plus two buttons to change the password or the Lead PIN. */
export function TeamAccess() {
  const s = useStore();
  const [devices, setDevices] = useState<Row[] | null>(null);
  const [dialog, setDialog] = useState<'' | 'password' | 'pin'>('');
  useEffect(() => { http<Row[]>('GET', '/api/auth/devices').then(setDevices).catch(() => setDevices([])); }, []);

  const signOutDevice = async (device: string, label: string) => {
    const pin = window.prompt(`Sign out ${label}?\n\nEnter the Lead PIN to confirm:`);
    if (!pin) return;
    try { setDevices(await http<Row[]>('POST', '/api/auth/revoke', { device, pin })); s.toast('Signed out'); } catch (x: any) { s.toast(x.message, 'error'); }
  };
  const others = (devices || []).filter((d) => !d.current).length;

  return (
    <div className="card mb">
      <div className="card-head">
        <h2><MonitorSmartphone size={17} /> Team Access</h2>
        <span className="row">
          <button className="btn btn-sm" onClick={() => setDialog('password')}><KeyRound size={14} /> Change Password</button>
          <button className="btn btn-sm" onClick={() => setDialog('pin')}><KeyRound size={14} /> Change Lead PIN</button>
        </span>
      </div>
      <div className="card-body">
        <div className="row between mb">
          <b>{devices ? `${devices.length} device${devices.length === 1 ? '' : 's'} signed in` : 'Loading…'}</b>
          {others > 0 && <button className="btn btn-sm" onClick={() => signOutDevice('others', `all ${others} other device(s)`)}>Sign Out All Others</button>}
        </div>
        <div className="device-list">
          {(devices || []).map((d) => (
            <div key={d.id} className="device">
              <MonitorSmartphone size={20} className="faint" />
              <div className="grow"><b>{d.who || 'Device'}</b> <span className="muted">· {d.device || 'Device'}</span> {d.current && <Badge t="good">This device</Badge>}<div className="small muted">Last used {d.last_seen ? relTime(d.last_seen) : '—'}</div></div>
              {!d.current && <button className="btn btn-sm" onClick={() => signOutDevice(d.id, d.device || 'this device')}><LogOut size={13} /> Sign Out</button>}
            </div>
          ))}
          {devices && !devices.length && <div className="muted">No devices signed in.</div>}
        </div>
      </div>
      {dialog && <ChangeSecret kind={dialog} onClose={() => setDialog('')} onDone={async () => { setDialog(''); setDevices(await http<Row[]>('GET', '/api/auth/devices').catch(() => [])); }} />}
    </div>
  );
}

/** One small dialog for either secret: the Lead PIN to approve, then the new value (with a show toggle instead of typing it twice). */
function ChangeSecret({ kind, onClose, onDone }: { kind: 'password' | 'pin'; onClose: () => void; onDone: () => void }) {
  const s = useStore();
  const [pin, setPin] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const isPw = kind === 'password';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      if (isPw) await http('POST', '/api/auth/team-password', { pin, password: next });
      else await http('POST', '/api/auth/lead-pin', { current: pin, pin: next });
      s.toast(isPw ? 'Team password changed. Other devices must sign in again.' : 'Lead PIN changed');
      onDone();
    } catch (x: any) { setErr(x.message); }
  };
  return (
    <Modal title={isPw ? 'Change Team Password' : 'Change Lead PIN'} onClose={onClose}>
      <form className="modal-body" onSubmit={submit}>
        <label className="field mb"><span>Current Lead PIN</span><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" autoFocus required /></label>
        <label className="field mb">
          <span>{isPw ? 'New team password (10+ characters)' : 'New Lead PIN (8–12 digits)'}</span>
          <span className="row" style={{ flexWrap: 'nowrap' }}>
            <input className="input" type={show ? 'text' : 'password'} inputMode={isPw ? undefined : 'numeric'} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
            <button type="button" className="btn" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
        {isPw && <p className="small muted">Every other device will need the new password.</p>}
        <Err msg={err} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary">{isPw ? 'Save Password' : 'Save PIN'}</button>
        </div>
      </form>
    </Modal>
  );
}
