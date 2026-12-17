import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, get, getSettings, HttpError, insert, remove, setSetting, TABLES, update } from './db.ts';
import { isSeeded, seed } from './seed.ts';
import { getPortalApi, getPortalConfig, getPortalMode } from './services/portalApi.ts';
import { applyAssessments, applyAttendance, applyFeedback, applyTrainees, runSync } from './services/sync.ts';

if (!isSeeded()) {
  seed();
  console.log('Seeded TrainerPulse with sample data.');
}

const app = express();
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => ((req as any).rawBody = buf) }));

const SECRET_KEYS = ['portal_api_token', 'portal_webhook_secret'];
const mask = (v: string) => (v ? `${'•'.repeat(10)}${v.slice(-4)}` : '');

function publicSettings() {
  const s = getSettings();
  const out: Record<string, string> = { ...s };
  for (const k of SECRET_KEYS) {
    out[`${k}_masked`] = mask(s[k] || '');
    delete out[k];
  }
  out.portal_api_mode = getPortalMode();
  return out;
}

function bootstrap() {
  const data: Record<string, unknown> = {};
  for (const t of TABLES) data[t] = all(t);
  data.settings = publicSettings();
  return data;
}

const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) =>
  Promise.resolve(fn(req, res)).catch(next);

app.get('/api/health', (_req, res) => res.json({ ok: true, portal_api_mode: getPortalMode() }));
app.get('/api/bootstrap', wrap((_req, res) => res.json(bootstrap())));

// ---- Settings ----------------------------------------------------------------
app.put('/api/settings', wrap((req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!/^[a-z0-9_]+$/.test(k) || k.endsWith('_masked') || k === 'portal_api_mode') continue;
    if (SECRET_KEYS.includes(k) && !v) continue; // blank secret = keep the stored one
    setSetting(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? ''));
  }
  res.json(publicSettings());
}));

// ---- Portal ------------------------------------------------------------------
app.post('/api/portal/test', wrap(async (_req, res) => {
  const result = await getPortalApi().testConnection();
  setSetting('portal_connected', result.ok ? '1' : '0');
  res.json({ ...result, mode: getPortalMode(), settings: publicSettings() });
}));

app.post('/api/portal/sync', wrap(async (req, res) => {
  const logs = await runSync(req.body || {});
  res.json({ logs, data: bootstrap() });
}));

app.post('/api/portal/retry/:id', wrap(async (req, res) => {
  const log = get('portal_sync_logs', Number(req.params.id));
  if (!log) throw new HttpError(404, 'Sync log not found');
  const logs = await runSync({ direction: log.direction, entity: log.entity_type, force: true });
  res.json({ logs, data: bootstrap() });
}));

/**
 * Inbound webhooks from the portal.
 * Header `x-portal-signature`: hex HMAC-SHA256 of the raw request body using the Webhook Secret.
 * Body: { "event": "feedback.submitted" | "trainee.upserted" | "assessment.updated" | "attendance.checked_in", "data": {...} | [...] }
 */
app.post('/api/webhooks/portal', wrap((req, res) => {
  const { webhookSecret } = getPortalConfig();
  if (!webhookSecret) throw new HttpError(503, 'Webhook secret is not configured');
  const given = Buffer.from(String(req.get('x-portal-signature') || '').replace(/^sha256=/, ''), 'utf8');
  const expected = Buffer.from(crypto.createHmac('sha256', webhookSecret).update((req as any).rawBody || '').digest('hex'), 'utf8');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new HttpError(401, 'Invalid webhook signature');

  const items = [req.body?.data].flat().filter(Boolean);
  const handlers: Record<string, [string, () => number]> = {
    'feedback.submitted': ['Feedback', () => applyFeedback(items)],
    'trainee.upserted': ['Trainees', () => applyTrainees(items)],
    'assessment.updated': ['Assessments', () => applyAssessments(items).updated],
    'attendance.checked_in': ['Attendance', () => applyAttendance(items)],
  };
  const h = handlers[req.body?.event];
  if (!h) throw new HttpError(400, `Unsupported webhook event: ${req.body?.event}`);
  const n = h[1]();
  insert('portal_sync_logs', { direction: 'inbound', entity_type: h[0], records_processed: n, status: 'success', message: `Webhook ${req.body.event}: ${n} record(s)`, synced_at: new Date().toISOString() });
  res.json({ ok: true, processed: n });
}));

// ---- Generic CRUD ------------------------------------------------------------
const table = (req: Request) => {
  const t = req.params.table;
  if (!(TABLES as readonly string[]).includes(t)) throw new HttpError(404, `Unknown resource: ${t}`);
  return t;
};
app.get('/api/:table', wrap((req, res) => res.json(all(table(req)))));
app.post('/api/:table', wrap((req, res) => res.status(201).json(insert(table(req), req.body || {}))));
app.patch('/api/:table/:id', wrap((req, res) => res.json(update(table(req), Number(req.params.id), req.body || {}))));
app.delete('/api/:table/:id', wrap((req, res) => {
  remove(table(req), Number(req.params.id));
  res.json({ ok: true });
}));

// ---- Static client (production build) ----------------------------------------
const dist = path.resolve('dist');
if (fs.existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : /constraint/i.test(err?.message || '') ? 400 : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: err?.message || 'Server error' });
});

const port = Number(process.env.PORT) || 3001;
app.listen(port, () => console.log(`TrainerPulse API listening on http://localhost:${port} (portal mode: ${getPortalMode()})`));
