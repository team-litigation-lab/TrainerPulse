/**
 * A plan from the builder: on the screen, on paper and as a Word file, all from the same blocks (planText.ts). The builder
 * shows it while it is being made, the plan's own window (pages/Coaching.tsx) once it is assigned, with a result for each day.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChevronDown, ChevronRight, Copy as CopyIcon, Download, FileText, Printer } from 'lucide-react';
import { useStore } from '../store';
import { docxBlob } from '../lib/docx';
import type { PlanDay, PlanDocument } from '../lib/planBuilder';
import { RESULTS, type DayResult, type DrillDay } from '../lib/planShape';
import { DAY_RULES, dayBlocks, dayMessages, followTable, leapBlocks, metricTable, phaseTable, planBlocks, protocolBlocks, span, type Block, type Copy, type Line } from '../lib/planText';
import { useClickAway } from '../lib/useClickAway';
import { fmtDow, todayStr } from '../lib/util';
import { Badge, Tabs } from './ui';

const Text = ({ x }: { x: Line }) => (typeof x === 'string' ? <>{x}</> : <><b>{x[0]}</b>{x[1] && ` ${x[1]}`}</>);
/** A heading with what stands under it is one part: it stays together where there are columns or pages. */
const parts = (blocks: Block[]) => blocks.reduce<Block[][]>((a, b) => {
  const last = a[a.length - 1];
  if (!last || b.k === 'h' || (b.k === 'table' && last.some((x) => x.k !== 'h'))) a.push([b]); else last.push(b);
  return a;
}, []);
export function PlanBlocks({ blocks }: { blocks: Block[] }) {
  return <div className="pl-doc">{parts(blocks).map((x, k) => <Part key={k} blocks={x} />)}</div>;
}
function Part({ blocks }: { blocks: Block[] }) {
  return (
    <section>
      {blocks.map((b, k) => {
        if (b.k === 'title') return <header key={k}><h1>{b.text}</h1><p>{b.sub}</p></header>;
        if (b.k === 'h') { const H = `h${b.level + 1}` as 'h2' | 'h3' | 'h4'; return <H key={k}>{b.text}{b.tag && <small>{b.tag}</small>}</H>; }
        if (b.k === 'p') return <p key={k} className={typeof b.text !== 'string' && !b.text[1] ? 'pl-lead' : b.tone ? `pl-${b.tone}` : undefined}><Text x={b.text} /></p>;
        if (b.k === 'list') { const L = b.mark === 'num' ? 'ol' : 'ul'; return <L key={k} className={b.mark === 'box' ? 'pl-box' : undefined}>{b.items.map((x, n) => <li key={n}><Text x={x} /></li>)}</L>; }
        if (b.k === 'facts') return <dl key={k}>{b.rows.map(([a, t]) => <div key={a}><dt>{a}</dt><dd>{t}</dd></div>)}</dl>;
        return (
          <div key={k} className="pl-wide"><table>
            <colgroup>{b.cols.map((c, n) => <col key={n} style={{ width: `${c}%` }} />)}</colgroup>
            <thead><tr>{b.head.map((x) => <th key={x}>{x}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((x, m) => <td key={m}>{x}</td>)}</tr>)}</tbody>
          </table></div>
        );
      })}
    </section>
  );
}

