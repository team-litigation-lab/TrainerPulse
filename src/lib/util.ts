const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const EASTERN = 'America/New_York', clocks = new Map<string, Intl.DateTimeFormat>();
let zone = EASTERN;
/** Date and HH:MM now in a time zone; without one, in the one training days go by. */
export function nowIn(tz = zone): { date: string; hm: string } {
  let f = clocks.get(tz);
  if (!f) clocks.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })));
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
/** Training days go by the attendance sheet's time zone (settings.attendance_tz), so that every computer is on the same day: one in Manila is already on the next at noon Eastern. */
export const setZone = (tz?: string) => { if (tz === zone) return; zone = tz || EASTERN; try { nowIn(); } catch { zone = EASTERN; } };
export const todayStr = () => nowIn().date;
export const thisYear = () => Number(todayStr().slice(0, 4));
export const parseDate = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const addDays = (s: string, n: number) => {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
};
export const tomorrowStr = () => addDays(todayStr(), 1);
export const startOfWeek = (s: string) => addDays(s, -((parseDate(s).getDay() + 6) % 7)); // Monday
export const fmtDate = (s?: string | null, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) =>
  s ? parseDate(s).toLocaleDateString('en-US', opts) : '—';
export const fmtFull = (s?: string | null) => fmtDate(s, { month: 'short', day: 'numeric', year: 'numeric' });
export const fmtDow = (s: string) => fmtDate(s, { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtTime = (dt: string) => {
  const [h, m] = dt.slice(11, 16).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
};
export const fmtMonth = (ym: string) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
let ahead = 0;
/** Sets the page to the server's clock. By a computer's own clock, when that is wrong, a sync would look hours old. */
export const setServerTime = (iso?: string) => { const t = Date.parse(iso || ''); if (t) ahead = t - Date.now(); };
export const serverNow = () => Date.now() + ahead;
export function relTime(isoStr?: string | null) {
  if (!isoStr) return 'never';
  const mins = Math.max(0, Math.round((serverNow() - new Date(isoStr).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}
export const fmtStamp = (isoStr: string) => new Date(isoStr).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const money = (n: number, sym = '$') => `${sym}${Math.round(n || 0).toLocaleString('en-US')}`;
export const pct = (n: number | null | undefined, digits = 0) => (n === null || n === undefined || Number.isNaN(n) ? '—' : `${n.toFixed(digits)}%`);
export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + (b || 0), 0);
export const initials = (name = '') => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** `cols` keeps the order of the columns; without it, headings that are numbers, such as years, would come first. */
export function downloadCsv(filename: string, rows: Record<string, unknown>[], cols = Object.keys(rows[0] || {})) {
  if (!rows.length) return false;
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}

/** Where a pop-up this high starts: under what was clicked, or above it when there is no room below; always whole on the screen, so nothing in it is cut off. */
export const popTop = (at: { top: number; bottom: number }, h: number): number => {
  const end = window.innerHeight - 8;
  return at.bottom + h <= end ? at.bottom : at.top - h >= 8 ? at.top - h : Math.max(8, end - h);
};
/** "08:30" or "08:30:00" → 510 minutes; NaN when there is no time. */
export const toMinutes = (t?: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

/** LSH Nexus, the main portal. */
export const NEXUS = 'https://cm-training-activity.pages.dev';
/** Trainee Monitoring there: every trainee's progress and feedback, by batch. No trainee has an address of their own on it. */
export const MONITORING = `${NEXUS}/progress.html`;
