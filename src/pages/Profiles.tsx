import { useState, type ReactNode } from 'react';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Copy, ExternalLink, FolderOpen, Link2, RefreshCw } from 'lucide-react';
import { http, useStore } from '../store';
import { Empty } from '../components/ui';
import { ProfileBody, TraineeProfile } from '../components/TraineeProfile';
import { isStyle } from '../lib/learningCurve';
import { stageLabel } from '../lib/program';
import { batchTone } from '../lib/trainingDays';
import { useFolds } from '../lib/useFolds';
import { relTime } from '../lib/util';
import { Avatar, lcTone } from './Trainees';
import { ModuleHealth } from '../components/ModuleHealth';
import type { Row } from '../lib/metrics';

/** Trainee Profiles: every trainee in training, batch by batch, read from the profile sheet and their Requirements folder. */
export default function Profiles() {
  const s = useStore();
  const { db, filters } = s;
  const [reading, setReading] = useState<Row | null>(null);
  const [folds, setFolds] = useFolds('tp_profile_folds'); // by trainee, and "b" + batch; each is open until someone folds it
  // Only trainees still in training: one tagged as deployed or no longer active leaves this page at once, and the next
  // sync deletes the saved profile.
  const people = db.trainees.filter((t) => t.deployment_status === 'In Training');
  const saved = new Map(((db.trainee_profiles || []) as Row[]).map((p) => [p.trainee_id, p]));
  const sectionsOf = (t: Row) => { try { return JSON.parse(saved.get(t.id)?.sections || '{}'); } catch { return {}; } };
  const shotsOf = (t: Row) => ((db.trainee_screenshots || []) as Row[]).filter((x) => x.trainee_id === t.id && x.section !== '_resume');
  const sizeOf = (c: Row) => people.filter((t) => t.cohort_id === c.id).length;
  // The dropdown: every batch with someone in training, newest first, and the one chosen in the top bar should it have nobody.
  const choices = db.cohorts.filter((c) => sizeOf(c) || c.id === filters.cohortId).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
  const batches = choices.filter((c) => sizeOf(c) && (filters.cohortId === 'all' || c.id === filters.cohortId));
  const choose = (id: number | 'all') => { s.setFilters({ cohortId: id }); if (id !== 'all') setFolds((f) => ({ ...f, [`b${id}`]: true })); };
  const isOpen = (key: string | number) => folds[key] ?? true;
  // Collapse All folds the profiles, not the batches, so every name stays in sight.
  const setAll = (open: boolean) => setFolds((f) => ({ ...f, ...Object.fromEntries([...people.map((t) => [t.id, open]), ...batches.map((c) => [`b${c.id}`, true])]) }));
  return (
    <>
      <div className="page-head">
        <h1>Trainee Profiles</h1>
        {choices.length > 0 && (
          <div className="row wrap no-print">
            <select className="input sm pf-pick" value={filters.cohortId} onChange={(e) => choose(e.target.value === 'all' ? 'all' : Number(e.target.value))} aria-label="Batch">
              <option value="all">All Batches ({people.length})</option>
              {choices.map((c) => <option key={c.id} value={c.id}>{c.name} ({sizeOf(c)})</option>)}
            </select>
            <button className="btn btn-sm" onClick={() => setAll(true)}><ChevronsUpDown size={14} /> Expand All</button>
            <button className="btn btn-sm" onClick={() => setAll(false)}><ChevronsDownUp size={14} /> Collapse All</button>
          </div>
        )}
      </div>

      {!db.settings.profile_sheet_url && <div className="notice warn mb">No profile sheet is linked yet. Link it under <b>Sources</b> at the bottom of this page.</div>}
      {!batches.length ? <Empty>No trainees in training.</Empty> : batches.map((c) => {
        const mine = people.filter((t) => t.cohort_id === c.id).sort((a, b) => a.full_name.localeCompare(b.full_name));
        return (
          <section key={c.id} className={`pf-group ${batchTone(db, c)}`}>
            <h2 className="pf-batch">
              <button aria-expanded={isOpen(`b${c.id}`)} title={isOpen(`b${c.id}`) ? 'Fold this batch' : 'Open this batch'} onClick={() => setFolds((f) => ({ ...f, [`b${c.id}`]: !isOpen(`b${c.id}`) }))}><ChevronRight size={24} className="fold-chev" />{c.name}</button>
              {stageLabel(c) && <small>{stageLabel(c)}</small>}
              <small className="pf-count">{mine.length} trainee{mine.length === 1 ? '' : 's'}</small>
            </h2>
            {isOpen(`b${c.id}`) && <div className="pf-list">
            {mine.map((t) => {
              const open = isOpen(t.id), sections = sectionsOf(t), shots = shotsOf(t);
              const lc = String(saved.get(t.id)?.learning_curve || '');
              const bird = (sections.Personality || []).find((x: Row) => x.label === 'DOPE Bird Type')?.value;
              return (
                <article key={t.id} className={`card mb profile-card fold ${open ? 'open' : ''}`}>
                  <div className="pf-band">
                    <h3><button aria-expanded={open} title={open ? 'Fold this profile' : 'Open this profile'} onClick={() => setFolds((f) => ({ ...f, [t.id]: !open }))}><ChevronRight size={20} className="fold-chev" /><Avatar id={t.id} />{t.full_name}</button></h3>
                    {bird && <span className="lc-pill neutral">{bird}</span>}
                    {lc && <span className={`lc-pill ${lcTone(lc)}`}>{isStyle(lc) ? 'Learning Style' : 'Learning Curve'} {lc}</span>}
                    <span className="row no-print">
                      <button className="btn btn-sm" onClick={() => s.openTrainee(t.id)} title="Attendance, scores, action plans, coaching and red flags">Open Record</button>
                      <button className="btn btn-sm" onClick={() => setReading(t)} title="Read this trainee's rows and Requirements folder again"><RefreshCw size={13} /> Read Again</button>
                    </span>
                  </div>
                  {open && <div className="pad">{Object.keys(sections).length || shots.length ? <ProfileBody trainee={t} sections={sections} shots={shots} filledOnly /> : <p className="muted">Nothing in the profile sheet for {t.full_name} yet.</p>}</div>}
                </article>
              );
            })}
            </div>}
          </section>
        );
      })}

      <Sources />
      <ModuleHealth of={['crawl_results']} title="Module Health" note="Three crawlers check the Trainee Profiles module every hour." />
      {reading && <TraineeProfile trainee={reading} onClose={() => setReading(null)} />}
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
        state={read?.error ? <span className="bad-text">{read.error}</span> : read ? <>
          Pictures for {read.shown || 0} of {read.people} trainees{read.folders?.length ? <>, from {read.folders.map((f: string, i: number) => <span key={f}>{i ? (i === read!.folders.length - 1 ? ' and ' : ', ') : ''}<b>{f}</b></span>)}</> : ''} · read {relTime(read.at)}. It is read every 15 minutes.
          {!!read.no_folder?.length && <div className="bad-text">Not shared with the robot account yet: the trainee folder of <b>{read.no_folder.join(', ')}</b>.</div>}
        </> : 'Linked. Not read yet.'}
        help={<>The Drive folder that holds the trainee folders, or the batch folders with them. Other batch and trainee folders need no link: share them with the robot account and they are found by the batch in their name (for example <b>B112526</b>). Each trainee's <b>Requirements</b> folder is read for DOPE, VARK, PC Specs, HS Running and MS License pictures and other test results; the file name should say which it is. IDs and other papers are never shown.</>}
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
