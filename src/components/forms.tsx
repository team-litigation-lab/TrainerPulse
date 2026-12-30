import { lazy, Suspense, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { activeTrainers, ALL_TRAINERS, byId, canOpenWorkspace, fromGoogle, leads, LOG_STATUSES, PLAN_STATUSES, TASK_STATUSES, type DB, type Row } from '../lib/metrics';
import { addDays, thisYear, todayStr } from '../lib/util';
import { Modal } from './ui';
import { TO_NEXT, TRANSFERRED } from '../lib/moves';
import { METRICS, OUTCOMES, RATING_AREAS, SECTIONS, TURNOVER_REASONS, type SectionKey } from '../lib/yearEnd';

type Opt = { value: any; label: string };
type Field = {
  name: string; label: string;
  type?: 'swatch' | 'text' | 'textarea' | 'date' | 'datetime-local' | 'number' | 'select' | 'checkbox' | 'url' | 'email' | 'month' | 'color' | 'password';
  options?: (db: DB, row: Row) => (Opt | string)[];
  required?: boolean; full?: boolean; min?: number; max?: number; step?: number; placeholder?: string; virtual?: boolean; createOnly?: boolean; help?: string;
  show?: (row: Row, s: Ctx) => boolean;
};
type Ctx = ReturnType<typeof useStore>;
type FormDef = {
  table: string; noun: string; fields: Field[];
  defaults?: (s: Ctx) => Row;
  validate?: (row: Row, s: Ctx, initial: Row) => string | null;
  /** Why this record can only be read here, or ''. */
  locked?: (row: Row) => string;
  confirmDelete?: (row: Row) => string;
  onChange?: (row: Row, name: string, s: Ctx) => Row;
  submit?: (row: Row, s: Ctx, initial: Row) => Promise<Row | null>;
  after?: (saved: Row, row: Row, s: Ctx, initial: Row) => Promise<void> | void;
  canDelete?: boolean;
};

const trainers = (db: DB): Opt[] => activeTrainers(db).map((t) => ({ value: t.id, label: t.name }));
const trainees = (db: DB): Opt[] => db.trainees.map((t) => ({ value: t.id, label: `${t.full_name} · ${db.cohorts.find((c) => c.id === t.cohort_id)?.name.split(' - ')[0] ?? ''}` }));
const cohorts = (db: DB): Opt[] => db.cohorts.map((c) => ({ value: c.id, label: c.name }));
const none = (label: string): Opt => ({ value: '', label });
/** A plan from the builder is written for its trainee, day by day: neither can change afterwards. */
const byHand = (r: Row) => !r.drill_days;
/** Whether this is somebody else's profile (a new trainer has none yet). */
const others = (r: Row, s: Ctx) => !!r.id && Number(r.id) !== Number((s.db as any).signed_in_as);

export const TRAINER_SESSION_TYPES = ['1:1 Coaching', 'Calibration Review', 'Session Observation', 'Feedback', 'Recognition'];
export const TRAINER_FOCUS = ['Coaching Quality', 'Scoring Consistency', 'Facilitation', 'Follow-up Discipline', 'Attendance Tracking', 'Admin & Reporting', 'Other'];
export const SHARE_OPTIONS = [{ value: 'Private', label: 'Private: only Matt (Lead)' }, { value: 'Trainer', label: 'Share with this trainer' }, { value: 'Team', label: 'Share with the whole team' }];
/** ROYGBIV font colors for Pulse Updates (shades in styles.css stay readable in light and dark mode). */
export const TEXT_COLORS = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Indigo', 'Violet'];
export const FOCUS_METRICS = ['Communication', 'Accuracy', 'Attendance', 'Tool Mastery', 'Productivity', 'Compliance (Company Policies)', 'Overall Check-In'];
export const PLAN_TYPES = ['Remediation / At-Risk', 'Skill Improvement', 'Attendance Recovery', 'Fast-Track / Upskill'];
export const FLAG_CATEGORIES = ['Tech Issue', 'Tools & Access', 'Compliance', 'Other'];
export const FLAG_SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];

