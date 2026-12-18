/** Two-way sync engine: runs the enabled sync rules through the portal adapter and writes the audit log. */
import { todayIn, type Env, type Row, type Store } from '../db.ts';
import { getPortalApi, type PortalAdapter, type PortalFeedback, type PortalTrainee, type PortalAssessment, type PortalAttendance } from './portalApi.ts';

type Result = { count: number; status?: 'success' | 'partial'; message: string };
type Ctx = { store: Store; env: Env; settings: Record<string, string> };
export type SyncJob = { key: string; direction: 'inbound' | 'outbound'; entity: string; setting: string; run: (api: PortalAdapter, ctx: Ctx) => Promise<Result> };

const byExt = (rows: Row[]) => new Map(rows.filter((r) => r.external_portal_id).map((r) => [r.external_portal_id, r]));
const now = () => new Date().toISOString();

// ---- inbound appliers (shared by sync + webhooks). Each reads once and writes in a single batch. ----
export async function applyTrainees(store: Store, items: PortalTrainee[]): Promise<number> {
  const d = await store.tables(['cohorts', 'trainees']);
  const cohorts = byExt(d.cohorts), existing = byExt(d.trainees);
  const stmts: (D1PreparedStatement | null)[] = [];
  for (const t of items) {
    const cohort = cohorts.get(t.cohort_external_id);
    const data: Row = { full_name: t.full_name, email: t.email, last_synced_at: now() };
    if (cohort) data.cohort_id = cohort.id;
    const cur = existing.get(t.external_portal_id);
    if (cur) stmts.push(store.updateStmt('trainees', cur.id, data));
    else if (cohort) stmts.push(store.insertStmt('trainees', { ...data, external_portal_id: t.external_portal_id, pre_training_score: t.pre_training_score ?? null }));
  }
  await store.batch(stmts);
  return stmts.length;
}
export async function applyAssessments(store: Store, items: PortalAssessment[]): Promise<{ updated: number; incomplete: number }> {
  const existing = byExt(await store.all('trainees'));
  const stmts: (D1PreparedStatement | null)[] = [];
  let incomplete = 0;
  for (const a of items) {
    const cur = existing.get(a.trainee_external_id);
    if (!cur) continue;
    const data: Row = { last_synced_at: now() };
    for (const k of ['assessment_score', 'mock_score', 'qa_score'] as const) if (a[k] !== undefined && a[k] !== null) data[k] = a[k];
    if ([a.assessment_score, a.mock_score, a.qa_score].some((v) => v === null || v === undefined)) incomplete++;
    stmts.push(store.updateStmt('trainees', cur.id, data));
  }
  await store.batch(stmts);
  return { updated: stmts.length, incomplete };
}
export async function applyAttendance(store: Store, items: PortalAttendance[]): Promise<number> {
  const existing = byExt(await store.all('trainees'));
  const stmts: D1PreparedStatement[] = [];
  for (const a of items) {
    const t = existing.get(a.trainee_external_id);
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(String(a.date)) || !['Present', 'Late', 'Absent', 'Excused'].includes(a.status)) continue;
    stmts.push(store.db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, notes, source) VALUES (?, ?, ?, ?, 'portal')
                ON CONFLICT(trainee_id, date) DO UPDATE SET status = excluded.status, notes = excluded.notes, source = 'portal'`).bind(t.id, a.date, a.status, a.notes ?? null));
  }
  await store.batch(stmts);
  return stmts.length;
}
export async function applyFeedback(store: Store, items: PortalFeedback[], formUrl: string | null): Promise<number> {
  if (!items.length) return 0;
  const d = await store.tables(['cohorts', 'trainees']);
  const cohorts = byExt(d.cohorts), trainees = byExt(d.trainees);
  await store.batch(items.map((f) => {
    const trainee = f.trainee_external_id ? trainees.get(f.trainee_external_id) : null;
    const cohort = (f.cohort_external_id && cohorts.get(f.cohort_external_id)) || (trainee && d.cohorts.find((c) => c.id === trainee.cohort_id));
    return store.insertStmt('feedback_logs', {
      cohort_id: cohort?.id ?? null, trainee_id: trainee?.id ?? null, trainer_id: cohort?.lead_trainer_id ?? null, date: f.date,
      overall_rating: f.overall_rating, curriculum_rating: f.curriculum_rating, support_rating: f.support_rating,
      comments: f.comments ?? null, improvement_suggestions: f.improvement_suggestions ?? null, form_source_url: formUrl, source: 'portal', status: 'New',
    });
  }));
  return items.length;
}

// ---- jobs --------------------------------------------------------------------
export const JOBS: SyncJob[] = [
  {
    key: 'in_rosters', direction: 'inbound', entity: 'Trainees', setting: 'sync_in_rosters',
    run: async (api, { store }) => {
      const cohorts = await api.fetchCohorts();
      const existing = byExt(await store.all('cohorts'));
      let newCohorts = 0;
      await store.batch(cohorts.map((c) => {
        const cur = existing.get(c.external_portal_id);
        if (cur) return store.updateStmt('cohorts', cur.id, { name: c.name, program_track: c.program_track, start_date: c.start_date, end_date: c.end_date });
        newCohorts++;
        return store.insertStmt('cohorts', { ...c, status: c.status || 'Active' });
      }));
      const n = await applyTrainees(store, await api.fetchTrainees());
      return { count: n, message: `Inbound Trainees Synced: ${n} (${cohorts.length} cohorts${newCohorts ? `, ${newCohorts} new` : ''})` };
    },
  },
  {
    key: 'in_assessments', direction: 'inbound', entity: 'Assessments', setting: 'sync_in_assessments',
    run: async (api, { store }) => {
      const { updated, incomplete } = await applyAssessments(store, await api.fetchAssessments());
      return incomplete
        ? { count: updated, status: 'partial', message: `Assessment scores updated: ${updated} — ${incomplete} trainee(s) still missing one or more LMS scores` }
        : { count: updated, message: `Assessment scores updated: ${updated}` };
    },
  },
  {
    key: 'in_attendance', direction: 'inbound', entity: 'Attendance', setting: 'sync_in_attendance',
    run: async (api, { store, env }) => {
      const n = await applyAttendance(store, await api.fetchAttendance(todayIn(env.APP_TZ)));
      return { count: n, message: n ? `Portal check-ins imported: ${n}` : 'No new portal check-ins for today' };
    },
  },
  {
    key: 'in_feedback', direction: 'inbound', entity: 'Feedback', setting: 'sync_in_feedback',
    run: async (api, { store, settings }) => {
      const n = await applyFeedback(store, await api.fetchFeedback(settings.last_feedback_sync || null), settings.feedback_form_url || null);
      await store.setSetting('last_feedback_sync', now());
      return { count: n, message: `Inbound Feedback Responses: ${n}` };
    },
  },
  {
    key: 'out_deployment', direction: 'outbound', entity: 'Trainees', setting: 'sync_out_deployment',
    run: async (api, { store }) => {
      const items = (await store.all('trainees'))
        .filter((t) => t.external_portal_id && (t.overall_status === 'Ready for Production' || ['Deployed', 'Dropped/Attrited'].includes(t.deployment_status)))
        .map((t) => ({ external_portal_id: t.external_portal_id, deployment_status: t.deployment_status, overall_status: t.overall_status, deployment_date: t.deployment_date }));
      const n = await api.pushDeploymentStatuses(items);
      return { count: n, message: `Deployment statuses pushed: ${n}` };
    },
  },
  {
    key: 'out_action_plans', direction: 'outbound', entity: 'Action Plans', setting: 'sync_out_action_plans',
    run: async (api, { store }) => {
      const d = await store.tables(['trainees', 'action_plan_milestones', 'trainee_action_plans']);
      const trainees = new Map(d.trainees.map((t) => [t.id, t]));
      const plans = d.trainee_action_plans.filter((p) => p.is_visible_on_portal && p.status !== 'Draft' && trainees.get(p.trainee_id)?.external_portal_id);
      const items = plans.map((p) => {
        const ms = d.action_plan_milestones.filter((m) => m.action_plan_id === p.id);
        return {
          trainee_external_id: trainees.get(p.trainee_id)!.external_portal_id, plan_id: p.id, title: p.title, plan_type: p.plan_type, target_metric: p.target_metric,
          status: p.status, target_date: p.target_date, progress: ms.length ? Math.round((ms.filter((m) => m.is_completed).length / ms.length) * 100) : 0,
          // Only trainee-assigned milestones are shared with the trainee-facing portal.
          milestones: ms.filter((m) => m.assigned_to === 'trainee').map((m) => ({ step_description: m.step_description, due_date: m.due_date, is_completed: !!m.is_completed })),
        };
      });
      const n = await api.publishActionPlans(items);
      return { count: n, message: n ? `Outbound Action Plans Published: ${n} (${plans.map((p) => `"${p.title}"`).join(', ')})` : 'No action plans are marked Visible on Trainee Portal' };
    },
  },
  {
    key: 'out_resources', direction: 'outbound', entity: 'Resources', setting: 'sync_out_resources',
    run: async (api, { store }) => {
      const items = (await store.all('resources')).filter((r) => r.publish_to_portal).map((r) => ({ resource_id: r.id, category: r.category, title: r.title, description: r.description, url: r.url }));
      const n = await api.publishResources(items);
      return { count: n, message: `Management updates / curriculum links pushed: ${n}` };
    },
  },
];

export async function runSync(store: Store, env: Env, filter?: { direction?: string; entity?: string; force?: boolean }): Promise<Row[]> {
  const settings = await store.getSettings();
  const api = getPortalApi(env, store, settings);
  const ctx: Ctx = { store, env, settings };
  const entries: Row[] = [];
  for (const job of JOBS) {
    if (filter?.direction && filter.direction !== job.direction) continue;
    if (filter?.entity && filter.entity !== job.entity) continue;
    if (settings[job.setting] !== '1' && !filter?.force) continue;
    let entry: Row;
    try {
      const r = await job.run(api, ctx);
      entry = { records_processed: r.count, status: r.status || 'success', message: r.message };
    } catch (e: any) {
      entry = { records_processed: 0, status: 'error', message: e?.message || 'Unknown sync error' };
    }
    entries.push({ direction: job.direction, entity_type: job.entity, synced_at: now(), ...entry });
  }
  if (!entries.length) return [];
  const res = await store.db.batch([
    ...entries.map((e) => store.insertStmt('portal_sync_logs', e)),
    store.settingStmt('portal_connected', entries.every((l) => l.status === 'error') ? '0' : '1'),
  ]);
  return entries.map((_, i) => (res[i].results as Row[])[0]);
}
