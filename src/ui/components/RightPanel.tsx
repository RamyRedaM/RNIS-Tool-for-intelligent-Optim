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
  const cellVios = cell ? project.violations.filter(v => !v.excepted && v.cells.includes(cell.cellKey)) : [];

  return (
    <aside className="w-80 shrink-0 border-l border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#161617] flex flex-col overflow-hidden">
      <div className="h-11 px-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
          {violation ? violation.ruleId : area ? area.spatialClass : cell ? cell.cellName : site?.siteCode}
        </span>
        <button
          onClick={onClearSelection}
          aria-label="Close inspector"
          className="h-6 w-6 rounded-full flex items-center justify-center text-[#6e6e73] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
        {area && (
          <div className="space-y-2.5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08]">
            <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{area.title}</div>
            <div className="text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
              {area.degradedSites} / {area.totalSitesInHull} sites degraded ({Math.round(area.degradedShare * 100)}%) · {area.onsetTime}
            </div>
            <div className="space-y-1 pt-1">
              <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">First checks</div>
              <ul className="list-disc pl-4 space-y-0.5 text-[#515154] dark:text-[#a1a1a6]">
                {area.checklist.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => onNavigate('map')} className="h-8 px-3.5 bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white rounded-full font-medium flex items-center gap-1.5 cursor-pointer">
                <MapPin className="w-3 h-3" /> Show on Map
              </button>
              <button onClick={() => onNavigate('export')} className="h-8 px-3.5 border border-black/[0.1] dark:border-white/[0.14] rounded-full text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] cursor-pointer">
                Export Area
              </button>
            </div>
          </div>
        )}

        {violation && (
          <div className="space-y-2.5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center gap-2 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
              <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Basis {violation.basis}</span>
              <span aria-hidden="true">·</span>
              <span className={violation.severity === 'critical' ? 'text-[#d70015] dark:text-[#ff453a] font-medium' : 'text-[#b25000] dark:text-[#ff9f0a]'}>{violation.severity}</span>
              <span aria-hidden="true">·</span>
              <span>{violation.context}</span>
            </div>
            <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{violation.title}</div>
            <p className="text-[#515154] dark:text-[#a1a1a6] leading-relaxed">{violation.message}</p>
            <div className="bg-black/[0.035] dark:bg-white/[0.06] p-2.5 rounded-xl font-mono text-[11px] space-y-1 tabular-nums">
              {Object.entries(violation.evidence).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2"><span className="text-[#6e6e73] dark:text-[#86868b]">{k}</span><span>{String(v)}</span></div>
              ))}
            </div>
            <div className="text-[#515154] dark:text-[#a1a1a6]"><span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Reference:</span> {violation.reference}</div>
            <div className="text-[#515154] dark:text-[#a1a1a6]"><span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Recommendation:</span> {violation.recommendation}</div>
            <div className="flex flex-wrap gap-2 pt-1">
              {violation.cells.map((ck, idx) => (
                <button key={ck} onClick={() => onSelectCell(ck)} className="text-[11px] font-medium text-[var(--rnis-accent)] hover:underline cursor-pointer">
                  {violation.cellNames[idx] || ck}
                </button>
              ))}
            </div>
          </div>
        )}

        {cell && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-y-2 text-[11.5px] tabular-nums">
              <span className="text-[#6e6e73] dark:text-[#86868b]">Site</span><span className="font-medium text-right">{cell.siteCode}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">MRBTS / WBTS</span><span className="font-mono text-right">{cell.mrbtsId || cell.wbtsId || '-'}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Tech / Band</span><span className="text-right">{cell.tech} · {cell.band}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Local Cell ID</span><span className="font-mono text-right">{cell.localCellId}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Azimuth</span><span className="text-right">{cell.isOmni ? 'OMNI' : (cell.azimuthDeg === null ? 'MISSING' : `${cell.azimuthDeg}°`)}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Tilt (M / E)</span><span className="text-right">{cell.mechTiltDeg ?? '-'}° / {cell.elecTiltDeg ?? '-'}°</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Height AGL</span><span className="text-right">{cell.heightAglM ?? '-'} m</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">PCI / PSC / BCCH</span><span className="font-mono text-right">{cell.lte?.pci ?? cell.nr?.pci ?? cell.umts?.psc ?? cell.gsm?.bcch ?? '-'}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">Carrier</span><span className="font-mono text-right">{cell.lte?.earfcnDl ?? cell.nr?.arfcnDl ?? cell.umts?.uarfcnDl ?? '-'}</span>
              <span className="text-[#6e6e73] dark:text-[#86868b]">TAC / LAC</span><span className="font-mono text-right">{cell.lte?.tac ?? cell.nr?.tac ?? cell.umts?.lac ?? cell.gsm?.lac ?? '-'}</span>
              {(cell.lte?.rsi !== undefined || cell.nr?.rsi !== undefined) && (
                <><span className="text-[#6e6e73] dark:text-[#86868b]">RSI / ZCZC</span><span className="font-mono text-right">{cell.lte?.rsi ?? cell.nr?.rsi ?? '-'} / {cell.lte?.zczc ?? cell.nr?.zczc ?? '-'}</span></>
              )}
              {cell.lte?.eci && <><span className="text-[#6e6e73] dark:text-[#86868b]">ECI</span><span className="font-mono text-right">{cell.lte.eci}</span></>}
              {cell.nr?.nci && <><span className="text-[#6e6e73] dark:text-[#86868b]">NCI</span><span className="font-mono text-right">{cell.nr.nci}</span></>}
              {cell.nr?.gscn !== undefined && <><span className="text-[#6e6e73] dark:text-[#86868b]">GSCN</span><span className="font-mono text-right">{cell.nr.gscnAuto ? 'AUTO' : cell.nr.gscn}</span></>}
            </div>

            {cellKpis.length > 0 && (
              <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1.5">
                <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">KPIs</div>
                {cellKpis.map(k => (
                  <div key={k.kpiId} className="flex justify-between items-center text-[11px] tabular-nums">
                    <span className="text-[#6e6e73] dark:text-[#a1a1a6] truncate">{k.kpiId}</span>
                    <span className={k.status === 'critical' || k.status === 'bad' ? 'text-[#d70015] dark:text-[#ff453a] font-semibold' : k.status === 'warning' ? 'text-[#b25000] dark:text-[#ff9f0a]' : 'text-[#248a3d] dark:text-[#30d158]'}>
                      {k.value !== null ? k.value : 'null'} ({k.status})
                    </span>
                  </div>
                ))}
              </div>
            )}

            {cellVios.length > 0 && (
              <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1.5">
                <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Violations ({cellVios.length})</div>
                {cellVios.map(v => (
                  <div key={v.id} className="text-[11px] text-[#515154] dark:text-[#a1a1a6]">
                    <span className="font-mono font-medium text-[#d70015] dark:text-[#ff453a]">{v.ruleId}</span> · {v.title}
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={() => onNavigate('site360')}
              className="w-full h-8.5 bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white rounded-full font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" /> Open Site 360
            </button>
          </div>
        )}

        {!cell && site && (
          <div className="space-y-3">
            <div className="text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
              {site.lat?.toFixed(5)}, {site.lon?.toFixed(5)} · {site.region} · {site.cluster}
            </div>
            {site.coordIssue && (
              <div className="p-2.5 rounded-xl bg-[#fff8eb] dark:bg-[#2c1a00] border border-[#fed7aa] dark:border-[#5c3100] text-[#8f3f00] dark:text-[#ffd426] text-[11px]">
                {site.coordIssue}
              </div>
            )}
            <button onClick={() => onNavigate('site360')} className="w-full h-8.5 bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white rounded-full font-medium cursor-pointer">
              Open Site 360
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
