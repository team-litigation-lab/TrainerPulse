import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { answered, keepSame, takePlace, useFresh, type Answer } from './lib/fresh';
import type { DB, Filters, Row } from './lib/metrics';
import { setRules } from './lib/program';
import { setZone, thisYear, todayStr } from './lib/util';
import { TeamPassword } from './pages/Auth';

class ApiError extends Error {
  constructor(message: string, public status: number, public data: Row = {}) { super(message); }
}
let changes = 0; // counts each change sent from this page twice: when it starts and when it ends
export async function http<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const change = method === 'GET' ? 0 : 1;
  changes += change;
  try {
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const isJson = (res.headers.get('Content-Type') || '').includes('application/json');
    const data: any = isJson ? await res.json().catch(() => null) : null;
    if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data || {});
    if (data === null) throw new ApiError('The server sent something other than data. The TrainerPulse API may not be running.', res.status);
    return data as T;
  } finally { changes += change; }
}

export type Toast = { id: number; msg: string; kind: 'ok' | 'error' };
export type FormRequest = { kind: string; initial?: Row } | null;

type Store = {
  db: DB;
  create: (table: string, row: Row, opts?: { silent?: boolean; toast?: string }) => Promise<Row | null>;
  update: (table: string, id: number, patch: Row, opts?: { silent?: boolean; toast?: string }) => Promise<Row | null>;
  remove: (table: string, id: number, opts?: { toast?: string; confirm?: string }) => Promise<boolean>;
  /** For a route of its own. Null when it failed, and why is said on the page. */
  send: <T = any>(method: string, url: string, body?: unknown) => Promise<T | null>;
  /** Puts rows that such a route gave back into the page's data. */
  put: (rows: Record<string, Row[]>) => void;
  /** Loads everything again. False when that failed, or when a later load took over. */
  refresh: () => Promise<boolean>;
  toast: (msg: string, kind?: 'ok' | 'error') => void;
  filters: Filters;
  setFilters: (patch: Partial<Filters>) => void;
  me: number;
  setMe: (id: number) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  route: string;
  navigate: (path: string) => void;
  form: FormRequest;
  openForm: (kind: string, initial?: Row) => void;
  closeForm: () => void;
  traineeId: number | null;
  openTrainee: (id: number | null) => void;
  planId: number | null;
  openPlan: (id: number | null) => void;
  syncing: boolean;
  /** Reads who is in training, and their scores, from the Portal. */
  syncNow: () => Promise<void>;
  /** Reads the log-ins and log-outs from the Discord sheet. */
  readSheet: () => Promise<void>;
  saveSettings: (patch: Row, toastMsg?: string) => Promise<void>;
  /** How many surveys have come in since whoever is signed in last had Survey Summary open. */
  newSurveys: number;
  /** Survey Summary has shown every survey up to `last`, `fresh` of them for the first time. */
  sawSurveys: (last: number, fresh: number) => void;
};

const Ctx = createContext<Store>(null as any);
export const useStore = () => useContext(Ctx);

