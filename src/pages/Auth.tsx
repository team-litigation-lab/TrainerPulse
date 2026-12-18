import { useEffect, useState } from 'react';
import { Activity, KeyRound, LogOut, UserPlus } from 'lucide-react';
import { http, useStore } from '../store';
import { Badge } from '../components/ui';
import { relTime } from '../lib/util';
import type { Row } from '../lib/metrics';

const TRAINERS_ON_SETUP = ['Matt', 'Mitch', 'Lei', 'Mikee'];

function Shell({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--bg)' }}>
      <div className="card" style={{ width: '100%', maxWidth: 420, padding: 28 }}>
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <span className="brand-logo"><Activity size={18} strokeWidth={2.6} /></span>
          <b style={{ fontSize: 20 }}>TrainerPulse</b>
        </div>
        <h1 style={{ marginBottom: 4 }}>{title}</h1>
        {sub && <p className="muted" style={{ marginBottom: 18 }}>{sub}</p>}
        {children}
      </div>
    </div>
  );
}
const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="field" style={{ marginBottom: 12 }}><span>{label}</span><input className="input" {...p} /></label>
);
const Err = ({ msg }: { msg: string }) => (msg ? <div style={{ color: 'var(--bad)', fontWeight: 600, marginBottom: 12 }}>{msg}</div> : null);

