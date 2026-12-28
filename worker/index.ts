/**
 * TrainerPulse on Cloudflare Workers: JSON API over D1 and the built client from ./dist.
 * Internal platform: one shared team password (see auth.ts). Every API call except health, the password
 * endpoint and the key-protected hooks needs a device that has entered it.
 */
import { hasLshPortal, syncLshPortal } from './services/lshPortal.ts';
import { lookupSheet, parseSaKey, pullDiscordSheet } from './services/googleSheet.ts';
import { traineePhoto } from './services/resumePhoto.ts';
import { runProfileCrawlers } from './services/profileCrawlers.ts';
import { runAttendanceCrawlers } from './services/attendanceCrawlers.ts';
import { openProfileSheet, sheetIdOf, syncProfiles, traineeProfile } from './services/profileSheet.ts';
import { folderIdOf, photoLinks, resumesOf, screenshotImage, syncScreenshots } from './services/requirements.ts';
import { HttpError, lit, Store, TABLES, todayIn, trainingZone, type Env, type Row } from './db.ts';
import { ensureSchema, resetAll } from './seed.ts';
import { ALL_TRAINERS } from '../src/lib/metrics.ts';
import { LITIGATION } from '../src/lib/program.ts';
import { getPortalApi, getPortalConfig, getPortalMode } from './services/portalApi.ts';
import { autoNcns, importDiscordRows } from './discord.ts';
import { COURSES, syncCourseScores, type Seen } from './services/courseScores.ts';
import { followTracks } from './services/tracks.ts';
import { withHistory } from './services/moves.ts';
import { followRefreshers, setTrainings } from './services/refreshers.ts';
import { calendarStatus, checkIcsUrl, syncAllCalendars, syncCalendar } from './services/calendar.ts';
import { applyAssessments, applyAttendance, applyFeedback, applyTrainees, runSync } from './services/sync.ts';
import { countNew, deleteSurvey, keepFormAnswers, saveSurvey, saw, surveyAnswers, surveyForm, surveyResults } from './services/survey.ts';
import { changeLeadPin, changeTeamPassword, cookieOf, enter, hex, listDevices, revoke, same, sessionOf, setCookie, sha256, signInTrainers, trainerRegister, trainerSignIn, resetTrainerPassword, changeMyPassword, sessionTrainer, setTrainingRate, verifyLeadPin } from './auth.ts';

const SECRET_KEYS = ['portal_api_token', 'portal_webhook_secret', 'discord_sheet_key', 'sheets_report_key', 'google_sa_key'];

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const authOff = (env: Env) => env.AUTH_DISABLED === '1';
const PRIVATE_TABLES = ['personal_goals', 'personal_reminders'] as const;
/** Filled in by TrainerPulse only: these rows decide which Drive files the picture routes may open. */
const SYNCED_TABLES = ['trainee_profiles', 'trainee_screenshots'];

// ---- API -----------------------------------------------------------------------
const mask = (v: string) => (v ? `${'•'.repeat(10)}${v.slice(-4)}` : '');
function publicSettings(env: Env, s: Record<string, string>) {
  const out: Record<string, string> = { ...s };
  for (const k of SECRET_KEYS) {
    out[`${k}_masked`] = mask(s[k] || '');
    delete out[k];
  }
  delete out.schema_version;
  delete out.team_password_hash;
  delete out.lead_pin_hash;
  delete out.course_keys;
  for (const k of Object.keys(out)) if (k.startsWith('survey_seen_')) delete out[k];
  out.portal_api_mode = getPortalMode(env);
  return out;
}
async function bootstrap(env: Env, store: Store, trainer: number | null) {
  // The sync log gains a few hundred lines a day: the page needs only the newest ones.
  const rows = (t: string) => (t === 'portal_sync_logs' ? 'SELECT * FROM (SELECT * FROM portal_sync_logs ORDER BY id DESC LIMIT 500) ORDER BY id' : `SELECT * FROM ${t} ORDER BY id`);
  const res = await store.db.batch([...TABLES.map((t) => store.db.prepare(rows(t))), store.db.prepare('SELECT key, value FROM system_settings'), countNew(store, trainer)]);
  const data: Row = {};
  TABLES.forEach((t, i) => (data[t] = res[i].results));
  data.settings = publicSettings(env, Object.fromEntries((res[TABLES.length].results as Row[]).map((r) => [r.key, r.value ?? ''])));
  data.new_surveys = (res[TABLES.length + 1].results as Row[])[0].n;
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

/** Sends a report to the trainers' Google Sheet through the Google script (public/trainerpulse-reports.gs). */
async function sendToSheets(req: Request, store: Store, b: Row): Promise<Row> {
  const st = await store.getSettings();
  const url = String(st.sheets_script_url || '').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) throw new HttpError(400, 'Google Sheets reports are not set up yet: Portal Sync & Settings → Google Sheets reports.', { code: 'sheets_setup' });
  if (!st.sheets_report_key) throw new HttpError(400, 'Generate the report key first: Portal Sync & Settings → Google Sheets reports.', { code: 'sheets_setup' });
  const report = b.ping ? undefined : { ...(b.report || {}), logo: `${new URL(req.url).origin}/lsh-mark.png`, timeZone: st.attendance_tz || 'America/New_York', currency: st.currency_symbol || '$' };
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: st.sheets_report_key, ping: !!b.ping, report }), redirect: 'follow' });
  } catch {
    throw new HttpError(502, 'Could not reach the Google script.');
  }
  const text = await res.text();
  let out: Row;
  try { out = JSON.parse(text); } catch {
    throw new HttpError(502, 'The Google script did not answer as expected. Check it is deployed as a Web app with access "Anyone", and that the URL ends in /exec.');
  }
  if (!out.ok) throw new HttpError(502, `Google script: ${out.error || 'failed'}`);
  if (!b.ping) await store.setSetting('sheets_last_report', new Date().toISOString());
  if (out.url) await store.setSetting('sheets_book_url', String(out.url).split('#')[0]);
  return out;
}

