import React from 'react';
import type { SonRunResult } from '../../../model/types';

interface SonChartsProps {
  chart: NonNullable<SonRunResult['chartData']>;
}

/** Lightweight offline SVG charts for SON before/after comparisons and 24-hour PRB curves. */
export const SonCharts: React.FC<SonChartsProps> = ({ chart }) => {
  const maxVal = Math.max(
    1,
    ...chart.seriesA,
    ...(chart.seriesB ?? []),
  );

  if (chart.kind === 'hourly') {
    const w = 680;
    const h = 190;
    const padL = 38;
    const padR = 16;
    const padT = 18;
    const padB = 28;
    const iw = w - padL - padR;
    const ih = h - padT - padB;
    const xOf = (i: number) => padL + (i / Math.max(1, chart.labels.length - 1)) * iw;
    const yOf = (v: number) => padT + ih - (Math.min(maxVal * 1.1, Math.max(0, v)) / (maxVal * 1.1)) * ih;

    const pathA = chart.seriesA.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    const areaA = `${pathA} L${xOf(chart.seriesA.length - 1).toFixed(1)},${(padT + ih).toFixed(1)} L${padL},${(padT + ih).toFixed(1)} Z`;
    const pathB = chart.seriesB
      ? chart.seriesB.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ')
      : '';

    return (
      <div className="apple-card p-5">
        <div className="flex items-center justify-between gap-4 mb-3">
          <h3 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{chart.title}</h3>
          <div className="flex items-center gap-4 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
            {chart.seriesALabel && (
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0071e3] dark:bg-[#2997ff]" />
                {chart.seriesALabel}
              </span>
            )}
            {chart.seriesBLabel && (
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#ff9f0a] inline-block" />
                {chart.seriesBLabel}
              </span>
            )}
          </div>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible" role="img" aria-label={chart.title}>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padT + ih * (1 - t);
            return (
              <g key={t}>
                <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="currentColor" className="text-black/[0.06] dark:text-white/[0.08]" />
                <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-[#86868b] text-[10px] tabular-nums">
                  {Math.round(maxVal * 1.1 * t)}
                </text>
              </g>
            );
          })}
          <path d={areaA} className="fill-[#0071e3]/12 dark:fill-[#2997ff]/18" />
          <path d={pathA} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-[#0071e3] dark:stroke-[#2997ff]" />
          {pathB && <path d={pathB} fill="none" strokeWidth="1.8" strokeDasharray="5 4" className="stroke-[#ff9f0a]" />}
          {chart.labels.map((lbl, i) => (i % 3 === 0 || i === chart.labels.length - 1) && (
            <text key={lbl} x={xOf(i)} y={h - 6} textAnchor="middle" className="fill-[#86868b] text-[10px] tabular-nums">
              {lbl}
            </text>
          ))}
        </svg>
      </div>
    );
  }

  // Paired or single bars
  const hasB = Boolean(chart.seriesB && chart.seriesB.length === chart.seriesA.length);
  return (
    <div className="apple-card p-5">
      <div className="flex items-center justify-between gap-4 mb-4">
        <h3 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{chart.title}</h3>
        <div className="flex items-center gap-4 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
          {chart.seriesALabel && (
            <span className="flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-sm ${hasB ? 'bg-[#86868b]/70 dark:bg-[#a1a1a6]/60' : 'bg-[#0071e3] dark:bg-[#2997ff]'}`} />
              {chart.seriesALabel}
            </span>
          )}
          {hasB && chart.seriesBLabel && (
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#248a3d] dark:bg-[#30d158]" />
              {chart.seriesBLabel}
            </span>
          )}
        </div>
      </div>
      <div className="space-y-3">
        {chart.labels.map((lbl, i) => {
          const vA = chart.seriesA[i] ?? 0;
          const vB = hasB ? (chart.seriesB![i] ?? 0) : null;
          const pctA = Math.min(100, (vA / maxVal) * 100);
          const pctB = vB !== null ? Math.min(100, (vB / maxVal) * 100) : 0;
          return (
            <div key={lbl} className="space-y-1">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#1d1d1f] dark:text-[#f5f5f7] font-medium truncate pr-3">{lbl}</span>
                <span className="tabular-nums text-[#6e6e73] dark:text-[#a1a1a6] shrink-0">
                  {vA}{chart.unit ?? ''}{vB !== null ? ` → ${vB}${chart.unit ?? ''}` : ''}
                </span>
              </div>
              <div className="space-y-1">
                <div className="h-2 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${hasB ? 'bg-[#86868b]/70 dark:bg-[#a1a1a6]/60' : 'bg-[#0071e3] dark:bg-[#2997ff]'}`}
                    style={{ width: `${Math.max(vA > 0 ? 2 : 0, pctA)}%` }}
                  />
                </div>
                {vB !== null && (
                  <div className="h-2 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#248a3d] dark:bg-[#30d158] transition-all duration-300"
                      style={{ width: `${Math.max(vB > 0 ? 2 : 0, pctB)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
