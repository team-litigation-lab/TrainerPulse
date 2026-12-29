/** Shared chart pieces: fixed categorical series order, HTML legend and tooltip that use text tokens. */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

export function Legend({ items }: { items: (readonly [string, string])[] }) {
  return (
    <div className="legend">
      {items.map(([label, color]) => <span key={label}><i style={{ background: color }} />{label}</span>)}
    </div>
  );
}

export function ChartTip({ active, payload, label, unit = '', prefix = '', digits = 0 }: any) {
  if (!active || !payload?.length) return null;
  const fmt = (v: any) => (typeof v === 'number' ? `${prefix}${v.toLocaleString('en-US', { maximumFractionDigits: digits })}${unit}` : '—');
  return (
    <div className="tip">
      <div className="t">{label}</div>
      {payload.map((p: any) => (
        <div className="r" key={p.dataKey}>
          <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: p.color || p.fill, marginRight: 6 }} />{p.name}</span>
          <b>{fmt(p.value)}</b>
        </div>
      ))}
    </div>
  );
}

/** Saves the chart card it sits in as a crisp PNG (3x, white background, light colors in dark mode too) ready to drop into Canva. */
export function DownloadChart({ name }: { name: string }) {
  const save = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const card = e.currentTarget.closest('.chart-card') as HTMLElement | null;
    if (!card) return;
    const { toPng } = await import('html-to-image');
    card.dataset.theme = 'light';
    const url = await toPng(card, {
      pixelRatio: 3,
      backgroundColor: '#ffffff',
      filter: (n) => !(n instanceof HTMLElement && n.classList.contains('no-export')),
    }).finally(() => { delete card.dataset.theme; });
    const a = document.createElement('a');
    a.href = url;
    a.download = `LSH-TrainerPulse-${name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}.png`;
    a.click();
  };
  return (
    <button className="btn btn-sm no-export" onClick={save} title="Download as PNG for slides and Canva">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg> PNG
    </button>
  );
}

/** Downloads every chart on the page, one PNG each. */
export function DownloadAllCharts() {
  const run = async () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.chart-card .no-export')];
    for (const b of buttons) { b.click(); await new Promise((r) => setTimeout(r, 450)); }
  };
  return <button className="btn btn-sm no-print" onClick={run}>Download All Charts</button>;
}
