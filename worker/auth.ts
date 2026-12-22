/**
 * TrainerPulse is internal. Each trainer registers once (their name + the team password, then their own password)
 * and then signs in with their name and own password (hash in trainer_logins). A Lead resets a trainer's
 * password. The shared team password alone is kept for admins (system management).
 * - The team password is stored only as a PBKDF2-SHA256 hash (settings key team_password_hash).
 * - A device that enters it stays signed in until someone signs it out in Settings (or the password changes).
 *   The cookie is renewed on every visit, so it never runs out on its own.
 * - Lead-only actions (signing devices out, the team password, salary rate, profile sheet) are confirmed with a
 *   password: a Lead signed in as themselves types their own password; an admin device types the team password.
 * - 10 wrong passwords from one network address lock that address out for 15 minutes.
 */
import { HttpError, type Env, type Row, type Store } from './db.ts';

export const COOKIE = 'tp_session';
const COOKIE_DAYS = 400; // browsers cap cookies at ~400 days; it is renewed on every visit
const ITER = 100000;
const MAX_FAILS = 10;
const LOCK_MIN = 15;
const enc = new TextEncoder();

export const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf as ArrayBuffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h: string): Uint8Array<ArrayBuffer> => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const now = () => Math.floor(Date.now() / 1000);
const isoNow = () => new Date().toISOString();

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${hex(salt)}$${await pbkdf2(password, salt, ITER)}`;
}
async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !salt || !hash) return false;
  return same(await pbkdf2(password, unhex(salt), Number(iter)), hash);
}
export function passwordProblem(p: unknown): string | null {
  const s = String(p ?? '');
  if (s.length < 10) return 'Use at least 10 characters for the team password.';
  if (s.length > 200) return 'That password is too long.';
  return null;
}

export const cookieOf = (req: Request) => (req.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
export const setCookie = (value: string, maxAge = COOKIE_DAYS * 86400) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const ipOf = (req: Request) => req.headers.get('CF-Connecting-IP') || 'unknown';

/** A short label for the device list, e.g. "Chrome on Windows". */
function deviceLabel(req: Request) {
  const ua = req.headers.get('User-Agent') || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
}

type Secret = 'team_password_hash';
const NAME: Record<Secret, string> = { team_password_hash: 'team password' };
const storedHash = async (store: Store, key: Secret) =>
  String((await store.db.prepare('SELECT value FROM system_settings WHERE key = ?').bind(key).first<Row>())?.value || '');
const saveHash = async (store: Store, key: Secret, value: string) =>
  store.db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, await hashPassword(value));

/** The session's token hash when this device has entered the team password, else ''. */
export async function sessionOf(req: Request, env: Env, store: Store): Promise<string> {
  if (env.AUTH_DISABLED === '1') return 'dev';
  const token = cookieOf(req);
  if (!/^[0-9a-f]{64}$/.test(token)) return '';
  const h = await sha256(token);
  const row = await store.db.prepare('SELECT last_seen FROM team_sessions WHERE token_hash = ?').bind(h).first<Row>();
  if (!row) return '';
  // Note the visit at most once an hour.
  if (!row.last_seen || Date.parse(row.last_seen) < Date.now() - 3600_000) {
    await store.db.prepare('UPDATE team_sessions SET last_seen = ? WHERE token_hash = ?').bind(isoNow(), h).run();
  }
  return h;
}

async function newSession(req: Request, store: Store, trainerId: number | null = null) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const stmt = store.db.prepare('INSERT INTO team_sessions (token_hash, device, created_at, last_seen, trainer_id) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), deviceLabel(req), isoNow(), isoNow(), trainerId);
  return { token, stmt };
}

/** The trainer a session belongs to (null for an admin's team-password session). */
export async function sessionTrainer(store: Store, tokenHash: string): Promise<number | null> {
  if (tokenHash === 'dev') return null;
  const r = await store.db.prepare('SELECT trainer_id FROM team_sessions WHERE token_hash = ?').bind(tokenHash).first<Row>();
  return r?.trainer_id ? Number(r.trainer_id) : null;
}

/** Per-address lockout shared by every sign-in: 10 wrong tries lock the address for 15 minutes. */
async function lockout(req: Request, store: Store) {
  const ip = ipOf(req);
  const att = await store.db.prepare('SELECT * FROM login_attempts WHERE ip = ?').bind(ip).first<Row>();
  if (att?.locked_until && att.locked_until > now()) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil((att.locked_until - now()) / 60)} minute(s).`);
  return {
    fail: async () => {
      const fails = (att?.fails || 0) + 1;
      const lock = fails >= MAX_FAILS;
      await store.db.prepare(`INSERT INTO login_attempts (ip, fails, locked_until) VALUES (?, ?, ?)
        ON CONFLICT(ip) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until`).bind(ip, lock ? 0 : fails, lock ? now() + LOCK_MIN * 60 : null).run();
    },
    ok: () => store.db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run(),
  };
}

