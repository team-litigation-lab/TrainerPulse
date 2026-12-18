/**
 * TrainerPulse's own sign-in: email + password accounts in D1.
 * - Passwords: PBKDF2-SHA256, 100,000 iterations, 16-byte random salt.
 * - Sessions: a random token in an HttpOnly cookie; D1 keeps only its SHA-256.
 * - 5 wrong passwords lock the account for 15 minutes.
 * - The first account (the Lead) is made with the one-time SETUP_CODE Worker secret; after that the Lead adds trainers.
 */
import { HttpError, type Env, type Row, type Store } from './db.ts';

export const COOKIE = 'tp_session';
const SESSION_HOURS = 12;
const ITER = 100000;
const MAX_FAILS = 5;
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
// Spent on unknown emails too, so a wrong email takes as long as a wrong password.
const DUMMY = 'pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';

export function passwordProblem(p: unknown): string | null {
  const s = String(p ?? '');
  if (s.length < 10) return 'Use at least 10 characters for the password.';
  if (s.length > 200) return 'That password is too long.';
  if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) return 'Use both letters and numbers in the password.';
  return null;
}
export const cleanEmail = (e: unknown) => String(e ?? '').trim().toLowerCase().slice(0, 160);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A readable temporary password, e.g. "kite-7341-plum-0256". */
export function tempPassword(): string {
  const words = ['amber', 'birch', 'cedar', 'delta', 'ember', 'fable', 'grove', 'harbor', 'iris', 'jade', 'kite', 'lumen', 'maple', 'noble', 'orbit', 'plum', 'quill', 'river', 'slate', 'tidal', 'umber', 'vivid', 'willow', 'zephyr'];
  const r = crypto.getRandomValues(new Uint32Array(4));
  return `${words[r[0] % words.length]}-${String(r[1] % 10000).padStart(4, '0')}-${words[r[2] % words.length]}-${String(r[3] % 10000).padStart(4, '0')}`;
}

