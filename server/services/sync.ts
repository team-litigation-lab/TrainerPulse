/** Two-way sync engine: runs the enabled sync rules through the portal adapter and writes the audit log. */
import { all, db, getSettings, insert, setSetting, update } from '../db.ts';
import { getPortalApi, type PortalAdapter, type PortalFeedback, type PortalTrainee, type PortalAssessment, type PortalAttendance } from './portalApi.ts';

type Row = Record<string, any>;
type Result = { count: number; status?: 'success' | 'partial'; message: string };
export type SyncJob = { key: string; direction: 'inbound' | 'outbound'; entity: string; setting: string; run: (api: PortalAdapter) => Promise<Result> };

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const byExt = (table: string) => new Map(all(table).filter((r) => r.external_portal_id).map((r) => [r.external_portal_id, r]));

// ---- inbound appliers (shared by sync + webhooks) ----------------------------
export function applyTrainees(items: PortalTrainee[]): number {
  const cohorts = byExt('cohorts');
  const existing = byExt('trainees');
  let n = 0;
  for (const t of items) {
    const cohort = cohorts.get(t.cohort_external_id);
    const data: Row = { full_name: t.full_name, email: t.email, last_synced_at: new Date().toISOString() };
    if (cohort) data.cohort_id = cohort.id;
    const cur = existing.get(t.external_portal_id);
    if (cur) update('trainees', cur.id, data);
    else if (cohort) insert('trainees', { ...data, external_portal_id: t.external_portal_id, pre_training_score: t.pre_training_score ?? null });
    else continue;
    n++;
  }
  return n;
}
export function applyAssessments(items: PortalAssessment[]): { updated: number; incomplete: number } {
  const existing = byExt('trainees');
  let updated = 0, incomplete = 0;
  for (const a of items) {
    const cur = existing.get(a.trainee_external_id);
    if (!cur) continue;
    const data: Row = { last_synced_at: new Date().toISOString() };
    for (const k of ['assessment_score', 'mock_score', 'qa_score'] as const) if (a[k] !== undefined && a[k] !== null) data[k] = a[k];
    if ([a.assessment_score, a.mock_score, a.qa_score].some((v) => v === null || v === undefined)) incomplete++;
    update('trainees', cur.id, data);
    updated++;
  }
  return { updated, incomplete };
}
export function applyAttendance(items: PortalAttendance[]): number {
  const existing = byExt('trainees');
  let n = 0;
  for (const a of items) {
    const t = existing.get(a.trainee_external_id);
    if (!t) continue;
    db.prepare(`INSERT INTO attendance_records (trainee_id, date, status, notes, source) VALUES (?, ?, ?, ?, 'portal')
                ON CONFLICT(trainee_id, date) DO UPDATE SET status = excluded.status, notes = excluded.notes, source = 'portal'`).run(t.id, a.date, a.status, a.notes ?? null);
    n++;
  }
  return n;
}
export function applyFeedback(items: PortalFeedback[]): number {
  const cohorts = byExt('cohorts');
  const trainees = byExt('trainees');
  const formUrl = getSettings().feedback_form_url || null;
  for (const f of items) {
    const trainee = f.trainee_external_id ? trainees.get(f.trainee_external_id) : null;
    const cohort = (f.cohort_external_id && cohorts.get(f.cohort_external_id)) || (trainee && all('cohorts').find((c) => c.id === trainee.cohort_id));
    insert('feedback_logs', {
      cohort_id: cohort?.id ?? null, trainee_id: trainee?.id ?? null, trainer_id: cohort?.lead_trainer_id ?? null, date: f.date,
      overall_rating: f.overall_rating, curriculum_rating: f.curriculum_rating, support_rating: f.support_rating,
      comments: f.comments ?? null, improvement_suggestions: f.improvement_suggestions ?? null, form_source_url: formUrl, source: 'portal', status: 'New',
    });
  }
  return items.length;
}

