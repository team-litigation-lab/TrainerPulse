/**
 * TrainerPulse on Cloudflare Workers: JSON API over D1 and the built client from ./dist.
 * Trainers sign in with their own password, admins with the shared team password (see auth.ts). Every API call except
 * the sign-in and the trainees' survey needs it.
 */
import { hasLshPortal, syncLshPortal } from './services/lshPortal.ts';
import { lookupSheet, parseSaKey, pullDiscordSheet } from './services/googleSheet.ts';
import { traineePhoto } from './services/resumePhoto.ts';
import { runProfileCrawlers } from './services/profileCrawlers.ts';
import { runAttendanceCrawlers } from './services/attendanceCrawlers.ts';
import { runModuleCrawlers } from './services/moduleCrawlers.ts';
import { openProfileSheet, sheetIdOf, syncProfiles, traineeProfile } from './services/profileSheet.ts';
import { folderIdOf, photoLinks, resumesOf, screenshotImage, syncScreenshots } from './services/requirements.ts';
import { HttpError, lit, Store, TABLES, todayIn, trainingZone, type Env, type Row } from './db.ts';
import { ensureSchema, resetAll } from './seed.ts';
import { statusWith } from '../src/lib/dayMarks.ts';
import { ALL_TRAINERS, leads } from '../src/lib/metrics.ts';
import { movesOf } from '../src/lib/moves.ts';
import { LITIGATION } from '../src/lib/program.ts';
import { COURSES, syncCourseScores, type Seen } from './services/courseScores.ts';
import { followTracks } from './services/tracks.ts';
import { withHistory } from './services/moves.ts';
import { followRefreshers, readBack, setTrainings } from './services/refreshers.ts';
import { assignPlan, planDocument, setDay } from './services/plans.ts';
import { bringBack, markResolved } from './services/attention.ts';
import { trainerPhoto } from './services/trainerPhoto.ts';
import { calendarStatus, checkIcsUrl, dropFrom, syncAllCalendars, syncCalendar } from './services/calendar.ts';
import { deleteSurvey, keepFormAnswers, newOnes, newsOf, saveSurvey, saw, surveyAnswers, surveyForm, surveyResults } from './services/survey.ts';
import { changeLeadPin, changeTeamPassword, cookieOf, enter, listDevices, revoke, sessionOf, setCookie, signInTrainers, trainerRegister, trainerSignIn, resetTrainerPassword, changeMyPassword, sessionTrainer, setTrainingRate, verifyLeadPin } from './auth.ts';

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const authOff = (env: Env) => env.AUTH_DISABLED === '1';
const PRIVATE_TABLES = ['personal_goals', 'personal_reminders'] as const;
/** Filled in by TrainerPulse only: these rows decide which Drive files the picture routes may open. */
const SYNCED_TABLES = ['trainee_profiles', 'trainee_screenshots'];

// ---- API -----------------------------------------------------------------------
/** What the page may know: no key, password or PIN, and none of what only the server needs. */
function publicSettings(s: Record<string, string>) {
  const own = /_(key|token|secret|hash)$|^survey_seen_|^(schema_version|course_keys|portal_batches)$/;
  return Object.fromEntries(Object.entries(s).filter(([k]) => !own.test(k)));
}
/** The settings that the pages save. All the others are the server's own (what it read, and when), or have a route of their own, some with the Lead PIN. */
const EDITABLE = new Set(['attendance_tz', 'currency_symbol', 'discord_sheet_id', 'expected_hours', 'google_sa_key', 'history_done', 'late_grace', 'no_stamp_after', 'off_days', 'ot_allowance',
  'passing_threshold', 'portal_ignore', 'roadmap_headlines', 'sheet_tz', 'timesheet_gid', 'timesheet_manual', 'timesheet_tab']);