/** Trainers: active trainers for the sign-in screen, with whether each has registered a password yet. */
export async function signInTrainers(store: Store) {
  const rows = (await store.db.prepare(`SELECT t.id, t.name, t.role, l.trainer_id IS NOT NULL AS registered
    FROM trainers t LEFT JOIN trainer_logins l ON l.trainer_id = t.id WHERE t.is_active = 1 ORDER BY t.id`).all<Row>()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, role: r.role, registered: !!r.registered }));
}

function trainerPasswordProblem(p: unknown): string | null {
  const s = String(p ?? '');
  if (s.length < 8) return 'Use at least 8 characters for your password.';
  if (s.length > 200) return 'That password is too long.';
  return null;
}
async function activeTrainer(store: Store, id: unknown) {
  const t = await store.db.prepare('SELECT id, name FROM trainers WHERE id = ? AND is_active = 1').bind(Number(id) || 0).first<Row>();
  if (!t) throw new HttpError(400, 'Choose your name.');
  return t;
}
const loginOf = (store: Store, id: number) => store.db.prepare('SELECT * FROM trainer_logins WHERE trainer_id = ?').bind(id).first<Row>();

/** One-time registration: the team password proves the person is on the team; they then set their own password. */
export async function trainerRegister(req: Request, store: Store, body: Row): Promise<string> {
  const t = await activeTrainer(store, body.trainer_id);
  if (await loginOf(store, t.id)) throw new HttpError(409, `${t.name} already has a password. Sign in, or ask the Lead to reset it.`);
  const bad = trainerPasswordProblem(body.password);
  if (bad) throw new HttpError(400, bad);
  await verify(req, store, body.team_password);
  const { token, stmt } = await newSession(req, store, t.id);
  await store.db.batch([
    store.db.prepare('INSERT INTO trainer_logins (trainer_id, password_hash, updated_at) VALUES (?, ?, ?)').bind(t.id, await hashPassword(String(body.password)), isoNow()),
    stmt,
  ]);
  return setCookie(token);
}

/** Trainer name + their own password → a session that knows who they are. */
export async function trainerSignIn(req: Request, store: Store, body: Row): Promise<string> {
  const guard = await lockout(req, store);
  const t = await activeTrainer(store, body.trainer_id);
  const login = await loginOf(store, t.id);
  if (!login) throw new HttpError(409, `${t.name} has not registered a password yet. Choose “First time? Register”.`);
  if (!(await checkPassword(String(body.password ?? ''), login.password_hash))) {
    await guard.fail();
    throw new HttpError(401, 'Incorrect password.');
  }
  await guard.ok();
  const { token, stmt } = await newSession(req, store, t.id);
  await stmt.run();
  return setCookie(token);
}

/** A Lead clears a trainer's password (they register again) and signs out their devices. */
export async function resetTrainerPassword(req: Request, store: Store, session: string, body: Row) {
  await verifyLead(req, store, session, body.pin);
  const t = await activeTrainer(store, body.trainer_id);
  await store.db.batch([
    store.db.prepare('DELETE FROM trainer_logins WHERE trainer_id = ?').bind(t.id),
    store.db.prepare('DELETE FROM team_sessions WHERE trainer_id = ?').bind(t.id),
  ]);
}

/** A signed-in trainer changes their own password. */
export async function changeMyPassword(req: Request, store: Store, session: string, body: Row) {
  const me = await sessionTrainer(store, session);
  if (!me) throw new HttpError(400, 'Sign in as a trainer to change your password.');
  const login = await loginOf(store, me);
  const guard = await lockout(req, store);
  if (!login || !(await checkPassword(String(body.current ?? ''), login.password_hash))) { await guard.fail(); throw new HttpError(403, 'Your current password is not right.'); }
  await guard.ok();
  const bad = trainerPasswordProblem(body.password);
  if (bad) throw new HttpError(400, bad);
  await store.db.prepare('UPDATE trainer_logins SET password_hash = ?, updated_at = ? WHERE trainer_id = ?').bind(await hashPassword(String(body.password)), isoNow(), me).run();
}

/**
 * Confirms a Lead-only action with a password (same lockout as every sign-in): a Lead signed in as themselves gives
 * their own password; an admin device (team password sign-in) gives the team password; other trainers can't.
 */