/** Addresses from before these pages moved: a saved link still opens the right one. */
const MOVED: Record<string, string> = { '/coaching': '/trainees/coaching', '/flags': '/trainees/flags', '/operations/schedule': '/schedule' };
/** The page after "#" in the address, without anything a link may have added behind it (?…). */
const readRoute = () => { const r = window.location.hash.replace(/^#/, '').split('?')[0] || '/home'; return MOVED[r] || r; };

export function StoreProvider({ children, toasts }: { children: ReactNode; toasts: (t: Toast[]) => ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  setZone(db?.settings.attendance_tz); // before any page asks which day it is
  const [error, setError] = useState('');
  // 'signin' when this device has not entered the team password
  const [gate, setGate] = useState('');
  const [toastList, setToasts] = useState<Toast[]>([]);
  const [place, setPlace] = useState(takePlace); // set when the page has just moved on to a new version by itself
  const [filters, setF] = useState<Filters>(place?.filters || { cohortId: 'all', range: 'YTD', year: thisYear(), from: '', to: '' });
  // A page left open overnight shows the new day, on every page.
  const [day, setDay] = useState('');
  useEffect(() => {
    const look = () => setDay(todayStr()), id = window.setInterval(look, 30000);
    window.addEventListener('focus', look);
    return () => { window.clearInterval(id); window.removeEventListener('focus', look); };
  }, []);
  // Left open over New Year, it moves on to the new year with the calendar, unless another one was chosen.
  const year = db ? thisYear() : 0, before = useRef(0);
  useEffect(() => {
    const last = before.current;
    if (year) before.current = year;
    if (last && year > last) setF((f) => (f.year === last ? { ...f, year } : f));
  }, [year]);
  const [me, setMeState] = useState<number>(Number(localStorage.getItem('tp_me')) || 0);
  const [theme, setTheme] = useState<'light' | 'dark'>((localStorage.getItem('tp_theme_v2') as any) || 'light'); // white by default
  const [route, setRoute] = useState(readRoute());
  const [form, setForm] = useState<FormRequest>(null);
  const [traineeId, openTrainee] = useState<number | null>(null);
  const [planId, openPlan] = useState<number | null>(null);
  const [newSurveys, setNewSurveys] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const seq = useRef(1);

  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = seq.current++;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);

  /** True when this device is no longer signed in: the sign-in page takes over. */
  const signedOut = useCallback((e: any) => {
    if (e?.status !== 401 || e.data?.code !== 'signin') return false;
    setGate('signin');
    setDb(null);
    return true;
  }, []);
  const rev = useRef(''); // which state of the data is on the page
  const take = useCallback((data: DB) => {
    const { rev: state, new_surveys, ...rest } = data as any;
    answered(rest.now);
    rev.current = state;
    setNewSurveys(new_surveys || 0);
    setDb((old) => keepSame(old, rest));
  }, []);
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      let data: DB, before: number, tries = 0;
      // A change made while the data was on its way may be missing from it: then it loads once more.
      do { before = changes; data = await http<DB>('GET', '/api/bootstrap'); } while (before !== changes && ++tries < 3);
      if (!Array.isArray(data?.trainers) || !data.settings) throw new Error('The server sent an incomplete workspace.');
      if (mine !== latest.current) return false;
      take(data);
      setError('');
      setGate('');
      return true;
    } catch (e: any) {
      signedOut(e);
      setError(e.message);
      return false;
    }
  }, [take, signedOut]);

  useEffect(() => { refresh(); }, [refresh]);
  useFresh(!!db, {
    ask: () => http<Answer>('GET', '/api/fresh').catch((e) => { signedOut(e); throw e; }),
    load: refresh,
    rev: () => rev.current,
    filters,
  });
  useEffect(() => {
    if (!db || !place) return;
    document.querySelector('.content')?.scrollTo(0, place.y || 0);
    toast('TrainerPulse was updated');
    setPlace(null);
  }, [!db]);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('tp_theme_v2', theme);
  }, [theme]);

  if (db) setRules(db); // before any page works with training days
  const patchTable = (table: string, fn: (rows: Row[]) => Row[]) => setDb((d) => (d ? ({ ...d, [table]: fn(d[table] || []) } as DB) : d));

  const store = useMemo<Store | null>(() => {
    if (!db) return null;
    const fail = (e: any) => {
      if (signedOut(e)) return null;
      toast(e.message || 'Something went wrong', 'error');
      return null;
    };
    return {
      db,
      create: async (table, row, opts) => {
        try {
          const saved = await http<Row>('POST', `/api/${table}`, row);
          patchTable(table, (rows) => [...rows.filter((r) => r.id !== saved.id), saved]); // a day the sheet has filled in since may be there already
          if (!opts?.silent) toast(opts?.toast || 'Saved');
          return saved;
        } catch (e) { return fail(e); }
      },
      update: async (table, id, patch, opts) => {
        try {
          const saved = await http<Row>('PATCH', `/api/${table}/${id}`, patch);
          patchTable(table, (rows) => rows.map((r) => (r.id === id ? saved : r)));
          if (!opts?.silent) toast(opts?.toast || 'Saved');
          return saved;
        } catch (e) { return fail(e); }
      },
      remove: async (table, id, opts) => {
        if (!window.confirm(opts?.confirm || 'Delete this item? This cannot be undone.')) return false;
        try {
          await http('DELETE', `/api/${table}/${id}`);
          await refresh(); // cascades may touch other tables
          toast(opts?.toast || 'Deleted');
          return true;
        } catch (e) { fail(e); return false; }
      },
      send: async (method, url, body) => { try { return await http(method, url, body); } catch (e) { return fail(e); } },
      put: (rows) => { for (const [table, list] of Object.entries(rows)) patchTable(table, (old) => [...old.map((r) => list.find((x) => x.id === r.id) || r), ...list.filter((x) => !old.some((r) => r.id === x.id))]); },
      refresh,
      toast,
      filters,
      setFilters: (patch) => setF((f) => ({ ...f, ...patch })),
      me: db.signed_in_as ? Number(db.signed_in_as) : (db as any).workspace_access === 'none' ? 0 : db.trainers.some((t) => t.id === me && t.is_active) ? me : db.trainers.find((t) => t.is_active)?.id ?? 0,
      setMe: (id) => { localStorage.setItem('tp_me', String(id)); setMeState(id); },
      theme,
      toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
      route,
      navigate: (path) => { window.location.hash = path; },
      form,
      openForm: (kind, initial) => setForm({ kind, initial }),
      closeForm: () => setForm(null),
      traineeId,
      openTrainee,
      planId,
      openPlan,
      newSurveys,
      sawSurveys: (last, fresh) => {
        setNewSurveys(0);
        if (fresh) http('POST', '/api/survey/seen', { last }).catch(() => {}); // not saved: they are counted again the next time the data loads
      },
      syncing,
      syncNow: async () => {
        setSyncing(true);
        try {
          const r = await http<{ log: Row; data: DB }>('POST', '/api/portal/sync');
          take(r.data);
          if (r.log.status === 'error') toast(`The sync stopped: ${r.log.message}`, 'error'); else toast(r.log.message);
        } catch (e) { fail(e); }
        setSyncing(false);
      },
      readSheet: async () => {
        setSyncing(true);
        try { take((await http<{ data: DB }>('POST', '/api/discord/pull')).data); toast('Check-ins read from the Discord sheet'); }
        catch (e) { fail(e); await refresh(); }
        setSyncing(false);
      },
      saveSettings: async (patch, toastMsg) => {
        try {
          const settings = await http('PUT', '/api/settings', patch);
          setDb((d) => (d ? ({ ...d, settings } as DB) : d));
          if (toastMsg !== '') toast(toastMsg || 'Settings saved');
        } catch (e) { fail(e); }
      },
    };
  }, [db, day, filters, me, theme, route, form, traineeId, planId, newSurveys, syncing, toast, refresh, take, signedOut]);

  if (!store) {
    if (gate === 'signin') return <TeamPassword onDone={refresh} />;
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 24 }}>
        <div className="col" style={{ alignItems: 'center', textAlign: 'center', maxWidth: 420, gap: 12 }}>
          <strong style={{ fontSize: 20 }}>TrainerPulse</strong>
          {error ? (
            <>
              <span className="muted">Could not load TrainerPulse: {error}</span>
              <button className="btn" onClick={refresh}>Retry Sync</button>
            </>
          ) : (
            <span className="muted">Loading workspace…</span>
          )}
        </div>
      </div>
    );
  }
  return (
    <Ctx.Provider value={store}>
      {children}
      {toasts(toastList)}
    </Ctx.Provider>
  );
}