export const PLAN_TEMPLATES: Record<string, { title: string; plan_type: string; target_metric: string; steps: [string, 'trainee' | 'owner', number][] }> = {
  'Attendance Recovery Plan': {
    title: 'Attendance Recovery Plan', plan_type: 'Attendance Recovery', target_metric: '100% attendance for 10 consecutive training days',
    steps: [['1-on-1 to identify attendance barriers and agree on commitments', 'owner', 1], ['Submit a backup connectivity / schedule contingency plan', 'trainee', 3], ['Daily check-in message 30 minutes before shift', 'trainee', 7], ['Mid-plan attendance review', 'owner', 7], ['Final review: 10 consecutive days present', 'owner', 14]],
  },
  'QA Score Boost Plan': {
    title: 'QA Score Boost Plan', plan_type: 'Remediation / At-Risk', target_metric: 'Raise QA Score to the passing threshold or higher',
    steps: [['Review last 3 QA audits and list the top error patterns', 'trainee', 2], ['Complete the verification-checklist refresher module', 'trainee', 4], ['Daily spot-audit of 10 items with written feedback', 'owner', 7], ['Mid-plan QA audit', 'owner', 8], ['Final QA audit and sign-off', 'owner', 14]],
  },
  'Communication Fluency Plan': {
    title: 'Communication Fluency Plan', plan_type: 'Skill Improvement', target_metric: 'Mock call rating of 4.0+ with consistent pacing and empathy statements',
    steps: [['Daily 15-minute shadow-reading and pacing drill', 'trainee', 5], ['Record two mock calls and self-score against the rubric', 'trainee', 6], ['Review recordings together and set two focus behaviors', 'owner', 7], ['Live mock call assessment', 'owner', 12]],
  },
};

