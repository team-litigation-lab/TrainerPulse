/**
 * The Action Plan Builder: what to work on is picked on the left, the whole plan stands on the right while it is picked, and
 * one click assigns it. The plan is made here on the page (lib/planBuilder.ts), so nothing about a trainee goes anywhere else.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Search, Target, X } from 'lucide-react';
import { useStore } from '../store';
import { coachingTips } from '../lib/coachingTips';
import { learningCurveOf } from '../lib/learningCurve';
import { activeTrainers, byId, matt, openPlans, trainerName, type DB, type Row } from '../lib/metrics';
import { buildPlan, planLength, type PlanDocument } from '../lib/planBuilder';
import { CHALLENGES, GROUPS, METRICS, SEVERITIES, type Severity } from '../lib/planLibrary';
import { AREAS } from '../lib/planScenarios';
import { MAX_DAYS } from '../lib/planShape';
import { dayCount, minutesText, planEnd } from '../lib/planText';
import { isWorkday } from '../lib/program';
import { addDays, fmtDow, fmtFull, todayStr } from '../lib/util';
import { lcTone } from '../pages/Trainees';
import { keepPlan, PlanDownloads, PlanView } from './PlanDocument';
import { Badge, Empty, Modal, Seg } from './ui';

type Draft = { trainee: number | ''; owner: number | ''; challenges: string[]; metrics: string[]; severity: Severity; area: string; days: string; start: string; every: boolean; notes: string; log: number | null };
/** What was picked stays when the window is closed by accident, until the plan is assigned or Start Over. */
let kept: Draft | null = null;
const AREA = 'tp_plan_area', EVERY = 'tp_plan_every'; // chosen once, they come back the next time
const firstDay = (every: boolean) => { let d = todayStr(); while (!every && !isWorkday(d)) d = addDays(d, 1); return d; };
const begin = (initial: Row, me: number): Draft => {
  const every = localStorage.getItem(EVERY) === '1', area = localStorage.getItem(AREA) || '';
  return { trainee: initial.trainee_id || '', owner: initial.owner_trainer_id || me || '', challenges: [], metrics: initial.metrics || [], severity: 'Moderate Gap', area: AREAS.some((a) => a.id === area) ? area : AREAS[0].id, days: '', start: firstDay(every), every, notes: initial.notes || '', log: initial.source_coaching_log_id || null };
};
/** The draft of before, when the builder is opened for the same trainee or coaching log again, or for nobody in particular. */
function resume(initial: Row): Draft | null {
  const log = initial.source_coaching_log_id, who = initial.trainee_id;
  if (!kept || (log ? kept.log !== log : !!who && kept.trainee !== who)) return null;
  return { ...kept, owner: initial.owner_trainer_id || kept.owner, start: kept.start < todayStr() ? firstDay(kept.every) : kept.start };
}

