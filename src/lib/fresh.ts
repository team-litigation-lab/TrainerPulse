import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { DB, Filters } from './metrics';
import { setServerTime } from './util';

/*
 * Keeps an open page current. The data loads when the page opens. After that, while the page is on screen, it asks the
 * server every two minutes, and at once when someone comes back to it, whether anything has changed. That is a very small
 * request; the data loads again only when the answer is yes. After an update of TrainerPulse, a page that nobody is using
 * moves on to the new version by itself.
 */
const EVERY = 120_000; // between two questions
const SOON = 20_000; // the server is reading a late sheet: its result is a few seconds away
const RETRY = 15_000; // after a question without an answer; doubles up to EVERY
const RESTED = 300_000; // nobody has touched the page for this long

export type Answer = { rev: string; now: string; app: string; catching_up: boolean };
type Contact = { at: number; missed: number; catchingUp: boolean };

let contact: Contact = { at: 0, missed: 0, catchingUp: false };
const watchers = new Set<() => void>();
const tell = (c: Contact) => { contact = c; watchers.forEach((w) => w()); };
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
/** The server answered, whatever it said. */
export const answered = (now?: string) => { setServerTime(now); if (contact.missed) tell({ ...contact, missed: 0 }); };
/**
 * Where the page stands: `at` is the time, by the server's clock, that its data is from: when it was loaded, or the last
 * time the server said that nothing has changed since. `catchingUp`: the server was reading a late Discord sheet then.
 * `missed` counts the questions that went unanswered.
 */
export function useContact(db: DB): Contact {
  const c = useSyncExternalStore(watch, () => contact);
  const { now, catching_up } = db as any;
  return c.at > Date.parse(now) ? c : { at: Date.parse(now), missed: c.missed, catchingUp: !!catching_up };
}

/** The new data, with each table and row that did not change left as it was: only what changed is drawn again. */
export function keepSame(old: DB | null, next: DB): DB {
  if (!old) return next;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: any = {};
  for (const [k, now] of Object.entries<any>(next)) {
    const was: any = old[k];
    if (same(was, now)) out[k] = was;
    else if (Array.isArray(was) && Array.isArray(now)) {
      const rows = new Map(was.map((r) => [r.id, r]));
      out[k] = now.map((r) => (same(rows.get(r.id), r) ? rows.get(r.id) : r));
    } else out[k] = now;
  }
  const keys = Object.keys(out);
  return keys.length === Object.keys(old).length && keys.every((k) => out[k] === old[k]) ? old : out;
}

// ---- Moving on to a new version -------------------------------------------------------------------
type Place = { filters?: Filters; y?: number };
const runningApp = () => document.querySelector('script[src*="/assets/index-"]')?.getAttribute('src') || ''; // none in local development
/**
 * Loads the new version; the filters and the scroll position are kept for it. At most three times each: right after an
 * update it can get the older one once more, from a server that does not have the new one yet. False when it stays.
 */
function moveOn(app: string, filters: Filters): boolean {
  try {
    const [to, n] = (sessionStorage.getItem('tp_moved') || '').split(' '), times = to === app ? Number(n) || 1 : 0;
    if (times > 2) return false;
    sessionStorage.setItem('tp_moved', `${app} ${times + 1}`);
    sessionStorage.setItem('tp_place', JSON.stringify({ filters, y: document.querySelector('.content')?.scrollTop } satisfies Place));
  } catch { return false; } // storage is blocked: without a note of it, it could reload again and again
  window.location.reload();
  return true;
}
/** Where the page was before it moved on to this version; null when it was opened in the usual way. */
export function takePlace(): Place | null {
  try {
    const place = JSON.parse(sessionStorage.getItem('tp_place') || 'null');
    sessionStorage.removeItem('tp_place');
    return place;
  } catch { return null; }
}

// ---- Asking ---------------------------------------------------------------------------------------
type Page = { ask: () => Promise<Answer>; load: () => Promise<boolean>; rev: () => string; filters: Filters };
const within = <T,>(ms: number, work: Promise<T>) => Promise.race([work, new Promise<never>((_, no) => { setTimeout(() => no(new Error('No answer')), ms); })]);
const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=date]):not([type=time]), textarea';

export function useFresh(on: boolean, page: Page) {
  const now = useRef(page);
  now.current = page;
  useEffect(() => {
    if (!on) return;
    let used = Date.now(); // the last sign of someone at the page
    let asked = 0, wait = 0; // the first question comes with the first tick
    let behind = 0; // since when newer data is waiting to be loaded
    let running = false;
    const typed = new Set<HTMLInputElement>(); // the fields someone wrote in
    const unsaved = () => [...typed].some((el) => el.isConnected && !!el.value.trim());
    // Never under someone's hands: not while a window is open, and not while they type or have a list or a day's card open.
    const busy = () => !!document.querySelector('.overlay, .drawer')
      || (Date.now() - used < 60_000 && (!!document.querySelector('.popover, .att-card') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')));

    const step = async (back = false) => {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      const rested = Date.now() - used > RESTED;
      try {
        if (Date.now() - asked > (back ? 10_000 : wait)) {
          asked = Date.now();
          const a = await within(20_000, now.current.ask());
          wait = a.catching_up ? SOON : EVERY;
          answered(a.now);
          // Only an unchanged page is from now on. One with newer data to come stays from when it was: judged by the time
          // now, its old times would look like a sync that has stopped.
          if (a.rev === now.current.rev()) { behind = 0; tell({ at: Date.parse(a.now), missed: 0, catchingUp: a.catching_up }); } else behind ||= Date.now();
          // Right after an answer, so that it is sure to find the server.
          const app = runningApp();
          if (app && a.app && a.app !== app && rested && !busy() && !unsaved() && moveOn(a.app, now.current.filters)) return;
        }
        // Rows must not move under a click either: it waits for a pause of 3 seconds, a minute at most.
        if (behind && !busy() && (back || Date.now() - used > 3000 || Date.now() - behind > 60_000)) {
          behind = 0;
          if (!await within(60_000, now.current.load())) wait = RETRY; // asks again shortly, and loads then
        }
      } catch {
        wait = contact.missed ? Math.min(wait * 2, EVERY) : RETRY;
        tell({ ...contact, missed: contact.missed + 1 });
      } finally { running = false; }
    };

    const use = () => { used = Date.now(); };
    const type = (e: Event) => {
      typed.forEach((el) => { if (!el.isConnected) typed.delete(el); });
      if ((e.target as Element).matches?.(FIELD)) typed.add(e.target as HTMLInputElement);
    };
    const back = () => { step(true); };
    const online = () => { asked = 0; back(); };
    const signs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll', 'dragover'];
    signs.forEach((x) => window.addEventListener(x, use, { capture: true, passive: true }));
    window.addEventListener('input', type, true);
    document.addEventListener('visibilitychange', back);
    ['focus', 'pageshow'].forEach((x) => window.addEventListener(x, back));
    window.addEventListener('online', online);
    const id = window.setInterval(step, 5000);
    return () => {
      window.clearInterval(id);
      signs.forEach((x) => window.removeEventListener(x, use, true));
      window.removeEventListener('input', type, true);
      document.removeEventListener('visibilitychange', back);
      ['focus', 'pageshow'].forEach((x) => window.removeEventListener(x, back));
      window.removeEventListener('online', online);
    };
  }, [on]);
}
