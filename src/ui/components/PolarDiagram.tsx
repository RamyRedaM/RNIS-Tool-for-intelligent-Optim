import { cellCode } from '../../model/cellFields';
import React from 'react';
import type { Cell, Tech } from '../../model/types';
import { bandApproxFreqMHz } from '../../model/bands';

interface PolarDiagramProps {
  cells: Cell[];
  selectedCellKey?: string | null;
  onSelectCell?: (cellKey: string) => void;
  size?: number;
}

const TECH_COLORS: Record<Tech, string> = {
  '2G': '#64748b',
  '3G': '#0284c7',
  '4G': '#16a34a',
  '5G': '#7c3aed',
};

/**
 * SVG Polar Sector Diagram for Site 360 — uses identical ring-mode ordering as KML (low outside, high inside).
 */
export const PolarDiagram: React.FC<PolarDiagramProps> = ({ cells, selectedCellKey, onSelectCell, size = 280 }) => {
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size / 2 - 28;
  const bands = [...new Set(cells.map(c => c.band))].sort((a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b));

  const wedgePath = (az: number, bw: number, innerR: number, outerR: number) => {
    const start = ((az - bw / 2 - 90) * Math.PI) / 180;
    const end = ((az + bw / 2 - 90) * Math.PI) / 180;
    const x1 = cx + outerR * Math.cos(start);
    const y1 = cy + outerR * Math.sin(start);
    const x2 = cx + outerR * Math.cos(end);
    const y2 = cy + outerR * Math.sin(end);
    const x3 = cx + innerR * Math.cos(end);
    const y3 = cy + innerR * Math.sin(end);
    const x4 = cx + innerR * Math.cos(start);
    const y4 = cy + innerR * Math.sin(start);
    const large = bw > 180 ? 1 : 0;
    return `M ${x1} ${y1} A ${outerR} ${outerR} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${innerR} ${innerR} 0 ${large} 0 ${x4} ${y4} Z`;
  };

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="select-none" role="img" aria-label="Polar sector diagram">
      {/* Compass rings */}
      {[0.33, 0.66, 1].map((f) => (
        <circle key={f} cx={cx} cy={cy} r={maxR * f} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 3" />
      ))}
      <line x1={cx} y1={cy - maxR - 6} x2={cx} y2={cy + maxR + 6} stroke="currentColor" strokeOpacity="0.12" />
      <line x1={cx - maxR - 6} y1={cy} x2={cx + maxR + 6} y2={cy} stroke="currentColor" strokeOpacity="0.12" />

      <text x={cx} y={14} textAnchor="middle" className="fill-slate-500 text-[10px] font-medium">N (0°)</text>
      <text x={size - 12} y={cy + 3} textAnchor="middle" className="fill-slate-500 text-[10px]">E</text>
      <text x={cx} y={size - 6} textAnchor="middle" className="fill-slate-500 text-[10px]">S</text>
      <text x={12} y={cy + 3} textAnchor="middle" className="fill-slate-500 text-[10px]">W</text>

      {cells.map((c) => {
        const slot = Math.max(0, bands.indexOf(c.band));
        const step = (maxR * 0.85) / Math.max(1, bands.length);
        const outerR = maxR - slot * step;
        const innerR = Math.max(12, outerR - step * 0.86);
        const fill = TECH_COLORS[c.tech] || '#64748b';
        const isSel = selectedCellKey === c.cellKey;

        if (c.isOmni || c.azimuthDeg === null) {
          return (
            <circle
              key={c.cellKey}
              cx={cx}
              cy={cy}
              r={(innerR + outerR) / 2}
              fill="none"
              stroke={c.azimuthDeg === null ? '#d97706' : fill}
              strokeWidth={isSel ? 4 : 2.5}
              strokeDasharray={c.azimuthDeg === null ? '4 4' : undefined}
              className="cursor-pointer"
              onClick={() => onSelectCell?.(c.cellKey)}
            >
              <title>{c.cellName} ({c.azimuthDeg === null ? 'Azimuth missing' : 'OMNI'})</title>
            </circle>
          );
        }

        return (
          <path
            key={c.cellKey}
            d={wedgePath(c.azimuthDeg, c.beamwidthDeg || 65, innerR, outerR)}
            fill={fill}
            fillOpacity={isSel ? 0.92 : 0.6}
            stroke={isSel ? '#0f172a' : '#ffffff'}
            strokeWidth={isSel ? 2 : 1}
            className="cursor-pointer transition-opacity hover:opacity-90"
            onClick={() => onSelectCell?.(c.cellKey)}
          >
            <title>{`${c.cellName} · ${c.tech} ${c.band} · Az ${c.azimuthDeg}° · PCI ${cellCode(c) ?? '-'}`}</title>
          </path>
        );
      })}
      <circle cx={cx} cy={cy} r={4} className="fill-slate-900 dark:fill-slate-100" />
    </svg>
  );
};
