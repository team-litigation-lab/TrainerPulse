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