/** Sign in, or (first run only) create the Lead's account with the setup code. */
export function SignIn({ setupNeeded, onDone }: { setupNeeded: boolean; onDone: () => void }) {
  const [f, setF] = useState<Row>({ email: '', password: '', name: '', setup_code: '', trainer: 'Matt' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (setupNeeded) {
        if (f.password !== f.confirm) throw new Error('The two passwords are different.');
        await http('POST', '/api/auth/setup', { setup_code: f.setup_code, name: f.name, email: f.email, password: f.password, trainer_id: TRAINERS_ON_SETUP.indexOf(f.trainer) + 1 || null });
      } else await http('POST', '/api/auth/login', { email: f.email, password: f.password });
      onDone();
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  if (setupNeeded) {
    return (
      <Shell title="Set up TrainerPulse" sub="First time only: create the Lead's login with the setup code. After this, the Lead adds each trainer's login in Portal Sync & Settings.">
        <form onSubmit={submit}>
          <Field label="Setup code" value={f.setup_code} onChange={set('setup_code')} autoComplete="off" required />
          <Field label="Your name" value={f.name} onChange={set('name')} autoComplete="name" required />
          <label className="field" style={{ marginBottom: 12 }}><span>You are</span>
            <select className="input" value={f.trainer} onChange={set('trainer')}>{TRAINERS_ON_SETUP.map((t) => <option key={t}>{t}</option>)}</select>
          </label>
          <Field label="Email" type="email" value={f.email} onChange={set('email')} autoComplete="username" required />
          <Field label="Password (10+ characters, letters and numbers)" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required />
          <Field label="Password again" type="password" value={f.confirm || ''} onChange={set('confirm')} autoComplete="new-password" required />
          <Err msg={err} />
          <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Setting up…' : 'Create Lead login'}</button>
        </form>
      </Shell>
    );
  }
  return (
    <Shell title="Sign in" sub="For the training team. Ask your Lead if you don't have a login yet.">
      <form onSubmit={submit}>
        <Field label="Email" type="email" value={f.email} onChange={set('email')} autoComplete="username" autoFocus required />
        <Field label="Password" type="password" value={f.password} onChange={set('password')} autoComplete="current-password" required />
        <Err msg={err} />
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </Shell>
  );
}

/** Change password: forced after a temporary password, or from the sidebar. */
export function ChangePassword({ forced, onDone, onCancel }: { forced?: boolean; onDone: () => void; onCancel?: () => void }) {
  const [f, setF] = useState<Row>({ current: '', password: '', confirm: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (f.password !== f.confirm) return setErr('The two new passwords are different.');
    setBusy(true);
    try { await http('POST', '/api/auth/password', { current: f.current, password: f.password }); onDone(); } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <Shell title={forced ? 'Choose your password' : 'Change password'} sub={forced ? 'You signed in with a temporary password. Choose your own to continue.' : undefined}>
      <form onSubmit={submit}>
        <Field label={forced ? 'Temporary password' : 'Current password'} type="password" value={f.current} onChange={set('current')} autoComplete="current-password" required />
        <Field label="New password (10+ characters, letters and numbers)" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required />
        <Field label="New password again" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required />
        <Err msg={err} />
        <div className="row">
          <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center', padding: 10 }} disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
          {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
          {forced && <button type="button" className="btn" onClick={() => signOut()}>Sign out</button>}
        </div>
      </form>
    </Shell>
  );
}

export async function signOut() {
  await http('POST', '/api/auth/logout').catch(() => {});
  window.location.reload();
}
export const SignOutButton = () => (
  <button className="btn btn-sm" onClick={signOut} title="Sign out" aria-label="Sign out"><LogOut size={16} /> Sign out</button>
);

/** Portal Sync & Settings: the Lead adds, resets and turns off trainers' logins. */
export function TeamLogins() {
  const s = useStore();
  const me = (s.db as any).me as Row | undefined;
  const [list, setList] = useState<Row[] | null>(null);
  const [f, setF] = useState<Row>({ name: '', email: '', trainer_id: '', role: 'trainer' });
  const [shown, setShown] = useState<{ email: string; temp: string } | null>(null);
  const [err, setErr] = useState('');
  const load = () => http<Row[]>('GET', '/api/accounts').then(setList).catch((e) => setErr(e.message));
  useEffect(() => { if (me?.role === 'admin') load(); }, [me?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  if (me?.role !== 'admin') return null;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const r = await http<Row>('POST', '/api/accounts', f);
      setShown({ email: r.account.email, temp: r.temp_password });
      setF({ name: '', email: '', trainer_id: '', role: 'trainer' });
      load();
    } catch (x: any) { setErr(x.message); }
  };
  const patch = async (a: Row, body: Row, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    try {
      const r = await http<Row>('PATCH', `/api/accounts/${a.id}`, body);
      if (r.temp_password) setShown({ email: a.email, temp: r.temp_password });
      load();
    } catch (x: any) { s.toast(x.message, 'error'); }
  };
  const remove = async (a: Row) => {
    if (!window.confirm(`Delete ${a.name}'s login? They won't be able to sign in.`)) return;
    try { await http('DELETE', `/api/accounts/${a.id}`); load(); } catch (x: any) { s.toast(x.message, 'error'); }
  };
  const trainers = s.db.trainers.filter((t) => t.is_active);
  return (
    <div className="card mb">
      <div className="card-head"><h2><KeyRound size={17} /> Team logins</h2><span className="small muted">Only you (Lead) see this</span></div>
      <div className="card-body">
        {shown && (
          <div className="card mb" style={{ padding: 12, borderColor: 'var(--good)', background: 'var(--good-bg)' }}>
            <b>Temporary password for {shown.email}:</b>{' '}
            <code style={{ userSelect: 'all', fontSize: 16 }}>{shown.temp}</code>{' '}
            <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(shown.temp).then(() => s.toast('Copied'))}>Copy</button>
            <div className="small" style={{ marginTop: 6 }}>Give it to them privately (not in a group chat). It's shown only now; they choose their own password at first sign-in.</div>
          </div>
        )}
        <div className="table-wrap mb">
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Trainer</th><th>Access</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {(list || []).map((a) => (
                <tr key={a.id}>
                  <td><b>{a.name}</b> {!a.is_active && <Badge t="bad">Off</Badge>} {a.locked && <Badge t="warn">Locked</Badge>} {a.must_change ? <Badge t="info">Temporary password</Badge> : null}</td>
                  <td>{a.email}</td>
                  <td>
                    <select className="input sm" value={a.trainer_id || ''} onChange={(e) => patch(a, { trainer_id: e.target.value || null })}>
                      <option value="">—</option>{trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </td>
                  <td>
                    <select className="input sm" value={a.role} disabled={a.id === me.id} onChange={(e) => patch(a, { role: e.target.value })}>
                      <option value="trainer">Trainer</option><option value="admin">Lead (manages logins)</option>
                    </select>
                  </td>
                  <td className="muted">{a.last_login_at ? relTime(a.last_login_at) : 'Never'}</td>
                  <td className="nowrap">
                    {a.id !== me.id && (
                      <>
                        <button className="btn btn-sm" onClick={() => patch(a, { reset_password: true }, `Reset ${a.name}'s password? They'll get a new temporary password and be signed out.`)}>Reset password</button>{' '}
                        <button className="btn btn-sm" onClick={() => patch(a, { is_active: !a.is_active })}>{a.is_active ? 'Turn off' : 'Turn on'}</button>{' '}
                        <button className="btn btn-sm" onClick={() => remove(a)}>Delete</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={add} className="form-grid">
          <label className="field"><span>Name</span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="field"><span>Email</span><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
          <label className="field"><span>Trainer</span>
            <select className="input" value={f.trainer_id} onChange={(e) => { const t = trainers.find((x) => String(x.id) === e.target.value); setF({ ...f, trainer_id: e.target.value, name: f.name || t?.name || '' }); }}>
              <option value="">—</option>{trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Access</span>
            <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="trainer">Trainer</option><option value="admin">Lead (manages logins)</option></select>
          </label>
          {err && <div className="full" style={{ color: 'var(--bad)', fontWeight: 600 }}>{err}</div>}
          <div className="full"><button className="btn btn-primary"><UserPlus size={15} /> Add login</button></div>
        </form>
      </div>
    </div>
  );
}
