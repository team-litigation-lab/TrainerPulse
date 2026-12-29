import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Play, RefreshCw, XCircle } from 'lucide-react';
import { http, useStore } from '../store';
import { relTime as ago } from '../lib/util';

type Finding = { level: 'fail' | 'warn'; text: string };
type Result = { name: string; checks: number; findings: Finding[]; ran_at: string; ms: number };

/** The crawlers, which run every hour, by the setting their last results are in: what starts them now, and what each one does. */
const CRAWLERS = {
  crawl_results: {
    run: '/api/profiles/crawl',
    roles: {
      'Sheet Crawler': 'Reads every tab of the profile sheet: headings, rows, names',
      'Profile Crawler': 'Checks each saved profile: freshness, sections, Learning Curve',
      'App Crawler': 'Checks the app serves the module, and each profile and photo lookup',
    } as Record<string, string>,
  },
  att_crawl_results: {
    run: '/api/attendance/crawl',
    roles: {
      'Discord Sheet Crawler': 'Reads the Discord sheet: tabs, columns, today\'s log-ins',
      'Records Crawler': 'Checks two weeks of attendance: missing days, odd times, days ahead',
      'App Crawler': 'Checks the app serves every attendance, calendar and tracker screen',
      'Refreshers Crawler': 'Checks who is back: followed from the day they started, never assumed absent',
      'Calendar Crawler': 'Checks each batch\'s training days against today and the Portal',
      'Tracker Crawler': 'Checks the Portal is read, and every trainee\'s scores',
    } as Record<string, string>,
  },
  mod_crawl_results: {
    run: '/api/modules/crawl',
    roles: {
      'Tasks Crawler': 'Checks tasks, workspaces and calendars: nothing is lost or left with nobody',
      'Coaching Crawler': 'Checks the coaching logs, action plans and red flags that are still open',
      'Survey Crawler': 'Checks the trainees\' survey opens, and that every answer counts',
      'Reports Crawler': 'Works out every report and the yearly figures, and checks they add up',
      'Links Crawler': 'Opens LSH Nexus and the links in Common Links',
    } as Record<string, string>,
  },
};
type Group = keyof typeof CRAWLERS;

const resultsOf = (settings: Record<string, string>, of: Group): Result[] => {
  try { const all = JSON.parse(settings[of] || '[]'); return Array.isArray(all) ? all : []; } catch { return []; }
};
function useRun(of: Group[]) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async () => {
      setBusy(true);
      try { for (const g of of) await http('POST', CRAWLERS[g].run); await s.refresh(); s.toast('Crawlers finished'); }
      catch (e: any) { s.toast(String(e?.message || e), 'error'); }
      finally { setBusy(false); }
    },
  };
}

/** A line on a page when one of the crawlers that watch it (all of one group) found something broken; nothing while all is well. */
export function CheckBar({ of }: { of: string[] }) {
  const { db } = useStore();
  const group: Group = of[0] in CRAWLERS.mod_crawl_results.roles ? 'mod_crawl_results' : 'att_crawl_results';
  const { busy, run } = useRun([group]);
  const wrong = resultsOf(db.settings, group).filter((r) => of.includes(r.name)).flatMap((r) => r.findings.filter((f) => f.level === 'fail'));
  if (!wrong.length) return null;
  return (
    <div className="sync-bar stale no-print">
      <span className="sb-dot" />
      <div className="sb-main"><b>{wrong.length === 1 ? 'A Check Found A Problem' : `Checks Found ${wrong.length} Problems`}</b>{wrong.map((f) => <span key={f.text}>{f.text}</span>)}</div>
      <button className="btn" disabled={busy} onClick={run}><RefreshCw size={14} className={busy ? 'spin' : ''} /> {busy ? 'Checking…' : 'Check Again'}</button>
    </div>
  );
}

/** Crawlers of one or more groups: their last run, and anything they found. */
export function ModuleHealth({ of, title, note }: { of: Group[]; title: string; note: string }) {
  const { db } = useStore();
  const { busy, run } = useRun(of);
  const results = of.flatMap((g) => resultsOf(db.settings, g).map((r) => ({ ...r, id: `${g}|${r.name}`, role: CRAWLERS[g].roles[r.name] })));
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
              <div key={r.id} className={`crawl ${st}`}>
                <div className="row between">
                  <b>{r.name}</b>
                  <span className={`crawl-pill ${st}`}>{st === 'pass' ? <CheckCircle2 size={13} /> : st === 'warn' ? <AlertTriangle size={13} /> : <XCircle size={13} />} {st === 'pass' ? 'Pass' : st === 'warn' ? 'Warning' : 'Fail'}</span>
                </div>
                <div className="tiny muted">{r.role}</div>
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