async function api(req: Request, env: Env, store: Store, path: string, ctx: ExecutionContext): Promise<Response> {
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
    const out = await importDiscordRows(store, b.rows, { via: 'auto-sync' });
    await autoNcns(store);
    await store.setSetting('discord_last_sync', new Date().toISOString()); // heartbeat: the sheet's script is running
    return json({ ok: true, ...out });
  }

  // A browser on another site must not be able to sign in or make changes with a trainer's session.
  if (m !== 'GET') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== new URL(req.url).origin) throw new HttpError(403, 'Cross-site request refused');
  }
  if (path === '/api/auth/enter' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await enter(req, store, await body(req)) });
  if (path === '/api/auth/trainers' && m === 'GET') return json(await signInTrainers(store));
  if (path === '/api/auth/register' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await trainerRegister(req, store, await body(req)) });
  if (path === '/api/auth/signin' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await trainerSignIn(req, store, await body(req)) });
  // The trainees' survey: whoever has its link can answer it, and sees nobody's answers.
  if (path === '/api/survey' && m === 'GET') return json(await surveyForm(store));
  if (path === '/api/survey' && m === 'POST') { await saveSurvey(req, store); return json({ ok: true }, 201); }

  // Everything else needs a device that has entered the team password.
  const session = await sessionOf(req, env, store);
  if (!session) throw new HttpError(401, 'Sign in to TrainerPulse.', { code: 'signin' });
  // What an open page asks every two minutes (src/lib/fresh.ts): has anything changed, the time here, and the version that is live.
  if (path === '/api/fresh' && m === 'GET') {
    const got = await store.db.prepare("SELECT key, value FROM system_settings WHERE key IN ('data_rev', 'discord_last_sync', 'job_at')").all<Row>();
    const set = Object.fromEntries(got.results.map((r) => [r.key, r.value ?? '']));
    return json({ rev: revOf(set), now: new Date().toISOString(), app: await liveApp(env, req), catching_up: await catchUp(env, store, ctx, set) });
  }
  // Personal workspaces are private: a trainer signed in with their own password sees and edits only their own
  // goals and reminders. A team-password device sees none; local dev (auth off) sees all.
  const viewer: number | null | 'all' = session === 'dev' ? 'all' : await sessionTrainer(store, session);
  const trainer = viewer === 'all' ? null : viewer;
  // Trainer coaching notes are the Lead's: private unless the Lead shares one with that trainer or with the team.
  const isLead = viewer === 'all' || (viewer !== null && /lead/i.test(String((await store.get('trainers', viewer))?.role || '')));
  // A task someone keeps to their own workspace is theirs alone, as their goals and reminders are.
  const seesTask = (r: Row) => !r.personal || viewer === 'all' || (viewer !== null && Number(r.assigned_to_id) === viewer);
  const seesCoaching = (r: Row) => isLead || r.visibility === 'Team' || (r.visibility === 'Trainer' && viewer !== null && Number(r.trainer_id) === viewer);
  const boot = async () => {
    const now = new Date().toISOString();
    const d: Row = await bootstrap(env, store, trainer);
    if (viewer !== 'all') for (const t of PRIVATE_TABLES) d[t] = (d[t] || []).filter((r: Row) => viewer !== null && Number(r.trainer_id) === viewer);
    d.tasks = (d.tasks || []).filter(seesTask);
    d.trainer_coaching = (d.trainer_coaching || []).filter(seesCoaching);
    d.calendars = await calendarStatus(store);
    return { ...d, now, rev: revOf(d.settings), signed_in_as: viewer === 'all' ? null : viewer, workspace_access: viewer === 'all' ? 'all' : viewer ? 'own' : 'none', is_lead: isLead };
  };
  if (path === '/api/auth/logout' && m === 'POST') {
    await store.db.prepare('DELETE FROM team_sessions WHERE token_hash = ?').bind(session).run();
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie('', 0) });
  }
  if (path === '/api/auth/reset-trainer' && m === 'POST') { await resetTrainerPassword(req, store, await body(req)); return json(await signInTrainers(store)); }
  if (path === '/api/auth/my-password' && m === 'POST') { await changeMyPassword(req, store, session, await body(req)); return json({ ok: true }); }
  if (path.startsWith('/api/calendar')) {
    // A trainer connects their own Google Calendar (local dev may name the trainer).
    const b = m === 'GET' ? {} : await body(req);
    const who = viewer === 'all' ? Number(b.trainer_id) : viewer;
    if (!who) throw new HttpError(403, 'Sign in with your name and password to connect your calendar.');
    const tz = env.APP_TZ || 'America/New_York';
    if (path === '/api/calendar' && m === 'POST') {
      await store.db.prepare(`INSERT INTO trainer_calendars (trainer_id, ics_url) VALUES (?, ?)
        ON CONFLICT(trainer_id) DO UPDATE SET ics_url = excluded.ics_url, last_error = NULL`).bind(who, checkIcsUrl(b.ics_url)).run();
      try { await syncCalendar(store, who, tz); } catch (e) {
        await store.db.prepare('DELETE FROM trainer_calendars WHERE trainer_id = ?').bind(who).run();
        throw e;
      }
      return json(await boot());
    }
    if (path === '/api/calendar/sync' && m === 'POST') { await syncCalendar(store, who, tz); return json(await boot()); }
    if (path === '/api/calendar' && m === 'DELETE') {
      await store.batch([
        store.db.prepare('DELETE FROM trainer_calendars WHERE trainer_id = ?').bind(who),
        store.db.prepare("DELETE FROM schedule_events WHERE trainer_id = ? AND source = 'gcal' AND start_datetime >= ?").bind(who, new Date().toISOString().slice(0, 10)),
      ]);
      return json(await boot());
    }
  }
  if (path === '/api/auth/devices' && m === 'GET') return json(await listDevices(store, session));
  if (path === '/api/auth/revoke' && m === 'POST') {
    await revoke(req, store, session, await body(req));
    return json(await listDevices(store, session));
  }
  if (path === '/api/settings/training-rate' && m === 'POST') { await setTrainingRate(req, store, await body(req)); return json(publicSettings(env, await store.getSettings())); }
  if (path === '/api/auth/lead-pin' && m === 'POST') { await changeLeadPin(req, store, await body(req)); return json({ ok: true }); }
  if (path === '/api/auth/team-password' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await changeTeamPassword(req, store, await body(req)) });
  if (path === '/api/bootstrap' && m === 'GET') {
    // Renew the cookie on every visit so a signed-in device never runs out on its own.
    const token = cookieOf(req);
    const data: Row = await boot();
    return json({ ...data, catching_up: await catchUp(env, store, ctx, data.settings) }, 200, session !== 'dev' && token ? { 'Set-Cookie': setCookie(token) } : {});
  }

  if (path === '/api/settings' && m === 'PUT') {
    const stmts: D1PreparedStatement[] = [];
    for (const [k, v] of Object.entries(await body(req))) {
      if (!/^[a-z0-9_]+$/.test(k) || k.endsWith('_masked') || k === 'portal_api_mode' || k === 'schema_version' || k === 'team_password_hash' || k === 'lead_pin_hash' || k.startsWith('training_rate') || k === 'training_break_min' || k.startsWith('profile_sheet') || k.startsWith('req_') || k.startsWith('survey_seen_')) continue;
      if (SECRET_KEYS.includes(k) && !v) continue; // blank secret = keep the stored one
      if (k === 'google_sa_key') {
        let sa;
        try { sa = parseSaKey(String(v)); } catch (e: any) { throw new HttpError(400, e.message); }
        stmts.push(store.settingStmt('google_sa_email', sa.client_email));
      }
      stmts.push(store.settingStmt(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? '')));
    }
    await store.batch(stmts);
    return json(publicSettings(env, await store.getSettings()));
  }

  // The survey's results: how often each rating was given, for every trainer; names and what trainees wrote, with the Lead PIN.
  if (path === '/api/survey/results' && m === 'GET') return json(await surveyResults(store, trainer));
  if (path === '/api/survey/seen' && m === 'POST') { await saw(store, trainer, (await body(req)).last); return json({ ok: true }); }
  if (['/api/survey/answers', '/api/survey/delete', '/api/survey/google-form'].includes(path) && m === 'POST') {
    const b = await body(req);
    if (!authOff(env)) await verifyLeadPin(req, store, b.pin);
    if (path === '/api/survey/google-form') return json(await keepFormAnswers(store, b.answers));
    if (path === '/api/survey/delete') await deleteSurvey(store, Number(b.id));
    return json(await surveyAnswers(store));
  }

  if (path === '/api/attendance/discord' && m === 'POST') {
    const b = await body(req);
    const result = await importDiscordRows(store, b.rows, { dryRun: !!b.dry_run, via: 'imported in the app' });
    if (b.dry_run) return json(result);
    return json({ ...result, ncns: await autoNcns(store), data: await boot() });
  }
  if (path === '/api/settings/sheets-key' && m === 'POST') {
    const key = 'tpr_' + hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
    await store.setSetting('sheets_report_key', key);
    return json({ key, settings: publicSettings(env, await store.getSettings()) });
  }
  if (path === '/api/reports/sheets' && m === 'POST') return json(await sendToSheets(req, store, await body(req)));
  if (path === '/api/settings/discord-key' && m === 'POST') {
    const key = 'tpd_' + hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
    await store.setSetting('discord_sheet_key', key);
    // Shown once; after this the app only sees the masked key.
    return json({ key, settings: publicSettings(env, await store.getSettings()) });
  }
  // Trainee profiles: the Lead links the profile sheet; anyone signed in reads a trainee's profile from it.
  if (path === '/api/profiles/sheet' && m === 'POST') {
    const b = await body(req);
    if (!isLead) await verifyLeadPin(req, store, b.pin);
    const url = String(b.url || '').trim();
    if (url && !sheetIdOf(url)) throw new HttpError(400, 'Paste the Google Sheet link (it has /d/ in it).');
    await store.batch([store.settingStmt('profile_sheet_url', url), store.settingStmt('profile_sheet_linked_by', viewer === 'all' || viewer === null ? 'Lead' : String((await store.get('trainers', viewer))?.name || 'Lead'))]);
    if (url) { try { await openProfileSheet(await store.getSettings()); } catch (e: any) { throw new HttpError(400, `Link saved. ${e.message}`); } }
    if (url) { const r = await syncProfiles(store); return json({ ok: true, saved: r.saved }); }
    await store.db.prepare('DELETE FROM trainee_profiles').run();
    return json({ ok: true });
  }
  // Overtime: only the Lead, signed in, approves an extension of the expected hours. One row per trainee and day:
  // approve = the extension runs to `time`; decline = the log-out at `time` was seen and not approved; remove = no decision.
  if (path === '/api/attendance/extensions' && m === 'POST') {
    if (!isLead) throw new HttpError(403, 'Only the Lead can approve overtime.');
    const items = [(await body(req)).items].flat().filter(Boolean) as Row[];
    if (!items.length || items.length > 1000) throw new HttpError(400, 'Choose at least one trainee.');
    const known = new Set((await store.all('trainees')).map((t) => t.id));
    const now = new Date().toISOString(), by = viewer === 'all' ? null : viewer;
    const values: Record<string, string[]> = { approve: [], decline: [], remove: [] };
    for (const x of items) {
      const id = Number(x.trainee_id), date = String(x.date || ''), action = String(x.action);
      if (!known.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Object.hasOwn(values, action)) throw new HttpError(400, 'Choose a trainee and a date.');
      if (action === 'remove') { values.remove.push(lit(`${id}|${date}`)); continue; }
      const time = /^[0-2]\d:[0-5]\d/.exec(String(x.time || ''))?.[0];
      if (!time) throw new HttpError(400, 'Set the time the extension runs to.');
      values[action].push(`(${[id, date, time, String(x.note || '').trim().slice(0, 300) || null, by, now].map(lit).join(',')})`);
    }
    const save = (col: string, rows: string[]) => (rows.length ? store.db.prepare(`INSERT INTO shift_extensions (trainee_id, date, ${col}, note, decided_by_trainer_id, decided_at) VALUES ${rows.join(',')}
      ON CONFLICT(trainee_id, date) DO UPDATE SET ${col} = excluded.${col}, note = COALESCE(excluded.note, shift_extensions.note), decided_by_trainer_id = excluded.decided_by_trainer_id, decided_at = excluded.decided_at`) : null);
    await store.batch([save('approved_until', values.approve), save('reviewed_out', values.decline),
      values.remove.length ? store.db.prepare(`DELETE FROM shift_extensions WHERE trainee_id || '|' || date IN (${values.remove.join(',')})`) : null]);
    return json({ ok: true, saved: items.length, shift_extensions: await store.all('shift_extensions') });
  }
  // A score a trainer types in: Litigation's, and that of any training the Portal has no score for. A percent, like the Portal's.
  if (path === '/api/scores' && m === 'POST') {
    const b = await body(req), id = Number(b.trainee_id), course = String(b.course || '');
    const score = b.score === null ? null : Number(b.score);
    if (course !== LITIGATION && !COURSES.some((c) => c.id === course)) throw new HttpError(400, 'No such training.');
    if (score !== null && !(score >= 0 && score <= 100)) throw new HttpError(400, 'A score goes from 0 to 5.');
    if (!(await store.get('trainees', id))) throw new HttpError(404, 'No such trainee.');
    await store.db.prepare(`INSERT INTO course_scores (trainee_id, course, hand_score, hand_by, hand_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(trainee_id, course) DO UPDATE SET hand_score = excluded.hand_score, hand_by = excluded.hand_by, hand_at = excluded.hand_at`)
      .bind(id, course, score, viewer === 'all' ? null : viewer, new Date().toISOString()).run();
    return json({ ok: true });
  }
  { const rm = /^\/api\/refreshers\/(\d+)$/.exec(path);
    if (rm && m === 'POST') return json(await setTrainings(store, Number(rm[1]), (await body(req)).trainings, todayIn(trainingZone(await store.getSettings())))); }
  if (path === '/api/attendance/crawl' && m === 'POST') {
    await store.setSetting('att_crawl_at', new Date().toISOString());
    const sync = hasLshPortal(env) ? await lshSyncLogged(store, env) : null; // they check what a sync has just made of the Portal
    return json({ results: await runAttendanceCrawlers(store, env, sync?.seen) });
  }
  if (path === '/api/profiles/crawl' && m === 'POST') {
    await store.setSetting('crawl_at', new Date().toISOString());
    return json({ results: await runProfileCrawlers(store, env) });
  }
  if (path === '/api/profiles/sync' && m === 'POST') {
    try { const r = await syncProfiles(store); return json({ saved: r.saved, tabs: r.tabs, errors: r.errors, notes: r.notes }); } catch (e: any) { throw new HttpError(400, e.message); }
  }
  // The folder whose trainee folders hold the Requirements (DOPE, VARK, PC Specs…); the Lead links it, like the profile sheet.
  if (path === '/api/profiles/folder' && m === 'POST') {
    const b = await body(req);
    if (!isLead) await verifyLeadPin(req, store, b.pin);
    const link = String(b.url || '').trim();
    if (link && !folderIdOf(link)) throw new HttpError(400, 'Paste the Google Drive folder link (it has /folders/ in it).');
    await store.setSetting('req_folder_url', link);
    return json(await syncScreenshots(store));
  }
  if (path === '/api/profiles/screenshots' && m === 'POST') return json(await syncScreenshots(store));
  { const sm = /^\/api\/profiles\/screenshots\/(\d+)$/.exec(path);
    if (sm && m === 'GET') return await screenshotImage(store, Number(sm[1]), new URL(req.url).searchParams.get('full') === '1'); }
  { const ph = /^\/api\/profiles\/(\d+)\/photo$/.exec(path);
    if (ph && m === 'GET') {
      // The photo from the trainee's resume: kept a day in the edge cache (a miss for 6 hours), keyed by the resume links.
      const id = Number(ph[1]);
      const t = await store.get('trainees', id);
      if (!t) throw new HttpError(404, 'No such trainee.');
      const snap = await store.db.prepare('SELECT sections FROM trainee_profiles WHERE trainee_id = ?').bind(id).first<Row>();
      let secs: Row = {}; try { secs = JSON.parse(String(snap?.sections || '{}')); } catch { /* none */ }
      const links = photoLinks(secs, (await resumesOf(store, id).all<Row>()).results, id);
      const key = new Request(`https://photo.trainerpulse/v2/${id}/${encodeURIComponent(links.photo + '|' + links.resume + '|' + t.full_name)}${new URL(req.url).searchParams.get('r') ? `?r=${new URL(req.url).searchParams.get('r')}` : ''}`);
      const cache = (caches as any).default as Cache;
      const hit = await cache.match(key);
      if (hit) return hit;
      const img = await traineePhoto(await store.getSettings(), String(t.full_name), links).catch(() => null);
      const res = img ? new Response(img.bytes as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': img.type, 'Cache-Control': 'private, max-age=86400' } }) : new Response('', { status: 404, headers: { 'Cache-Control': 'max-age=21600' } });
      await cache.put(key, res.clone());
      return res;
    } }
  { const pm = /^\/api\/profiles\/(\d+)$/.exec(path);
    if (pm && m === 'GET') { try { const [p] = await Promise.all([traineeProfile(store, Number(pm[1])), syncScreenshots(store)]); return json(p); } catch (e: any) { throw new HttpError(400, e.message); } } }
  if (path === '/api/discord/lookup' && m === 'POST') {
    const b = await body(req);
    try { return json(await lookupSheet(store, String(b.name || ''), String(b.date || ''), b.all === true)); } catch (e: any) { throw new HttpError(400, e.message); }
  }
  if (path === '/api/discord/pull' && m === 'POST') {
    try {
      const r = await pullDiscordSheet(store, 'now');
      await store.setSetting('discord_error', '');
      return json({ ok: true, ...r, data: await boot() });
    } catch (e: any) { await store.setSetting('discord_error', String(e.message).slice(0, 300)); throw new HttpError(400, e.message); }
  }
  if (path === '/api/portal/test' && m === 'POST' && hasLshPortal(env)) {
    let ok = true, message = 'Connected to the LSH Training Portal.';
    try { await env.PORTAL_DB!.prepare('SELECT 1 FROM users LIMIT 1').first(); } catch (e: any) { ok = false; message = `The Training Portal could not be read: ${e.message}`; }
    await store.setSetting('portal_connected', ok ? '1' : '0');
    return json({ ok, message, mode: getPortalMode(env), settings: publicSettings(env, await store.getSettings()) });
  }
  if (path === '/api/portal/sync' && m === 'POST' && hasLshPortal(env)) {
    return json({ logs: [(await lshSyncLogged(store, env, true)).log], data: await boot() });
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
    return json({ logs, data: await boot() });
  }
  const retry = path.match(/^\/api\/portal\/retry\/(\d+)$/);
  if (retry && m === 'POST') {
    const log = await store.get('portal_sync_logs', Number(retry[1]));
    if (!log) throw new HttpError(404, 'Sync log not found');
    const logs = await runSync(store, env, { direction: log.direction, entity: log.entity_type, force: true });
    return json({ logs, data: await boot() });
  }
  if (path === '/api/dev/reset' && m === 'POST' && authOff(env)) {
    await resetAll(store, env.APP_TZ);
    return json({ ok: true });
  }

  // Generic CRUD
  const crud = path.match(/^\/api\/([a-z_]+)(?:\/(\d+))?$/);
  if (crud && (TABLES as readonly string[]).includes(crud[1])) {
    const table = crud[1], id = crud[2] ? Number(crud[2]) : null;
    if (SYNCED_TABLES.includes(table) && m !== 'GET') throw new HttpError(403, 'TrainerPulse fills this in from Google; change it there.');
    if (table === 'shift_extensions' && m !== 'GET') throw new HttpError(403, 'Only the Lead can approve overtime.');
    if (table === 'course_scores' && m !== 'GET') throw new HttpError(403, 'Scores come from the Portal; enter the others on the Trainee Tracker.');
    if (table === 'trainer_coaching' && !isLead) {
      if (m === 'GET' && id === null) return json((await store.all(table)).filter(seesCoaching));
      const row = id !== null ? await store.get(table, id) : null;
      // A trainer can only mark a note shared with them as read.
      if (m === 'PATCH' && row && seesCoaching(row) && row.visibility === 'Trainer') return json(await store.update(table, id!, { acknowledged_at: new Date().toISOString() }));
      throw new HttpError(403, 'Only the Lead can add or change trainer coaching notes.');
    }
    if ((PRIVATE_TABLES as readonly string[]).includes(table) && viewer !== 'all') {
      if (viewer === null) throw new HttpError(403, 'Personal workspaces are private. Sign in with your name and your own password to open yours.');
      if (m === 'GET' && id === null) return json((await store.all(table)).filter((r: Row) => Number(r.trainer_id) === viewer));
      if (m === 'POST' && id === null) return json(await store.insert(table, { ...(await body(req)), trainer_id: viewer }), 201);
      if (id !== null) {
        const row = await store.get(table, id);
        if (!row || Number(row.trainer_id) !== viewer) throw new HttpError(403, 'This belongs to another trainer\'s workspace.');
        if (m === 'PATCH') { const { trainer_id: _drop, ...patch } = await body(req); return json(await store.update(table, id, patch)); }
      }
    }
    if (table === 'tasks') {
      const row = id !== null ? await store.get(table, id) : null;
      if (row && !seesTask(row)) throw new HttpError(403, 'This belongs to another trainer\'s workspace.');
      if (m === 'GET' && id === null) return json((await store.all(table)).filter(seesTask));
      if ((m === 'POST' && id === null) || (m === 'PATCH' && row)) {
        const b = await body(req), t: Row = { ...row, ...b }, to = Number(t.assigned_to_id);
        // Only what someone adds for themselves can be theirs alone. A task from anyone else, such as the Lead, is the team's too.
        if (t.personal && (to !== Number(t.assigned_by_id) || (viewer !== 'all' && to !== viewer))) b.personal = 0;
        if (m === 'PATCH') return json(await store.update(table, id!, b));
        if (to !== ALL_TRAINERS) return json(await store.insert(table, b), 201);
        if (!isLead) throw new HttpError(403, 'Only the Lead can give a task to all trainers.');
        const team = (await store.all('trainers')).filter((x) => x.is_active && x.id !== Number(b.assigned_by_id));
        if (!team.length) throw new HttpError(400, 'There are no other trainers yet.');
        const made = await store.db.batch<Row>(team.map((x) => store.insertStmt(table, { ...b, assigned_to_id: x.id })));
        return json(made[0].results[0], 201);
      }
    }
    if (m === 'GET' && id === null) return json(await store.all(table));
    // What the Portal showed about a batch is the sync's to write: a form left open does not put an older one back.
    const sent = async () => {
      const b = await body(req);
      if (table === 'cohorts') delete b.tracks;
      return table === 'trainees' ? await withHistory(store, id === null ? null : await store.get(table, id), b, todayIn(trainingZone(await store.getSettings()))) : b;
    };
    if (m === 'POST' && id === null) return json(await store.insert(table, await sent()), 201);
    if (m === 'PATCH' && id !== null) return json(await store.update(table, id, await sent()));
    if (m === 'DELETE' && id !== null) {
      // A reason removed in the app stays as a blank one, so the next read of the Discord log doesn't bring it back.
      if (table === 'attendance_reasons') await store.db.prepare("UPDATE attendance_reasons SET reason = '' WHERE id = ?").bind(id).run();
      else await store.remove(table, id);
      return json({ ok: true });
    }
    throw new HttpError(405, 'Method not allowed');
  }
  throw new HttpError(404, `Unknown resource: ${path}`);
}

