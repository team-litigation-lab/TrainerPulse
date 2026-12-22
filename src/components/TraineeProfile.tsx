import { useEffect, useState } from 'react';
import { AlertTriangle, Brain, Briefcase, ExternalLink, FileText, GraduationCap, ListChecks, MessageSquareHeart, Monitor, RefreshCw, Sparkles, TrendingUp, User } from 'lucide-react';
import { http, useStore } from '../store';
import { Modal } from './ui';
import { cohortName } from '../lib/metrics';
import { coachingTips } from '../lib/coachingTips';
import { lcTone } from '../pages/Trainees';
import { isStyle, learningCurveOf } from '../lib/learningCurve';
import type { Row } from '../lib/metrics';

export const PROFILE_SECTIONS: [string, typeof Brain, string][] = [
  ['Learning Curve Results', TrendingUp, 'info'],
  ['Personality', Brain, 'info'],
  ['Recent Work Experiences', Briefcase, 'info'],
  ['Competencies', GraduationCap, 'good'],
  ['Red Flags', AlertTriangle, 'bad'],
  ['Needs Improvement', ListChecks, 'warn'],
  ['PC Specs and Setup', Monitor, 'info'],
];
const SETUP = 'PC Specs and Setup'; // pictures only: PC Specs, HS Running, MS License

type Item = { label: string; value: string; tab: string };
type Profile = { linked: boolean; found: boolean; sections: Record<string, Item[]>; errors?: string[]; read_at?: string };

/** A section's values. Several under one heading (the four birds, the VARK scores) share one line. */
function Items({ items }: { items: Item[] }) {
  const cut = (label: string) => { const p = label.split(' · '); return { group: p.slice(0, -1).join(' · '), name: p[p.length - 1] }; };
  const groups: { group: string; items: Item[] }[] = [];
  for (const it of items) {
    const { group } = cut(it.label), last = groups[groups.length - 1];
    if (group && last?.group === group) last.items.push(it); else groups.push({ group, items: [it] });
  }
  return (
    <dl>{groups.map((g, i) => g.items.length >= 3 && g.items.every((it) => it.value.length <= 12)
      ? <div key={i}><dt>{g.group}</dt><dd className="mini-vals">{g.items.map((it, k) => <span key={k}>{cut(it.label).name} <b>{it.value.replace(/\.0+%$/, '%')}</b></span>)}</dd></div>
      : g.items.map((it, k) => <div key={`${i}-${k}`}><dt title={it.label}>{cut(it.label).name}</dt><dd>{it.value}</dd></div>))}</dl>
  );
}

/** Pictures from the trainee's Requirements folder, in place; a click shows one in full. */
function Shots({ shots, who }: { shots: Row[]; who: string }) {
  const [open, setOpen] = useState<Row | null>(null);
  const [bad, setBad] = useState<number[]>([]);
  const src = (x: Row, full = false) => `/api/profiles/screenshots/${x.id}?${full ? 'full=1&' : ''}v=${encodeURIComponent(x.modified_at || '')}`;
  useEffect(() => {
    if (!open) return;
    // Escape closes the picture only, not a window under it
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(null); } };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [open]);
  if (!shots.length) return null;
  return (
    <div className="shots">
      {shots.map((x) => (
        <button key={x.id} type="button" className="shot" disabled={bad.includes(x.id)} onClick={() => setOpen(x)} title="Show in full">
          {bad.includes(x.id) ? <span className="muted">Google Drive can't show this picture right now.</span> : <img src={src(x)} alt={`${x.label}: ${who}`} loading="lazy" onError={() => setBad((b) => [...b, x.id])} />}
          <span>{x.label}</span>
        </button>
      ))}
      {open && <Modal wide title={`${open.label} — ${who}`} onClose={() => setOpen(null)}><div className="modal-body"><img className="shot-full" src={src(open, true)} alt={`${open.label}: ${who}`} /></div></Modal>}
    </div>
  );
}

