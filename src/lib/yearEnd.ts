/**
 * Year-End Report (Head of Training): the structure of the department's annual
 * "Planning, Strategy and Forecast" report — quarterly new-hire outcomes compared with the
 * previous year, challenges and action plans, "% Excellent" ratings, weaknesses and threats.
 *
 * Quarterly outcomes come from trainee records (cohort start quarter + each trainee's outcome)
 * unless figures were entered for that quarter, which then take precedence (used for past
 * years kept outside TrainerPulse).
 */
import type { DB, Row } from './metrics';
import { batchPeople } from './refreshers';
import type { ColType, Section } from './reports';

export const OUTCOMES = [
  'Still in Training',
  'Retained & Endorsed to Client',
  'Resigned After Endorsement',
  'Endorsed to VLF',
  'End of Project',
  'Resigned Before Endorsement',
  'Transferred to Next Batch',
] as const;

export const TURNOVER_REASONS = [
  'Performance issues', 'Personal and health problems', 'Compliance to policies', 'Better opportunities',
  'Commitment issues', 'Family obligation', 'Self-realization', 'Anxiety', 'Other',
];

/** The figure rows of a quarter, in report order. key = outcome_stats column. */
export const METRICS = [
  { key: 'endorsed', label: 'Endorsed to Training' },
  { key: 'retained', label: 'Retained & Endorsed to Clients', outcome: 'Retained & Endorsed to Client' },
  { key: 'still_training', label: 'Still in Training', outcome: 'Still in Training' },
  { key: 'resigned_after', label: 'Resigned After Endorsement', outcome: 'Resigned After Endorsement' },
  { key: 'vlf', label: 'Endorsed to VLF', outcome: 'Endorsed to VLF' },
  { key: 'end_of_project', label: 'End of Project', outcome: 'End of Project' },
  { key: 'resigned_before', label: 'Resigned Before Endorsement', outcome: 'Resigned Before Endorsement' },
  { key: 'transferred', label: 'Transferred to Next Batch', outcome: 'Transferred to Next Batch' },
] as const;
export type MetricKey = (typeof METRICS)[number]['key'];

export const SECTIONS = {
  Challenge: { label: 'Challenges & Action Plans', statuses: ['Open', 'In Progress', 'Done', 'Pending'] },
  Milestone: { label: 'Milestones & Process Improvements', statuses: ['Done', 'In Progress'] },
  Weakness: { label: 'Weaknesses', statuses: ['Improved', 'Slight Improvement', 'Still Observed', 'No Change', 'Declined'] },
  Threat: { label: 'Threats', statuses: ['Watch', 'Mitigating', 'Resolved'] },
  Comparison: { label: 'Comparison Summary', statuses: ['Improved', 'Stayed the Same', 'Declined'] },
  Plan: { label: 'Action Plans for Next Year', statuses: ['Planned', 'In Progress', 'Done'] },
} as const;
export type SectionKey = keyof typeof SECTIONS;

export const RATING_AREAS = ['Trainer Effectiveness', 'Training Materials', 'Program'];

/** A trainee's year-end outcome: set by a trainer, otherwise read from the deployment status. */
export function outcomeOf(t: Row): string {
  if (t.outcome) return t.outcome;
  if (t.deployment_status === 'Deployed') return t.retained_90_days === 0 ? 'Resigned After Endorsement' : 'Retained & Endorsed to Client';
  if (t.deployment_status === 'Dropped/Attrited') return 'Resigned Before Endorsement';
  return 'Still in Training';
}

export type Stats = Record<MetricKey, number> & { reasons: string[]; source: 'entered' | 'records' | 'none'; row?: Row };
const zero = (): Record<MetricKey, number> => Object.fromEntries(METRICS.map((m) => [m.key, 0])) as Record<MetricKey, number>;
const quarterOf = (date?: string | null) => (date ? Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1 : 0);