export const cookieOf = (req: Request) => (req.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
export const setCookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

/** Starts a session for an account: returns the Set-Cookie header. */
export async function startSession(store: Store, accountId: number): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await store.db.batch([
    store.db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').bind(now()),
    store.db.prepare('INSERT INTO auth_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), accountId, now() + SESSION_HOURS * 3600),
    store.db.prepare('UPDATE accounts SET failed_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').bind(new Date().toISOString(), accountId),
  ]);
  return setCookie(token, SESSION_HOURS * 3600);
}

/** The signed-in account for a request, or null. */
export async function accountOf(req: Request, env: Env, store: Store): Promise<Row | null> {
  if (env.AUTH_DISABLED === '1') return { id: 0, name: 'Local developer', email: 'dev@localhost', role: 'admin', trainer_id: null, must_change: 0 };
  const token = cookieOf(req);
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  return store.db.prepare(`SELECT a.id, a.name, a.email, a.role, a.trainer_id, a.must_change FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND a.is_active = 1`).bind(await sha256(token), now()).first<Row>();
}

export async function setupNeeded(store: Store): Promise<boolean> {
  const n = await store.db.prepare('SELECT COUNT(*) AS n FROM accounts').first<Row>();
  return !n?.n;
}

/** Email + password → Set-Cookie. One message for every failure, so it doesn't reveal which emails exist. */
export async function login(store: Store, body: Row): Promise<string> {
  const email = cleanEmail(body.email), password = String(body.password ?? '');
  const acc = await store.db.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first<Row>();
  const wrong = new HttpError(401, 'Wrong email or password.');
  if (!acc) { await checkPassword(password, DUMMY); throw wrong; }
  if (acc.locked_until && acc.locked_until > now()) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil((acc.locked_until - now()) / 60)} minute(s), or ask the Lead to reset your password.`);
  if (!(await checkPassword(password, acc.password_hash)) || !acc.is_active) {
    const fails = (acc.failed_count || 0) + 1;
    await store.db.prepare('UPDATE accounts SET failed_count = ?, locked_until = ? WHERE id = ?').bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now() + LOCK_MIN * 60 : null, acc.id).run();
    throw wrong;
  }
  return startSession(store, acc.id);
}

/** First run only: the setup code makes the first (Lead) account. */
export async function setup(store: Store, env: Env, body: Row): Promise<string> {
  if (!(await setupNeeded(store))) throw new HttpError(409, 'TrainerPulse is already set up. Sign in instead.');
  const code = String(env.SETUP_CODE || '');
  if (!code) throw new HttpError(503, 'No setup code is configured for this TrainerPulse.');
  if (!same(await sha256(String(body.setup_code ?? '').trim()), await sha256(code))) throw new HttpError(401, 'Wrong setup code.');
  const email = cleanEmail(body.email), name = String(body.name ?? '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, 'Enter your name.');
  if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  const bad = passwordProblem(body.password);
  if (bad) throw new HttpError(400, bad);
  const trainer_id = body.trainer_id ? Number(body.trainer_id) : null;
  const acc = await store.db.prepare('INSERT INTO accounts (email, name, trainer_id, role, password_hash) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(email, name, trainer_id, 'admin', await hashPassword(String(body.password))).first<Row>();
  return startSession(store, acc!.id);
}

export async function changePassword(store: Store, me: Row, body: Row): Promise<void> {
  const acc = await store.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(me.id).first<Row>();
  if (!acc || !(await checkPassword(String(body.current ?? ''), acc.password_hash))) throw new HttpError(400, 'Your current password is not right.');
  const bad = passwordProblem(body.password);
  if (bad) throw new HttpError(400, bad);
  if (String(body.password) === String(body.current)) throw new HttpError(400, 'Choose a new password, not the current one.');
  await store.db.batch([
    store.db.prepare('UPDATE accounts SET password_hash = ?, must_change = 0 WHERE id = ?').bind(await hashPassword(String(body.password)), me.id),
  ]);
}

// ---- the Lead's team accounts -------------------------------------------------------------------
const publicAccount = (a: Row) => ({ id: a.id, email: a.email, name: a.name, trainer_id: a.trainer_id, role: a.role, is_active: a.is_active, must_change: a.must_change, last_login_at: a.last_login_at, created_at: a.created_at, locked: !!(a.locked_until && a.locked_until > now()) });

export async function listAccounts(store: Store): Promise<Row[]> {
  return ((await store.db.prepare('SELECT * FROM accounts ORDER BY name').all()).results as Row[]).map(publicAccount);
}
/** A new trainer login with a temporary password (shown once; they choose their own at first sign-in). */
export async function createAccount(store: Store, body: Row): Promise<Row> {
  const email = cleanEmail(body.email), name = String(body.name ?? '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, 'Enter the trainer\'s name.');
  if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (await store.db.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first()) throw new HttpError(409, 'There is already a login with that email.');
  const temp = tempPassword();
  const acc = await store.db.prepare('INSERT INTO accounts (email, name, trainer_id, role, password_hash, must_change) VALUES (?, ?, ?, ?, ?, 1) RETURNING *')
    .bind(email, name, body.trainer_id ? Number(body.trainer_id) : null, body.role === 'admin' ? 'admin' : 'trainer', await hashPassword(temp)).first<Row>();
  return { account: publicAccount(acc!), temp_password: temp };
}
export async function updateAccount(store: Store, me: Row, id: number, body: Row): Promise<Row> {
  const acc = await store.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<Row>();
  if (!acc) throw new HttpError(404, 'Login not found');
  const stmts: D1PreparedStatement[] = [];
  let temp: string | null = null;
  if (body.reset_password) {
    temp = tempPassword();
    stmts.push(store.db.prepare('UPDATE accounts SET password_hash = ?, must_change = 1, failed_count = 0, locked_until = NULL WHERE id = ?').bind(await hashPassword(temp), id));
    stmts.push(store.db.prepare('DELETE FROM auth_sessions WHERE account_id = ?').bind(id));
  }
  if ('is_active' in body) {
    if (id === me.id && !body.is_active) throw new HttpError(400, 'You can\'t turn off your own login.');
    stmts.push(store.db.prepare('UPDATE accounts SET is_active = ? WHERE id = ?').bind(body.is_active ? 1 : 0, id));
    if (!body.is_active) stmts.push(store.db.prepare('DELETE FROM auth_sessions WHERE account_id = ?').bind(id));
  }
  if ('role' in body) {
    if (id === me.id && body.role !== 'admin') throw new HttpError(400, 'You can\'t remove your own Lead access.');
    stmts.push(store.db.prepare('UPDATE accounts SET role = ? WHERE id = ?').bind(body.role === 'admin' ? 'admin' : 'trainer', id));
  }
  if ('trainer_id' in body) stmts.push(store.db.prepare('UPDATE accounts SET trainer_id = ? WHERE id = ?').bind(body.trainer_id ? Number(body.trainer_id) : null, id));
  if ('name' in body && String(body.name).trim()) stmts.push(store.db.prepare('UPDATE accounts SET name = ? WHERE id = ?').bind(String(body.name).trim().slice(0, 80), id));
  if (stmts.length) await store.db.batch(stmts);
  const out = publicAccount((await store.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<Row>())!);
  return temp ? { account: out, temp_password: temp } : { account: out };
}
export async function deleteAccount(store: Store, me: Row, id: number): Promise<void> {
  if (id === me.id) throw new HttpError(400, 'You can\'t delete your own login.');
  await store.db.batch([store.db.prepare('DELETE FROM auth_sessions WHERE account_id = ?').bind(id), store.db.prepare('DELETE FROM accounts WHERE id = ?').bind(id)]);
}
