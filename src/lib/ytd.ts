/**
 * YTD Analytics: the figures, tables and charts of the page, for a range of days and one batch or all of them. The Reports
 * Crawler works them out too (worker/services/moduleCrawlers.ts), to see that they can be and that they make sense.
 */
import { activeTrainers, attendanceRate, cohortName, competencyDelta, eventHours, inRange, teamTasks, trainerName, type DB } from './metrics';
import { batchPeople, onlyRefreshers } from './refreshers';
import { payByTrainee, payDays, total } from './salary';
import { avg, fmtMonth, sum } from './util';

export const r1 = (n: number) => (Number.isNaN(n) ? null : Math.round(n * 10) / 10);

/** The batches are those that began in these days, as in the Year-End Report: each counts once, in the year it began. */
export function ytdOf(db: DB, cohortId: number | 'all', b: { from: string; to: string }) {
  const cohorts = db.cohorts.filter((c) => !onlyRefreshers(db, c) && (cohortId === 'all' || c.id === cohortId) && inRange(c.start_date, b)).sort((a, b2) => (a.start_date || '').localeCompare(b2.start_date || ''));
  const cids = new Set(cohorts.map((c) => c.id));
  const trainees = batchPeople(db).filter((t) => cids.has(t.cohort_id));
  const tids = new Set(trainees.map((t) => t.id));
  const deployed = trainees.filter((t) => t.deployment_status === 'Deployed');
  const dropped = trainees.filter((t) => t.deployment_status === 'Dropped/Attrited');
  const pay = payDays(db, b.from, b.to, (t) => cohortId === 'all' || t.cohort_id === cohortId);
  const costs = payByTrainee(pay);
  const feedback = db.feedback_logs.filter((f) => inRange(f.date, b) && (cohortId === 'all' || f.cohort_id === cohortId)).sort((a, b2) => b2.date.localeCompare(a.date));
  const plans = db.trainee_action_plans.filter((p) => tids.has(p.trainee_id) && p.status !== 'Draft');
  const deltas = trainees.map((t) => competencyDelta(db, t.id)).filter(Boolean) as NonNullable<ReturnType<typeof competencyDelta>>[];
  const totalCost = total(pay);

  const cohortRows = cohorts.map((c) => {
    const ts = trainees.filter((t) => t.cohort_id === c.id);
    const dep = ts.filter((t) => t.deployment_status === 'Deployed');
    const grad = ts.filter((t) => ['Graduated', 'Deployed'].includes(t.deployment_status));
    const drop = ts.filter((t) => t.deployment_status === 'Dropped/Attrited');
    const ret = dep.filter((t) => t.retained_90_days === 1);
    const known = dep.filter((t) => t.retained_90_days !== null);
    return {
      Cohort: c.name, 'Program Track': c.program_track, 'Lead Trainer': trainerName(db, c.lead_trainer_id), Status: c.status, Start: c.start_date, End: c.end_date,
      Onboarded: ts.length, Graduated: grad.length, Deployed: dep.length, 'Dropped / Attrited': drop.length, 'Retained 90 Days': ret.length,
      'Retention Rate %': ts.length ? r1(((ts.length - drop.length) / ts.length) * 100) : null,
      'Deployment Rate %': ts.length ? r1((dep.length / ts.length) * 100) : null,
      '90-Day Retention %': known.length ? r1((ret.length / known.length) * 100) : null,
    };
  });
  const traineeRows = trainees.map((t) => {
    const cs = db.competency_scores.filter((c) => c.trainee_id === t.id);
    const m = (k: string) => r1(avg(cs.map((c) => c[k]).filter((v) => v !== null && v !== undefined)));
    const dl = competencyDelta(db, t.id);
    return {
      Trainee: t.full_name, 'Portal ID': t.external_portal_id, Cohort: cohortName(db, t.cohort_id), 'Pre Avg': m('pre_score'), 'Mid Avg': m('mid_score'), 'Post Avg': m('post_score'),
      'Improvement (pts)': dl ? r1(dl.delta) : null, 'Improvement %': dl ? r1(dl.pctChange) : null, 'Assessment %': t.assessment_score, 'QA %': t.qa_score, 'Attendance %': r1(attendanceRate(db, t.id) ?? NaN), Status: t.overall_status, Deployment: t.deployment_status,
    };
  });
  const costRows = costs.map((c) => ({ _row: c.trainee, Trainee: c.trainee.full_name, Cohort: cohortName(db, c.trainee.cohort_id), 'Days Paid': c.days, 'Paid Hours': r1(c.hours), 'Salary To Date': Math.round(c.pay * 100) / 100, 'Days Without Time Out': c.noOut }));
  const events = db.schedule_events.filter((e) => inRange(e.start_datetime, b));
  const trainerRows = activeTrainers(db).map((t) => {
    const ev = events.filter((e) => e.trainer_id === t.id);
    const hrs = (cat: string) => r1(sum(ev.filter((e) => e.category === cat).map(eventHours))) || 0;
    const training = hrs('Training / Facilitation'), admin = hrs('Admin / Grading'), meet = (hrs('Team Meeting') || 0) + (hrs('Management Meeting') || 0);
    const total = training + admin + meet;
    const fb = feedback.filter((f) => f.trainer_id === t.id);
    return {
      Trainer: t.name, Role: t.role, 'Cohorts Led': cohorts.filter((c) => c.lead_trainer_id === t.id).length, 'Training Hrs': training, 'Admin Hrs': admin, 'Meeting Hrs': meet,
      'Utilization % (Training)': total ? r1((training / total) * 100) : null,
      'Coaching Logs': db.coaching_logs.filter((l) => l.trainer_id === t.id && inRange(l.date, b)).length,
      'Action Plans Owned': plans.filter((p) => p.owner_trainer_id === t.id).length,
      'Tasks Completed': teamTasks(db).filter((x) => x.assigned_to_id === t.id && x.status === 'Done' && inRange(x.due_date || x.created_at, b)).length,
      'Avg Feedback (5)': r1(avg(fb.map((f) => f.overall_rating))),
    };
  });
  const programRows = [...new Set(cohorts.map((c) => c.program_track))].map((track) => {
    const cs = cohorts.filter((c) => c.program_track === track);
    const ts = trainees.filter((t) => cs.some((c) => c.id === t.cohort_id));
    const dls = ts.map((t) => competencyDelta(db, t.id)).filter(Boolean) as any[];
    const fb = feedback.filter((f) => cs.some((c) => c.id === f.cohort_id));
    const cost = total(costs.filter((c) => cs.some((x) => x.id === c.trainee.cohort_id)));
    const dep = ts.filter((t) => t.deployment_status === 'Deployed').length;
    return { 'Program Track': track, Cohorts: cs.length, Trainees: ts.length, Deployed: dep, 'Avg Competency Improvement %': r1(avg(dls.map((x) => x.pctChange))), 'Avg Feedback (5)': r1(avg(fb.map((f) => f.overall_rating))), 'Trainee Salary': Math.round(cost), 'Cost / Deployed': dep ? Math.round(cost / dep) : null };
  });

  // ---- chart data ----
  const funnel = cohortRows.map((c) => ({ name: c.Cohort.split(' - ')[0], Onboarded: c.Onboarded, Graduated: c.Graduated, Deployed: c.Deployed, 'Retained 90d': c['Retained 90 Days'] }));
  const cats = [...new Set(db.competency_scores.map((c) => c.category))];
  const competency = cats.map((category) => {
    const rows = db.competency_scores.filter((c) => c.category === category && tids.has(c.trainee_id));
    return { name: category, 'Pre-Training': r1(avg(rows.map((x) => x.pre_score))), 'Post / Latest': r1(avg(rows.map((x) => x.post_score ?? x.mid_score ?? x.pre_score))) };
  });
  const months = [...new Set(pay.map((p) => p.date.slice(0, 7)))].sort();
  const costCats = ['Trainee Salary'];
  const costTrend = months.map((m) => ({ name: fmtMonth(m), 'Trainee Salary': Math.round(total(pay.filter((p) => p.date.startsWith(m)))) }));
  const fbMonths = [...new Set(feedback.map((f) => f.date.slice(0, 7)))].sort();
  const fbTrend = fbMonths.map((m) => {
    const rows = feedback.filter((f) => f.date.slice(0, 7) === m);
    return { name: fmtMonth(m), Overall: r1(avg(rows.map((f) => f.overall_rating))), 'Curriculum Clarity': r1(avg(rows.map((f) => f.curriculum_rating))), 'Trainer Support': r1(avg(rows.map((f) => f.support_rating))), n: rows.length };
  });

  return {
    cohorts, trainees, deployed, dropped, costs, feedback, plans, totalCost, cohortRows, traineeRows, costRows, trainerRows, programRows, funnel, competency, costTrend, costCats, fbTrend,
    kpis: {
      onboarded: trainees.length, deployed: deployed.length,
      retention: trainees.length ? ((trainees.length - dropped.length) / trainees.length) * 100 : NaN,
      improvement: avg(deltas.map((x) => x.pctChange)),
      planRate: plans.length ? (plans.filter((p) => p.status === 'Completed').length / plans.length) * 100 : NaN,
      costPer: deployed.length ? totalCost / deployed.length : NaN,
      csat: avg(feedback.map((f) => f.overall_rating)),
    },
  };
}
