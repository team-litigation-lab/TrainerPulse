/**
 * Portal API service abstraction.
 *
 * TrainerPulse talks to the external Company/Trainee Portal only through the
 * `PortalAdapter` interface below. Two adapters are provided:
 *
 *   - MockPortalAdapter (default)  — simulates the portal so the whole UI,
 *     Sync Now button and sync logs work out of the box with no credentials.
 *   - LivePortalAdapter            — calls the real portal REST API.
 *
 * Switch with one variable (wrangler.jsonc `vars`, or .dev.vars locally):  PORTAL_API_MODE=live
 *
 * Live REST contract (all JSON, `Authorization: Bearer <token>`):
 *   GET  {base}/api/v1/health
 *   GET  {base}/api/v1/cohorts                    -> PortalCohort[]
 *   GET  {base}/api/v1/trainees                   -> PortalTrainee[]
 *   GET  {base}/api/v1/assessments                -> PortalAssessment[]
 *   GET  {base}/api/v1/attendance?date=YYYY-MM-DD -> PortalAttendance[]
 *   GET  {base}/api/v1/feedback?since=ISO         -> PortalFeedback[]
 *   POST {base}/api/v1/trainees/deployment-status   { items: PortalDeploymentPush[] }
 *   POST {base}/api/v1/action-plans                 { items: PortalActionPlanPush[] }
 *   POST {base}/api/v1/resources                    { items: PortalResourcePush[] }
 * Adjust the paths in LivePortalAdapter if your portal differs — nothing else
 * in the app needs to change.
 */
import { todayIn, type Env, type Row, type Store } from '../db.ts';

export type PortalMode = 'mock' | 'live' | 'lsh';

export interface PortalCohort { external_portal_id: string; name: string; program_track?: string; start_date?: string; end_date?: string; status?: string }
export interface PortalTrainee { external_portal_id: string; cohort_external_id: string; full_name: string; email?: string; pre_training_score?: number }
export interface PortalAssessment { trainee_external_id: string; assessment_score?: number | null; mock_score?: number | null; qa_score?: number | null }
export interface PortalAttendance { trainee_external_id: string; date: string; status: 'Present' | 'Late' | 'Absent' | 'Excused'; notes?: string }
export interface PortalFeedback {
  cohort_external_id?: string; trainee_external_id?: string | null; date: string;
  overall_rating: number; curriculum_rating: number; support_rating: number; comments?: string; improvement_suggestions?: string;
}
export interface PortalDeploymentPush { external_portal_id: string; deployment_status: string; overall_status: string; deployment_date?: string | null }
export interface PortalActionPlanPush {
  trainee_external_id: string; plan_id: number; title: string; plan_type: string; target_metric: string; status: string; target_date: string; progress: number;
  milestones: { step_description: string; due_date: string; is_completed: boolean }[];
}
export interface PortalResourcePush { resource_id: number; category: string; title: string; description: string; url: string }

export interface PortalAdapter {
  readonly mode: PortalMode;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  fetchCohorts(): Promise<PortalCohort[]>;
  fetchTrainees(): Promise<PortalTrainee[]>;
  fetchAssessments(): Promise<PortalAssessment[]>;
  fetchAttendance(date: string): Promise<PortalAttendance[]>;
  fetchFeedback(since: string | null): Promise<PortalFeedback[]>;
  pushDeploymentStatuses(items: PortalDeploymentPush[]): Promise<number>;
  publishActionPlans(items: PortalActionPlanPush[]): Promise<number>;
  publishResources(items: PortalResourcePush[]): Promise<number>;
}

export interface PortalConfig { baseUrl: string; token: string; webhookSecret: string }

/** Worker variables/secrets win over values saved in Portal Sync & Settings. */
export function getPortalConfig(env: Env, s: Record<string, string>): PortalConfig {
  return {
    baseUrl: (env.PORTAL_BASE_URL || s.portal_base_url || '').replace(/\/+$/, ''),
    token: env.PORTAL_API_TOKEN || s.portal_api_token || '',
    webhookSecret: env.PORTAL_WEBHOOK_SECRET || s.portal_webhook_secret || '',
  };
}

export const getPortalMode = (env: Env): PortalMode => ((env as any).PORTAL_DB ? 'lsh' : env.PORTAL_API_MODE === 'live' ? 'live' : 'mock');

// ---------------------------------------------------------------------------
// Mock adapter — mirrors the local database as if it were the portal.
// ---------------------------------------------------------------------------
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MOCK_FEEDBACK = [
  ['The daily recap quizzes help the lessons stick.', 'Share the quiz answer keys after each session.'],
  ['Trainers give very specific feedback on mock calls.', 'More examples of excellent calls to model.'],
  ['Tool walkthroughs are clear and well paced.', 'A printable shortcut cheat sheet would help.'],
  ['I like that action plans are visible on the portal.', 'Send a reminder the day before a milestone is due.'],
];

class MockPortalAdapter implements PortalAdapter {
  readonly mode = 'mock' as const;
  constructor(private cfg: PortalConfig, private store: Store, private tz?: string) {}
  private ext = (rows: Row[]) => rows.filter((r) => r.external_portal_id);

