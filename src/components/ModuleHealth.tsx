import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Play, RefreshCw, XCircle } from 'lucide-react';
import { http, useStore } from '../store';
import { relTime as ago } from '../lib/util';

type Finding = { level: 'fail' | 'warn'; text: string };
type Result = { name: string; checks: number; findings: Finding[]; ran_at: string; ms: number };

/** The crawlers, which run every hour, by the setting their last results are in. `run`: starts them now. */
const CRAWLERS = {
  crawl_results: {
    title: 'Module Health', note: 'Three crawlers check the Trainee Profiles module every hour.', run: '/api/profiles/crawl',
    roles: {
      'Sheet Crawler': 'Reads every tab of the profile sheet: headings, rows, names',
      'Profile Crawler': 'Checks each saved profile: freshness, sections, Learning Curve',
      'App Crawler': 'Checks the app serves the module, and each profile and photo lookup',
    } as Record<string, string>,
  },
  att_crawl_results: {
    title: 'Crawlers', note: 'Six crawlers check Attendance, Refreshers, the Trainer Calendar and the Tracker every hour. The page concerned says so when one finds a problem.', run: '/api/attendance/crawl',
    roles: {
      'Discord Sheet Crawler': 'Reads the Discord sheet: tabs, columns, today\'s log-ins',
      'Records Crawler': 'Checks two weeks of attendance: missing days, odd times, days ahead',
      'App Crawler': 'Checks the app serves every attendance, calendar and tracker screen',
      'Refreshers Crawler': 'Checks who is back: followed from the day they started, never assumed absent',
      'Calendar Crawler': 'Checks each batch\'s training days against today and the Portal',
      'Tracker Crawler': 'Checks the Portal is read, and every trainee\'s scores',
    } as Record<string, string>,
  },
};
type Group = keyof typeof CRAWLERS;

const resultsOf = (settings: Record<string, string>, of: Group): Result[] => {
  try { const all = JSON.parse(settings[of] || '[]'); return Array.isArray(all) ? all : []; } catch { return []; }
};
function useRun(of: Group) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async () => {
      setBusy(true);
      try { await http('POST', CRAWLERS[of].run); await s.refresh(); s.toast('Crawlers finished'); }
      catch (e: any) { s.toast(String(e?.message || e), 'error'); }
      finally { setBusy(false); }
    },
  };
}

/** A line on a page when one of the crawlers that watch it found something broken; nothing while all is well. */
export function CheckBar({ of }: { of: string[] }) {
  const { db } = useStore();
  const { busy, run } = useRun('att_crawl_results');
  const wrong = resultsOf(db.settings, 'att_crawl_results').filter((r) => of.includes(r.name)).flatMap((r) => r.findings.filter((f) => f.level === 'fail'));
  if (!wrong.length) return null;
  return (
    <div className="sync-bar stale">
      <span className="sb-dot" />
      <div className="sb-main"><b>{wrong.length === 1 ? 'A Check Found A Problem' : `Checks Found ${wrong.length} Problems`}</b>{wrong.map((f) => <span key={f.text}>{f.text}</span>)}</div>
      <button className="btn" disabled={busy} onClick={run}><RefreshCw size={14} className={busy ? 'spin' : ''} /> {busy ? 'Checking…' : 'Check Again'}</button>
    </div>
  );
}

/** A group of crawlers: their last run, and anything they found. */
export function ModuleHealth({ of = 'crawl_results' }: { of?: Group }) {
  const { db } = useStore();
  const { busy, run } = useRun(of);
  const { title, note, roles } = CRAWLERS[of], results = resultsOf(db.settings, of);
  const state = (r: Result) => (r.findings.some((f) => f.level === 'fail') ? 'fail' : r.findings.length ? 'warn' : 'pass');
  return (
    <div className="card pad mb">
      <div className="row between">
        <div className="grow">
          <b><Activity size={15} /> {title}</b>
          <div className="small muted">{note}</div>
        </div>
        <button className="btn btn-sm" disabled={busy} onClick={run}><Play size={13} /> {busy ? 'Running…' : 'Run Now'}</button>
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
                <div className="tiny muted">{roles[r.name]}</div>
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
