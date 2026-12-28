import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3, CalendarCheck, CalendarRange, CalendarDays, CheckCircle2, ChevronDown, ClipboardCheck, ClipboardList, Flag, Home as HomeIcon, Link2, Menu, MessageSquareText, Moon, Plus, RefreshCw, Search, Settings2, Sun, TriangleAlert, UserPlus, Users, FileText, Lock } from 'lucide-react';
import { StoreProvider, useStore, type Toast } from './store';
import { FormHost } from './components/forms';
import { isLead, OvertimePrompt } from './components/Overtime';
import { pendingOvertime } from './lib/overtime';
import { SignOutButton, signOut } from './pages/Auth';
import { activeTrainers, canOpenWorkspace, missingStamps, workspaceAccess, traineeName, type Row } from './lib/metrics';
import { useContact } from './lib/fresh';
import { fmtDate, relTime, thisYear, todayStr } from './lib/util';
import Home from './pages/Home';
import TraineesHub from './pages/TraineesHub';
import Attendance from './pages/Attendance';
import TraineeDrawer from './pages/TraineeDrawer';
import Coaching, { PlanModal } from './pages/Coaching';
import Operations from './pages/Operations';
import TrainingSchedule from './pages/TrainingSchedule';
import Workspace from './pages/Workspace';
import Analytics from './pages/Analytics';
import Links from './pages/Links';
import Portal from './pages/Portal';
import SurveySummary from './pages/SurveySummary';
import YearEnd from './pages/YearEnd';

const NAV = [
  ['/home', 'Home', HomeIcon],
  ['/trainees', 'Trainees', Users],
  ['/attendance', 'Attendance', CalendarCheck],
  ['/schedule', 'Training Schedule', CalendarRange],
  ['/operations', 'Dept. Tasks', ClipboardList],
] as const;
const NAV2 = [
  ['/survey', 'Survey Summary', ClipboardCheck],
  ['/analytics', 'YTD Analytics & Reports', BarChart3],
  ['/year-end', 'Year-End Report', FileText],
  ['/links', 'Common Links', Link2],
  ['/portal', 'Portal Sync & Settings', Settings2],
] as const;

export default function App() {
  return (
    <StoreProvider
      toasts={(list: Toast[]) => (
        <div className="toasts" role="status" aria-live="polite">
          {list.map((t) => (
            <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
              {t.kind === 'error' ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />} {t.msg}
            </div>
          ))}
        </div>
      )}
    >
      <Shell />
    </StoreProvider>
  );
}

