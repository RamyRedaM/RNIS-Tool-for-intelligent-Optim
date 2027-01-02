import { cellArea, cellCarrier, cellCode } from '../../model/cellFields';
import React, { useMemo, useState } from 'react';
import { MapPin, ExternalLink } from 'lucide-react';
import { PolarDiagram } from '../components/PolarDiagram';
import { canUseGoogleMaps, GoogleSitesMap, type GoogleMapTypeId } from '../components/GoogleSitesMap';
import type { ProjectState } from '../../model/types';
import type { AppFilters, SelectionState } from '../types';

interface Site360ViewProps {
  project: ProjectState;
  selection: SelectionState;
  kpiId?: string;
  onSelectSite: (siteKey: string) => void;
  onSelectCell: (cellKey: string) => void;
  onOpenSitesMap?: (siteKey: string) => void;
  onApplySwap: (siteKey: string) => void;
}

export const Site360View: React.FC<Site360ViewProps> = ({
  project,
  selection,
  kpiId = '',
  onSelectSite,
  onSelectCell,
  onOpenSitesMap,
  onApplySwap,
}) => {
  const [mapType, setMapType] = useState<GoogleMapTypeId>('hybrid');

  const site = project.sites.find(s => s.siteKey === selection.siteKey)
    || (selection.cellKey ? project.sites.find(s => s.siteKey === project.cells.find(c => c.cellKey === selection.cellKey)?.siteKey) : null)
    || project.sites[0];

  const miniFilters = useMemo<AppFilters>(
    () => ({ search: '', tech: 'ALL', kpiId }),
    [kpiId]
  );

  if (!site) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        No sites available. Load a demo network or import a CSDB file.
      </div>
    );
  }

  const siteCells = project.cells.filter(c => c.siteKey === site.siteKey);
  const siteCellKeys = new Set(siteCells.map(c => c.cellKey));
  const siteVios = project.violations.filter(v => !v.excepted && v.cells.some(ck => siteCellKeys.has(ck)));
  const hasValidCoords = site.lat !== null && site.lon !== null && Math.abs(site.lat) <= 90 && Math.abs(site.lon) <= 180;
  const gmapsAvailable = canUseGoogleMaps();

  return (
    <div className="p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Site 360: {site.siteCode}</h1>
          {site.aliases?.length ? <div className="text-xs text-slate-500">Also listed as {site.aliases.join(', ')}</div> : null}
          <div className="text-xs text-slate-500 tabular-nums">
            {site.siteName} · {site.lat?.toFixed(5) ?? '-'}, {site.lon?.toFixed(5) ?? '-'} · {site.region} / {site.cluster}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenSitesMap && (
            <button
              type="button"
              onClick={() => onOpenSitesMap(site.siteKey)}
              className="h-8 px-3 text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 rounded flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-[var(--rnis-accent)]" />
              View on Sites Map
            </button>
          )}
          <select
            aria-label="Select site"
            value={site.siteKey}
            onChange={e => onSelectSite(e.target.value)}
            className="h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
          >
            {project.sites.map(s => <option key={s.siteKey} value={s.siteKey}>{[s.siteCode, ...(s.aliases ?? [])].join(' / ')} {s.region}</option>)}
          </select>
        </div>
      </div>

      {site.coordIssue && (
        <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
          Coordinate check: {site.coordIssue}.
          {site.swapSuggested && <button onClick={() => onApplySwap(site.siteKey)} className="ml-2 font-medium underline">Swap latitude and longitude</button>}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded flex flex-col items-center justify-between">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 self-start mb-2">Polar Sector Diagram</div>
          <PolarDiagram cells={siteCells} selectedCellKey={selection.cellKey} onSelectCell={onSelectCell} size={260} />
          <div className="text-[11px] text-slate-500 mt-2">
            Nodes: {site.nodes.map(n => n.mrbtsId ? `MRBTS ${n.mrbtsId}` : `WBTS ${n.wbtsId}`).join(' · ')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded flex flex-col overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[var(--rnis-accent)]" />
              Site Location
            </div>
            <div className="flex items-center gap-2">
              {gmapsAvailable && hasValidCoords && (
                <select
                  aria-label="Site location map style"
                  value={mapType}
                  onChange={e => setMapType(e.target.value as GoogleMapTypeId)}
                  className="h-6 px-1.5 text-[11px] border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800"
                >
                  <option value="hybrid">Hybrid</option>
                  <option value="roadmap">Roadmap</option>
                  <option value="satellite">Satellite</option>
                </select>
              )}
              {onOpenSitesMap && (
                <button
                  type="button"
                  onClick={() => onOpenSitesMap(site.siteKey)}
                  className="text-[11px] text-[var(--rnis-accent)] hover:underline flex items-center gap-1"
                >
                  Full Map <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="h-[280px] relative">
            {gmapsAvailable && hasValidCoords ? (
              <GoogleSitesMap
                project={project}
                filters={miniFilters}
                selection={selection}
                paletteMode="traffic"
                radiusMode="adaptive"
                mapType={mapType}
                showSites={true}
                showSectors={true}
                showAreas={false}
                showVios={false}
                rulerMode={false}
                singleSiteKey={site.siteKey}
                onSelectSite={onSelectSite}
                onSelectCell={onSelectCell}
                onSwitchToOffline={onOpenSitesMap ? () => onOpenSitesMap(site.siteKey) : undefined}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-slate-950 gap-2 text-xs">
                <div className="font-mono text-sm font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                  {hasValidCoords ? `${site.lat!.toFixed(5)}, ${site.lon!.toFixed(5)}` : 'No valid coordinates'}
                </div>
                <p className="text-slate-500 max-w-xs">
                  {hasValidCoords
                    ? 'For satellite imagery here, use the online map edition and switch on Satellite in Sites Map. The offline map is always available.'
                    : 'This site is missing valid latitude/longitude coordinates.'}
                </p>
                {onOpenSitesMap && (
                  <button
                    type="button"
                    onClick={() => onOpenSitesMap(site.siteKey)}
                    className="mt-1 h-7 px-3 bg-[var(--rnis-accent)] text-white text-[11px] font-medium rounded"
                  >
                    Open Offline Vector Map
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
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
              <th className="px-3 py-2 text-right font-medium">PCI/PSC/BSIC</th>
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
                <td className="px-3 py-2 text-right font-mono">{cellCode(c) ?? '-'}</td>
                <td className="px-3 py-2 text-right font-mono">{cellCarrier(c) ?? '-'}</td>
                <td className="px-3 py-2 text-right font-mono">{cellArea(c) ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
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

