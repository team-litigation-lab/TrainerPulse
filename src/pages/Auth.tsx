import { useEffect, useState } from 'react';
import { KeyRound, LogOut, MonitorSmartphone, Pencil } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge, Modal } from '../components/ui';
import { relTime } from '../lib/util';
import type { Row } from '../lib/metrics';

const Err = ({ msg }: { msg: string }) => (msg ? <div style={{ color: 'var(--bad)', fontWeight: 600, marginBottom: 12 }}>{msg}</div> : null);

type SignInTrainer = { id: number; name: string; role: string; registered: boolean };

export function TeamPassword({ onDone }: { onDone: () => void }) {
  // Trainers sign in with their name and own password (registered once with the team password); admins use the team password.
  const [mode, setMode] = useState<'signin' | 'register' | 'team'>('signin');
  const [list, setList] = useState<SignInTrainer[]>([]);
  const [trainerId, setTrainerId] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [teamPw, setTeamPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { http<SignInTrainer[]>('GET', '/api/auth/trainers').then(setList).catch(() => setList([])); }, []);
  const go = (m: typeof mode) => { setMode(m); setErr(''); setPassword(''); setConfirm(''); setTeamPw(''); };
  const choices = list.filter((t) => (mode === 'register' ? !t.registered : true));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'register' && password !== confirm) return setErr('The two passwords do not match.');
    setBusy(true);
    setErr('');
    try {
      if (mode === 'team') await http('POST', '/api/auth/enter', { password: teamPw });
      else if (mode === 'register') await http('POST', '/api/auth/register', { trainer_id: Number(trainerId), team_password: teamPw, password });
      else await http('POST', '/api/auth/signin', { trainer_id: Number(trainerId), password });
      onDone();
    } catch (x: any) {
      setErr(x.message);
      if (x?.status === 409 && mode === 'signin') go('register');
    }
    setBusy(false);
  };
  const pick = (v: string) => {
    setTrainerId(v);
    const t = list.find((x) => String(x.id) === v);
    if (t && mode === 'signin' && !t.registered) { go('register'); setTrainerId(v); }
  };
  const nameField = (
    <label className="field" style={{ marginBottom: 12 }}>
      <span>Your Name</span>
      <select className="input" value={trainerId} onChange={(e) => pick(e.target.value)} required autoFocus>
        <option value="">Choose your name…</option>
        {choices.map((t) => <option key={t.id} value={t.id}>{t.name}{mode === 'signin' && !t.registered ? ' (not registered yet)' : ''}</option>)}
      </select>
    </label>
  );
  const pw = (label: string, v: string, set: (x: string) => void, ac: string) => (
    <label className="field" style={{ marginBottom: 12 }}>
      <span>{label}</span>
      <input className="input" type="password" value={v} onChange={(e) => set(e.target.value)} autoComplete={ac} required />
    </label>
  );
  return (
    <div className="gate-page">
      <form className="card gate-card" onSubmit={submit}>
        <div className="row" style={{ gap: 14, marginBottom: 20 }}>
          <span className="brand-plate gate"><img src="/lsh-mark.png" alt="LSH" /></span>
          <span className="brand-title dark"><span className="bt-top">Legal Support Help</span><span className="bt-main">TrainerPulse</span></span>
        </div>
        {mode === 'signin' && <>{nameField}{pw('Your Password', password, setPassword, 'current-password')}</>}
        {mode === 'register' && <>
          <div className="muted" style={{ marginBottom: 12 }}>First time? Set your own password. You only do this once.</div>
          {nameField}
          {pw('Team Password (to confirm you are on the team)', teamPw, setTeamPw, 'off')}
          {pw('Create Your Password (8+ characters)', password, setPassword, 'new-password')}
          {pw('Type It Again', confirm, setConfirm, 'new-password')}
        </>}
        {mode === 'team' && pw('Team password', teamPw, setTeamPw, 'current-password')}
        <Err msg={err} />
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>
          {busy ? 'Please wait…' : mode === 'register' ? 'Register & Sign In' : 'Sign In'}
        </button>
        <div className="row" style={{ justifyContent: 'center', gap: 16, marginTop: 12 }}>
          {mode !== 'signin' && <button type="button" className="link-btn small" onClick={() => go('signin')}>Back to sign in</button>}
          {mode === 'signin' && <button type="button" className="link-btn small" onClick={() => go('register')}>First time? Register</button>}
          {mode !== 'team' && <button type="button" className="link-btn small" onClick={() => go('team')}>Admin? Team password</button>}
        </div>
        {mode === 'signin' && <div className="small muted" style={{ textAlign: 'center', marginTop: 10 }}>Forgot your password? Ask Matt to reset it.</div>}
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
  const [dialog, setDialog] = useState<'' | 'password' | 'pin' | 'mine'>('');
  const [logins, setLogins] = useState<SignInTrainer[] | null>(null);
  useEffect(() => { http<Row[]>('GET', '/api/auth/devices').then(setDevices).catch(() => setDevices([])); }, []);
  useEffect(() => { http<SignInTrainer[]>('GET', '/api/auth/trainers').then(setLogins).catch(() => setLogins([])); }, []);
  const resetLogin = async (t: Row) => {
    const pin = window.prompt(`Reset ${t.name}'s password?\n\n${t.name} will be signed out everywhere and registers a new password at the sign-in screen.\n\nEnter the Lead PIN to confirm:`);
    if (!pin) return;
    try { setLogins(await http<SignInTrainer[]>('POST', '/api/auth/reset-trainer', { trainer_id: t.id, pin })); s.toast(`${t.name}'s password was reset`); setDevices(await http<Row[]>('GET', '/api/auth/devices').catch(() => [])); } catch (x: any) { s.toast(x.message, 'error'); }
  };

  const signOutDevice = async (device: string, label: string) => {
    const pin = window.prompt(`Sign out ${label}?\n\nEnter the Lead PIN to confirm:`);
    if (!pin) return;
    try { setDevices(await http<Row[]>('POST', '/api/auth/revoke', { device, pin })); s.toast('Signed out'); } catch (x: any) { s.toast(x.message, 'error'); }
  };
  const others = (devices || []).filter((d) => !d.current).length;

  return (
    <div className="card mb">
      <div className="card-head wrap">
        <h2><MonitorSmartphone size={17} /> Team Access</h2>
        <span className="row wrap">
          {s.db.signed_in_as ? <button className="btn btn-sm" onClick={() => setDialog('mine')}><KeyRound size={14} /> Change My Password</button> : null}
          <button className="btn btn-sm" onClick={() => setDialog('password')}><KeyRound size={14} /> Change Team Password</button>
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
        <div className="row between mb mt"><b>Trainers</b></div>
        <div className="device-list">
          {[...s.db.trainers].sort((a, b) => b.is_active - a.is_active || a.id - b.id).map((t) => {
            const registered = logins?.some((l) => l.id === t.id && l.registered);
            return (
              <div key={t.id} className="device">
                <KeyRound size={20} className="faint" />
                <div className="grow"><b>{t.name}</b> {!t.is_active ? <Badge>Not Active</Badge> : registered ? <Badge t="good">Registered</Badge> : logins && <Badge t="warn">Not registered yet</Badge>}</div>
                <span className="row wrap">
                  {registered && <button className="btn btn-sm" onClick={() => resetLogin(t)}>Reset Password</button>}
                  <button className="btn btn-sm" onClick={() => s.openForm('trainer', t)}><Pencil size={13} /> Edit</button>
                </span>
              </div>
            );
          })}
        </div>
        <p className="small muted mt">Each trainer registers once at the sign-in screen (“First time? Register”) with the team password, then signs in with their own password. Forgot it? Reset it here with the Lead PIN. Someone left the team? Untick Active under Edit.</p>
      </div>
      {dialog && <ChangeSecret kind={dialog} onClose={() => setDialog('')} onDone={async () => { setDialog(''); setDevices(await http<Row[]>('GET', '/api/auth/devices').catch(() => [])); }} />}
    </div>
  );
}

