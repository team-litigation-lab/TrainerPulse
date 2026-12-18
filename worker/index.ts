/**
 * TrainerPulse on Cloudflare Workers: JSON API over D1 and the built client from ./dist.
 * Sign-in is TrainerPulse's own (email + password, see auth.ts); every API call except health, the sign-in
 * endpoints and the key-protected hooks needs a signed-in trainer.
 */
import { HttpError, Store, TABLES, type Env, type Row } from './db.ts';
import { ensureSchema, resetAll } from './seed.ts';
import { getPortalApi, getPortalConfig, getPortalMode } from './services/portalApi.ts';
import { importDiscordRows } from './discord.ts';
import { applyAssessments, applyAttendance, applyFeedback, applyTrainees, runSync } from './services/sync.ts';
import {
  accountOf, changePassword, cookieOf, createAccount, deleteAccount, hex, listAccounts, login, same, setCookie, setup, setupNeeded, sha256, updateAccount,
} from './auth.ts';

const SECRET_KEYS = ['portal_api_token', 'portal_webhook_secret', 'discord_sheet_key'];

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const authOff = (env: Env) => env.AUTH_DISABLED === '1';

// ---- API -----------------------------------------------------------------------
const mask = (v: string) => (v ? `${'•'.repeat(10)}${v.slice(-4)}` : '');
function publicSettings(env: Env, s: Record<string, string>) {
  const out: Record<string, string> = { ...s };
  for (const k of SECRET_KEYS) {
    out[`${k}_masked`] = mask(s[k] || '');
    delete out[k];
  }
  delete out.schema_version;
  out.portal_api_mode = getPortalMode(env);
  return out;
}
async function bootstrap(env: Env, store: Store) {
  const res = await store.db.batch([...TABLES.map((t) => store.db.prepare(`SELECT * FROM ${t} ORDER BY id`)), store.db.prepare('SELECT key, value FROM system_settings')]);
  const data: Row = {};
  TABLES.forEach((t, i) => (data[t] = res[i].results));
  data.settings = publicSettings(env, Object.fromEntries((res[TABLES.length].results as Row[]).map((r) => [r.key, r.value ?? ''])));
  return data;
}
const body = async (req: Request): Promise<Row> => {
  const b = await req.json().catch(() => null);
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Row) : {};
};

/**
 * Inbound webhooks from the portal.
 * Header `x-portal-signature`: hex HMAC-SHA256 of the raw request body using the Webhook Secret.
 * Body: { "event": "feedback.submitted" | "trainee.upserted" | "assessment.updated" | "attendance.checked_in", "data": {...} | [...] }
 */
async function webhook(req: Request, env: Env, store: Store): Promise<Response> {
  const settings = await store.getSettings();
  const { webhookSecret } = getPortalConfig(env, settings);
  if (!webhookSecret) throw new HttpError(503, 'Webhook secret is not configured');
  const raw = await req.text();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  if (!same(String(req.headers.get('x-portal-signature') || '').replace(/^sha256=/, ''), expected)) throw new HttpError(401, 'Invalid webhook signature');
  let payload: Row = {};
  try { payload = JSON.parse(raw); } catch { throw new HttpError(400, 'Body must be JSON'); }
  const items = [payload?.data].flat().filter(Boolean);
  const handlers: Record<string, [string, () => Promise<number>]> = {
    'feedback.submitted': ['Feedback', () => applyFeedback(store, items, settings.feedback_form_url || null)],
    'trainee.upserted': ['Trainees', () => applyTrainees(store, items)],
    'assessment.updated': ['Assessments', async () => (await applyAssessments(store, items)).updated],
    'attendance.checked_in': ['Attendance', () => applyAttendance(store, items)],
  };
  const h = handlers[payload?.event];
  if (!h) throw new HttpError(400, `Unsupported webhook event: ${payload?.event}`);
  const n = await h[1]();
  await store.insert('portal_sync_logs', { direction: 'inbound', entity_type: h[0], records_processed: n, status: 'success', message: `Webhook ${payload.event}: ${n} record(s)`, synced_at: new Date().toISOString() });
  return json({ ok: true, processed: n });
}