export default function PlanBuilder({ initial }: { initial: Row }) {
  const s = useStore(), { db } = s;
  const [x, setX] = useState<Draft>(() => resume(initial) || begin(initial, s.me)), [list, setList] = useState('');
  const [missing, setMissing] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), form = useRef<HTMLDivElement>(null);
  useEffect(() => { kept = x; }, [x]);
  const set = (patch: Partial<Draft>) => { setX((o) => ({ ...o, ...patch })); setMissing((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !(k in patch)))); };
  const trainee = byId(db.trainees, x.trainee), days = x.days.trim() ? Number(x.days) : null;
  const badDays = days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_DAYS), badStart = !/^20\d\d-\d\d-\d\d$/.test(x.start);
  const auto = planLength({ ...x, days: null });
  const d = useMemo(() => {
    if (!x.challenges.length) return null;
    return buildPlan({ trainee: trainee?.full_name || 'the Trainee', trainer: x.owner ? trainerName(db, x.owner) : 'the trainer', lead: matt(db)?.name || '', challenges: x.challenges, metrics: x.metrics, severity: x.severity, area: x.area, days: badDays ? null : days, start: badStart ? todayStr() : x.start, every: x.every, notes: x.notes, tips: tipsFor(db, x.trainee) });
  }, [x, trainee?.full_name]);

  const assign = async () => {
    const miss: Record<string, string> = {
      ...(!trainee && { trainee: 'Choose the trainee' }), ...(!x.owner && { owner: 'Choose the trainer' }), ...(!x.challenges.length && { challenges: 'Choose at least one challenge' }),
      ...(badDays && { days: `A whole number from 1 to ${MAX_DAYS}` }), ...(badStart && { start: 'Choose the first day' }),
    };
    setMissing(miss);
    if (Object.keys(miss).length || !d) { form.current?.querySelector(`[data-field="${Object.keys(miss)[0]}"]`)?.scrollIntoView({ block: 'center' }); return; }
    setBusy(true);
    const got = await s.send<{ plan: Row; milestones: Row[] }>('POST', '/api/plans/assign', { trainee_id: x.trainee, owner_trainer_id: x.owner, source_coaching_log_id: x.log, document: JSON.stringify(d) });
    setBusy(false);
    if (!got) return;
    kept = null; keepPlan(got.plan.id, d); s.put({ trainee_action_plans: [got.plan], action_plan_milestones: got.milestones });
    s.closeForm(); s.openPlan(got.plan.id); s.toast(`Plan assigned to ${trainee!.full_name}`);
  };

  const current = trainee && openPlans(db, trainee.id)[0], who = trainee?.full_name.split(' ')[0];
  return (
    <Modal className="plan-window" title={<span className="row"><Target size={20} /> Action Plan Builder</span>} onClose={s.closeForm} footer={<>
      <button type="button" className="btn" onClick={() => { setMissing({}); setList(''); setX(begin({ owner_trainer_id: x.owner }, s.me)); }}><RotateCcw size={14} /> Start Over</button>
      <button type="button" className="btn pb-hand" onClick={() => s.openForm('plan', { ...(x.trainee && { trainee_id: x.trainee }), ...(x.owner && { owner_trainer_id: x.owner }) })}>Write It by Hand</button>
      {d && <PlanDownloads d={d} />}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={assign}>{busy ? 'Assigning…' : who ? `Assign to ${who}` : 'Assign Plan'}</button>
    </>}>
      <div className="pb">
        <div className="pb-form" ref={form}>
          <Field name="trainee" label="Trainee" error={missing.trainee} note={current && <>Has a plan already: {current.title}. <button type="button" className="pb-link" onClick={() => { s.closeForm(); s.openPlan(current.id); }}>Open It</button></>}>
            <select id="pb-trainee" className="input" value={x.trainee} onChange={(e) => set({ trainee: Number(e.target.value) || '', log: null })}>
              <option value="">Select…</option>
              {people(db, initial.trainee_id).map(([batch, list]) => <optgroup key={batch} label={batch}>{list.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</optgroup>)}
            </select>
          </Field>
          <Field name="challenges" label="Challenges" error={missing.challenges} note={x.challenges.length > 5 ? `Every day has a checkpoint for each of the ${x.challenges.length}. Five or fewer are easier to keep up.` : x.challenges.length > 1 ? 'Blended: every day is one ticket with a checkpoint for each.' : x.challenges.length ? 'One challenge: a deep dive into it.' : ''}>
            <Many id="pb-challenges" open={list === 'challenges'} onOpen={(on) => setList(on ? 'challenges' : '')} picked={x.challenges} onChange={(challenges) => set({ challenges })} search
              groups={GROUPS.map((g) => ({ name: g, list: CHALLENGES.filter((c) => c.group === g).map((c) => ({ id: c.id, label: c.label, short: c.short })) }))} />
          </Field>
          <Field name="metrics" label="Focus Metrics">
            <Many id="pb-metrics" open={list === 'metrics'} onOpen={(on) => setList(on ? 'metrics' : '')} picked={x.metrics} onChange={(metrics) => set({ metrics })} groups={[{ name: '', list: METRICS.map((m) => ({ id: m.id, label: m.label, short: m.label, note: m.what })) }]} />
          </Field>
          <Field name="severity" label="Severity">
            <div className="pb-sev" role="radiogroup" aria-label="Severity">
              {SEVERITIES.map((v) => <button key={v.id} type="button" role="radio" aria-checked={x.severity === v.id} className={`${v.tone} ${x.severity === v.id ? 'on' : ''}`} onClick={() => set({ severity: v.id })}><b>{v.id}</b><small>{x.metrics.includes('muscle') ? '21' : `${v.days[0]}–${v.days[2]}`} days</small></button>)}
            </div>
          </Field>
          <Field name="area" label="Practice Area" half>
            <select id="pb-area" className="input" value={x.area} onChange={(e) => { localStorage.setItem(AREA, e.target.value); set({ area: e.target.value }); }}>{AREAS.map((a) => <option key={a.id}>{a.id}</option>)}</select>
          </Field>
          <Field name="days" label="Length in Days" half error={badDays ? `A whole number from 1 to ${MAX_DAYS}` : ''} note={days && !badDays ? 'Your own number of days counts.' : auto.why}>
            <input id="pb-days" className="input" inputMode="numeric" value={x.days} placeholder={`Automatic: ${auto.days} days`} onChange={(e) => set({ days: e.target.value })} />
          </Field>
          <Field name="start" label="First Day" half error={badStart ? 'Choose the first day' : ''} note={!badStart && d && d.days[0].date !== x.start ? `That is a day off: Day 1 is ${fmtDow(d.days[0].date)}.` : ''}>
            <input id="pb-start" className="input" type="date" value={x.start} onChange={(e) => set({ start: e.target.value })} />
          </Field>
          <Field name="owner" label="Trainer" half error={missing.owner}>
            <select id="pb-owner" className="input" value={x.owner} onChange={(e) => set({ owner: Number(e.target.value) || '' })}><option value="">Select…</option>{activeTrainers(db).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </Field>
          <Field name="every" label="Days That Count">
            <Seg options={['Training Days', 'Every Day'] as const} value={x.every ? 'Every Day' : 'Training Days'} onChange={(v) => { localStorage.setItem(EVERY, v === 'Every Day' ? '1' : '0'); set({ every: v === 'Every Day' }); }} />
          </Field>
          <Field name="notes" label="What You Saw (Optional)">
            <textarea id="pb-notes" className="input" value={x.notes} maxLength={3000} placeholder="An example with its date: a ticket, a message, a recording, a QA result" onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
        <div className="pb-plan">
          {d ? <><PlanHead d={d} /><PlanView d={d} /></> : <Empty>Choose at least one challenge. The whole plan then shows here: a drill for every day, the LEAP script and the follow-through.</Empty>}
        </div>
      </div>
    </Modal>
  );
}

/** What the plan is, in a few words. */
export function PlanHead({ d }: { d: PlanDocument }) {
  return (
    <header className="pl-head">
      <h3>{d.title}</h3>
      <div className="row wrap">
        <Badge t={SEVERITIES.find((v) => v.id === d.severity)?.tone}>{d.severity}</Badge>
        <span className="chip">{dayCount(d)}</span><span className="chip">{fmtFull(d.days[0].date)}{d.days.length > 1 && ` – ${fmtFull(planEnd(d))}`}</span><span className="chip">{minutesText(d.days)} a day</span><span className="chip">{d.area}</span>
      </div>
      <p><b>Goal:</b> {d.goal}</p>
    </header>
  );
}

function Field({ name, label, error, note, half, children }: { name: string; label: string; error?: string; note?: ReactNode; half?: boolean; children: ReactNode }) {
  return (
    <div className={`field ${error ? 'wrong' : ''} ${half ? 'half' : ''}`} data-field={name}>
      <label htmlFor={`pb-${name}`}>{label}</label>
      {children}
      {error ? <span className="err" role="alert">{error}</span> : note ? <span className="small muted">{note}</span> : null}
    </div>
  );
}

type Choice = { id: string; label: string; short: string; note?: string };
/** A dropdown to pick several from. With more than one group, each opens by itself; searching opens all that match. */
function Many({ id, open, onOpen, groups, picked, onChange, search }: { id: string; open: boolean; onOpen: (on: boolean) => void; groups: { name: string; list: Choice[] }[]; picked: string[]; onChange: (ids: string[]) => void; search?: boolean }) {
  const [q, setQ] = useState(''), [folds, setFolds] = useState<Record<string, boolean>>({});
  const all = groups.flatMap((g) => g.list), hit = (c: Choice) => `${c.label} ${c.short}`.toLowerCase().includes(q.trim().toLowerCase());
  const flip = (c: string) => onChange(picked.includes(c) ? picked.filter((v) => v !== c) : all.filter((v) => picked.includes(v.id) || v.id === c).map((v) => v.id));
  useEffect(() => { if (!open) setQ(''); }, [open]); // the next time it opens, the whole list is there
  const shown = groups.map((g) => ({ ...g, list: g.list.filter(hit), n: g.list.filter((c) => picked.includes(c.id)).length })).filter((g) => g.list.length);
  return (
    <div className={`pb-many ${open ? 'open' : ''}`} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); onOpen(false); document.getElementById(id)?.focus(); } }}>
      <button type="button" id={id} className="input pb-pick" aria-expanded={open} onClick={() => onOpen(!open)}><span>{picked.length ? `${picked.length} chosen` : 'Select…'}</span><ChevronDown size={17} /></button>
      {open && (
        <div className="pb-list">
          {search && <div className="pb-search"><Search size={15} /><input className="input" type="search" value={q} placeholder="Search" aria-label="Search" onChange={(e) => setQ(e.target.value)} autoFocus /></div>}
          <div className="pb-scroll">
            {shown.map((g) => {
              const isOpen = !g.name || !!q.trim() || (folds[g.name] ?? g.n > 0);
              return (
                <div key={g.name}>
                  {g.name && <button type="button" className="pb-group" aria-expanded={isOpen} onClick={() => setFolds((f) => ({ ...f, [g.name]: !isOpen }))}><ChevronRight size={16} className="fold-chev" /><b>{g.name}</b>{g.n > 0 && <span>{g.n}</span>}</button>}
                  {isOpen && g.list.map((c) => <label key={c.id} className="pb-one"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => flip(c.id)} /><span>{c.label}{c.note && <small>{c.note}</small>}</span></label>)}
                </div>
              );
            })}
            {!shown.length && <div className="small muted pb-none">Nothing matches “{q}”.</div>}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onOpen(false)}>Done</button>
        </div>
      )}
      {picked.length > 0 && <div className="pb-chips">{all.filter((c) => picked.includes(c.id)).map((c) => <span key={c.id} className="chip on">{c.short}<button type="button" aria-label={`Remove ${c.short}`} onClick={() => flip(c.id)}><X size={14} /></button></span>)}</div>}
    </div>
  );
}