export const FORMS: Record<string, FormDef> = {
  pulse: {
    table: 'daily_pulse_updates', noun: 'Pulse Update',
    fields: [
      { name: 'column_type', label: 'Column', type: 'select', required: true, options: () => [{ value: 'whats_new', label: "What's New" }, { value: 'whats_up', label: "What's Up (Today)" }, { value: 'whats_tomorrow', label: "What's for Tomorrow" }] },
      { name: 'author_trainer_id', label: 'Posted by', type: 'select', required: true, options: trainers },
      { name: 'content', label: 'Update', type: 'textarea', required: true, full: true, placeholder: 'Quick calibration note for the huddle…' },
      { name: 'text_color', label: 'Font Color', type: 'swatch', full: true },
      { name: 'target_date', label: 'Target date', type: 'date', required: true },
      { name: 'is_pinned', label: 'Pin to top', type: 'checkbox' },
      { name: 'is_resolved', label: 'Mark as resolved', type: 'checkbox' },
    ],
    defaults: (s) => ({ column_type: 'whats_new', author_trainer_id: s.me, target_date: todayStr() }),
    onChange: (row, name) => (name === 'column_type' ? { ...row, target_date: row.column_type === 'whats_tomorrow' ? addDays(todayStr(), 1) : todayStr() } : row),
  },
  log: {
    table: 'coaching_logs', noun: 'Coaching Log',
    fields: [
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'trainee_id', label: 'Trainee', type: 'select', required: true, options: trainees },
      { name: 'trainer_id', label: 'Trainer', type: 'select', required: true, options: trainers },
      { name: 'focus_metric', label: 'Focus Metric', type: 'select', required: true, options: () => FOCUS_METRICS },
      { name: 'observation', label: 'Observation / Root Cause', type: 'textarea', required: true, full: true },
      { name: 'action_plan', label: "Trainer's Action Plan", type: 'textarea', required: true, full: true },
      { name: 'follow_up_date', label: 'Follow-up Date', type: 'date', required: true },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => LOG_STATUSES },
      { name: 'needs_calibration', label: 'Needs Team Calibration (pushes to Home Hub)', type: 'checkbox', full: true },
    ],
    defaults: (s) => ({ date: todayStr(), trainer_id: s.me, status: 'Open', follow_up_date: addDays(todayStr(), 3), focus_metric: 'Communication' }),
    validate: (r) => (r.follow_up_date < r.date ? 'Follow-up date cannot be before the log date' : null),
  },
  plan: {
    table: 'trainee_action_plans', noun: 'Action Plan',
    fields: [
      { name: '_template', label: 'Quick-start template', type: 'select', virtual: true, createOnly: true, full: true, options: () => [none('Blank plan'), ...Object.keys(PLAN_TEMPLATES)], help: 'Templates pre-fill the header and add starter milestones.' },
      { name: 'title', label: 'Plan Title', required: true, full: true, placeholder: 'e.g. Mock Call Confidence & Pacing Plan' },
      { name: 'trainee_id', label: 'Trainee', type: 'select', required: true, options: trainees, show: byHand },
      { name: 'owner_trainer_id', label: 'Lead Trainer / Owner', type: 'select', required: true, options: trainers },
      { name: 'plan_type', label: 'Plan Type', type: 'select', required: true, options: () => PLAN_TYPES },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => PLAN_STATUSES },
      { name: 'target_metric', label: 'Target Metric / Goal', required: true, full: true, placeholder: 'e.g. Raise QA Score from 72% to 88%+' },
      { name: 'start_date', label: 'Start Date', type: 'date', required: true, show: byHand },
      { name: 'target_date', label: 'Target Completion Date', type: 'date', required: true, show: byHand },
      { name: 'summary_notes', label: 'Summary Notes', type: 'textarea', full: true },
    ],
    defaults: (s) => ({ owner_trainer_id: s.me, plan_type: 'Skill Improvement', status: 'Active', start_date: todayStr(), target_date: addDays(todayStr(), 14), _template: '' }),
    validate: (r) => (r.target_date < r.start_date ? 'Target completion date must be on or after the start date' : null),
    onChange: (row, name) => {
      const t = name === '_template' && PLAN_TEMPLATES[row._template];
      return t ? { ...row, title: t.title, plan_type: t.plan_type, target_metric: t.target_metric } : row;
    },
    after: async (saved, row, s, initial) => {
      if (!initial.id) {
        const steps: Row[] = [...(initial._milestones || [])];
        const t = PLAN_TEMPLATES[row._template];
        if (t) for (const [step_description, who, offset] of t.steps) steps.push({ step_description, assigned_to: who === 'trainee' ? 'trainee' : String(saved.owner_trainer_id), due_date: addDays(saved.start_date, offset) });
        for (const m of steps) await s.create('action_plan_milestones', { ...m, action_plan_id: saved.id }, { silent: true });
        s.openPlan(saved.id);
      }
    },
  },
  milestone: {
    table: 'action_plan_milestones', noun: 'Milestone',
    fields: [
      { name: 'step_description', label: 'Step Description', required: true, full: true },
      { name: 'assigned_to', label: 'Assigned To', type: 'select', required: true, options: (db) => [{ value: 'trainee', label: 'Trainee' }, ...activeTrainers(db).map((t) => ({ value: String(t.id), label: `Trainer: ${t.name}` }))] },
      { name: 'due_date', label: 'Due Date', type: 'date', required: true },
      { name: 'check_in_note', label: 'Trainer Check-in Note', type: 'textarea', full: true },
      { name: 'is_completed', label: 'Done', type: 'checkbox', show: (r) => !r.days }, // the others follow the results of their days
    ],
    defaults: () => ({ assigned_to: 'trainee', due_date: addDays(todayStr(), 3) }),
    submit: async (row, s, initial) => {
      const data = initial.days ? row : { ...row, completed_at: row.is_completed ? initial.completed_at || new Date().toISOString() : null };
      return initial.id ? s.update('action_plan_milestones', initial.id, data) : s.create('action_plan_milestones', data);
    },
  },
  task: {
    table: 'tasks', noun: 'Task',
    fields: [
      { name: 'title', label: 'Task Title', required: true, full: true },
      { name: 'description', label: 'Description', type: 'textarea', full: true },
      { name: 'assigned_to_id', label: 'Assigned To', type: 'select', required: true, options: (db, row) => [...((db as any).is_lead && !row.id ? [{ value: ALL_TRAINERS, label: 'All Trainers (One Each)' }] : []), ...trainers(db)] },
      { name: 'assigned_by_id', label: 'Assigned By', type: 'select', required: true, options: trainers },
      { name: 'priority', label: 'Priority', type: 'select', required: true, options: () => ['Urgent', 'High', 'Normal'] },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => TASK_STATUSES },
      { name: 'due_date', label: 'Due Date', type: 'date', required: true },
      // Only for what someone adds for themselves; a task from or for somebody else always shows to the team.
      { name: 'personal', label: 'Show only on my workspace (nobody else sees it)', type: 'checkbox', full: true, show: (r, s) => Number(r.assigned_to_id) === Number(r.assigned_by_id) && canOpenWorkspace(s.db, Number(r.assigned_to_id)) },
    ],
    // Added on the Dept. Tasks board it is for the board, anywhere else for the person's own workspace.
    defaults: (s) => ({ assigned_by_id: s.me, assigned_to_id: s.me, priority: 'Normal', status: 'To Do', due_date: addDays(todayStr(), 2), personal: /^\/operations/.test(s.route) ? 0 : 1 }),
    after: async (_saved, row, s) => { if (Number(row.assigned_to_id) === ALL_TRAINERS) await s.refresh(); }, // the others' copies
  },
  feedback: {
    table: 'feedback_logs', noun: 'Feedback',
    onChange: (row, name) => (name === 'cohort_id' ? { ...row, trainee_id: '' } : row), // whoever was chosen is of another batch
    fields: [
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'cohort_id', label: 'Cohort', type: 'select', required: true, options: cohorts },
      { name: 'trainee_id', label: 'Trainee', type: 'select', options: (db, r) => [none('Anonymous'), ...trainees(db).filter((o) => !r.cohort_id || db.trainees.find((t) => t.id === o.value)?.cohort_id === Number(r.cohort_id))] },
      { name: 'trainer_id', label: 'Trainer', type: 'select', options: (db) => [none('— All / not specified —'), ...trainers(db)] },
      { name: 'overall_rating', label: 'Overall Rating (1–5)', type: 'number', required: true, min: 1, max: 5 },
      { name: 'curriculum_rating', label: 'Curriculum Clarity (1–5)', type: 'number', required: true, min: 1, max: 5 },
      { name: 'support_rating', label: 'Trainer Support (1–5)', type: 'number', required: true, min: 1, max: 5 },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => ['New', 'Reviewed', 'Actioned'] },
      { name: 'comments', label: 'Key Takeaways', type: 'textarea', full: true },
      { name: 'improvement_suggestions', label: 'Suggestions for Improvement', type: 'textarea', full: true },
    ],
    defaults: (s) => ({ date: todayStr(), status: 'New', source: 'manual', cohort_id: s.filters.cohortId === 'all' ? '' : s.filters.cohortId }),
  },
  event: {
    table: 'schedule_events', noun: 'Schedule Block',
    locked: (r) => (fromGoogle(r) ? 'This comes from Google Calendar. Change it there, and it changes here within 15 minutes.' : ''),
    fields: [
      { name: 'title', label: 'Title', required: true, full: true },
      { name: 'trainer_id', label: 'Trainer', type: 'select', required: true, options: trainers },
      { name: 'category', label: 'Category', type: 'select', required: true, options: () => ['Training / Facilitation', 'Admin / Grading', 'Team Meeting', 'Management Meeting'] },
      { name: 'start_datetime', label: 'Starts', type: 'datetime-local', required: true },
      { name: 'end_datetime', label: 'Ends', type: 'datetime-local', required: true },
      { name: 'notes', label: 'Notes', type: 'textarea', full: true },
    ],
    defaults: (s) => ({ trainer_id: s.me, category: 'Training / Facilitation', start_datetime: `${todayStr()}T09:00`, end_datetime: `${todayStr()}T10:00` }),
    validate: (r) => (r.end_datetime <= r.start_datetime ? 'End time must be after the start time' : null),
  },
  resource: {
    table: 'resources', noun: 'Resource',
    fields: [
      { name: 'category', label: 'Category', type: 'select', required: true, options: () => [{ value: 'Curriculum', label: 'Curriculum & Lesson Plans' }, { value: 'SOP', label: 'SOPs & Rubrics' }, { value: 'Management Update', label: 'Management Updates' }] },
      { name: 'title', label: 'Title', required: true },
      { name: 'url', label: 'Link URL', type: 'url', required: true, full: true, placeholder: 'https://…' },
      { name: 'description', label: 'Description', type: 'textarea', full: true },
      { name: 'is_pinned', label: 'Pin (shows on Home Hub for Management Updates)', type: 'checkbox', full: true },
    ],
    defaults: () => ({ category: 'Curriculum' }),
    submit: async (row, s, initial) => {
      const data = { ...row, updated_at: new Date().toISOString() };
      return initial.id ? s.update('resources', initial.id, data) : s.create('resources', data);
    },
  },
  trainer: {
    table: 'trainers', noun: 'Trainer',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'role', label: 'Role', required: true },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'color_code', label: 'Calendar color', type: 'color' },
      { name: 'is_active', label: 'Active (untick when they leave the team: they are signed out everywhere, and their logs and hours stay)', type: 'checkbox', full: true, show: others },
      { name: 'pin', label: 'Lead PIN', type: 'password', required: true, full: true, help: 'Needed for another trainer’s profile, and to change who the Lead is: who approves overtime and reads the trainer coaching notes.',
        show: (r, s) => !(s.db as any).is_lead && (others(r, s) || leads(r) !== leads(byId(s.db.trainers, r.id))) },
    ],
    defaults: (s) => ({ role: 'Trainer', is_active: 1, color_code: ['#ee7fac', '#008a17', '#f2a600', '#ec4647'][s.db.trainers.length % 4] }),
    after: (saved, _r, s, initial) => { if (!initial.id && canOpenWorkspace(s.db, saved.id)) s.navigate(`/workspace/${saved.id}`); },
    canDelete: false,
  },
  trainee: {
    table: 'trainees', noun: 'Trainee',
    fields: [
      { name: 'full_name', label: 'Full Name', required: true },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'cohort_id', label: 'Cohort / Batch', type: 'select', required: true, options: cohorts, help: 'For someone in training on the Portal, the batch they have there counts' },
      { name: 'external_portal_id', label: 'Portal ID', placeholder: 'PRT-TRN-…' },
      { name: 'discord_name', label: 'Discord Name', placeholder: 'As it appears on the Discord sheet', help: 'Only needed when it differs from the full name' },
      { name: 'pre_training_score', label: 'Pre-Training Baseline (%)', type: 'number', min: 0, max: 100 },
      { name: 'assessment_score', label: 'Assessment Score (%)', type: 'number', min: 0, max: 100 },
      { name: 'mock_score', label: 'Mock Call / Simulation (1–5)', type: 'number', min: 1, max: 5, step: 0.1 },
      { name: 'qa_score', label: 'QA Score (%)', type: 'number', min: 0, max: 100 },
      { name: 'overall_status', label: 'Status Badge', type: 'select', required: true, options: () => ['On Track', 'Needs Coaching', 'At Risk', 'Ready for Production'] },
      { name: 'deployment_status', label: 'Deployment Status', type: 'select', required: true, options: () => ['In Training', 'Refresher', 'Graduated', 'Deployed', { value: TRANSFERRED, label: TO_NEXT }, 'Dropped/Attrited'] },
      { name: 'deployment_date', label: 'Deployment Date', type: 'date' },
      { name: 'retained_90_days', label: 'Retained 90 days?', type: 'select', options: () => [none('— Not yet known —'), { value: 1, label: 'Yes' }, { value: 0, label: 'No' }] },
      { name: 'outcome', label: 'Year-End Outcome', type: 'select', options: () => [none('— From deployment status —'), ...OUTCOMES] },
      { name: 'turnover_reason', label: 'Reason for Leaving', type: 'select', options: () => [none('—'), ...TURNOVER_REASONS] },
    ],
    defaults: (s) => ({ overall_status: 'On Track', deployment_status: 'In Training', cohort_id: s.filters.cohortId === 'all' ? '' : s.filters.cohortId }),
    validate: (r) => (r.deployment_status === 'Deployed' && !r.deployment_date ? 'Add a deployment date for deployed trainees' : null),
    after: async (saved, _r, s, initial) => { if (initial.id && saved.deployment_status !== initial.deployment_status) await s.refresh(); }, // absences that were only assumed are gone
    confirmDelete: (r) => `Delete ${r.full_name}? Everything saved about them goes too: attendance, coaching logs, action plans, scores and their profile. This cannot be undone.\n\nIf they only left the training, set their Deployment Status instead.`,
  },
  cohort: {
    table: 'cohorts', noun: 'Batch',
    fields: [
      { name: 'name', label: 'Cohort / Batch Name', required: true, full: true },
      { name: 'program_track', label: 'Program Track', required: true },
      { name: 'lead_trainer_id', label: 'Lead Trainer', type: 'select', required: true, options: trainers },
      { name: 'start_date', label: 'Start Date (Orientation)', type: 'date', required: true },
      { name: 'end_date', label: 'End Date', type: 'date', required: true },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => ['Upcoming', 'Active', 'Completed'] },
      { name: 'external_portal_id', label: 'Portal Cohort ID' },
    ],
    defaults: (s) => ({ status: 'Active', lead_trainer_id: s.me, start_date: todayStr(), end_date: addDays(todayStr(), 70) }),
    validate: (r) => (r.end_date < r.start_date ? 'End date must be after the start date' : null),
  },
  flag: {
    table: 'trainee_flags', noun: 'Red Flag',
    fields: [
      { name: 'title', label: 'Issue summary', required: true, full: true, placeholder: 'e.g. CRM sandbox login locked out' },
      { name: 'trainee_id', label: 'Trainee', type: 'select', required: true, options: trainees },
      { name: 'date', label: 'Date flagged', type: 'date', required: true },
      { name: 'category', label: 'Category', type: 'select', required: true, options: () => FLAG_CATEGORIES },
      { name: 'severity', label: 'Severity', type: 'select', required: true, options: () => FLAG_SEVERITIES },
      { name: 'reported_by_trainer_id', label: 'Flagged by', type: 'select', required: true, options: trainers },
      { name: 'owner_trainer_id', label: 'Owner (following up)', type: 'select', required: true, options: trainers },
      { name: 'description', label: 'Details', type: 'textarea', full: true },
      { name: 'impact', label: 'Impact on training', full: true, placeholder: 'e.g. Missed 2 hours of ticket practice' },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => LOG_STATUSES },
      { name: 'resolution_notes', label: 'Resolution notes', type: 'textarea', full: true },
    ],
    defaults: (s) => ({ date: todayStr(), category: 'Tech Issue', severity: 'Medium', status: 'Open', reported_by_trainer_id: s.me, owner_trainer_id: s.me }),
    validate: (r) => (r.status === 'Resolved' && !String(r.resolution_notes || '').trim() ? 'Add resolution notes before marking the flag as resolved' : null),
    submit: async (row, s, initial) => {
      const data = { ...row, resolved_at: row.status === 'Resolved' ? initial.resolved_at || new Date().toISOString() : null };
      return initial.id ? s.update('trainee_flags', initial.id, data) : s.create('trainee_flags', data, { toast: 'Flag logged' });
    },
  },
  trainerCoaching: {
    table: 'trainer_coaching', noun: 'Trainer Coaching Note',
    fields: [
      { name: 'trainer_id', label: 'Trainer', type: 'select', required: true, options: (db) => activeTrainers(db).filter((t) => !leads(t)).map((t) => ({ value: t.id, label: t.name })) },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'session_type', label: 'Type', type: 'select', required: true, options: () => TRAINER_SESSION_TYPES },
      { name: 'focus', label: 'Focus', type: 'select', required: true, options: () => TRAINER_FOCUS },
      { name: 'notes', label: 'What You Saw', type: 'textarea', required: true, full: true },
      { name: 'agreed_actions', label: 'Agreed Next Steps', type: 'textarea', full: true },
      { name: 'rating', label: 'Rating (optional)', type: 'select', options: () => [none('No rating'), ...[5, 4, 3, 2, 1].map((n) => ({ value: n, label: `${n} / 5` }))] },
      { name: 'follow_up_date', label: 'Follow-up Date', type: 'date' },
      { name: 'status', label: 'Status', type: 'select', required: true, options: () => ['Open', 'Done'] },
      { name: 'visibility', label: 'Who Can See This', type: 'select', required: true, full: true, options: () => SHARE_OPTIONS, help: 'Private notes are for you only. Shared notes show in the trainer’s workspace.' },
    ],
    defaults: () => ({ date: todayStr(), session_type: '1:1 Coaching', focus: 'Coaching Quality', status: 'Open', visibility: 'Private' }),
    validate: (r) => (r.follow_up_date && r.follow_up_date < r.date ? 'Follow-up date cannot be before the date' : null),
    after: async (saved, _row, s) => {
      // A calibration review closes the trainee case it was opened from.
      const log = saved.coaching_log_id && s.db.coaching_logs.find((l) => l.id === saved.coaching_log_id);
      if (log && log.needs_calibration) await s.update('coaching_logs', log.id, { needs_calibration: 0 }, { silent: true });
    },
  },
  reminder: {
    table: 'personal_reminders', noun: 'Reminder',
    fields: [
      { name: 'content', label: 'Note / Reminder', type: 'textarea', required: true, full: true },
      { name: 'remind_at', label: 'Due date (optional)', type: 'date' },
      { name: 'is_done', label: 'Done', type: 'checkbox' },
    ],
    defaults: (s) => ({ trainer_id: s.me }),
  },
  outcomeStat: {
    table: 'outcome_stats', noun: 'Quarter Figures',
    fields: [
      { name: 'year', label: 'Year', type: 'number', required: true, min: 2015, max: 2100 },
      { name: 'quarter', label: 'Quarter', type: 'select', required: true, options: () => [1, 2, 3, 4].map((q) => ({ value: q, label: `Q${q}` })) },
      ...METRICS.map((m): Field => ({ name: m.key, label: m.label, type: 'number', min: 0, step: 1 })),
      { name: 'reasons', label: 'Turnover Reasons', type: 'textarea', full: true, placeholder: 'Performance issues, personal and health problems, …' },
      { name: 'notes', label: 'Notes', type: 'textarea', full: true },
    ],
    validate: (r, s, initial) => {
      if (s.db.outcome_stats.some((x) => x.id !== initial.id && Number(x.year) === r.year && Number(x.quarter) === Number(r.quarter))) return `Q${r.quarter} ${r.year} has its figures already: open that quarter to change them`;
      const left = ['retained', 'still_training', 'resigned_after', 'vlf', 'end_of_project', 'resigned_before', 'transferred'].reduce((a, k) => a + (Number(r[k]) || 0), 0);
      return left > (Number(r.endorsed) || 0) ? `The outcomes add up to ${left}, more than the ${r.endorsed || 0} endorsed to training` : null;
    },
  },
  reportItem: {
    table: 'report_items', noun: 'Report Entry',
    fields: [
      { name: 'section', label: 'Section', type: 'select', required: true, options: () => Object.entries(SECTIONS).map(([k, v]) => ({ value: k, label: v.label })) },
      { name: 'year', label: 'Year', type: 'number', required: true, min: 2015, max: 2100 },
      { name: 'title', label: 'Title', required: true, full: true, placeholder: 'e.g. Transition to Discord' },
      { name: 'focus', label: 'Summary / Trend', full: true, placeholder: 'One line, e.g. Improved from 76% → 78.2%' },
      { name: 'detail', label: 'Details / Challenge', type: 'textarea', full: true },
      { name: 'action', label: 'Action Plan / Solution', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: (_db, row) => [none('—'), ...(SECTIONS[row.section as SectionKey]?.statuses || [])] },
      { name: 'owner_id', label: 'Owner', type: 'select', options: (db) => [none('— Department —'), ...trainers(db)] },
    ],
    defaults: () => ({ year: thisYear(), section: 'Challenge', status: 'Open' }),
    onChange: (row, name) => (name === 'section' ? { ...row, status: SECTIONS[row.section as SectionKey]?.statuses[0] || '' } : row),
  },
  rating: {
    table: 'excellence_ratings', noun: 'Rating',
    fields: [
      { name: 'year', label: 'Year', type: 'number', required: true, min: 2015, max: 2100 },
      { name: 'area', label: 'Area', type: 'select', required: true, options: () => RATING_AREAS },
      { name: 'metric', label: 'Metric', required: true, placeholder: 'e.g. Knowledgeable' },
      { name: 'pct', label: '% Excellent', type: 'number', required: true, min: 0, max: 100, step: 0.1 },
    ],
    defaults: () => ({ year: thisYear(), area: 'Trainer Effectiveness' }),
    validate: (r, s, initial) => (s.db.excellence_ratings.some((x) => x.id !== initial.id && Number(x.year) === r.year && x.area === r.area && x.metric.toLowerCase() === r.metric.toLowerCase())
      ? `${r.metric} has a rating for ${r.year} already: change that one` : null),
  },
  competency: {
    table: 'competency_scores', noun: 'Competency Score',
    fields: [
      { name: 'trainee_id', label: 'Trainee', type: 'select', required: true, options: trainees },
      { name: 'category', label: 'Category', type: 'select', required: true, options: () => ['Communication', 'Accuracy', 'Tool Mastery', 'Productivity'] },
      { name: 'pre_score', label: 'Pre (%)', type: 'number', required: true, min: 0, max: 100 },
      { name: 'mid_score', label: 'Mid (%)', type: 'number', min: 0, max: 100 },
      { name: 'post_score', label: 'Post (%)', type: 'number', min: 0, max: 100 },
    ],
    submit: async (row, s, initial) => {
      const data = { ...row, cohort_id: s.db.trainees.find((t) => t.id === Number(row.trainee_id))?.cohort_id, recorded_at: todayStr() };
      return initial.id ? s.update('competency_scores', initial.id, data) : s.create('competency_scores', data);
    },
  },
};