export async function verifyLead(req: Request, store: Store, session: string, password: unknown) {
  if (session === 'dev') return;
  const me = await sessionTrainer(store, session);
  if (!me) return verify(req, store, password);
  const t = await store.db.prepare('SELECT name, role FROM trainers WHERE id = ?').bind(me).first<Row>();
  if (!/lead/i.test(String(t?.role || ''))) throw new HttpError(403, 'Only a Lead can do this.');
  const guard = await lockout(req, store);
  const login = await loginOf(store, me);
  if (!login || !(await checkPassword(String(password ?? ''), login.password_hash))) { await guard.fail(); throw new HttpError(403, 'That is not your password.'); }
  await guard.ok();
}

async function verify(req: Request, store: Store, password: unknown, key: Secret = 'team_password_hash') {
  const stored = await storedHash(store, key);
  if (!stored) throw new HttpError(503, `The ${NAME[key]} has not been set up yet.`);
  const ip = ipOf(req);
  const att = await store.db.prepare('SELECT * FROM login_attempts WHERE ip = ?').bind(ip).first<Row>();
  if (att?.locked_until && att.locked_until > now()) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil((att.locked_until - now()) / 60)} minute(s).`);
  if (!(await checkPassword(String(password ?? ''), stored))) {
    const fails = (att?.fails || 0) + 1;
    const lock = fails >= MAX_FAILS;
    await store.db.prepare(`INSERT INTO login_attempts (ip, fails, locked_until) VALUES (?, ?, ?)
      ON CONFLICT(ip) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until`).bind(ip, lock ? 0 : fails, lock ? now() + LOCK_MIN * 60 : null).run();
    throw new HttpError(key === 'team_password_hash' ? 401 : 403, `That is not the ${NAME[key]}.`);
  }
  await store.db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
}

/** Team password → Set-Cookie; the device stays signed in until it is signed out. */
export async function enter(req: Request, store: Store, body: Row): Promise<string> {
  await verify(req, store, body.password);
  const { token, stmt } = await newSession(req, store);
  await stmt.run();
  return setCookie(token);
}

export async function listDevices(store: Store, current: string) {
  const rows = (await store.db.prepare('SELECT s.token_hash, s.device, s.created_at, s.last_seen, t.name AS who FROM team_sessions s LEFT JOIN trainers t ON t.id = s.trainer_id ORDER BY s.last_seen DESC').all<Row>()).results;
  return rows.map((r) => ({ id: String(r.token_hash).slice(0, 16), device: r.device, who: r.who || 'Admin (team password)', created_at: r.created_at, last_seen: r.last_seen, current: r.token_hash === current }));
}

/** Signs out one device (id from listDevices) or every other device ('others'); a Lead confirms with a password. */
export async function revoke(req: Request, store: Store, current: string, body: Row) {
  await verifyLead(req, store, current, body.pin);
  const which = String(body.device || '');
  if (which === 'others') await store.db.prepare('DELETE FROM team_sessions WHERE token_hash <> ?').bind(current).run();
  else if (/^[0-9a-f]{16}$/.test(which)) await store.db.prepare('DELETE FROM team_sessions WHERE substr(token_hash, 1, 16) = ?').bind(which).run();
  else throw new HttpError(400, 'Choose a device to sign out.');
}

/** New team password (a Lead confirms): every admin device is signed out except this one. */
export async function changeTeamPassword(req: Request, store: Store, session: string, body: Row): Promise<string> {
  await verifyLead(req, store, session, body.pin);
  const bad = passwordProblem(body.password);
  if (bad) throw new HttpError(400, bad);
  const { token, stmt } = await newSession(req, store);
  await store.db.batch([
    await saveHash(store, 'team_password_hash', String(body.password)),
    // Admin devices need the new password; trainers keep their own sign-in.
    store.db.prepare('DELETE FROM team_sessions WHERE trainer_id IS NULL'),
    stmt,
  ]);
  return setCookie(token);
}

/** The training hourly rate and unpaid break (minutes): a Lead confirms with a password. */
export async function setTrainingRate(req: Request, store: Store, session: string, body: Row) {
  await verifyLead(req, store, session, body.pin);
  const rate = Number(body.rate), brk = Number(body.break_min ?? 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 10000) throw new HttpError(400, 'Enter the hourly rate as a number, for example 5 or 5.50.');
  if (!Number.isFinite(brk) || brk < 0 || brk > 180) throw new HttpError(400, 'The unpaid break must be 0 to 180 minutes.');
  await store.batch([store.settingStmt('training_rate', String(rate)), store.settingStmt('training_break_min', String(Math.round(brk))), store.settingStmt('training_rate_updated', new Date().toISOString())]);
}