/** Coaching Approach, the sections and other details. filledOnly leaves out sections with nothing in them. */
export function ProfileBody({ trainee, sections, shots = [], filledOnly = false }: { trainee: Row; sections: Profile['sections']; shots?: Row[]; filledOnly?: boolean }) {
  const lc = learningCurveOf(sections);
  const own = sections['Coaching Approach'] || [];
  const other = sections['Other Details'] || [];
  const tips = coachingTips(sections, lc, lc ? lcTone(lc) : '');
  const section = ([name, Icon, tone]: (typeof PROFILE_SECTIONS)[number]) => {
    const items = sections[name] || [], pics = shots.filter((x) => x.section === name).sort((a, b) => Number(b.label === 'PC Specs') - Number(a.label === 'PC Specs') || a.label.localeCompare(b.label));
    if (filledOnly && !items.length && !pics.length) return null;
    return (
      <section key={name} className={`profile-sec tone-${tone}${name === SETUP ? ' setup' : ''}`}>
        <h3><Icon size={16} /> {name}</h3>
        {items.length ? <Items items={items} /> : !pics.length && <p className="muted small">{name === SETUP ? 'No PC Specs, HS Running or MS License picture in the Requirements folder yet.' : 'Nothing in the sheet yet.'}</p>}
        <Shots shots={pics} who={trainee.full_name} />
      </section>
    );
  };
  return (
    <>
      {(own.length > 0 || tips.length > 0) && (
        <section className="profile-sec tone-coach mb">
          <h3><MessageSquareHeart size={16} /> Coaching Approach</h3>
          {own.length > 0 && <dl className="mb">{own.map((it, i) => <div key={i}><dt>{it.label} (from the sheet)</dt><dd>{it.value}</dd></div>)}</dl>}
          {tips.length > 0 && <ul className="coach-tips">{tips.map((t, i) => <li key={i}><b>{t.from}:</b> {t.text}</li>)}</ul>}
          {!filledOnly && <p className="small muted" style={{ marginBottom: 0 }}>Suggestions come from this profile; use them as a starting point for how you coach {trainee.full_name.split(' ')[0]}.</p>}
        </section>
      )}
      <div className="profile-grid">{PROFILE_SECTIONS.filter(([name]) => name !== SETUP).map(section)}</div>
      {PROFILE_SECTIONS.filter(([name]) => name === SETUP).map(section)}
      {other.length > 0 && (
        <section className="profile-sec mt">
          <h3>Other Details</h3>
          <Items items={other} />
        </section>
      )}
    </>
  );
}

/** One trainee's profile, read live from the sheet and the Requirements folder the Lead linked. */
export function TraineeProfile({ trainee, onClose }: { trainee: Row; onClose: () => void }) {
  const st = useStore();
  const { db } = st;
  // The saved profile (taken at the last sheet sync) shows at once; the sheet is then read again quietly.
  const saved = ((db as any).trainee_profiles || []).find((x: Row) => x.trainee_id === trainee.id);
  const snapshot = (): Profile | null => {
    if (!db.settings.profile_sheet_url) return { linked: false, found: false, sections: {} };
    if (!saved) return null;
    try { const sections = JSON.parse(saved.sections || '{}'); return { linked: true, found: Object.keys(sections).length > 0, sections, read_at: saved.updated_at }; } catch { return null; }
  };
  const [p, setP] = useState<Profile | null>(snapshot);
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  const [reading, setReading] = useState(true);
  useEffect(() => {
    setErr(''); setReading(true);
    http<Profile>('GET', `/api/profiles/${trainee.id}`)
      .then((x) => { setP(x); st.refresh(); }, (e) => { if (!snapshot()) setErr(String(e?.message || e)); })
      .finally(() => setReading(false));
  }, [trainee.id, n]);
  const url = db.settings.profile_sheet_url;
  const shots = ((db as any).trainee_screenshots || []).filter((x: Row) => x.trainee_id === trainee.id && x.section !== '_resume');
  const resume = p?.sections._resume?.[0]?.value || '';
  const [photo, setPhoto] = useState(true);
  const lc = p ? learningCurveOf(p.sections) : '';
  return (
    <Modal wide title={<span className="row"><Sparkles size={18} /> {trainee.full_name} — Trainee Profile</span>} onClose={onClose} footer={<>
      {url && <a className="btn" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open the Sheet</a>}
      <button className="btn" disabled={reading} onClick={() => setN((x) => x + 1)}><RefreshCw size={14} className={reading ? 'spin' : ''} /> {reading ? 'Checking the sheet…' : 'Read Again'}</button>
      <button className="btn btn-primary" onClick={onClose}>Close</button>
    </>}>
      <div className="modal-body">
        <div className="row mb" style={{ gap: 14, alignItems: 'center' }}>
          {photo ? <img className="profile-photo" src={`/api/profiles/${trainee.id}/photo${n ? `?r=${n}` : ''}`} alt={`${trainee.full_name}`} onError={() => setPhoto(false)} /> : <span className="profile-photo empty"><User size={34} /></span>}
          <div>
            <div className="muted">{cohortName(db, trainee.cohort_id)}{trainee.email ? ` · ${trainee.email}` : ''}</div>
            {lc && <div className="mt"><span className={`lc-pill ${lcTone(lc)}`}>{isStyle(lc) ? 'Learning Style' : 'Learning Curve'} {lc}</span></div>}
            {resume && <a className="small" href={resume} target="_blank" rel="noreferrer"><FileText size={12} /> Open Resume</a>}
          </div>
        </div>
        {err ? <div className="notice bad">Couldn't read the profile sheet: {err}</div>
          : !p ? <p className="muted">Reading the profile sheet…</p>
          : !p.linked && !shots.length ? <div className="notice">No profile sheet is linked yet. Matt (the Lead) links it under <b>Trainees → Profiles</b>.</div>
          : (
            <>
              {p.linked && !p.found && <div className="notice warn mb">The sheet has no row with {trainee.full_name}'s first and last name yet.</div>}
              <ProfileBody trainee={trainee} sections={p.sections} shots={shots} />
              {!!p.errors?.length && <p className="small muted">Tabs that couldn't be read: {p.errors.join(' · ')}</p>}
            </>
          )}
      </div>
    </Modal>
  );
}