/**
 * Runs the Training Portal sync and records it in the sync log. `look`: also ask the Portal for new course records and
 * attendance, which is otherwise done once an hour. `seen`: when each trainee worked in which course, for the crawlers.
 */
async function lshSyncLogged(store: Store, env: Env, look = false): Promise<{ log: Row; seen?: Seen }> {
  const synced_at = new Date().toISOString();
  let seen: Seen | undefined;
  try {
    const settings = await store.getSettings(), last = Date.parse(settings.portal_looked_at || '');
    const tz = trainingZone(settings), today = todayIn(tz); // not another zone's: in Manila an afternoon in training is already the next day
    const r = await syncLshPortal(store, env, look || !(Date.now() - last < 55 * 60_000), today);
    await store.setSetting('portal_connected', '1');
    let found = r.looked;
    // Each trainee's scores from every course (read-only), for the Total Scorecard, and which course each batch is on, for its calendar.
    if (env.COURSE_KV) {
      try {
        const sc = await syncCourseScores(store, env.COURSE_KV, tz, r.looked);
        seen = sc.seen;
        r.message += ` Scores: ${sc.saved} course score(s).`;
        if (sc.problem) { found = false; r.message += ` New course records could not be looked for: ${sc.problem}`; }
        for (const moved of [...await followTracks(store, sc.seen, today), ...await followRefreshers(store, sc.seen, today)]) r.message += ` ${moved}`;
      }
      catch (e: any) { found = false; r.message += ` Scores could not be read: ${String(e?.message || e).slice(0, 120)}`; }
    }
    if (found) await store.setSetting('portal_looked_at', synced_at);
    return { seen, log: await store.insert('portal_sync_logs', { direction: 'inbound', entity_type: 'Trainees & Attendance', records_processed: r.trainees + r.attendance, status: r.inactive.length || r.skipped ? 'partial' : 'success', message: r.message, synced_at }) };
  } catch (e: any) {
    console.error(e);
    return { log: await store.insert('portal_sync_logs', { direction: 'inbound', entity_type: 'Trainees & Attendance', records_processed: 0, status: 'error', message: String(e?.message || e), synced_at }) };
  }
}