/** Whom a plan can be for, by batch: who is in training first, then everyone else who has not left. */
function people(db: DB, also?: number): [string, Row[]][] {
  const here = (t: Row) => ['In Training', 'Refresher'].includes(t.deployment_status), out = new Map<string, Row[]>();
  const list = db.trainees.filter((t) => t.deployment_status !== 'Dropped/Attrited' || t.id === also).sort((a, b) => a.full_name.localeCompare(b.full_name));
  for (const c of [...db.cohorts].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')))) { const of = list.filter((t) => t.cohort_id === c.id && here(t)); if (of.length) out.set(c.name, of); }
  const rest = list.filter((t) => ![...out.values()].some((of) => of.includes(t)));
  if (rest.length) out.set('Not in training now', rest);
  return [...out];
}
/** How the trainee learns best, from their profile: only what helps to coach, not what is noted about them. The script has room for a few: the learning style first. */
function tipsFor(db: DB, id: number | '') {
  let sections: Row = {}; try { sections = JSON.parse(db.trainee_profiles.find((p) => p.trainee_id === id)?.sections || '{}'); } catch { /* none */ }
  const curve = learningCurveOf(sections as any);
  const rank = (t: { from: string }) => (t.from.startsWith('VARK') ? 0 : t.from === 'Learning Curve' ? 1 : 2);
  return coachingTips(sections as any, curve, curve ? lcTone(curve) : '').filter((t) => !['Focus', 'Watch', 'Strengths'].includes(t.from)).sort((a, b) => rank(a) - rank(b));
}