/** One small dialog for either secret: the Lead PIN to approve, then the new value (with a show toggle instead of typing it twice). */
function ChangeSecret({ kind, onClose, onDone }: { kind: 'password' | 'pin' | 'mine'; onClose: () => void; onDone: () => void }) {
  const s = useStore();
  const [pin, setPin] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const isPw = kind === 'password', mine = kind === 'mine';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      if (mine) await http('POST', '/api/auth/my-password', { current: pin, password: next });
      else if (isPw) await http('POST', '/api/auth/team-password', { pin, password: next });
      else await http('POST', '/api/auth/lead-pin', { current: pin, pin: next });
      s.toast(mine ? 'Your password was changed' : isPw ? 'Team password changed. Admin devices must sign in again.' : 'Lead PIN changed');
      onDone();
    } catch (x: any) { setErr(x.message); }
  };
  return (
    <Modal title={mine ? 'Change My Password' : isPw ? 'Change Team Password' : 'Change Lead PIN'} onClose={onClose}>
      <form className="modal-body" onSubmit={submit}>
        <label className="field mb"><span>{mine ? 'Current password' : 'Current Lead PIN'}</span><input className="input" type="password" inputMode={mine ? undefined : 'numeric'} value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" autoFocus required /></label>
        <label className="field mb">
          <span>{mine ? 'New password (8+ characters)' : isPw ? 'New team password (10+ characters)' : 'New Lead PIN (8–12 digits)'}</span>
          <span className="row" style={{ flexWrap: 'nowrap' }}>
            <input className="input" type={show ? 'text' : 'password'} inputMode={isPw || mine ? undefined : 'numeric'} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
            <button type="button" className="btn" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
        {isPw && <p className="small muted">Admin devices will need the new password. Trainers keep their own passwords.</p>}
        <Err msg={err} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary">{isPw || mine ? 'Save Password' : 'Save PIN'}</button>
        </div>
      </form>
    </Modal>
  );
}
