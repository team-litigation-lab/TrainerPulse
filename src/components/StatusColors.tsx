import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { createPortal } from 'react-dom';
import { DAY_MARKS, LEFT } from '../lib/dayMarks';
import { TO_NEXT } from '../lib/moves';
import { useClickAway } from '../lib/useClickAway';
import { popTop } from '../lib/util';

/** One color per trainee status, and one per kind of day: the grid and the dropdowns use the same colors. */
export const STATUS_CLASS: Record<string, string> = {
  'In Training': 'c-training', Refresher: 'c-refresher', 'Endorsed to Client': 'c-client', 'Endorsed to VLF': 'c-vlf', [TO_NEXT]: 'c-move', EOP: 'c-eop', RL: 'c-rl', NCNS: 'c-ncns', 'No Response to Job Offer': 'c-rl',
};
const GROUPS = [...new Set(DAY_MARKS.map((m) => m.group))];

/** Log-outs, by how they compare with the expected hours and where the Lead's approval stands. */
const LOG_OUT_KEY = [['early', '3:10p', 'Left before the end'], ['ot-out pending', '5:42p', 'Overtime waiting for approval'], ['ot-out declined', '5:42p', 'Overtime not approved'], ['ot-out approved', '5:42p', 'Overtime approved']];

/** The same lists and colors for the exported sheet's dropdowns (the light-mode colors): text and fill by the grid's color. */
const SHEET_COLOR: Record<string, [string, string]> = {
  P: ['0A7D33', 'E4F5EA'], L: ['9A6300', 'FDF1D3'], LX: ['FFFFFF', '915D00'], EO: ['566200', 'EFF4D2'], NC: ['C22B2B', 'FDE7E7'], SL: ['7A3FC2', 'EFE5FB'], AN: ['B3246F', 'FBE4F0'], E: ['1B64BE', 'E3EFFD'],
  IS: ['3F46A8', 'E7E8FB'], EC: ['0A7D33', 'E4F5EA'], VL: ['0B7A75', 'DDF4F2'], TB: ['0B658A', 'DCEFF8'], EOP: ['B4480B', 'FDE9DA'], RL: ['4B5563', 'E8EAEE'],
};
const colored = (value: string, cls: string) => ({ value, fg: SHEET_COLOR[cls][0], bg: SHEET_COLOR[cls][1] });
export const SHEET_DAY_LIST = [...DAY_MARKS.map((m) => colored(m.value, m.cls)), colored('Absent', 'NC')];
export const SHEET_STATUS_LIST = [
  colored('In Training', 'E'), { value: 'Refresher', fg: '6A3FD0', bg: 'EFE9FD' }, colored('Endorsed to Client', 'EC'), colored('Endorsed to VLF', 'VL'), colored(TO_NEXT, 'TB'),
  colored('EOP', 'EOP'), colored('RL', 'RL'), colored('NCNS', 'NC'), colored('No Response to Job Offer', 'RL'),
];

const beside = (el: Element) => { const b = el.getBoundingClientRect(); return { x: b.left, top: b.top - 4, bottom: b.bottom + 4 }; };
/** A pop-up beside a button: always whole on the screen, and gone with a click anywhere else or a scroll that moves the button. */
function usePop<P extends HTMLElement>() {
  const [at, setAt] = useState<ReturnType<typeof beside> | null>(null);
  const btn = useRef<HTMLButtonElement>(null), box = useRef<P>(null);
  useLayoutEffect(() => {
    if (!at || !box.current) return;
    box.current.style.top = `${popTop(at, box.current.offsetHeight)}px`;
    box.current.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - box.current.offsetWidth - 8))}px`;
  });
  useEffect(() => {
    if (!at) return;
    const moved = () => { const now = beside(btn.current!); if (Math.abs(now.x - at.x) + Math.abs(now.top - at.top) > 8) setAt(null); };
    window.addEventListener('scroll', moved, true);
    return () => window.removeEventListener('scroll', moved, true);
  }, [at]);
  const open = () => setAt(beside(btn.current!)), close = () => setAt(null);
  useClickAway(!!at, [box, btn], close);
  return { isOpen: !!at, open, close, btn, box };
}

const marksOf = (group: string) => DAY_MARKS.filter((m) => m.group === group);
/** The color legend: the colored codes only. Their full names show while a mouse is on them; a tap opens them, and the next tap anywhere closes them. */
export function DayLegend() {
  const { isOpen, open, close, btn, box } = usePop<HTMLDivElement>();
  const pointed = useRef(false);
  const mouse = (on: boolean) => (e: { pointerType: string }) => { if (e.pointerType === 'mouse') { pointed.current = on; on ? open() : close(); } };
  const logOuts = (
    <div key="out" className="legend-group"><div className="att-card-label">Log-Outs</div>
      {LOG_OUT_KEY.map(([cls, time, name]) => <div key={cls} className="legend-row"><span className={`att-t ${cls}`}>{time}</span>{name}</div>)}
    </div>
  );
  return (
    <span className="legend-wrap" onPointerEnter={mouse(true)} onPointerLeave={mouse(false)}>
      <button ref={btn} type="button" className="legend-chips" onClick={() => { if (!pointed.current) isOpen ? close() : open(); }} aria-expanded={isOpen} aria-label="Attendance color key">
        {GROUPS.map((g) => <span key={g}>{marksOf(g).map((m) => <span key={m.code} className={`att ${m.cls}`}>{m.code}</span>)}</span>)}
      </button>
      {isOpen && createPortal(
        <div className="legend-pop" role="tooltip" ref={box} onClick={close}>
          <div className="att-card-head">Color key</div>
          <div className="legend-groups">
            {GROUPS.map((g) => [g === LEFT && logOuts,
              <div key={g} className="legend-group"><div className="att-card-label">{g}</div>
                {marksOf(g).map((m) => <div key={m.code} className="legend-row"><span className={`att ${m.cls}`}>{m.code}</span>{m.name || m.value}</div>)}
              </div>,
            ])}
          </div>
        </div>, document.body)}
    </span>
  );
}

/** A color-coded status pill; clicking it opens a pop-up of the color-coded choices. */
export function StatusMenu({ value, options, onChange, title }: { value: string; options: readonly string[]; onChange: (v: string) => void; title?: string }) {
  const { isOpen, open, close, btn, box } = usePop<HTMLDivElement>();
  return (
    <>
      <button ref={btn} type="button" className={`st-pill ${STATUS_CLASS[value] || 'c-other'}`} title={title} aria-haspopup="menu" aria-expanded={isOpen}
        onClick={(e) => { e.stopPropagation(); isOpen ? close() : open(); }}>
        {value} <ChevronDown size={14} />
      </button>
      {isOpen && createPortal(
        <div className="st-menu" role="menu" ref={box} onClick={(e) => e.stopPropagation()}>
          {options.map((o) => (
            <button key={o} role="menuitemradio" aria-checked={o === value} className={`st-pill ${STATUS_CLASS[o] || 'c-other'}${o === value ? ' on' : ''}`}
              onClick={() => { close(); if (o !== value) onChange(o); }}>{o}</button>
          ))}
        </div>, document.body)}
    </>
  );
}
