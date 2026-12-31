import React from 'react';
import { PolarDiagram } from '../components/PolarDiagram';
import type { ProjectState } from '../../model/types';
import type { SelectionState } from '../types';

interface Site360ViewProps {
  project: ProjectState;
  selection: SelectionState;
  onSelectSite: (siteKey: string) => void;
  onSelectCell: (cellKey: string) => void;
}

export const Site360View: React.FC<Site360ViewProps> = ({ project, selection, onSelectSite, onSelectCell }) => {
  const site = project.sites.find(s => s.siteKey === selection.siteKey)
    || (selection.cellKey ? project.sites.find(s => s.siteKey === project.cells.find(c => c.cellKey === selection.cellKey)?.siteKey) : null)
    || project.sites[0];

  if (!site) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        No sites available. Load a demo network or import a CSDB file.
      </div>
    );
  }

  const siteCells = project.cells.filter(c => c.siteKey === site.siteKey);
  const siteCellKeys = new Set(siteCells.map(c => c.cellKey));
  const siteVios = project.violations.filter(v => v.cells.some(ck => siteCellKeys.has(ck)));

  return (
    <div className="p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Site 360: {site.siteCode}</h1>
          <div className="text-xs text-slate-500 tabular-nums">
            {site.siteName} · {site.lat?.toFixed(5)}, {site.lon?.toFixed(5)} · {site.region} / {site.cluster}
          </div>
        </div>
        <select
          aria-label="Select site"
          value={site.siteKey}
          onChange={e => onSelectSite(e.target.value)}
          className="h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
        >
          {project.sites.map(s => <option key={s.siteKey} value={s.siteKey}>{s.siteCode} — {s.region}</option>)}
        </select>
      </div>

      {site.coordIssue && (
        <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
          Coordinate check: {site.coordIssue}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded flex flex-col items-center">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 self-start mb-2">Polar Sector Diagram</div>
          <PolarDiagram cells={siteCells} selectedCellKey={selection.cellKey} onSelectCell={onSelectCell} size={270} />
          <div className="text-[11px] text-slate-500 mt-2">
            Nodes: {site.nodes.map(n => n.mrbtsId ? `MRBTS ${n.mrbtsId}` : `WBTS ${n.wbtsId}`).join(' · ')}
          </div>
        </div>

        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
            Cells on Site ({siteCells.length})
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Cell</th>
                <th className="px-3 py-2 text-left font-medium">Tech / Band</th>
                <th className="px-3 py-2 text-right font-medium">Az</th>
                <th className="px-3 py-2 text-right font-medium">E/M Tilt</th>
                <th className="px-3 py-2 text-right font-medium">PCI/PSC</th>
                <th className="px-3 py-2 text-right font-medium">Carrier</th>
                <th className="px-3 py-2 text-right font-medium">TAC/LAC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {siteCells.map(c => (
                <tr key={c.cellKey} onClick={() => onSelectCell(c.cellKey)} className={`cursor-pointer ${c.cellKey === selection.cellKey ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}>
                  <td className="px-3 py-2 font-mono font-medium">{c.cellName}</td>
                  <td className="px-3 py-2">{c.tech} · {c.band}</td>
                  <td className="px-3 py-2 text-right">{c.isOmni ? 'OMNI' : (c.azimuthDeg === null ? 'MISSING' : `${c.azimuthDeg}°`)}</td>
                  <td className="px-3 py-2 text-right">{c.elecTiltDeg ?? '-'}° / {c.mechTiltDeg ?? '-'}°</td>
                  <td className="px-3 py-2 text-right font-mono">{c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '-'}</td>
                  <td className="px-3 py-2 text-right font-mono">{c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '-'}</td>
                  <td className="px-3 py-2 text-right font-mono">{c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {siteVios.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 dark:text-slate-100">Site Rule Findings ({siteVios.length})</div>
          {siteVios.map(v => (
            <div key={v.id} className="pb-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
              <span className="font-mono font-medium text-red-600 dark:text-red-400">{v.ruleId}</span> · {v.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