/** Notes that the data changed: every open page loads it again the next time it asks. */
const changed = (store: Store) => store.setSetting('data_rev', crypto.randomUUID());
/** Which state of the data the server has. A new reading of the Discord sheet makes it another one from its first moment. */
const revOf = (set: Row) => `${set.data_rev || ''}|${set.discord_last_sync || ''}`;

let appFile = '';
/** The app file that belongs to this version, as index.html names it. A page that runs another one is out of date. */
async function liveApp(env: Env, req: Request): Promise<string> {
  if (!appFile) {
    try { appFile = /\/assets\/index-[\w-]+\.js/.exec(await (await env.ASSETS.fetch(new Request(new URL('/', req.url)))).text())?.[0] || ''; }
    catch { /* looked up again the next time */ }
  }
  return appFile;
}

/** The 15-minute job. `short` is only its first half, who is in training and the Discord sheet: see catchUp. */
async function syncJob(env: Env, short = false): Promise<void> {
  const store = new Store(env.DB, true);
  await ensureSchema(store, env.APP_TZ);
  await store.setSetting('job_at', new Date().toISOString());
  const sync = hasLshPortal(env) ? await lshSyncLogged(store, env).catch(() => null) : null; // who is in training first
  store.forget();
  await pullDiscordSheet(store).then(() => store.setSetting('discord_error', ''), (e) => store.setSetting('discord_error', String(e?.message || e).slice(0, 300)));
  await changed(store);
  if (short) return;
  store.forget();
  await syncProfiles(store).then(() => store.setSetting('profile_error', ''), (e) => store.setSetting('profile_error', String(e?.message || e).slice(0, 300)));
  await syncScreenshots(store).catch(() => {});
  // The crawlers, each once an hour. This runs every 15 minutes and does one of them, the one that has waited longest,
  // so that a run stays within the 50 calls to outside services, and the 50 questions to the database, that Cloudflare's
  // free plan allows. (Those of the attendance and of what fills itself in go together: the latter need no calls.)
  store.forget();
  const set = await store.getSettings();
  const jobs: [string, () => Promise<unknown>][] = [['crawl_at', () => runProfileCrawlers(store, env, 0)], ['crawl_at_1', () => runProfileCrawlers(store, env, 1)], ['crawl_at_2', () => runProfileCrawlers(store, env, 2)], ['att_crawl_at', () => runAttendanceCrawlers(store, env, sync?.seen)]];
  const [next] = jobs.map(([key, crawl]) => ({ key, crawl, last: Date.parse(set[key] || '') || 0 })).sort((a, b) => a.last - b.last);
  if (Date.now() - next.last > 55 * 60_000) { await store.setSetting(next.key, new Date().toISOString()); await next.crawl().catch(() => {}); }
  await syncAllCalendars(store, env.APP_TZ || 'America/New_York');
  await changed(store);
}