/** The builder and its drill library load when it is opened. After an update the file an older page asks for is gone. */
const PlanBuilder = lazy(() => import('./PlanBuilder').catch(() => ({ default: Outdated })));
function Outdated() {
  const s = useStore();
  return (
    <Modal title="Reload The Page" onClose={s.closeForm} footer={<><button className="btn" onClick={s.closeForm}>Cancel</button><button className="btn btn-primary" onClick={() => location.reload()}>Reload</button></>}>
      <div className="modal-body">The builder could not be loaded. TrainerPulse was updated since this page was opened, or the connection was lost.</div>
    </Modal>
  );
}

export function FormHost() {
  const s = useStore();
  if (!s.form) return null;
  if (s.form.kind === 'build') return <Suspense fallback={<div className="overlay" />}><PlanBuilder initial={s.form.initial || {}} /></Suspense>;
  return <EntityForm key={`${s.form.kind}-${s.form.initial?.id ?? 'new'}`} kind={s.form.kind} initial={s.form.initial || {}} />;
}

function EntityForm({ kind, initial }: { kind: string; initial: Row }) {
  const s = useStore();
  const def = FORMS[kind];
  const editing = !!initial.id;
  const locked = (editing && def.locked?.(initial)) || '';
  // The record as it was when this form was opened. Only what differs from it is sent, so that what somebody else changed in the meantime stays.
  const [was] = useState<Row>(() => (editing && byId((s.db as any)[def.table] || [], initial.id)) || {});
  const changing: Ctx = { ...s, update: (table, id, d, o) => s.update(table, id, Object.fromEntries(Object.entries(d).filter(([k, v]) => (v ?? null) !== (was[k] ?? null))), o) };
  const [row, setRow] = useState<Row>(() => {
    const r: Row = { ...(editing ? {} : def.defaults?.(s) || {}), ...initial };
    // An admin device (team password) has no trainer, so trainer fields start empty and must be chosen.
    if (!editing) for (const k of Object.keys(r)) if (/_id$/.test(k) && r[k] === 0) r[k] = '';
    return r;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const fields = def.fields.filter((f) => !(f.createOnly && editing) && (!f.show || f.show(row, s)));

  const set = (name: string, value: any) => {
    setRow((r) => {
      const next = { ...r, [name]: value };
      return def.onChange ? def.onChange(next, name, s) : next;
    });
    setErrors((e) => ({ ...e, [name]: '' }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const data: Row = {};
    for (const f of fields) {
      let v = row[f.name];
      if (f.type === 'checkbox') v = v ? 1 : 0;
      else if (typeof v === 'string') v = v.trim();
      const blank = v === '' || v === null || v === undefined;
      if (f.required && blank) errs[f.name] = `${f.label} is required`;
      if (!blank && f.type === 'number') {
        v = Number(v);
        if (Number.isNaN(v)) errs[f.name] = 'Enter a number';
        else if (f.min !== undefined && v < f.min) errs[f.name] = `Must be at least ${f.min}`;
        else if (f.max !== undefined && v > f.max) errs[f.name] = `Must be at most ${f.max}`;
      }
      if (!blank && f.type === 'url' && !/^https?:\/\/\S+$/i.test(v)) errs[f.name] = 'Enter a valid http(s) URL';
      if (!blank && f.type === 'email' && !/^\S+@\S+\.\S+$/.test(v)) errs[f.name] = 'Enter a valid email address';
      if (!blank && f.type === 'select' && /_id$/.test(f.name)) v = Number(v);
      if (!f.virtual) data[f.name] = blank ? null : v;
    }
    // carry hidden context fields (e.g. action_plan_id, trainer_id, source) that are not form inputs
    for (const [k, v] of Object.entries(row)) if (!(k in data) && !k.startsWith('_') && k !== 'id' && !def.fields.some((f) => f.name === k)) data[k] = v;
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return setFormError('Please fix the highlighted fields.');
    const msg = def.validate?.(data, s, initial);
    if (msg) return setFormError(msg);
    setFormError('');
    setBusy(true);
    const saved = def.submit ? await def.submit(data, changing, initial) : editing ? await changing.update(def.table, initial.id, data, { toast: `${def.noun} updated` }) : await s.create(def.table, data, { toast: `${def.noun} added` });
    if (saved) {
      s.closeForm();
      await def.after?.(saved, row, s, initial);
    }
    setBusy(false);
  }

  return (
    <Modal
      className="form-window"
      title={locked ? def.noun : `${editing ? 'Edit' : 'New'} ${def.noun}`}
      onClose={s.closeForm}
    >
      <form onSubmit={submit} noValidate>
        <div className="modal-body">
          {locked && <p className="muted mb">{locked}</p>}
          <fieldset className="form-grid" disabled={!!locked}>
            {fields.map((f) => {
              const v = row[f.name] ?? '';
              const cls = `input ${errors[f.name] ? 'invalid' : ''}`;
              if (f.type === 'checkbox')
                return (
                  <label key={f.name} className={`check ${f.full ? 'full' : ''}`}>
                    <input type="checkbox" checked={!!row[f.name]} onChange={(e) => set(f.name, e.target.checked ? 1 : 0)} /> {f.label}
                  </label>
                );
              return (
                <div key={f.name} className={`field ${f.full ? 'full' : ''}`}>
                  <label htmlFor={`f-${f.name}`}>{f.label}{f.required && <span style={{ color: 'var(--bad)' }}> *</span>}</label>
                  {f.type === 'select' ? (
                    <select id={`f-${f.name}`} className={cls} value={v} onChange={(e) => set(f.name, e.target.value)}>
                      {!f.options!(s.db, row).some((o) => typeof o !== 'string' && o.value === '') && <option value="">Select…</option>}
                      {f.options!(s.db, row).map((o) => (typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
                    </select>
                  ) : f.type === 'swatch' ? (
                    <div className="swatches" role="radiogroup" aria-label={f.label}>
                      {['', ...TEXT_COLORS].map((c) => (
                        <button key={c || 'default'} type="button" role="radio" aria-checked={(v || '') === c} className={`swatch ${(v || '') === c ? 'on' : ''}`} onClick={() => set(f.name, c)} title={c || 'Default'}>
                          <i className={c ? `tc-${c.toLowerCase()}` : ''}>A</i>{c || 'Default'}
                        </button>
                      ))}
                    </div>
                  ) : f.type === 'textarea' ? (
                    <textarea id={`f-${f.name}`} className={`${cls} ${f.name === 'content' && row.text_color ? `tc-${String(row.text_color).toLowerCase()}` : ''}`} value={v} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />
                  ) : (
                    <input id={`f-${f.name}`} className={cls} type={f.type || 'text'} value={v} min={f.min} max={f.max} step={f.step ?? (f.type === 'number' ? 'any' : undefined)} placeholder={f.placeholder} autoComplete={f.type === 'password' ? 'off' : undefined} onChange={(e) => set(f.name, e.target.value)} style={f.type === 'color' ? { padding: 2, height: 34 } : undefined} />
                  )}
                  {f.help && !errors[f.name] && <span className="small faint">{f.help}</span>}
                  {errors[f.name] && <span className="err">{errors[f.name]}</span>}
                </div>
              );
            })}
          </fieldset>
          {formError && <p className="err mt" style={{ color: 'var(--bad)' }} role="alert">{formError}</p>}
        </div>
        <div className="modal-foot">
          {editing && !locked && def.canDelete !== false && (
            <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={async () => (await s.remove(def.table, initial.id, { toast: `${def.noun} deleted`, confirm: def.confirmDelete?.(initial) })) && s.closeForm()}>
              <Trash2 size={14} /> Delete
            </button>
          )}
          <button type="button" className="btn" onClick={s.closeForm}>{locked ? 'Close' : 'Cancel'}</button>
          {!locked && <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save Changes' : `Create ${def.noun}`}</button>}
        </div>
      </form>
    </Modal>
  );
}