  async testConnection() {
    await delay(200);
    if (!this.cfg.baseUrl) return { ok: false, message: 'Portal Base URL is not set.' };
    if (!this.cfg.token) return { ok: false, message: 'API key / bearer token is not set.' };
    return { ok: true, message: `Mock portal reachable at ${this.cfg.baseUrl} (simulated — no network call was made).` };
  }
  async fetchCohorts(): Promise<PortalCohort[]> {
    return this.ext(await this.store.all('cohorts')).map((c) => ({ external_portal_id: c.external_portal_id, name: c.name, program_track: c.program_track, start_date: c.start_date, end_date: c.end_date, status: c.status }));
  }
  async fetchTrainees(): Promise<PortalTrainee[]> {
    const d = await this.store.tables(['cohorts', 'trainees']);
    const cohorts = new Map(d.cohorts.map((c) => [c.id, c.external_portal_id]));
    return this.ext(d.trainees).map((t) => ({ external_portal_id: t.external_portal_id, cohort_external_id: cohorts.get(t.cohort_id), full_name: t.full_name, email: t.email, pre_training_score: t.pre_training_score }));
  }
  async fetchAssessments(): Promise<PortalAssessment[]> {
    return this.ext(await this.store.all('trainees')).map((t) => ({ trainee_external_id: t.external_portal_id, assessment_score: t.assessment_score, mock_score: t.mock_score, qa_score: t.qa_score }));
  }
  /** Simulates portal check-ins for in-training trainees who have no record yet for `date`. */
  async fetchAttendance(date: string): Promise<PortalAttendance[]> {
    const d = await this.store.tables(['trainees', 'attendance_records']);
    const have = new Set(d.attendance_records.filter((a) => a.date === date).map((a) => a.trainee_id));
    return this.ext(d.trainees)
      .filter((t) => t.deployment_status === 'In Training' && !have.has(t.id))
      .map((t) => ({ trainee_external_id: t.external_portal_id, date, status: 'Present' as const, notes: 'Portal check-in' }));
  }
  /** Simulates one newly submitted feedback form response per sync. */
  async fetchFeedback(): Promise<PortalFeedback[]> {
    const d = await this.store.tables(['trainees', 'cohorts', 'feedback_logs']);
    const active = this.ext(d.trainees).filter((t) => t.deployment_status === 'In Training');
    if (!active.length) return [];
    const n = d.feedback_logs.length;
    const t = active[n % active.length];
    const cohort = d.cohorts.find((c) => c.id === t.cohort_id);
    const [comments, improvement_suggestions] = MOCK_FEEDBACK[n % MOCK_FEEDBACK.length];
    return [{
      cohort_external_id: cohort?.external_portal_id, trainee_external_id: n % 3 === 0 ? null : t.external_portal_id,
      date: todayIn(this.tz),
      overall_rating: 4 + (n % 2), curriculum_rating: 4, support_rating: 5 - (n % 3 === 2 ? 1 : 0), comments, improvement_suggestions,
    }];
  }
  async pushDeploymentStatuses(items: PortalDeploymentPush[]) { return items.length; }
  async publishActionPlans(items: PortalActionPlanPush[]) { return items.length; }
  async publishResources(items: PortalResourcePush[]) { return items.length; }
}

// ---------------------------------------------------------------------------
// Live adapter — real REST calls.
// ---------------------------------------------------------------------------
class LivePortalAdapter implements PortalAdapter {
  readonly mode = 'live' as const;
  constructor(private cfg: PortalConfig) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.cfg.baseUrl) throw new Error('Portal Base URL is not configured');
    const res = await fetch(`${this.cfg.baseUrl}/api/v1${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${this.cfg.token}`, ...(init.headers || {}) },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Portal responded ${res.status} ${res.statusText} for ${path}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }
  private list = async <T>(path: string): Promise<T[]> => {
    const body = await this.request<any>(path);
    return Array.isArray(body) ? body : (body?.data ?? body?.items ?? []);
  };
  private push = async (path: string, items: unknown[]): Promise<number> => {
    if (!items.length) return 0;
    const body = await this.request<any>(path, { method: 'POST', body: JSON.stringify({ items }) });
    return typeof body?.accepted === 'number' ? body.accepted : items.length;
  };

  async testConnection() {
    try {
      await this.request('/health');
      return { ok: true, message: `Connected to ${this.cfg.baseUrl}` };
    } catch (e: any) {
      return { ok: false, message: e.message || 'Connection failed' };
    }
  }
  fetchCohorts = () => this.list<PortalCohort>('/cohorts');
  fetchTrainees = () => this.list<PortalTrainee>('/trainees');
  fetchAssessments = () => this.list<PortalAssessment>('/assessments');
  fetchAttendance = (date: string) => this.list<PortalAttendance>(`/attendance?date=${encodeURIComponent(date)}`);
  fetchFeedback = (since: string | null) => this.list<PortalFeedback>(`/feedback${since ? `?since=${encodeURIComponent(since)}` : ''}`);
  pushDeploymentStatuses = (items: PortalDeploymentPush[]) => this.push('/trainees/deployment-status', items);
  publishActionPlans = (items: PortalActionPlanPush[]) => this.push('/action-plans', items);
  publishResources = (items: PortalResourcePush[]) => this.push('/resources', items);
}

export function getPortalApi(env: Env, store: Store, settings: Record<string, string>): PortalAdapter {
  const cfg = getPortalConfig(env, settings);
  return getPortalMode(env) === 'live' ? new LivePortalAdapter(cfg) : new MockPortalAdapter(cfg, store, env.APP_TZ);
}