/**
 * The job repairs itself: when the Discord sheet has not been read for 20 minutes, the next page that asks starts the
 * reading, at most once in 5 minutes however many pages are open. True while such a reading has just begun.
 */
async function catchUp(env: Env, store: Store, ctx: ExecutionContext, set: Row): Promise<boolean> {
  const age = (key: string) => (Date.now() - Date.parse(set[key] || '')) / 60_000; // minutes; NaN = never, which is not late
  if (!(age('discord_last_sync') > 20)) return false;
  if (age('job_at') < 5) return age('job_at') < 1;
  // Only one of the pages that ask at the same moment gets to write the new time, and with it the job.
  const won = await store.db.prepare(`INSERT INTO system_settings (key, value) VALUES ('job_at', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value < ?`).bind(new Date().toISOString(), new Date(Date.now() - 5 * 60_000).toISOString()).run();
  if (won.meta.changes) ctx.waitUntil(syncJob(env, true));
  return true;
}

export default {
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(syncJob(env));
  },
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!env.DB) return json({ error: 'This is the preview of a pull request. It shows no data.' }, 503); // wrangler.jsonc: previews
    try {
      const store = new Store(env.DB);
      await ensureSchema(store, env.APP_TZ);
      const path = url.pathname.replace(/\/+$/, '');
      const res = await api(req, env, store, path, ctx);
      if (req.method !== 'GET' && res.ok && !path.startsWith('/api/auth/') && !['/api/survey/answers', '/api/survey/seen'].includes(path)) ctx.waitUntil(changed(store));
      return res;
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : /constraint/i.test(e?.message || '') ? 400 : 500;
      if (status === 500) console.error(e);
      return json({ error: status === 500 ? 'Server error' : e.message, ...(e instanceof HttpError ? e.extra : {}) }, status);
    }
  },
} satisfies ExportedHandler<Env>;
