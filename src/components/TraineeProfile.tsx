import { useEffect, useState } from 'react';
import { AlertTriangle, Brain, Briefcase, ExternalLink, GraduationCap, ListChecks, RefreshCw, Sparkles, TrendingUp } from 'lucide-react';
import { http, useStore } from '../store';
import { Modal } from './ui';
import { cohortName } from '../lib/metrics';
import type { Row } from '../lib/metrics';

export const PROFILE_SECTIONS: [string, typeof Brain, string][] = [
  ['Learning Curve Results', TrendingUp, 'info'],
  ['Personality', Brain, 'info'],
  ['Recent Work Experiences', Briefcase, 'info'],
  ['Competencies', GraduationCap, 'good'],
  ['Red Flags', AlertTriangle, 'bad'],
  ['Needs Improvement', ListChecks, 'warn'],
];

type Profile = { linked: boolean; found: boolean; sections: Record<string, { label: string; value: string; tab: string }[]>; errors?: string[]; read_at?: string };

/** One trainee's profile, read live from the sheet the Lead linked, in six sections. */
export function TraineeProfile({ trainee, onClose }: { trainee: Row; onClose: () => void }) {
  const { db } = useStore();
  const [p, setP] = useState<Profile | null>(null);
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => { setP(null); setErr(''); http<Profile>('GET', `/api/profiles/${trainee.id}`).then(setP, (e) => setErr(String(e?.message || e))); }, [trainee.id, n]);
  const url = db.settings.profile_sheet_url;
  const other = p?.sections['Other Details'] || [];
  return (
    <Modal wide title={<span className="row"><Sparkles size={18} /> {trainee.full_name} — Trainee Profile</span>} onClose={onClose} footer={<>
      {url && <a className="btn" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open the Sheet</a>}
      <button className="btn" onClick={() => setN((x) => x + 1)}><RefreshCw size={14} /> Read Again</button>
      <button className="btn btn-primary" onClick={onClose}>Close</button>
    </>}>
      <div className="modal-body">
        <p className="muted" style={{ marginTop: 0 }}>{cohortName(db, trainee.cohort_id)}{trainee.email ? ` · ${trainee.email}` : ''}</p>
        {err ? <div className="notice bad">Couldn't read the profile sheet: {err}</div>
          : !p ? <p className="muted">Reading the profile sheet…</p>
          : !p.linked ? <div className="notice">No profile sheet is linked yet. Matt (the Lead) links it under <b>Trainees → Profiles</b>.</div>
          : (
            <>
              {!p.found && <div className="notice warn mb">The sheet has no row with {trainee.full_name}'s first and last name yet.</div>}
              <div className="profile-grid">
                {PROFILE_SECTIONS.map(([name, Icon, tone]) => {
                  const items = p.sections[name] || [];
                  return (
                    <section key={name} className={`profile-sec tone-${tone}`}>
                      <h3><Icon size={16} /> {name}</h3>
                      {items.length ? (
                        <dl>{items.map((it, i) => <div key={i}><dt>{it.label}</dt><dd>{it.value}</dd></div>)}</dl>
                      ) : <p className="muted small">Nothing in the sheet yet.</p>}
                    </section>
                  );
                })}
              </div>
              {other.length > 0 && (
                <section className="profile-sec mt">
                  <h3>Other Details</h3>
                  <dl>{other.map((it, i) => <div key={i}><dt>{it.label}</dt><dd>{it.value}</dd></div>)}</dl>
                </section>
              )}
              {!!p.errors?.length && <p className="small muted">Tabs that couldn't be read: {p.errors.join(' · ')}</p>}
            </>
          )}
      </div>
    </Modal>
  );
}
