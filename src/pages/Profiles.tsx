import { useState, type ReactNode } from 'react';
import { Copy, ExternalLink, FolderOpen, Link2, RefreshCw } from 'lucide-react';
import { http, useStore } from '../store';
import { Empty } from '../components/ui';
import { ProfileBody, TraineeProfile, PROFILE_SECTIONS } from '../components/TraineeProfile';
import { isStyle } from '../lib/learningCurve';
import { relTime } from '../lib/util';
import { Avatar, lcTone } from './Trainees';
import { ModuleHealth } from '../components/ModuleHealth';
import type { Row } from '../lib/metrics';

/** Trainee Profiles: every trainee in training, read from the profile sheet and their Requirements folder. */
export default function Profiles() {
  const s = useStore();
  const { db } = s;
  const [open, setOpen] = useState<Row | null>(null);
  // Only trainees still in training: one tagged as deployed or no longer active leaves this page at once, and the next
  // sync deletes the saved profile.
  const people = db.trainees.filter((t) => t.deployment_status === 'In Training');
  const saved = new Map(((db.trainee_profiles || []) as Row[]).map((p) => [p.trainee_id, p]));
  const sectionsOf = (t: Row) => { try { return JSON.parse(saved.get(t.id)?.sections || '{}'); } catch { return {}; } };
  const shotsOf = (t: Row) => ((db.trainee_screenshots || []) as Row[]).filter((x) => x.trainee_id === t.id && x.section !== '_resume');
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

      {!db.settings.profile_sheet_url && <div className="notice warn mb">No profile sheet is linked yet. Link it under <b>Sources</b> at the bottom of this page.</div>}
      {!batches.length ? <Empty>No trainees in training.</Empty> : batches.map((c) => (
        <section key={c.id} className="mb">
          <h2 className="mb">{c.name}</h2>
          {people.filter((t) => t.cohort_id === c.id).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((t) => {
            const sections = sectionsOf(t), shots = shotsOf(t);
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
                  <button className="btn btn-sm" onClick={() => setOpen(t)} title="Read this trainee's rows and Requirements folder again"><RefreshCw size={13} /> Read Again</button>
                </div>
                {Object.keys(sections).length || shots.length ? <ProfileBody trainee={t} sections={sections} shots={shots} filledOnly /> : <p className="muted" style={{ margin: 0 }}>Nothing in the profile sheet for {t.full_name} yet.</p>}
              </article>
            );
          })}
        </section>
      ))}

      <Sources />
      <ModuleHealth />
      {open && <TraineeProfile trainee={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Where profiles come from: the profile sheet, the folder with the trainees' Requirements, and who to share them with. */
function Sources() {
  const s = useStore();
  const set = s.db.settings;
  const robot = set.google_sa_email || '';
  const [busy, setBusy] = useState(false);
  let read: Row | null = null;
  try { read = JSON.parse(set.req_status || 'null'); } catch { /* not read yet */ }
  const without = read ? [...(read.no_folder || []), ...(read.no_requirements || []), ...(read.no_test || [])].length : 0;
  const checkNow = async () => {
    setBusy(true);
    try { const r = await http<Row>('POST', '/api/profiles/screenshots'); await s.refresh(); s.toast(r.error || 'Requirements folders read', r.error ? 'error' : undefined); }
    catch (e: any) { s.toast(String(e?.message || e), 'error'); }
    finally { setBusy(false); }
  };
  const copy = () => navigator.clipboard.writeText(robot).then(() => s.toast('Robot address copied'), () => s.toast('Select the address and copy it', 'error'));
  return (
    <div className="card pad mb">
      <b>Sources</b>
      <div className="small muted row wrap" style={{ gap: 6 }}>
        {robot ? <>Share both as a <b>Viewer</b> with the robot account <b style={{ userSelect: 'all' }}>{robot}</b> <button className="btn btn-sm" onClick={copy}><Copy size={12} /> Copy</button></> : 'Save the robot account key first, under Attendance → How To Connect.'}
      </div>
      <Source icon={<Link2 size={15} />} title="Profile Sheet" url={set.profile_sheet_url || ''} endpoint="/api/profiles/sheet" placeholder="https://docs.google.com/spreadsheets/d/…"
        state={<>Linked{set.profile_sheet_linked_by ? ` by ${set.profile_sheet_linked_by}` : ''}{set.profile_synced_at ? ` · read ${relTime(set.profile_synced_at)}` : ''}. It is read every 15 minutes.</>}
        help={<>One row per trainee with their full name; columns named after the sections (for example "Learning Curve Score", "Personality Type", "Previous Job", "Competencies", "Red Flags", "Needs Improvement"), or one tab per section.</>} />
      <Source icon={<FolderOpen size={15} />} title="Requirements Folder" url={set.req_folder_url || ''} endpoint="/api/profiles/folder" placeholder="https://drive.google.com/drive/folders/…"
        state={read?.error ? <span className="bad-text">{read.error}</span> : read ? <>Test screenshots for {read.people - without} of {read.people} trainees{read.folder ? ` in "${read.folder}"` : ''} · read {relTime(read.at)}. It is read every 15 minutes.</> : 'Linked. Not read yet.'}
        help={<>The Drive folder that holds the trainee folders, or the batch folders with them. Only test results in each trainee's <b>Requirements</b> folder are shown (DOPE, VARK, personality, typing or skills tests); IDs and other papers never are. Put the test's name in the file name.</>}
        more={<button className="btn btn-sm" disabled={busy} onClick={checkNow}><RefreshCw size={13} className={busy ? 'spin' : ''} /> {busy ? 'Reading…' : 'Check Now'}</button>} />
    </div>
  );
}

/** One linked source: its state, a link to open it, and the form the Lead changes it with. */
function Source({ icon, title, url, endpoint, placeholder, state, help, more }: { icon: ReactNode; title: string; url: string; endpoint: string; placeholder: string; state: ReactNode; help: ReactNode; more?: ReactNode }) {
  const s = useStore();
  const lead = !!(s.db as any).is_lead;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(url);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      const r = await http<Row>('POST', endpoint, { url: value, pin });
      await s.refresh(); setEditing(false); setPin('');
      if (value && r.error) s.toast(r.error, 'error'); else s.toast(`${title} ${value ? 'linked' : 'unlinked'}`);
    } catch (e: any) { const m = String(e?.message || e); s.toast(m, 'error'); if (m.startsWith('Link saved')) setEditing(false); await s.refresh(); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt">
      <div className="row between wrap">
        <div>
          <b>{icon} {title}</b>
          <div className="small muted">{url ? state : 'Not linked yet.'}</div>
        </div>
        <div className="row wrap">
          {url && more}
          {url && <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open</a>}
          <button className="btn btn-sm" onClick={() => { setDraft(url); setEditing((x) => !x); }}>{url ? 'Change Link' : 'Add Link'}</button>
        </div>
      </div>
      {editing && (
        <div className="mt">
          <label className="small muted">{title} link</label>
          <input className="input" placeholder={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} />
          {!lead && <><label className="small muted mt">Lead PIN</label><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} style={{ maxWidth: 200 }} /></>}
          <p className="small muted">{help}</p>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy || !draft.trim()} onClick={() => save(draft.trim())}>{busy ? 'Saving…' : 'Save Link'}</button>
            {url && <button className="btn btn-sm" disabled={busy} onClick={() => save('')}>Unlink</button>}
            <button className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