async function api(req: Request, env: Env, store: Store, path: string): Promise<Response> {
  const m = req.method;
  if (path === '/api/health') return json({ ok: true, portal_api_mode: getPortalMode(env) });
  if (path === '/api/webhooks/portal' && m === 'POST') return webhook(req, env, store);
  // The Discord attendance sheet's script (public/discord-attendance-sync.gs) signs in with the sheet key.
  if (path === '/api/hooks/discord-attendance' && m === 'POST') {
    const key = (await store.getSettings()).discord_sheet_key || '';
    const given = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!key) throw new HttpError(503, 'No sheet key yet: generate one in TrainerPulse → Portal Sync & Settings → Discord attendance sheet.');
    if (!given || !same(await sha256(given), await sha256(key))) throw new HttpError(401, 'Wrong sheet key.');
    const b = await body(req);
    return json({ ok: true, ...(await importDiscordRows(store, b.rows, { via: 'auto-sync' })) });
  }

  // A browser on another site must not be able to sign in or make changes with a trainer's session.
  if (m !== 'GET') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== new URL(req.url).origin) throw new HttpError(403, 'Cross-site request refused');
  }
  if (path === '/api/auth/state' && m === 'GET') return json({ setup_needed: await setupNeeded(store) });
  if (path === '/api/auth/login' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await login(store, await body(req)) });
  if (path === '/api/auth/setup' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await setup(store, env, await body(req)) });
  if (path === '/api/auth/logout' && m === 'POST') {
    const token = cookieOf(req);
    if (token) await store.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie('', 0) });
  }

  // Everything else is for signed-in trainers only.
  const me = await accountOf(req, env, store);
  if (!me) throw new HttpError(401, 'Sign in to TrainerPulse.', { code: 'signin', setup_needed: await setupNeeded(store) });
  if (path === '/api/me') return json(me);
  if (path === '/api/auth/password' && m === 'POST') {
    await changePassword(store, me, await body(req));
    return json({ ok: true });
  }
  // A temporary password must be changed before anything else.
  if (me.must_change) throw new HttpError(403, 'Choose your own password first.', { code: 'must_change' });

  // Team logins: the Lead (admin) only.
  if (path.startsWith('/api/accounts')) {
    if (me.role !== 'admin') throw new HttpError(403, 'Only the Lead can manage logins.');
    const id = Number(path.split('/')[3]) || 0;
    if (path === '/api/accounts' && m === 'GET') return json(await listAccounts(store));
    if (path === '/api/accounts' && m === 'POST') return json(await createAccount(store, await body(req)), 201);
    if (id && m === 'PATCH') return json(await updateAccount(store, me, id, await body(req)));
    if (id && m === 'DELETE') { await deleteAccount(store, me, id); return json({ ok: true }); }
    throw new HttpError(405, 'Method not allowed');
  }
  if (path === '/api/bootstrap' && m === 'GET') return json({ ...(await bootstrap(env, store)), me });

  if (path === '/api/settings' && m === 'PUT') {
    const stmts: D1PreparedStatement[] = [];
    for (const [k, v] of Object.entries(await body(req))) {
      if (!/^[a-z0-9_]+$/.test(k) || k.endsWith('_masked') || k === 'portal_api_mode' || k === 'schema_version') continue;
      if (SECRET_KEYS.includes(k) && !v) continue; // blank secret = keep the stored one
      stmts.push(store.settingStmt(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? '')));
    }
    await store.batch(stmts);
    return json(publicSettings(env, await store.getSettings()));
  }

  if (path === '/api/attendance/discord' && m === 'POST') {
    const b = await body(req);
    const result = await importDiscordRows(store, b.rows, { dryRun: !!b.dry_run, via: `imported by ${me.name || 'a trainer'}` });
    return json(b.dry_run ? result : { ...result, data: await bootstrap(env, store) });
  }
  if (path === '/api/settings/discord-key' && m === 'POST') {
    const key = 'tpd_' + hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
    await store.setSetting('discord_sheet_key', key);
    // Shown once; after this the app only sees the masked key.
    return json({ key, settings: publicSettings(env, await store.getSettings()) });
  }
  if (path === '/api/portal/test' && m === 'POST') {
    const settings = await store.getSettings();
    const result = await getPortalApi(env, store, settings).testConnection();
    await store.setSetting('portal_connected', result.ok ? '1' : '0');
    return json({ ...result, mode: getPortalMode(env), settings: publicSettings(env, { ...settings, portal_connected: result.ok ? '1' : '0' }) });
  }
  if (path === '/api/portal/sync' && m === 'POST') {
    const f = await body(req);
    const logs = await runSync(store, env, { direction: f.direction, entity: f.entity });
    return json({ logs, data: await bootstrap(env, store) });
  }
  const retry = path.match(/^\/api\/portal\/retry\/(\d+)$/);
  if (retry && m === 'POST') {
    const log = await store.get('portal_sync_logs', Number(retry[1]));
    if (!log) throw new HttpError(404, 'Sync log not found');
    const logs = await runSync(store, env, { direction: log.direction, entity: log.entity_type, force: true });
    return json({ logs, data: await bootstrap(env, store) });
  }
  if (path === '/api/dev/reset' && m === 'POST' && authOff(env)) {
    await resetAll(store, env.APP_TZ);
    return json({ ok: true });
  }

  // Generic CRUD
  const crud = path.match(/^\/api\/([a-z_]+)(?:\/(\d+))?$/);
  if (crud && (TABLES as readonly string[]).includes(crud[1])) {
    const table = crud[1], id = crud[2] ? Number(crud[2]) : null;
    if (m === 'GET' && id === null) return json(await store.all(table));
    if (m === 'POST' && id === null) return json(await store.insert(table, await body(req)), 201);
    if (m === 'PATCH' && id !== null) return json(await store.update(table, id, await body(req)));
    if (m === 'DELETE' && id !== null) {
      await store.remove(table, id);
      return json({ ok: true });
    }
    throw new HttpError(405, 'Method not allowed');
  }
  throw new HttpError(404, `Unknown resource: ${path}`);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      const store = new Store(env.DB);
      await ensureSchema(store, env.APP_TZ);
      return await api(req, env, store, url.pathname.replace(/\/+$/, ''));
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : /constraint/i.test(e?.message || '') ? 400 : 500;
      if (status === 500) console.error(e);
      return json({ error: status === 500 ? 'Server error' : e.message, ...(e instanceof HttpError ? e.extra : {}) }, status);
    }
  },
} satisfies ExportedHandler<Env>;
