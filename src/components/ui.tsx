import { useEffect, useRef, type ReactNode } from 'react';
import { Inbox, X } from 'lucide-react';
import { initials } from '../lib/util';

const TONES: Record<string, string> = {
  Present: 'good', 'On Track': 'good', 'Ready for Production': 'purple', Deployed: 'good', Resolved: 'good', Done: 'good', Completed: 'good', success: 'good', Actioned: 'good', Yes: 'good',
  Late: 'warn', 'Needs Coaching': 'warn', partial: 'warn', 'On Hold': 'warn', High: 'warn', Medium: 'warn', 'In Progress': 'info', Reviewed: 'info',
  Absent: 'bad', 'At Risk': 'bad', 'Dropped/Attrited': 'bad', Urgent: 'bad', error: 'bad', Escalated: 'bad', Blocked: 'bad', Critical: 'bad', No: 'bad',
  'In Training': 'info', Transferred: 'info', Refresher: 'purple', Graduated: 'info', Active: 'info', Open: 'info', New: 'purple', inbound: 'info', outbound: 'purple',
  Improved: 'good', 'Slight Improvement': 'good', Mitigating: 'info', Planned: 'info', Pending: 'warn', 'Still Observed': 'warn', 'No Change': 'warn', 'Stayed the Same': 'warn', Watch: 'warn', Declined: 'bad',
};
export const tone = (v: any) => TONES[String(v)] || '';

/** The standard Legal Support Help logo over this tool's name on a gold-lettered plate, as on LSH CaseWorX. Drawn for a navy background. */
export const Brand = () => (
  <div className="brand">
    <img src="/lsh-logo-dark.png" width={646} height={397} alt="Legal Support Help" />
    <span className="brand-name"><b>LSH TrainerPulse</b><sup aria-hidden="true">™</sup></span>
  </div>
);

export function Badge({ children, t, outline, title }: { children: ReactNode; t?: string; outline?: boolean; title?: string }) {
  return <span title={title} className={`badge ${outline ? 'outline' : (t ?? tone(children))}`}>{children}</span>;
}

export function Avatar({ name, color }: { name: string; color?: string }) {
  return <span className="avatar" style={{ ['--me' as any]: color }} title={name}>{initials(name)}</span>;
}

export function Card({ title, icon, actions, children, className = '', flush }: { title?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`card ${flush ? 'flush' : ''} ${className}`}>
      {title && (
        <div className="card-head">
          <h2>{icon}{title}</h2>
          <div className="row no-print">{actions}</div>
        </div>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, hint, toneCls }: { label: string; value: ReactNode; hint?: ReactNode; toneCls?: string }) {
  return (
    <div className="card kpi">
      <div className="label">{label}</div>
      <div className="value" style={toneCls ? { color: `var(--${toneCls})` } : undefined}>{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={26} />
      <div>{children}</div>
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly (T | [T, ReactNode])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs no-print" role="tablist">
      {tabs.map((t) => {
        const [key, label] = Array.isArray(t) ? t : [t, t];
        return <button key={key} role="tab" aria-selected={value === key} className={`tab ${value === key ? 'active' : ''}`} onClick={() => onChange(key)}>{label}</button>;
      })}
    </div>
  );
}

export function Seg<T extends string>({ options, value, onChange }: { options: readonly T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => <button key={o} className={value === o ? 'active' : ''} onClick={() => onChange(o)}>{o}</button>)}
    </div>
  );
}

export function Progress({ value, showLabel = true }: { value: number; showLabel?: boolean }) {
  return (
    <span className="row" style={{ gap: 6, minWidth: 90 }}>
      <span className={`progress ${value >= 100 ? 'good' : ''}`}><div style={{ width: `${Math.min(100, value)}%` }} /></span>
      {showLabel && <span className="small muted nowrap">{value}%</span>}
    </span>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />;
}

export function Modal({ title, onClose, children, footer, wide, className = '' }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string }) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes the uppermost window only, not one under it as well
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && [...document.querySelectorAll('.overlay')].pop() === own.current) { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <div className="overlay" ref={own} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn no-print" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {children}
        {footer && <div className="modal-foot no-print">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ onClose, head, children }: { onClose: () => void; head: ReactNode; children: ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.overlay') && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-head">{head}</div>
        <div className="drawer-body">{children}</div>
      </aside>
    </>
  );
}

export function Stars({ value }: { value: number | null }) {
  if (value === null || value === undefined) return <span className="faint">—</span>;
  return <span className="nowrap" title={`${value} / 5`}><span style={{ color: 'var(--series-4)' }}>{'★'.repeat(Math.round(value))}</span><span className="faint">{'★'.repeat(5 - Math.round(value))}</span></span>;
}