/** One quarter (1–4) of a year. */
export function quarterStats(db: DB, year: number, q: number): Stats {
  const entered = (db.outcome_stats || []).find((r) => Number(r.year) === year && Number(r.quarter) === q);
  if (entered) {
    const out = zero();
    METRICS.forEach((m) => { out[m.key] = Number(entered[m.key]) || 0; });
    return { ...out, reasons: splitReasons(entered.reasons), source: 'entered', row: entered };
  }
  const cohortIds = new Set(db.cohorts.filter((c) => c.start_date?.startsWith(String(year)) && quarterOf(c.start_date) === q).map((c) => c.id));
  const ts = batchPeople(db).filter((t) => cohortIds.has(t.cohort_id));
  const out = zero();
  out.endorsed = ts.length;
  for (const t of ts) {
    const m = METRICS.find((x) => 'outcome' in x && x.outcome === outcomeOf(t));
    if (m) out[m.key]++;
  }
  const reasons = rankReasons(ts.map((t) => t.turnover_reason).filter(Boolean));
  return { ...out, reasons, source: ts.length ? 'records' : 'none' };
}

/** Q1–Q4 plus the gross total for the year. */
export function yearStats(db: DB, year: number): { quarters: Stats[]; gross: Stats } {
  const quarters = [1, 2, 3, 4].map((q) => quarterStats(db, year, q));
  const gross = zero();
  quarters.forEach((s) => METRICS.forEach((m) => { gross[m.key] += s[m.key]; }));
  const reasons = [...new Set(quarters.flatMap((s) => s.reasons))];
  const used = quarters.filter((s) => s.source !== 'none');
  const source = !used.length ? 'none' : used.every((s) => s.source === 'entered') ? 'entered' : 'records';
  return { quarters, gross: { ...gross, reasons, source } };
}

const splitReasons = (s?: string | null) => (s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
function rankReasons(list: string[]): string[] {
  const n = new Map<string, number>();
  list.forEach((r) => n.set(r, (n.get(r) || 0) + 1));
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r);
}

const pctOf = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
/** Turnover = everyone who left (before or after endorsement, or at end of project) out of those endorsed to training. */
export const turnover = (s: Stats) => pctOf(s.resigned_before + s.end_of_project + s.resigned_after, s.endorsed);
export const retention = (s: Stats) => pctOf(s.retained, s.endorsed);

const lowerList = (xs: string[]) => {
  const l = xs.map((x, i) => (i ? x.toLowerCase() : x.charAt(0).toLowerCase() + x.slice(1)));
  return l.length > 1 ? `${l.slice(0, -1).join(', ')}, and ${l[l.length - 1]}` : l[0] || '';
};

/** The report's conclusion sentence for a quarter or the year. */
export function conclusion(s: Stats): string {
  if (!s.endorsed) return 'No new hires were endorsed to training in this period.';
  const parts = [
    `Amongst the ${s.endorsed} new hires endorsed to training, ${retention(s)}% were retained, while ${pctOf(s.resigned_after, s.endorsed)}% were endorsed but left the company after.`,
    `${pctOf(s.vlf, s.endorsed)}% were endorsed to VLF.`,
  ];
  if (s.still_training) parts.push(`${pctOf(s.still_training, s.endorsed)}% are still in training/floating.`);
  parts.push(`A total of ${turnover(s)}% turnover was observed${s.reasons.length ? ` due to multiple factors like ${lowerList(s.reasons)}` : ''}.`);
  return parts.join(' ');
}

/** "% Excellent" from the feedback logs (a 5 out of 5), for the year. */
export function feedbackExcellence(db: DB, year: number): { metric: string; pct: number | null; n: number }[] {
  const fb = db.feedback_logs.filter((f) => f.date?.startsWith(String(year)));
  const of = (k: string) => {
    const rated = fb.filter((f) => f[k] != null);
    return rated.length ? Math.round((rated.filter((f) => Number(f[k]) >= 5).length / rated.length) * 1000) / 10 : null;
  };
  return [
    { metric: 'Overall program rating', pct: of('overall_rating'), n: fb.length },
    { metric: 'Curriculum clarity', pct: of('curriculum_rating'), n: fb.length },
    { metric: 'Trainer support', pct: of('support_rating'), n: fb.length },
  ];
}

