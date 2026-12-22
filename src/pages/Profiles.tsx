import { useState } from 'react';
import { ExternalLink, Link2, RefreshCw } from 'lucide-react';
import { http, useStore } from '../store';
import { Empty } from '../components/ui';
import { ProfileBody, TraineeProfile, PROFILE_SECTIONS } from '../components/TraineeProfile';
import { isStyle } from '../lib/learningCurve';
import { Avatar, lcTone } from './Trainees';
import { ModuleHealth } from '../components/ModuleHealth';
import type { Row } from '../lib/metrics';

/** Trainee Profiles: the Lead links one sheet; every trainee's profile is read from it. */
export default function Profiles() {
  const s = useStore();
  const { db } = s;
  const lead = !!(db as any).is_lead;
  const url = db.settings.profile_sheet_url || '';
  const [open, setOpen] = useState<Row | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(url);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try { await http('POST', '/api/profiles/sheet', { url: value, pin }); await s.refresh(); setEditing(false); setPin(''); s.toast(value ? 'Profile sheet linked' : 'Profile sheet unlinked'); }
    catch (e: any) { const m = String(e?.message || e); s.toast(m, 'error'); if (m.startsWith('Link saved')) setEditing(false); await s.refresh(); }
    finally { setBusy(false); }
  };
  // Only trainees still in training: one tagged as deployed or no longer active leaves this page at once, and the next
  // sync deletes the saved profile.
  const people = db.trainees.filter((t) => t.deployment_status === 'In Training');
  const saved = new Map(((db.trainee_profiles || []) as Row[]).map((p) => [p.trainee_id, p]));
  const sectionsOf = (t: Row) => { try { return JSON.parse(saved.get(t.id)?.sections || '{}'); } catch { return {}; } };
  const batches = db.cohorts.filter((c) => people.some((t) => t.cohort_id === c.id)).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Trainees</div>
          <h1>Trainee Profiles</h1>
          <p className="muted">{PROFILE_SECTIONS.map(([n]) => n).join(' · ')}</p>
        </div>
      </div>

      <div className="card pad mb">
        <div className="row between wrap">
          <div>
            <b><Link2 size={15} /> Profile Sheet</b>
            <div className="small muted">{url ? <>Linked{db.settings.profile_sheet_linked_by ? ` by ${db.settings.profile_sheet_linked_by}` : ''}. Each profile is read from it when opened.</> : 'Not linked yet.'} Only Matt (the Lead) can change it.</div>
          </div>
          <div className="row">
            {url && <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open the Sheet</a>}
            <button className="btn btn-sm" onClick={() => { setDraft(url); setEditing((x) => !x); }}>{url ? 'Change Link' : 'Link the Sheet'}</button>
          </div>
        </div>
        {editing && (
          <div className="mt">
            <label className="small muted">Google Sheet link</label>
            <input className="input" placeholder="https://docs.google.com/spreadsheets/d/…" value={draft} onChange={(e) => setDraft(e.target.value)} />
            {!lead && <><label className="small muted mt">Lead PIN</label><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} style={{ maxWidth: 200 }} /></>}
            <p className="small muted">Share the sheet as a <b>Viewer</b> with the robot account <b>lsh-training-drive@lsh-cm-training.iam.gserviceaccount.com</b> (not “Anyone with the link”: it holds red flags). One row per trainee with their full name; columns named after the sections (for example "Learning Curve Score", "Personality Type", "Previous Job", "Competencies", "Red Flags", "Needs Improvement"), or one tab per section.</p>
            <div className="row">
              <button className="btn btn-primary btn-sm" disabled={busy || !draft.trim()} onClick={() => save(draft.trim())}>Save Link</button>
              {url && <button className="btn btn-sm" disabled={busy} onClick={() => save('')}>Unlink</button>}
              <button className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {!batches.length ? <Empty>No trainees in training.</Empty> : batches.map((c) => (
        <section key={c.id} className="mb">
          <h2 className="mb">{c.name}</h2>
          {people.filter((t) => t.cohort_id === c.id).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((t) => {
            const sections = sectionsOf(t);
            const lc = String(saved.get(t.id)?.learning_curve || '');
            const bird = (sections.Personality || []).find((x: Row) => x.label === 'DOPE Bird Type')?.value;
            return (
              <article key={t.id} className="card pad mb profile-card">
                <div className="row between wrap mb">
                  <div className="row wrap">
                    <Avatar id={t.id} />
                    <h3 style={{ margin: 0 }}><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}>{t.full_name}</a></h3>
                    {bird && <span className="lc-pill neutral" style={{ cursor: 'default' }}>{bird}</span>}
                    {lc && <span className={`lc-pill ${lcTone(lc)}`} style={{ cursor: 'default' }}>{isStyle(lc) ? 'Learning Style' : 'Learning Curve'} {lc}</span>}
                  </div>
                  <button className="btn btn-sm" onClick={() => setOpen(t)} title="Read this trainee's rows from the sheet again"><RefreshCw size={13} /> Read Again</button>
                </div>
                {Object.keys(sections).length ? <ProfileBody trainee={t} sections={sections} filledOnly /> : <p className="muted" style={{ margin: 0 }}>Nothing in the profile sheet for {t.full_name} yet.</p>}
              </article>
            );
          })}
        </section>
      ))}

      <ModuleHealth />
      {open && <TraineeProfile trainee={open} onClose={() => setOpen(null)} />}
    </>
  );
}