const COPIES = { trainee: 'Trainee Copy', trainer: 'Trainer Copy' };
const fileName = (d: PlanDocument, copy: Copy) => `Action Plan - ${d.trainee} - ${COPIES[copy]}`.replace(/[\\/:*?"<>|]+/g, ' ');
/** The printed page has its own window, so it looks the same whatever the screen's colors are; "Save as PDF" is one of the printers there. */
const PAPER = `@page{size:letter;margin:.6in}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:10.5pt/1.42 Calibri,'Segoe UI',system-ui,sans-serif;color:#0b1733}@media screen{body{max-width:8.5in;margin:0 auto;padding:.5in}}
h1{margin:0;font-size:20pt;line-height:1.2;color:#0f2148}header p{margin:4pt 0 10pt;color:#5e6985}
h2,h3,h4{display:flex;justify-content:space-between;align-items:baseline;gap:12pt;margin:14pt 0 5pt;break-after:avoid;color:#0f2148}h2{padding:4pt 7pt;background:#0f2148;color:#fff;font-size:13.5pt}h3{padding:3pt 7pt;background:#e8eefb;font-size:12pt}h4{margin-top:9pt;font-size:11pt;color:#1d3f86}
small{font-weight:400;font-size:9.5pt;white-space:nowrap}p{margin:0 0 5pt;white-space:pre-line}ul,ol{margin:0 0 6pt;padding-left:17pt}li{margin-bottom:2pt}.pl-box{list-style:none;padding-left:2pt}.pl-box li{padding-left:15pt;text-indent:-15pt}.pl-box li::before{content:'☐';display:inline-block;width:15pt;text-indent:0}
.pl-lead{margin-bottom:2pt;break-after:avoid}.pl-quiet{color:#5e6985}.pl-say{padding-left:9pt;border-left:2.5pt solid #e8b54a;font-style:italic}.pl-key{padding:4pt 8pt;border-left:2.5pt solid #e8b54a;background:#fdf4e0;break-inside:avoid}
section:has(>h4){break-inside:avoid}dl{margin:0 0 7pt;border:.75pt solid #c3ccda;break-inside:avoid}dl div{display:grid;grid-template-columns:21% 1fr}dl div+div{border-top:.75pt solid #c3ccda}dt,dd{margin:0;padding:2.5pt 6pt}dt{font-weight:700;background:#f4f7fc;border-right:.75pt solid #c3ccda}
table{width:100%;border-collapse:collapse;margin-bottom:8pt;font-size:9.5pt}th,td{border:.75pt solid #c3ccda;padding:3pt 5pt;text-align:left;vertical-align:top}th{background:#0f2148;color:#fff}tr{break-inside:avoid}`;
function printPlan(d: PlanDocument, copy: Copy): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${PAPER}</style></head><body></body></html>`); w.document.close();
  w.document.title = fileName(d, copy); // the name a saved PDF gets
  flushSync(() => createRoot(w.document.body).render(<PlanBlocks blocks={planBlocks(d, copy)} />));
  w.focus(); w.print();
  return true;
}
function savePlan(d: PlanDocument, copy: Copy) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(docxBlob(planBlocks(d, copy), d.title, `Action Plan for ${d.trainee} · ${COPIES[copy]}`)); a.download = `${fileName(d, copy)}.docx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/** Both copies, as a Word file or on paper. */
export function PlanDownloads({ d }: { d: PlanDocument }) {
  const s = useStore(), [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useClickAway(open, [box], () => setOpen(false));
  const print = (copy: Copy) => { if (!printPlan(d, copy)) s.toast('The browser blocked the print window. Allow pop-ups for this page and try again.', 'error'); };
  return (
    <div className="rel" ref={box} onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Download size={15} /> Download <ChevronDown size={14} /></button>
      {open && (
        <div className="popover pl-menu" role="menu">
          {(['trainee', 'trainer'] as Copy[]).map((copy) => (
            <div key={copy} role="group" aria-label={COPIES[copy]}>
              <b>{COPIES[copy]}</b><small>{copy === 'trainee' ? 'To hand out: no script, no answers' : 'With the LEAP script and the answers'}</small>
              <button type="button" className="item" role="menuitem" onClick={() => { setOpen(false); savePlan(d, copy); }}><FileText size={15} /> Word File</button>
              <button type="button" className="item" role="menuitem" onClick={() => { setOpen(false); print(copy); }}><Printer size={15} /> Print or Save as PDF</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The day's message for the trainee. What does not fit in one is copied part by part. */
function CopyDay({ d, x }: { d: PlanDocument; x: PlanDay }) {
  const s = useStore(), [k, setK] = useState(0), parts = dayMessages(d, x), many = parts.length > 1, at = Math.min(k, parts.length - 1);
  const copy = () => navigator.clipboard.writeText(parts[at]).then(() => {
    s.toast(!many ? 'Copied: paste it in Discord' : at < parts.length - 1 ? `Part ${at + 1} of ${parts.length} copied: paste it, then copy part ${at + 2}` : `Part ${at + 1} of ${parts.length} copied: that was the last one`);
    setK((at + 1) % parts.length);
  }, () => s.toast('This browser does not let the page copy', 'error'));
  return (
    <div className="pl-copy no-print">
      <button type="button" className="btn btn-sm" onClick={copy}><CopyIcon size={14} /> Copy for Discord{many && `: Part ${at + 1} of ${parts.length}`}</button>
      {x.cold && <span className="small muted">It comes without notice: send it when the drill starts.</span>}
    </div>
  );
}

const RESULT = Object.fromEntries(RESULTS.map(([r, name, t]) => [r, [name, t]])) as Record<string, readonly [string, string]>;
/** `mark`: gives the day a result; without it the day is only shown. */
function Day({ d, x, now, result, mark }: { d: PlanDocument; x: PlanDay; now: boolean; result: DayResult; mark?: (r: DayResult) => void }) {
  const [open, setOpen] = useState(now), today = x.date === todayStr();
  return (
    <div className={`pl-day ${open ? 'open' : ''} ${mark && today ? 'today' : ''}`}>
      <div className="pl-row">
        <button type="button" className="pl-open" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronRight size={16} className="fold-chev" />
          <b className="pl-n">Day {x.n}</b>
          <span className="pl-when">{fmtDow(x.date)}</span>
          <span className="pl-what">{x.title}{d.blended && <small>Focus: {x.focus}</small>}</span>
          <span className="pl-min">{x.minutes} min</span>
        </button>
        {mark ? (
          <span className="pl-res" role="group" aria-label={`Result of Day ${x.n}`}>
            {RESULTS.map(([r, name, t]) => <button key={r} type="button" aria-pressed={result === r} className={result === r ? `on ${t}` : ''} title={result === r ? 'Click again to take it back' : undefined} onClick={() => mark(result === r ? '' : r)}>{name}</button>)}
          </span>
        ) : result && <Badge t={RESULT[result][1]}>{RESULT[result][0]}</Badge>}
      </div>
      {open && <div className="pl-body"><PlanBlocks blocks={dayBlocks(d, x, 'trainer')} /><CopyDay d={d} x={x} /></div>}
    </div>
  );
}

type Tab = 'days' | 'leap' | 'follow' | 'rules';
/**
 * The plan in four tabs. `results` and `onResult`: the days' results, once it is assigned. `follow`: the follow-through as
 * steps to tick; without it, as the plan says it.
 */
export function PlanView({ d, results, onResult, follow }: { d: PlanDocument; results?: DrillDay[]; onResult?: (n: number, r: DayResult) => void; follow?: ReactNode }) {
  const today = todayStr(), [tab, setTab] = useState<Tab>('days');
  // The day to begin with: the first one without a result.
  const at = results ? d.days.find((x) => !results[x.n - 1]?.r) : d.days[0];
  const [folds, setFolds] = useState<Record<number, boolean>>({}), [first] = useState(at);
  const isOpen = (k: number) => folds[k] ?? k === (first?.phase ?? d.phases.length - 1);
  return (
    <div className="pl-view">
      <Tabs tabs={[['days', 'Daily Drills'], ['leap', 'LEAP Script'], ['follow', 'Follow-Through'], ['rules', 'Protocols & Metrics']] as const} value={tab} onChange={setTab} />
      {tab === 'days' && d.phases.map((x, k) => {
        const days = d.days.slice(x.from - 1, x.to), done = results ? days.filter((y) => results[y.n - 1]?.r).length : 0;
        return (
          <section key={k} className="pl-phase">
            <button type="button" className="pl-band" aria-expanded={isOpen(k)} onClick={() => setFolds((f) => ({ ...f, [k]: !isOpen(k) }))}>
              <ChevronRight size={18} className="fold-chev" /><b>Phase {k + 1}: {x.name}</b>
              <small>{results ? `${done} of ${days.length} done · ` : ''}{span(x.from, x.to)} · {fmtDow(days[0].date)}{days.length > 1 && ` to ${fmtDow(days[days.length - 1].date)}`}</small>
            </button>
            {isOpen(k) && <>
              <p className="pl-about">{x.about} {x.how}.</p>
              {days.map((y) => <Day key={y.n} d={d} x={y} now={y.n === first?.n} result={results?.[y.n - 1]?.r || ''} mark={onResult && y.date <= today ? (r) => onResult(y.n, r) : undefined} />)}
            </>}
          </section>
        );
      })}
      {tab === 'leap' && <PlanBlocks blocks={leapBlocks(d)} />}
      {tab === 'follow' && (follow || <PlanBlocks blocks={[followTable(d, 'trainer')]} />)}
      {tab === 'rules' && <PlanBlocks blocks={[...protocolBlocks(d), { k: 'h', level: 2, text: 'What Counts as Passed' }, { k: 'list', mark: 'dot', items: DAY_RULES }, { k: 'h', level: 2, text: 'The Phases' }, phaseTable(d), ...(d.metrics.length ? [{ k: 'h', level: 2, text: 'Focus Metrics' } as Block, metricTable(d)] : [])]} />}
    </div>
  );
}

/** What was opened or assigned on this page stays at hand: an assigned plan never changes. */
const opened = new Map<number, PlanDocument>();
export const keepPlan = (id: number, d: PlanDocument) => { opened.set(id, d); };
/** The whole plan, asked for when its window opens. `failed`: why it could not be read. */
export function usePlan(id: number): { d: PlanDocument | undefined; failed: boolean; again: () => void } {
  const s = useStore(), [d, setD] = useState(() => opened.get(id)), [failed, setFailed] = useState(false), [ask, setAsk] = useState(0);
  useEffect(() => {
    if (d) return;
    let on = true; setFailed(false);
    s.send<PlanDocument>('GET', `/api/plans/${id}/document`).then((got) => { if (got) keepPlan(id, got); if (on) { setD(got || undefined); setFailed(!got); } });
    return () => { on = false; };
  }, [id, ask]);
  return { d, failed, again: () => setAsk((n) => n + 1) };
}
