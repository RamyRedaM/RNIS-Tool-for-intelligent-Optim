import React from 'react';

interface BarItem {
  label: string;
  value: number;
  color?: string;
  sublabel?: string;
}

export const SimpleBarChart: React.FC<{ items: BarItem[]; height?: number; unit?: string }> = ({ items, height = 180, unit = '' }) => {
  const max = Math.max(...items.map(i => i.value), 1);
  return (
    <div className="space-y-2" style={{ minHeight: height }}>
      {items.map((it, idx) => (
        <div key={idx} className="space-y-0.5">
          <div className="flex justify-between text-xs gap-2">
            <span className="text-slate-700 dark:text-slate-300 truncate">{it.label}</span>
            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
              {it.value.toLocaleString()}{unit}
            </span>
          </div>
          <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded overflow-hidden">
            <div
              className="h-full rounded transition-all"
              style={{ width: `${it.value > 0 ? Math.max(2, (it.value / max) * 100) : 0}%`, backgroundColor: it.color || 'var(--rnis-accent)' }}
            />
          </div>
          {it.sublabel && <div className="text-[10px] text-slate-500">{it.sublabel}</div>}
        </div>
      ))}
    </div>
  );
};

export const TrendLineChart: React.FC<{
  series: { label: string; color: string; points: { x: string; y: number | null }[] }[];
  height?: number;
  unit?: string;
}> = ({ series, height = 180, unit = '' }) => {
  const width = 560;
  const pad = { top: 14, right: 16, bottom: 26, left: 50 };
  const allVals = series.flatMap(s => s.points.map(p => p.y).filter((v): v is number => v !== null));
  const minV = allVals.length ? Math.min(...allVals) : 0;
  const maxV = allVals.length ? Math.max(...allVals) : 100;
  const span = Math.max(0.05, maxV - minV);
  const yMin = minV - span * 0.15;
  const yMax = maxV + span * 0.15;
  const decimals = span < 1 ? 2 : 1;
  const labels = series[0]?.points.map(p => p.x) || [];

  const xPos = (idx: number) => pad.left + (labels.length > 1 ? (idx / (labels.length - 1)) * (width - pad.left - pad.right) : 0);
  const yPos = (val: number) => height - pad.bottom - ((val - yMin) / (yMax - yMin)) * (height - pad.top - pad.bottom);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="KPI trend chart">
      {[0, 0.5, 1].map(f => {
        const val = yMin + f * (yMax - yMin);
        const y = yPos(val);
        return (
          <g key={f}>
            <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="currentColor" strokeOpacity="0.1" />
            <text x={pad.left - 6} y={y + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
              {val.toFixed(decimals)}{unit}
            </text>
          </g>
        );
      })}
      {labels.map((lbl, i) => (
        <text key={i} x={xPos(i)} y={height - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
          {i % Math.max(1, Math.ceil(labels.length / 10)) === 0 ? lbl.slice(5, 10) : ''}
        </text>
      ))}
      {series.map(s => {
        const pts = s.points
          .map((p, i) => (p.y !== null ? `${xPos(i)},${yPos(p.y)}` : null))
          .filter(Boolean)
          .join(' ');
        return (
          <g key={s.label}>
            <polyline fill="none" stroke={s.color} strokeWidth="2" points={pts} />
            {s.points.map((p, i) => p.y !== null ? (
              <circle key={i} cx={xPos(i)} cy={yPos(p.y)} r="3" fill={s.color}>
                <title>{`${s.label} (${p.x}): ${p.y}${unit}`}</title>
              </circle>
            ) : null)}
          </g>
        );
      })}
    </svg>
  );
};