async function bootstrap(store: Store, trainer: number | null) {
  // The sync log gains a few hundred lines a day: the page needs only the newest ones.
  const rows = (t: string) => (t === 'portal_sync_logs' ? 'SELECT * FROM (SELECT * FROM portal_sync_logs ORDER BY id DESC LIMIT 500) ORDER BY id' : `SELECT * FROM ${t} ORDER BY id`);
  const res = await store.db.batch([...TABLES.map((t) => store.db.prepare(rows(t))), store.db.prepare('SELECT key, value FROM system_settings'), newOnes(store, trainer)]);
  const data: Row = {};
  TABLES.forEach((t, i) => (data[t] = res[i].results));
  data.settings = publicSettings(Object.fromEntries((res[TABLES.length].results as Row[]).map((r) => [r.key, r.value ?? ''])));
  const { n, news } = newsOf(res[TABLES.length + 1].results as Row[]);
  data.new_surveys = n;
  data.survey_news = news;
  return data;
}
const body = async (req: Request): Promise<Row> => {
  const b = await req.json().catch(() => null);
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Row) : {};
};

async function api(req: Request, env: Env, store: Store, path: string, ctx: ExecutionContext): Promise<Response> {
  const m = req.method;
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
  const isLead = viewer === 'all' || (viewer !== null && leads(await store.get('trainers', viewer)));
  // A task someone keeps to their own workspace is theirs alone, as their goals and reminders are.
  const seesTask = (r: Row) => !r.personal || viewer === 'all' || (viewer !== null && Number(r.assigned_to_id) === viewer);
  const seesCoaching = (r: Row) => isLead || r.visibility === 'Team' || (r.visibility === 'Trainer' && viewer !== null && Number(r.trainer_id) === viewer);
  const boot = async () => {
    const now = new Date().toISOString();
    const d: Row = await bootstrap(store, trainer);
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
      const old = await store.db.prepare('SELECT ics_url FROM trainer_calendars WHERE trainer_id = ?').bind(who).first<Row>();
      await store.db.prepare(`INSERT INTO trainer_calendars (trainer_id, ics_url) VALUES (?, ?)
        ON CONFLICT(trainer_id) DO UPDATE SET ics_url = excluded.ics_url, last_error = NULL`).bind(who, checkIcsUrl(b.ics_url)).run();
      try { await syncCalendar(store, who, tz); } catch (e) {
        // The one that worked until now stays.
        await (old ? store.db.prepare('UPDATE trainer_calendars SET ics_url = ?, last_error = NULL WHERE trainer_id = ?').bind(old.ics_url, who) : store.db.prepare('DELETE FROM trainer_calendars WHERE trainer_id = ?').bind(who)).run();
        throw e;
      }
      return json(await boot());
    }
    if (path === '/api/calendar/sync' && m === 'POST') { await syncCalendar(store, who, tz); return json(await boot()); }
    if (path === '/api/calendar' && m === 'DELETE') {
      await store.batch([
        store.db.prepare('DELETE FROM trainer_calendars WHERE trainer_id = ?').bind(who),
        dropFrom(store, who, Date.now(), tz), // what is over already stays in their hours
      ]);
      return json(await boot());
    }
  }
  if (path === '/api/auth/devices' && m === 'GET') return json(await listDevices(store, session));
  if (path === '/api/auth/revoke' && m === 'POST') {
    await revoke(req, store, session, await body(req));
    return json(await listDevices(store, session));
  }
  if (path === '/api/settings/training-rate' && m === 'POST') { await setTrainingRate(req, store, await body(req)); return json(publicSettings(await store.getSettings())); }
  if (path === '/api/auth/lead-pin' && m === 'POST') { await changeLeadPin(req, store, await body(req)); return json({ ok: true }); }
  if (path === '/api/auth/team-password' && m === 'POST') { const cookie = await changeTeamPassword(req, store, await body(req), trainer); return json({ ok: true }, 200, cookie ? { 'Set-Cookie': cookie } : {}); }
  if (path === '/api/bootstrap' && m === 'GET') {
    // Renew the cookie on every visit so a signed-in device never runs out on its own.
    const token = cookieOf(req);
    const data: Row = await boot();
    return json({ ...data, catching_up: await catchUp(env, store, ctx, data.settings) }, 200, session !== 'dev' && token ? { 'Set-Cookie': setCookie(token) } : {});
  }

  const today = async () => todayIn(trainingZone(await store.getSettings()));
  if (path === '/api/settings' && m === 'PUT') {
    const stmts: D1PreparedStatement[] = [], b = await body(req), was = await store.getSettings();
    const other = (...keys: string[]) => keys.some((k) => k in b && String(b[k] ?? '') !== (was[k] ?? ''));
    // Every day read so far was judged by these hours, or has its times in that time zone.
    if (other('expected_hours', 'late_grace')) await readBack(store, '0', await today());
    if (other('attendance_tz', 'sheet_tz')) await readBack(store, '0', await today(), true);
    for (const [k, v] of Object.entries(b)) {
      if (!EDITABLE.has(k)) continue;
      if (k === 'google_sa_key') {
        let sa;
        try { sa = parseSaKey(String(v)); } catch (e: any) { throw new HttpError(400, e.message); }
        stmts.push(store.settingStmt('google_sa_email', sa.client_email));
      }
      stmts.push(store.settingStmt(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? '')));
    }
    await store.batch(stmts);
    return json(publicSettings(await store.getSettings()));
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
    if (rm && m === 'POST') return json(await setTrainings(store, Number(rm[1]), (await body(req)).trainings, await today())); }
  if (path === '/api/attendance/crawl' && m === 'POST') {
    await store.setSetting('att_crawl_at', new Date().toISOString());
    const sync = hasLshPortal(env) ? await lshSyncLogged(store, env) : null; // they check what a sync has just made of the Portal
    return json({ results: await runAttendanceCrawlers(store, env, sync?.seen) });
  }
  if (path === '/api/modules/crawl' && m === 'POST') return json({ results: await runModuleCrawlers(store, env) });
  if (path === '/api/profiles/crawl' && m === 'POST') {
    await store.setSetting('crawl_at', new Date().toISOString());
    return json({ results: await runProfileCrawlers(store, env) });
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
  { const tp = /^\/api\/trainers\/(\d+)\/photo$/.exec(path);
    if (tp && m === 'GET') return await trainerPhoto(store, Number(tp[1])); }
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
  if (path === '/api/portal/sync' && m === 'POST' && hasLshPortal(env)) {
    return json({ log: (await lshSyncLogged(store, env, true)).log, data: await boot() });
  }
  // Plans from the builder: assigned as a whole, opened in full, and a result for each day.
  if (path === '/api/plans/assign' && m === 'POST') return json(await assignPlan(store, await body(req)), 201);
  { const pl = /^\/api\/plans\/(\d+)\/(document|day)$/.exec(path);
    if (pl && pl[2] === 'document' && m === 'GET') return new Response(await planDocument(store, Number(pl[1])), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    if (pl && pl[2] === 'day' && m === 'PATCH') return json(await setDay(store, Number(pl[1]), await body(req))); }
  // Why a trainee needs attention: a reason marked resolved, and brought back.
  if (path === '/api/attention' && m === 'POST') return json(await markResolved(store, await body(req), trainer), 201);
  { const at = /^\/api\/attention\/(\d+)$/.exec(path);
    if (at && m === 'DELETE') { await bringBack(store, Number(at[1])); return json({ ok: true }); } }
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
    if (table === 'attention_resolved' && m !== 'GET') throw new HttpError(403, 'Mark it resolved, or bring it back, in Needs Attention.');
    if (table === 'course_scores' && m !== 'GET') throw new HttpError(403, 'Scores come from the Portal; enter the others on the Trainee Tracker.');
    // The Lead approves overtime and reads the coaching notes: who that is, only the Lead says, or whoever has the Lead PIN.
    if (table === 'trainers' && m === 'DELETE') throw new HttpError(400, 'A trainer is not deleted: their logs, tasks and hours would lose their name. Untick Active in their profile instead.');
    if (table === 'trainers' && m !== 'GET' && !isLead) {
      const row = id === null ? null : await store.get(table, id), b = await body(req), other = id !== null && id !== viewer;
      if (other || leads(row) !== leads({ ...row, ...b })) {
        if (!b.pin) throw new HttpError(403, `Only the Lead, or someone with the Lead PIN, can change ${other ? 'the profile of another trainer' : 'who the Lead is'}.`);
        await verifyLeadPin(req, store, b.pin);
      }
      if (m === 'POST' && id === null) return json(await store.insert(table, b), 201);
      if (m === 'PATCH' && id !== null) return json(await store.update(table, id, b));
    }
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
    const sent = async (): Promise<Row> => {
      const b = await body(req);
      if (table === 'trainee_action_plans') delete b.drill_days; // its days get their results one by one, in a route of their own
      if (table === 'cohorts') delete b.tracks; // what the Portal showed about a batch is the sync's to write: a form left open does not put an older one back
      if (table !== 'cohorts' && table !== 'trainees') return b;
      const row = id === null ? null : await store.get(table, id), now = await today();
      // Whose time stamps these are, and by which days and hours they are judged: when that changes, the days read before are read again.
      const judged = table === 'trainees' ? ['full_name', 'discord_name', 'cohort_id'] : row ? ['start_date', 'schedule'] : [];
      if (judged.some((k) => k in b && String(b[k] ?? '') !== String(row?.[k] ?? ''))) {
        const batch = table === 'cohorts' ? row : await store.get('cohorts', Number(b.cohort_id ?? row?.cohort_id) || 0);
        await readBack(store, [batch?.start_date, table === 'cohorts' && b.start_date].filter(Boolean).sort()[0], now);
      }
      return table === 'trainees' ? await withHistory(store, row, b, now) : b;
    };
    if (m === 'POST' && id === null) {
      const b = await sent();
      // The sheet may have filled the day in since the page was loaded: what the trainer set goes on what is there now.
      const there = ['attendance_records', 'attendance_reasons'].includes(table) ? await store.db.prepare(`SELECT * FROM ${table} WHERE trainee_id = ? AND date = ?`).bind(b.trainee_id ?? null, b.date ?? null).first<Row>() : null;
      if (there) return json(await store.update(table, there.id, b.org_status ? { ...b, status: statusWith(String(b.org_status), there) } : b));
      return json(await store.insert(table, b), 201);
    }
    if (m === 'PATCH' && id !== null) return json(await store.update(table, id, await sent()));
    if (m === 'DELETE' && id !== null) {
      if (table === 'cohorts' && (await store.all('trainees')).some((t) => t.cohort_id === id || movesOf(t).some((x) => x.cohort === id)))
        throw new HttpError(409, 'This batch still has trainees, or had some who moved on from it. Move or delete them first, or set its Status to Completed.');
      // A reason removed in the app stays as a blank one, so the next read of the Discord log doesn't bring it back.
      if (table === 'attendance_reasons') await store.db.prepare("UPDATE attendance_reasons SET reason = '' WHERE id = ?").bind(id).run();
      else {
        const day = table === 'attendance_records' ? (await store.get(table, id))?.date : undefined;
        await store.remove(table, id);
        await readBack(store, day, day && await today()); // what the sheet has for a cleared day comes back
      }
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
  await syncAllCalendars(store, env.APP_TZ || 'America/New_York').catch(() => {});
  // The crawlers, each once an hour, over what was just read. This runs every 15 minutes and does one group of them, the one that has waited
  // longest, so that a run stays within the 50 calls to outside services, and the 50 questions to the database, that
  // Cloudflare's free plan allows. Those that need few of either go along with others: the ones of what fills itself in
  // with the attendance's, and the ones of the other modules with the last of the profiles'.
  store.forget();
  const set = await store.getSettings();
  const jobs: [string, () => Promise<unknown>][] = [['crawl_at', () => runProfileCrawlers(store, env, 0)], ['crawl_at_1', () => runProfileCrawlers(store, env, 1)], ['crawl_at_2', () => runProfileCrawlers(store, env, 2).finally(() => runModuleCrawlers(store, env))], ['att_crawl_at', () => runAttendanceCrawlers(store, env, sync?.seen)]];
  const [next] = jobs.map(([key, crawl]) => ({ key, crawl, last: Date.parse(set[key] || '') || 0 })).sort((a, b) => a.last - b.last);
  if (Date.now() - next.last > 55 * 60_000) { await store.setSetting(next.key, new Date().toISOString()); await next.crawl().catch(() => {}); }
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
