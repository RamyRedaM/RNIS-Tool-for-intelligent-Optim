import React from 'react';
import { X, Compass, MapPin } from 'lucide-react';
import type { ProjectState } from '../../model/types';
import type { SelectionState, ViewId } from '../types';

interface RightPanelProps {
  project: ProjectState;
  selection: SelectionState;
  onClearSelection: () => void;
  onNavigate: (view: ViewId) => void;
  onSelectCell: (cellKey: string) => void;
}

export const RightPanel: React.FC<RightPanelProps> = ({ project, selection, onClearSelection, onNavigate, onSelectCell }) => {
  const cell = selection.cellKey ? project.cells.find(c => c.cellKey === selection.cellKey) : null;
  const site = selection.siteKey ? project.sites.find(s => s.siteKey === selection.siteKey) : (cell ? project.sites.find(s => s.siteKey === cell.siteKey) : null);
  const violation = selection.violationId ? project.violations.find(v => v.id === selection.violationId) : null;
  const area = selection.problemAreaId ? project.problemAreas.find(p => p.id === selection.problemAreaId) : null;

  if (!cell && !site && !violation && !area) return null;

  const cellKpis = cell ? project.kpiSummaries.filter(k => k.cellKey === cell.cellKey) : [];
  const cellVios = cell ? project.violations.filter(v => v.cells.includes(cell.cellKey)) : [];

  return (
    <aside className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
      <div className="h-10 px-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
          {violation ? violation.ruleId : area ? area.spatialClass : cell ? cell.cellName : site?.siteCode}
        </span>
        <button onClick={onClearSelection} aria-label="Close inspector" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
        {area && (
          <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-900 dark:text-slate-100">{area.title}</div>
            <div className="text-slate-500 dark:text-slate-400 tabular-nums">
              {area.degradedSites} / {area.totalSitesInHull} sites degraded ({Math.round(area.degradedShare * 100)}%) · {area.onsetTime}
            </div>
            <div className="space-y-1 pt-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">First checks</div>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
                {area.checklist.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => onNavigate('map')} className="px-2.5 py-1.5 bg-[var(--rnis-accent)] text-white rounded font-medium flex items-center gap-1">
                <MapPin className="w-3 h-3" /> Show on Map
              </button>
              <button onClick={() => onNavigate('export')} className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300">
                Export Area
              </button>
            </div>
          </div>
        )}

        {violation && (
          <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span className="font-semibold text-slate-800 dark:text-slate-200">Basis {violation.basis}</span>
              <span aria-hidden="true">·</span>
              <span className={violation.severity === 'critical' ? 'text-red-600 dark:text-red-400 font-medium' : 'text-amber-600 dark:text-amber-400'}>{violation.severity}</span>
              <span aria-hidden="true">·</span>
              <span>{violation.context}</span>
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">{violation.title}</div>
            <p className="text-slate-600 dark:text-slate-400">{violation.message}</p>
            <div className="bg-slate-50 dark:bg-slate-800 p-2 rounded font-mono text-[11px] space-y-0.5 tabular-nums">
              {Object.entries(violation.evidence).map(([k, v]) => (
                <div key={k} className="flex justify-between"><span className="text-slate-500">{k}</span><span>{String(v)}</span></div>
              ))}
            </div>
            <div className="text-slate-600 dark:text-slate-400"><span className="font-medium text-slate-800 dark:text-slate-200">Reference:</span> {violation.reference}</div>
            <div className="text-slate-600 dark:text-slate-400"><span className="font-medium text-slate-800 dark:text-slate-200">Recommendation:</span> {violation.recommendation}</div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {violation.cells.map((ck, idx) => (
                <button key={ck} onClick={() => onSelectCell(ck)} className="text-[11px] underline text-[var(--rnis-accent)]">
                  {violation.cellNames[idx] || ck}
                </button>
              ))}
            </div>
          </div>
        )}

        {cell && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-y-1.5 text-[11px] tabular-nums">
              <span className="text-slate-500">Site</span><span className="font-medium">{cell.siteCode}</span>
              <span className="text-slate-500">MRBTS / WBTS</span><span className="font-mono">{cell.mrbtsId || cell.wbtsId || '-'}</span>
              <span className="text-slate-500">Tech / Band</span><span>{cell.tech} · {cell.band}</span>
              <span className="text-slate-500">Local Cell ID</span><span className="font-mono">{cell.localCellId}</span>
              <span className="text-slate-500">Azimuth</span><span>{cell.isOmni ? 'OMNI' : (cell.azimuthDeg === null ? 'MISSING' : `${cell.azimuthDeg}°`)}</span>
              <span className="text-slate-500">Tilt (M / E)</span><span>{cell.mechTiltDeg ?? '-'}° / {cell.elecTiltDeg ?? '-'}°</span>
              <span className="text-slate-500">Height AGL</span><span>{cell.heightAglM ?? '-'} m</span>
              <span className="text-slate-500">PCI / PSC</span><span className="font-mono">{cell.lte?.pci ?? cell.nr?.pci ?? cell.umts?.psc ?? '-'}</span>
              <span className="text-slate-500">Carrier</span><span className="font-mono">{cell.lte?.earfcnDl ?? cell.nr?.arfcnDl ?? cell.umts?.uarfcnDl ?? '-'}</span>
              <span className="text-slate-500">TAC / LAC</span><span className="font-mono">{cell.lte?.tac ?? cell.nr?.tac ?? cell.umts?.lac ?? '-'}</span>
              {(cell.lte?.rsi !== undefined || cell.nr?.rsi !== undefined) && (
                <><span className="text-slate-500">RSI / ZCZC</span><span className="font-mono">{cell.lte?.rsi ?? cell.nr?.rsi ?? '-'} / {cell.lte?.zczc ?? cell.nr?.zczc ?? '-'}</span></>
              )}
              {cell.lte?.eci && <><span className="text-slate-500">ECI</span><span className="font-mono">{cell.lte.eci}</span></>}
              {cell.nr?.nci && <><span className="text-slate-500">NCI</span><span className="font-mono">{cell.nr.nci}</span></>}
              {cell.nr?.gscn !== undefined && <><span className="text-slate-500">GSCN</span><span className="font-mono">{cell.nr.gscnAuto ? 'AUTO' : cell.nr.gscn}</span></>}
            </div>

            {cellKpis.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="font-semibold text-slate-800 dark:text-slate-200">KPIs</div>
                {cellKpis.map(k => (
                  <div key={k.kpiId} className="flex justify-between items-center text-[11px] tabular-nums">
                    <span className="text-slate-500 truncate">{k.kpiId}</span>
                    <span className={k.status === 'critical' || k.status === 'bad' ? 'text-red-600 dark:text-red-400 font-semibold' : k.status === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}>
                      {k.value !== null ? k.value : 'null'} ({k.status})
                    </span>
                  </div>
                ))}
              </div>
            )}

            {cellVios.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">Violations ({cellVios.length})</div>
                {cellVios.map(v => (
                  <div key={v.id} className="text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-mono font-medium text-red-600 dark:text-red-400">{v.ruleId}</span> · {v.title}
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={() => onNavigate('site360')}
              className="w-full py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded font-medium flex items-center justify-center gap-1.5"
            >
              <Compass className="w-3.5 h-3.5" /> Open Site 360
            </button>
          </div>
        )}

        {!cell && site && (
          <div className="space-y-2">
            <div className="text-slate-500 tabular-nums">
              {site.lat?.toFixed(5)}, {site.lon?.toFixed(5)} · {site.region} · {site.cluster}
            </div>
            {site.coordIssue && (
              <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px]">
                {site.coordIssue}
              </div>
            )}
            <button onClick={() => onNavigate('site360')} className="w-full py-1.5 bg-[var(--rnis-accent)] text-white rounded font-medium">
              Open Site 360
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