/** Ratings entered for a year and the year before, matched by area + metric. */
export function ratingRows(db: DB, year: number): { area: string; metric: string; now: Row | null; prev: Row | null }[] {
  const all = (db.excellence_ratings || []).filter((r) => [year, year - 1].includes(Number(r.year)));
  const keys = [...new Set(all.map((r) => `${r.area}\u0000${r.metric}`))];
  const order = (a: string) => (RATING_AREAS.indexOf(a) + 1 || 99);
  return keys.map((k) => {
    const [area, metric] = k.split('\u0000');
    const find = (y: number) => all.find((r) => Number(r.year) === y && r.area === area && r.metric === metric) || null;
    return { area, metric, now: find(year), prev: find(year - 1) };
  }).sort((a, b) => order(a.area) - order(b.area) || a.area.localeCompare(b.area));
}

export const itemsOf = (db: DB, year: number, section: SectionKey) =>
  (db.report_items || []).filter((r) => Number(r.year) === year && r.section === section).sort((a, b) => a.id - b.id);

/** Every part of the report as Google Sheets / CSV tabs. */
export function yearEndSections(db: DB, year: number, trainerName: (id: any) => string): Section[] {
  const sec = (name: string, cols: [string, ColType?][], rows: Section['rows']): Section => ({ name: `YE ${year} · ${name}`, columns: cols.map(([title, type]) => ({ title, type: type || 'text' })), rows });
  const now = yearStats(db, year), prev = yearStats(db, year - 1);
  const label = (i: number) => (i < 4 ? `Q${i + 1}` : 'Gross');
  const pick = (y: typeof now, i: number) => (i < 4 ? y.quarters[i] : y.gross);
  const outcomeRows: Section['rows'] = [];
  for (let i = 0; i < 5; i++) {
    for (const [yr, st] of [[year - 1, pick(prev, i)], [year, pick(now, i)]] as const) {
      outcomeRows.push([label(i), yr, ...METRICS.map((m) => st[m.key]), retention(st), turnover(st)]);
    }
  }
  const items = (k: SectionKey, cols: [string, ColType?][], map: (r: Row) => (string | number | null)[]) => sec(SECTIONS[k].label, cols, itemsOf(db, year, k).map(map));
  const ratings = ratingRows(db, year);
  return [
    sec('Quarterly Outcomes', [['Period'], ['Year', 'number'], ...METRICS.map((m) => [m.label, 'number'] as [string, ColType]), ['Retention', 'percent'], ['Turnover', 'percent']], outcomeRows),
    sec('Conclusions', [['Period'], ['Conclusion']], [0, 1, 2, 3, 4].map((i) => [label(i), conclusion(pick(now, i))])),
    items('Challenge', [['Challenge'], ['Summary'], ['Details'], ['Action Plan / Solution'], ['Owner'], ['Status', 'status']], (r) => [r.title, r.focus || '', r.detail || '', r.action || '', r.owner_id ? trainerName(r.owner_id) : '', r.status || '']),
    items('Milestone', [['Milestone'], ['Details'], ['Status', 'status']], (r) => [r.title, r.detail || '', r.status || '']),
    sec('% Excellent Ratings', [['Area'], ['Metric'], [`${year - 1}`, 'percent'], [`${year}`, 'percent'], ['Change (pts)', 'number']],
      ratings.map((r) => [r.area, r.metric, r.prev?.pct ?? null, r.now?.pct ?? null, r.now && r.prev ? Math.round((r.now.pct - r.prev.pct) * 10) / 10 : null])),
    items('Weakness', [['Weakness'], ['Trend'], ['Details'], ['Status', 'status']], (r) => [r.title, r.focus || '', r.detail || '', r.status || '']),
    items('Threat', [['Threat'], ['Details'], ['Mitigation'], ['Status', 'status']], (r) => [r.title, r.detail || '', r.action || '', r.status || '']),
    items('Comparison', [['Area'], ['Details'], ['Trend', 'status']], (r) => [r.title, r.detail || '', r.status || '']),
    items('Plan', [['Plan'], ['Details'], ['Owner'], ['Status', 'status']], (r) => [r.title, r.detail || '', r.owner_id ? trainerName(r.owner_id) : '', r.status || '']),
  ];
}
