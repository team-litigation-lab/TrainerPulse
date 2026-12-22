import { useState } from 'react';
import { ExternalLink, Link2, Sparkles } from 'lucide-react';
import { http, useStore } from '../store';
import { Empty } from '../components/ui';
import { TraineeProfile, PROFILE_SECTIONS } from '../components/TraineeProfile';
import { traineeStatus } from '../lib/program';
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
  const batches = db.cohorts.filter((c) => db.trainees.some((t) => t.cohort_id === c.id)).sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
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

      <ModuleHealth />

      {!batches.length ? <Empty>No trainees yet.</Empty> : batches.map((c) => (
        <div key={c.id} className="card flush mb">
          <div style={{ padding: "12px 16px" }}><b>{c.name}</b></div>
          <table className="table">
            <tbody>
              {db.trainees.filter((t) => t.cohort_id === c.id).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((t) => (
                <tr key={t.id}>
                  <td><a style={{ cursor: 'pointer' }} onClick={() => s.openTrainee(t.id)}><b>{t.full_name}</b></a></td>
                  <td className="muted">{traineeStatus(t)}</td>
                  <td className="right"><button className="btn btn-sm" onClick={() => setOpen(t)}><Sparkles size={13} /> Trainee Profile</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {open && <TraineeProfile trainee={open} onClose={() => setOpen(null)} />}
    </>
  );
}