// ---- jobs --------------------------------------------------------------------
export const JOBS: SyncJob[] = [
  {
    key: 'in_rosters', direction: 'inbound', entity: 'Trainees', setting: 'sync_in_rosters',
    run: async (api) => {
      const cohorts = await api.fetchCohorts();
      const existing = byExt('cohorts');
      let newCohorts = 0;
      for (const c of cohorts) {
        const cur = existing.get(c.external_portal_id);
        if (cur) update('cohorts', cur.id, { name: c.name, program_track: c.program_track, start_date: c.start_date, end_date: c.end_date });
        else { insert('cohorts', { ...c, status: c.status || 'Active' }); newCohorts++; }
      }
      const n = applyTrainees(await api.fetchTrainees());
      return { count: n, message: `Inbound Trainees Synced: ${n} (${cohorts.length} cohorts${newCohorts ? `, ${newCohorts} new` : ''})` };
    },
  },
  {
    key: 'in_assessments', direction: 'inbound', entity: 'Assessments', setting: 'sync_in_assessments',
    run: async (api) => {
      const { updated, incomplete } = applyAssessments(await api.fetchAssessments());
      return incomplete
        ? { count: updated, status: 'partial', message: `Assessment scores updated: ${updated} — ${incomplete} trainee(s) still missing one or more LMS scores` }
        : { count: updated, message: `Assessment scores updated: ${updated}` };
    },
  },
  {
    key: 'in_attendance', direction: 'inbound', entity: 'Attendance', setting: 'sync_in_attendance',
    run: async (api) => {
      const n = applyAttendance(await api.fetchAttendance(today()));
      return { count: n, message: n ? `Portal check-ins imported: ${n}` : 'No new portal check-ins for today' };
    },
  },
  {
    key: 'in_feedback', direction: 'inbound', entity: 'Feedback', setting: 'sync_in_feedback',
    run: async (api) => {
      const n = applyFeedback(await api.fetchFeedback(getSettings().last_feedback_sync || null));
      setSetting('last_feedback_sync', new Date().toISOString());
      return { count: n, message: `Inbound Feedback Responses: ${n}` };
    },
  },
  {
    key: 'out_deployment', direction: 'outbound', entity: 'Trainees', setting: 'sync_out_deployment',
    run: async (api) => {
      const items = all('trainees')
        .filter((t) => t.external_portal_id && (t.overall_status === 'Ready for Production' || ['Deployed', 'Dropped/Attrited'].includes(t.deployment_status)))
        .map((t) => ({ external_portal_id: t.external_portal_id, deployment_status: t.deployment_status, overall_status: t.overall_status, deployment_date: t.deployment_date }));
      const n = await api.pushDeploymentStatuses(items);
      return { count: n, message: `Deployment statuses pushed: ${n}` };
    },
  },
  {
    key: 'out_action_plans', direction: 'outbound', entity: 'Action Plans', setting: 'sync_out_action_plans',
    run: async (api) => {
      const trainees = new Map(all('trainees').map((t) => [t.id, t]));
      const milestones = all('action_plan_milestones');
      const plans = all('trainee_action_plans').filter((p) => p.is_visible_on_portal && p.status !== 'Draft' && trainees.get(p.trainee_id)?.external_portal_id);
      const items = plans.map((p) => {
        const ms = milestones.filter((m) => m.action_plan_id === p.id);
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
    run: async (api) => {
      const items = all('resources').filter((r) => r.publish_to_portal).map((r) => ({ resource_id: r.id, category: r.category, title: r.title, description: r.description, url: r.url }));
      const n = await api.publishResources(items);
      return { count: n, message: `Management updates / curriculum links pushed: ${n}` };
    },
  },
];

export async function runSync(filter?: { direction?: string; entity?: string; force?: boolean }): Promise<Row[]> {
  const api = getPortalApi();
  const settings = getSettings();
  const logs: Row[] = [];
  let anyError = false;
  for (const job of JOBS) {
    if (filter?.direction && filter.direction !== job.direction) continue;
    if (filter?.entity && filter.entity !== job.entity) continue;
    if (settings[job.setting] !== '1' && !filter?.force) continue;
    let entry: Row;
    try {
      const r = await job.run(api);
      entry = { records_processed: r.count, status: r.status || 'success', message: r.message };
    } catch (e: any) {
      anyError = true;
      entry = { records_processed: 0, status: 'error', message: e?.message || 'Unknown sync error' };
    }
    logs.push(insert('portal_sync_logs', { direction: job.direction, entity_type: job.entity, synced_at: new Date().toISOString(), ...entry }));
  }
  if (logs.length) setSetting('portal_connected', anyError && logs.every((l) => l.status === 'error') ? '0' : '1');
  return logs;
}