function Shell() {
  const s = useStore();
  const [menu, setMenu] = useState(false);
  const onWorkspace = s.route.startsWith('/workspace/');
  const [wsOpen, setWsOpen] = useState(onWorkspace);
  const page = s.route.split('/')[1] || 'home';
  useEffect(() => setMenu(false), [s.route]);
  const openFlags = s.db.trainee_flags.filter((f) => f.status !== 'Resolved').length;
  const missing = missingStamps(s.db).length;
  const overtime = useMemo(() => (isLead(s.db) ? pendingOvertime(s.db).length : 0), [s.db]); // waiting for the Lead's approval
  const newSurveys = page === 'survey' ? 0 : s.newSurveys; // on the page itself they are in sight

  const item = ([path, label, Icon]: readonly [string, string, any], count?: number, what?: string) => (
    <button key={path} className={`nav-item ${s.route.startsWith(path) || (path === '/schedule' && s.route.startsWith('/roadmap')) ? 'active' : ''}`} onClick={() => s.navigate(path)}>
      <Icon size={16} /> {label} {count ? <span className="count" title={what}>{count}</span> : null}
    </button>
  );

  return (
    <div className="app">
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-plate"><img src="/lsh-mark.png" alt="LSH" /></span>
          <span className="brand-title"><span className="bt-top">Legal Support Help</span><span className="bt-main">TrainerPulse</span></span>
        </div>
        {/* on a phone, whatever is chosen closes the menu: also the page that is open already */}
        <nav className="nav" onClick={(e) => { const b = (e.target as Element).closest('button'); if (b && !b.hasAttribute('aria-expanded')) setMenu(false); }}>
          {NAV.map((n) => item(n, n[0] === '/trainees' ? openFlags : n[0] === '/attendance' ? missing + overtime : 0))}
          {workspaceAccess(s.db) !== 'all' ? (<>
            <button className={`nav-item ${onWorkspace ? 'active' : ''}`} onClick={() => s.navigate(`/workspace/${workspaceAccess(s.db) === 'own' ? s.me : 'mine'}`)}>
              <Lock size={16} /> My Workspace
            </button>
            {workspaceAccess(s.db) === 'none' && <button className="nav-item" onClick={() => s.openForm('trainer')}><UserPlus size={16} /> New Trainer</button>}
          </>) : (<>
          <button className={`nav-item ${onWorkspace && !wsOpen ? 'active' : ''}`} onClick={() => setWsOpen(!wsOpen)} aria-expanded={wsOpen}>
            <Users size={16} /> Personal Workspaces <ChevronDown size={15} style={{ marginLeft: 'auto', transform: wsOpen ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }} />
          </button>
          {wsOpen && <div className="nav-sub">
            {activeTrainers(s.db).map((t) => (
              <button key={t.id} className={`nav-item ${s.route === `/workspace/${t.id}` ? 'active' : ''}`} onClick={() => s.navigate(`/workspace/${t.id}`)}>
                <span className="dot" style={{ background: t.color_code }} /> {t.name}
              </button>
            ))}
            <button className="nav-item" onClick={() => s.openForm('trainer')}><UserPlus size={14} /> New Trainer</button>
          </div>}
          </>)}
          <div className="nav-label">Reporting &amp; Setup</div>
          {NAV2.map((n) => (n[0] === '/survey' ? item(n, newSurveys, `${newSurveys} new survey${newSurveys === 1 ? '' : 's'}`) : item(n)))}
        </nav>
        <div className="sidebar-foot">
          {s.db.signed_in_as ? (
            <div className="grow"><div className="small faint">Signed in as</div><b>{s.db.trainers.find((t) => t.id === s.me)?.name || 'Trainer'}</b></div>
          ) : workspaceAccess(s.db) === 'none' ? (
            // Team-password device: nobody to detect, so no picker. Trainers sign in with their own password instead.
            <div className="grow"><div className="small faint">Signed in as</div><b>Admin</b>
              <button className="link-btn small" onClick={signOut} style={{ display: 'block' }}>Sign in as a trainer</button></div>
          ) : (<>
          <div className="small faint" style={{ width: '100%' }} >Viewing as (local dev):</div>
          <div className="grow">
            <select className="input sm" style={{ width: '100%' }} value={s.me} onChange={(e) => s.setMe(Number(e.target.value))} aria-label="Viewing as trainer">
              {activeTrainers(s.db).map((t) => <option key={t.id} value={t.id}>{t.name} — {t.role}</option>)}
            </select>
          </div>
          </>)}
          <button className="icon-btn" onClick={s.toggleTheme} title="Toggle dark / light mode" aria-label="Toggle dark / light mode">
            {s.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <SignOutButton />
        </div>
      </aside>
      {menu && <div className="drawer-overlay" style={{ zIndex: 44 }} onClick={() => setMenu(false)} />}

      <div className="main">
        <TopBar onMenu={() => setMenu(true)} />
        <main className="content">
          {page === 'home' && <Home />}
          {page === 'trainees' && <TraineesHub tab={s.route === '/trainees/coaching' ? 'coaching' : s.route === '/trainees/flags' ? 'flags' : s.route === '/trainees/profiles' ? 'profiles' : 'tracker'} />}
          {page === 'coaching' && <TraineesHub tab="coaching" />}
          {page === 'flags' && <TraineesHub tab="flags" />}
          {page === 'attendance' && <Attendance />}
          {page === 'operations' && (s.route === '/operations/schedule' ? <TrainingSchedule view="Trainer Calendar" /> : <Operations />)}
          {(page === 'schedule' || page === 'roadmap') && <TrainingSchedule key="ts" view={page === 'roadmap' ? 'Roadmap' : 'Trainer Calendar'} />}
          {page === 'workspace' && <Workspace trainerId={Number(s.route.split('/')[2])} />}
          {page === 'survey' && <SurveySummary />}
          {page === 'analytics' && <Analytics />}
          {page === 'year-end' && <YearEnd />}
          {page === 'links' && <Links />}
          {page === 'portal' && <Portal />}
        </main>
      </div>

      {s.traineeId && <TraineeDrawer id={s.traineeId} />}
      {s.planId && <PlanModal id={s.planId} />}
      <FormHost />
      <OvertimePrompt />
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const s = useStore();
  const { db, filters } = s;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  const lastSync = useMemo(() => db.portal_sync_logs.reduce((m, l) => (l.synced_at > m ? l.synced_at : m), ''), [db.portal_sync_logs]);
  const connected = db.settings.portal_connected === '1';
  const contact = useContact(db);
  const lost = contact.missed > 1; // one unanswered question can be the computer waking up
  const years = useMemo(() => {
    const ys = new Set<number>([thisYear()]);
    db.cohorts.forEach((c) => c.start_date && ys.add(Number(c.start_date.slice(0, 4))));
    return [...ys].sort((a, b) => b - a);
  }, [db.cohorts]);

  return (
    <header className="topbar">
      <button className="icon-btn menu-btn" onClick={onMenu} aria-label="Open navigation"><Menu size={18} /></button>
      <span className="date"><CalendarDays size={14} style={{ verticalAlign: -2, marginRight: 6 }} />{fmtDate(todayStr(), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
      <select className="input sm" value={filters.cohortId} onChange={(e) => s.setFilters({ cohortId: e.target.value === 'all' ? 'all' : Number(e.target.value) })} aria-label="Batch filter">
        <option value="all">All Batches</option>
        {db.cohorts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <span className="row" style={{ gap: 4 }}>
        <select className="input sm" value={filters.range} onChange={(e) => s.setFilters({ range: e.target.value as any })} aria-label="Date range">
          {['YTD', 'Q1', 'Q2', 'Q3', 'Q4', 'Custom'].map((r) => <option key={r}>{r}</option>)}
        </select>
        {filters.range === 'Custom' ? (
          <>
            <input type="date" className="input sm" value={filters.from} onChange={(e) => s.setFilters({ from: e.target.value })} aria-label="From" />
            <input type="date" className="input sm" value={filters.to} onChange={(e) => s.setFilters({ to: e.target.value })} aria-label="To" />
          </>
        ) : (
          <select className="input sm" value={filters.year} onChange={(e) => s.setFilters({ year: Number(e.target.value) })} aria-label="Year">
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        )}
      </span>
      <GlobalSearch />
      <span style={{ marginLeft: 'auto' }} />
      <span className="sync-pill" title={`Portal API mode: ${db.settings.portal_api_mode}`}>
        <span className={`dot ${connected && !lost ? 'ok' : 'off'}`} />
        <a onClick={() => s.navigate('/portal')} style={{ color: 'inherit', cursor: 'pointer' }}>
          {lost ? `No Connection · Data from ${relTime(new Date(contact.at).toISOString())}` : `${connected ? 'Portal Connected' : 'Portal Disconnected'} · Last synced ${relTime(lastSync)}`}
        </a>
        <button className="btn btn-sm" onClick={() => s.syncNow()} disabled={s.syncing}>
          <RefreshCw size={12} className={s.syncing ? 'spin' : ''} /> {s.syncing ? 'Syncing…' : 'Sync Portal'}
        </button>
      </span>
      <QuickAction />
    </header>
  );
}

function useOutside(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [onClose]);
  return ref;
}

function QuickAction() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const ref = useOutside(() => setOpen(false));
  const actions: [string, string][] = [
    ['pulse', 'New Huddle Update'], ['log', 'New Coaching Log'], ['plan', 'New Action Plan'], ['task', 'New Task'], ['feedback', 'Log Feedback'], ['flag', 'New Red Flag'],
  ];
  return (
    <div className="rel" ref={ref}>
      <button className="btn btn-primary" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Plus size={15} /> Create <ChevronDown size={14} />
      </button>
      {open && (
        <div className={`popover ${(ref.current?.getBoundingClientRect().right ?? 999) < 240 ? 'left' : ''}`} role="menu">{/* on a phone the button is at the left, with room only to its right */}
          {actions.map(([kind, label]) => (
            <button key={kind} className="item" role="menuitem" onClick={() => { setOpen(false); s.openForm(kind); }}>
              <Plus size={14} /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function GlobalSearch() {
  const s = useStore();
  const { db } = s;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useOutside(() => setOpen(false));
  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 2) return [];
    const hit = (...xs: any[]) => xs.some((x) => String(x ?? '').toLowerCase().includes(term));
    const out: { type: string; label: string; sub?: string; go: () => void }[] = [];
    db.trainees.filter((t) => hit(t.full_name, t.external_portal_id, t.email)).forEach((t) => out.push({ type: 'Trainee', label: t.full_name, sub: t.external_portal_id, go: () => s.openTrainee(t.id) }));
    db.tasks.filter((t) => hit(t.title, t.description)).forEach((t) => out.push({ type: 'Task', label: t.title, sub: t.status, go: () => s.openForm('task', t) }));
    db.trainee_action_plans.filter((p) => hit(p.title, p.target_metric)).forEach((p) => out.push({ type: 'Action Plan', label: p.title, sub: traineeName(db, p.trainee_id), go: () => s.openPlan(p.id) }));
    db.coaching_logs.filter((l) => hit(l.observation, l.action_plan, l.focus_metric)).forEach((l) => out.push({ type: 'Coaching Log', label: `${traineeName(db, l.trainee_id)} · ${l.focus_metric}`, sub: fmtDate(l.date), go: () => s.openForm('log', l) }));
    db.trainee_flags.filter((f) => hit(f.title, f.description, f.category)).forEach((f) => out.push({ type: 'Red Flag', label: f.title, sub: traineeName(db, f.trainee_id), go: () => s.openForm('flag', f) }));
    db.resources.filter((r) => hit(r.title, r.description)).forEach((r) => out.push({ type: 'Resource', label: r.title, sub: r.category, go: () => s.navigate('/links') }));
    db.trainers.filter((t: Row) => t.is_active && hit(t.name) && canOpenWorkspace(db, t.id)).forEach((t) => out.push({ type: 'Workspace', label: t.name, sub: t.role, go: () => s.navigate(`/workspace/${t.id}`) }));
    return out.slice(0, 12);
  }, [q, db]);

  return (
    <div className="search" ref={ref}>
      <Search size={14} className="lead" />
      <input className="input sm" style={{ width: '100%' }} placeholder="Search trainees, tasks, plans, logs…" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} aria-label="Global search" />
      {open && q.trim().length >= 2 && (
        <div className="popover left">
          {results.length === 0 && <div className="empty" style={{ padding: 14 }}>No matches for “{q}”</div>}
          {results.map((r, i) => (
            <button key={i} className="item" onClick={() => { r.go(); setOpen(false); setQ(''); }}>
              <span className="badge outline">{r.type}</span>
              <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
              <span className="small faint">{r.sub}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
