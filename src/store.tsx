import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DB, Filters, Row } from './lib/metrics';

class ApiError extends Error {
  constructor(message: string, public status: number, public data: Row = {}) { super(message); }
}
export async function http<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const isJson = (res.headers.get('Content-Type') || '').includes('application/json');
  const data: any = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data || {});
  if (data === null) throw new ApiError('The server sent something other than data. The TrainerPulse API may not be running.', res.status);
  return data as T;
}

export type Toast = { id: number; msg: string; kind: 'ok' | 'error' };
export type FormRequest = { kind: string; initial?: Row } | null;

type Store = {
  db: DB;
  create: (table: string, row: Row, opts?: { silent?: boolean; toast?: string }) => Promise<Row | null>;
  update: (table: string, id: number, patch: Row, opts?: { silent?: boolean; toast?: string }) => Promise<Row | null>;
  remove: (table: string, id: number, opts?: { toast?: string; confirm?: string }) => Promise<boolean>;
  refresh: () => Promise<void>;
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
  syncNow: (filter?: { direction?: string; entity?: string }, retryId?: number) => Promise<void>;
  saveSettings: (patch: Row, toastMsg?: string) => Promise<void>;
  testConnection: () => Promise<void>;
};

const Ctx = createContext<Store>(null as any);
export const useStore = () => useContext(Ctx);

const readRoute = () => window.location.hash.replace(/^#/, '') || '/home';

export function StoreProvider({ children, toasts }: { children: ReactNode; toasts: (t: Toast[]) => ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [error, setError] = useState('');
  const [signin, setSignin] = useState('');
  const [toastList, setToasts] = useState<Toast[]>([]);
  const [filters, setF] = useState<Filters>({ cohortId: 'all', range: 'YTD', year: new Date().getFullYear(), from: '', to: '' });
  const [me, setMeState] = useState<number>(Number(localStorage.getItem('tp_me')) || 0);
  const [theme, setTheme] = useState<'light' | 'dark'>((localStorage.getItem('tp_theme') as any) || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [route, setRoute] = useState(readRoute());
  const [form, setForm] = useState<FormRequest>(null);
  const [traineeId, openTrainee] = useState<number | null>(null);
  const [planId, openPlan] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const seq = useRef(1);

  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = seq.current++;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await http<DB & { me?: { name?: string } }>('GET', '/api/bootstrap');
      if (!Array.isArray(data?.trainers) || !data.settings) throw new Error('The server sent an incomplete workspace.');
      // First visit on this device: start "Viewing as" on the trainer whose name matches the Portal sign-in.
      const who = (data.me?.name || '').trim().toLowerCase();
      if (who && !localStorage.getItem('tp_me')) {
        const match = data.trainers.find((t) => t.is_active && (String(t.name).toLowerCase() === who || String(t.name).toLowerCase().split(' ')[0] === who.split(' ')[0]));
        if (match) setMeState(match.id);
      }
      setDb(data);
      setError('');
      setSignin('');
    } catch (e: any) {
      if (e?.status === 401 && e.data?.code === 'signin') setSignin(e.data.signin_url || '');
      setError(e.message);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('tp_theme', theme);
  }, [theme]);

  const patchTable = (table: string, fn: (rows: Row[]) => Row[]) => setDb((d) => (d ? ({ ...d, [table]: fn(d[table] || []) } as DB) : d));

  const store = useMemo<Store | null>(() => {
    if (!db) return null;
    const fail = (e: any) => {
      if (e?.status === 401 && e.data?.code === 'signin') { setSignin(e.data.signin_url || ''); setDb(null); return null; }
      toast(e.message || 'Something went wrong', 'error');
      return null;
    };
    return {
      db,
      create: async (table, row, opts) => {
        try {
          const saved = await http<Row>('POST', `/api/${table}`, row);
          patchTable(table, (rows) => [...rows, saved]);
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
      refresh,
      toast,
      filters,
      setFilters: (patch) => setF((f) => ({ ...f, ...patch })),
      me: db.trainers.some((t) => t.id === me && t.is_active) ? me : db.trainers.find((t) => t.is_active)?.id ?? 0,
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
      syncing,
      syncNow: async (filter, retryId) => {
        setSyncing(true);
        try {
          const r = await http<{ logs: Row[]; data: DB }>('POST', retryId ? `/api/portal/retry/${retryId}` : '/api/portal/sync', filter || {});
          setDb(r.data);
          const errors = r.logs.filter((l) => l.status === 'error');
          if (!r.logs.length) toast('Nothing to sync — the matching sync rule is turned off', 'error');
          else if (errors.length) toast(`Sync finished with ${errors.length} error(s): ${errors[0].message}`, 'error');
          else toast(r.logs.length === 1 ? r.logs[0].message : `Portal sync complete · ${r.logs.reduce((n, l) => n + l.records_processed, 0)} records across ${r.logs.length} jobs`);
        } catch (e) { fail(e); }
        setSyncing(false);
      },
      saveSettings: async (patch, toastMsg) => {
        try {
          const settings = await http('PUT', '/api/settings', patch);
          setDb((d) => (d ? ({ ...d, settings } as DB) : d));
          toast(toastMsg || 'Settings saved');
        } catch (e) { fail(e); }
      },
      testConnection: async () => {
        setSyncing(true);
        try {
          const r = await http<{ ok: boolean; message: string; settings: Row }>('POST', '/api/portal/test');
          setDb((d) => (d ? ({ ...d, settings: r.settings } as DB) : d));
          toast(r.message, r.ok ? 'ok' : 'error');
        } catch (e) { fail(e); }
        setSyncing(false);
      },
    };
  }, [db, filters, me, theme, route, form, traineeId, planId, syncing, toast, refresh]);

  if (!store) {
    const failed = new URLSearchParams(window.location.search).get('signin') === 'failed';
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 24 }}>
        <div className="col" style={{ alignItems: 'center', textAlign: 'center', maxWidth: 420, gap: 12 }}>
          <strong style={{ fontSize: 20 }}>TrainerPulse</strong>
          {signin ? (
            <>
              <span className="muted">
                {failed
                  ? 'That sign-in did not go through. TrainerPulse is for the training team only, and sign-in links expire after 5 minutes.'
                  : 'TrainerPulse is for the training team. Sign in through the LSH Portal to open it.'}
              </span>
              <a className="btn btn-primary" style={{ textDecoration: "none" }} href={signin}>Sign in through the LSH Portal</a>
            </>
          ) : error ? (
            <>
              <span className="muted">Could not load TrainerPulse: {error}</span>
              <button className="btn" onClick={refresh}>Retry</button>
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
