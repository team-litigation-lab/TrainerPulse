import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Play, XCircle } from 'lucide-react';
import { http, useStore } from '../store';
import { relTime as ago } from '../lib/util';

type Finding = { level: 'fail' | 'warn'; text: string };
type Result = { name: string; checks: number; findings: Finding[]; ran_at: string; ms: number };
export const PROFILE_CRAWLERS = {
  module: 'Trainee Profiles', endpoint: '/api/profiles/crawl', key: 'crawl_results',
  roles: {
    'Sheet Crawler': 'Reads every tab of the profile sheet: headings, rows, names',
    'Profile Crawler': 'Checks each saved profile: freshness, sections, Learning Curve',
    'App Crawler': 'Checks the app serves the module, and each profile and photo lookup',
  } as Record<string, string>,
};
export const ATTENDANCE_CRAWLERS = {
  module: 'Attendance', endpoint: '/api/attendance/crawl', key: 'att_crawl_results',
  roles: {
    'Discord Sheet Crawler': 'The Discord sheet opens, its log tab and columns are there, it was read this hour, and log-ins and log-outs arrive',
    'Records Crawler': 'Last 14 days: every training day has a record and a log-out, no NCNS on days off, times and Late look right',
    'App Crawler': 'The app serves the Attendance Sheet, Export, Report, Check the Sheet, Expected Hours, overtime approval and the color key',
  } as Record<string, string>,
};

/** The Trainee Profiles module's three crawlers: their last run, and anything they found. They run every hour. */
export function ModuleHealth({ cfg = PROFILE_CRAWLERS }: { cfg?: typeof PROFILE_CRAWLERS }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  let results: Result[] = [];
  try { results = JSON.parse(s.db.settings[cfg.key] || '[]'); } catch { /* none yet */ }
  const runNow = async () => {
    setBusy(true);
    try { await http('POST', cfg.endpoint); await s.refresh(); s.toast('Crawlers finished'); }
    catch (e: any) { s.toast(String(e?.message || e), 'error'); }
    finally { setBusy(false); }
  };
  const state = (r: Result) => (r.findings.some((f) => f.level === 'fail') ? 'fail' : r.findings.length ? 'warn' : 'pass');
  return (
    <div className="card pad mb">
      <div className="row between wrap">
        <div>
          <b><Activity size={15} /> Module Health</b>
          <div className="small muted">Three crawlers check the {cfg.module} module every hour.</div>
        </div>
        <button className="btn btn-sm" disabled={busy} onClick={runNow}><Play size={13} /> {busy ? 'Running…' : 'Run Now'}</button>
      </div>
      {!results.length ? <p className="small muted mt">The crawlers haven't run yet. Click Run Now, or wait for the next hourly run.</p> : (
        <div className="crawl-grid mt">
          {results.map((r) => {
            const st = state(r);
            return (
              <div key={r.name} className={`crawl ${st}`}>
                <div className="row between">
                  <b>{r.name}</b>
                  <span className={`crawl-pill ${st}`}>{st === 'pass' ? <CheckCircle2 size={13} /> : st === 'warn' ? <AlertTriangle size={13} /> : <XCircle size={13} />} {st === 'pass' ? 'Pass' : st === 'warn' ? 'Warning' : 'Fail'}</span>
                </div>
                <div className="tiny muted">{cfg.roles[r.name]}</div>
                <div className="tiny muted">{r.checks} checks · {ago(r.ran_at)} · {(r.ms / 1000).toFixed(1)}s</div>
                {r.findings.length > 0 && <ul className="crawl-list">{r.findings.map((f, i) => <li key={i} className={f.level}>{f.text}</li>)}</ul>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
