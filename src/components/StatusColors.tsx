import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { createPortal } from 'react-dom';
import { popTop } from '../lib/util';

/** One color per trainee status, and one per kind of absence: the grid and the dropdowns use the same colors. */
export const STATUS_CLASS: Record<string, string> = {
  'In Training': 'c-training', Refresher: 'c-refresher', 'Endorsed to Client': 'c-client', 'Endorsed to VLF': 'c-vlf', EOP: 'c-eop', RL: 'c-rl', NCNS: 'c-ncns',
};
export const DAY_KEY: { code: string; name: string; cls: string }[] = [
  { code: 'P', name: 'Present', cls: 'P' },
  { code: 'L', name: 'Late', cls: 'L' },
  { code: 'NC', name: 'No Call No Show', cls: 'NC' },
  { code: 'SL', name: 'Sick Leave', cls: 'SL' },
  { code: 'AN', name: 'Absent with Notice', cls: 'AN' },
  { code: 'EO', name: 'End of Program (EOP)', cls: 'EO' },
  { code: 'RL', name: 'Resigned / Left (RL)', cls: 'RL' },
  { code: 'E', name: 'Excused', cls: 'E' },
];

/** Log-outs past the expected hours, by where the Lead's approval stands. */
const LOG_OUT_KEY = [['pending', 'Overtime waiting for approval'], ['declined', 'Overtime not approved'], ['approved', 'Overtime approved']];

/** The same lists and colors for the exported sheet's dropdowns (the light-mode colors). */
export const SHEET_DAY_LIST = [
  { value: 'Present', fg: '0A7D33', bg: 'E4F5EA' }, { value: 'Late', fg: '9A6300', bg: 'FDF1D3' },
  { value: 'NCNS', fg: 'C22B2B', bg: 'FDE7E7' }, { value: 'Sick Leave', fg: '7A3FC2', bg: 'EFE5FB' },
  { value: 'Absent with Notif', fg: 'B3246F', bg: 'FBE4F0' }, { value: 'Absent', fg: 'C22B2B', bg: 'FDE7E7' },
  { value: 'EOP', fg: 'B4480B', bg: 'FDE9DA' }, { value: 'RL', fg: '4B5563', bg: 'E8EAEE' },
  { value: 'Excused', fg: '1B64BE', bg: 'E3EFFD' },
];
export const SHEET_STATUS_LIST = [
  { value: 'In Training', fg: '1B64BE', bg: 'E3EFFD' }, { value: 'Refresher', fg: '6A3FD0', bg: 'EFE9FD' }, { value: 'Endorsed to Client', fg: '0A7D33', bg: 'E4F5EA' },
  { value: 'Endorsed to VLF', fg: '0B7A75', bg: 'DDF4F2' }, { value: 'EOP', fg: 'B4480B', bg: 'FDE9DA' },
  { value: 'RL', fg: '4B5563', bg: 'E8EAEE' }, { value: 'NCNS', fg: 'C22B2B', bg: 'FDE7E7' },
];

/** The color legend: the colored codes only. Their full names show while a mouse is on them; a tap opens them, and the next tap anywhere closes them. */
export function DayLegend() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null), pointed = useRef(false);
  const mouse = (on: boolean) => (e: { pointerType: string }) => { if (e.pointerType === 'mouse') { pointed.current = on; setOpen(on); } };
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [open]);
  return (
    <span ref={box} className="legend-wrap" onPointerEnter={mouse(true)} onPointerLeave={mouse(false)}>
      <button type="button" className="legend-chips" onClick={() => { if (!pointed.current) setOpen((o) => !o); }} aria-expanded={open} aria-label="Attendance color key">
        {DAY_KEY.map((k) => <span key={k.code} className={`att ${k.cls}`}>{k.code}</span>)}
      </button>
      {open && (
        <div className="legend-pop" role="tooltip">
          <div className="att-card-head">Color key</div>
          {DAY_KEY.map((k) => <div key={k.code} className="legend-row"><span className={`att ${k.cls}`}>{k.code}</span>{k.name}</div>)}
          {LOG_OUT_KEY.map(([cls, name]) => <div key={cls} className="legend-row"><span className={`att-t ot-out ${cls}`}>5:42p</span>{name}</div>)}
        </div>
      )}
    </span>
  );
}

/** A color-coded status pill; clicking it opens a pop-up of the color-coded choices. */
export function StatusMenu({ value, options, onChange, title }: { value: string; options: readonly string[]; onChange: (v: string) => void; title?: string }) {
  const [at, setAt] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (at && box.current) box.current.style.top = `${popTop(at, box.current.offsetHeight)}px`; });
  useEffect(() => {
    if (!at) return;
    const off = (e: Event) => { if (!box.current?.contains(e.target as Node)) setAt(null); };
    const id = window.setTimeout(() => { document.addEventListener('click', off); window.addEventListener('scroll', off, true); }, 0);
    return () => { window.clearTimeout(id); document.removeEventListener('click', off); window.removeEventListener('scroll', off, true); };
  }, [at]);
  const open = () => { const b = btn.current!.getBoundingClientRect(); setAt({ x: b.left, top: b.top - 4, bottom: b.bottom + 4 }); };
  return (
    <>
      <button ref={btn} type="button" className={`st-pill ${STATUS_CLASS[value] || 'c-other'}`} title={title} aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { e.stopPropagation(); at ? setAt(null) : open(); }}>
        {value} <ChevronDown size={14} />
      </button>
      {at && createPortal(
        <div className="st-menu" role="menu" ref={box} style={{ left: Math.min(at.x, window.innerWidth - 220) }} onClick={(e) => e.stopPropagation()}>
          {options.map((o) => (
            <button key={o} role="menuitemradio" aria-checked={o === value} className={`st-pill ${STATUS_CLASS[o] || 'c-other'}${o === value ? ' on' : ''}`}
              onClick={() => { setAt(null); if (o !== value) onChange(o); }}>{o}</button>
          ))}
        </div>, document.body)}
    </>
  );
}
