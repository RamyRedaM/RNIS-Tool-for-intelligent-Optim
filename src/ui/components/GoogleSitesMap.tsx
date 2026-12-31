import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import { buildSectorRingPolygon, computeAdaptiveSiteRadii, haversineMeters } from '../../geo/geodesy';
import { bandApproxFreqMHz } from '../../model/bands';
import { computeCellRingRadii, getPalette } from '../../export/kmlExporter';
import type { Cell, ProjectState, Site } from '../../model/types';
import type { AppFilters, SelectionState } from '../types';

export type GoogleMapTypeId = 'hybrid' | 'roadmap' | 'satellite' | 'terrain';

interface GoogleSitesMapProps {
  project: ProjectState;
  filters: AppFilters;
  selection: SelectionState;
  paletteMode: 'traffic' | 'colorblind';
  radiusMode: 'adaptive' | 'urban' | 'suburban';
  mapType: GoogleMapTypeId;
  showSites: boolean;
  showSectors: boolean;
  showAreas: boolean;
  showVios: boolean;
  rulerMode: boolean;
  singleSiteKey?: string | null;
  fitTrigger?: number;
  onSelectSite?: (siteKey: string) => void;
  onSelectCell?: (cellKey: string) => void;
  onOpenSite360?: (siteKey: string) => void;
  onSwitchToOffline?: () => void;
}

const DEFAULT_CENTER = { lat: 25.2048, lng: 55.2708 };

function getMapsApiKey(): string {
  try {
    return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  } catch {
    return '';
  }
}

export function canUseGoogleMaps(): boolean {
  const key = getMapsApiKey();
  if (!key) return false;
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'file:') return false;
  return navigator.onLine !== false;
}

const SitePinMarker: React.FC<{
  site: Site;
  status: string;
  cellCount: number;
  techSummary: string;
  degradedCount: number;
  violationCount: number;
  isSelected: boolean;
  isInfoOpen: boolean;
  onToggleInfo: (siteKey: string | null) => void;
  onSelectSite?: (siteKey: string) => void;
  onOpenSite360?: (siteKey: string) => void;
  paletteColors: { good: string; warning: string; bad: string; critical: string; noData: string };
}> = ({
  site,
  status,
  cellCount,
  techSummary,
  degradedCount,
  violationCount,
  isSelected,
  isInfoOpen,
  onToggleInfo,
  onSelectSite,
  onOpenSite360,
  paletteColors,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const pinBg =
    status === 'critical' ? paletteColors.critical
      : status === 'bad' ? paletteColors.bad
        : status === 'warning' ? paletteColors.warning
          : status === 'good' ? paletteColors.good
            : '#334155';

  if (site.lat === null || site.lon === null) return null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: site.lat, lng: site.lon }}
        title={`${site.siteCode} — ${site.siteName}`}
        zIndex={isSelected || isInfoOpen ? 50 : status === 'critical' || status === 'bad' ? 30 : 10}
        onClick={() => {
          onToggleInfo(isInfoOpen ? null : site.siteKey);
          onSelectSite?.(site.siteKey);
        }}
      >
        <Pin
          background={pinBg}
          borderColor={isSelected || isInfoOpen ? '#0f172a' : '#ffffff'}
          glyphColor="#ffffff"
          scale={isSelected || isInfoOpen ? 1.15 : 0.9}
        />
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={290}
          onCloseClick={() => onToggleInfo(null)}
        >
          <div className="text-xs text-slate-900 space-y-1.5 min-w-[230px] p-0.5">
            <div className="font-semibold text-sm leading-tight">{site.siteCode}</div>
            <div className="text-slate-600 text-[11px]">{site.siteName}</div>
            <div className="font-mono text-[10px] text-slate-500 tabular-nums">
              {site.lat.toFixed(5)}, {site.lon.toFixed(5)}
            </div>
            <div className="border-t border-slate-200 pt-1.5 space-y-1 text-[11px] tabular-nums">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 shrink-0">Region / Cluster</span>
                <span className="font-medium text-right">{site.region} / {site.cluster}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 shrink-0">Cells ({techSummary || '-'})</span>
                <span className="font-medium">{cellCount}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 shrink-0">Degraded / Violations</span>
                <span className={degradedCount > 0 || violationCount > 0 ? 'font-semibold text-red-600' : 'text-emerald-700'}>
                  {degradedCount} / {violationCount}
                </span>
              </div>
            </div>
            {site.coordIssue && (
              <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-1">
                {site.coordIssue}
              </div>
            )}
            {onOpenSite360 && (
              <button
                type="button"
                onClick={() => onOpenSite360(site.siteKey)}
                className="w-full mt-1 py-1 px-2 bg-[#0f52ba] hover:bg-[#0c4296] text-white text-[11px] font-medium rounded transition-colors"
              >
                Open Site 360
              </button>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

interface InnerOverlaysProps {
  project: ProjectState;
  visibleSites: Site[];
  visibleCells: Cell[];
  kpiStatusByCell: Record<string, string>;
  paletteMode: 'traffic' | 'colorblind';
  radiusMode: 'adaptive' | 'urban' | 'suburban';
  mapType: GoogleMapTypeId;
  showSectors: boolean;
  showAreas: boolean;
  showVios: boolean;
  rulerMode: boolean;
  selection: SelectionState;
  singleSiteKey?: string | null;
  fitTrigger?: number;
  onSelectCell?: (cellKey: string) => void;
  onSelectSite?: (siteKey: string) => void;
  onSwitchToOffline?: () => void;
}

const GoogleOverlaysController: React.FC<InnerOverlaysProps> = ({
  project,
  visibleSites,
  visibleCells,
  kpiStatusByCell,
  paletteMode,
  radiusMode,
  mapType,
  showSectors,
  showAreas,
  showVios,
  rulerMode,
  selection,
  singleSiteKey,
  fitTrigger,
  onSelectCell,
  onSelectSite,
  onSwitchToOffline,
}) => {
  const map = useMap();
  const status = useApiLoadingStatus();
  const polygonsRef = useRef<google.maps.Polygon[]>([]);
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const rulerLineRef = useRef<google.maps.Polyline | null>(null);
  const rulerPtsRef = useRef<{ lat: number; lng: number }[]>([]);
  const [rulerLabel, setRulerLabel] = useState<string | null>(null);

  const onSelectCellRef = useRef(onSelectCell);
  const onSelectSiteRef = useRef(onSelectSite);
  onSelectCellRef.current = onSelectCell;
  onSelectSiteRef.current = onSelectSite;

  // Keep mapTypeId synced
  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapType);
  }, [map, mapType]);

  // Fit bounds when sites load, singleSiteKey changes, or user clicks Fit All
  const fitKey = singleSiteKey || `${visibleSites.length}:${fitTrigger ?? 0}`;
  useEffect(() => {
    if (!map || typeof google === 'undefined') return;
    if (singleSiteKey) {
      const target = visibleSites.find((s) => s.siteKey === singleSiteKey);
      if (target && target.lat !== null && target.lon !== null) {
        map.panTo({ lat: target.lat, lng: target.lon });
        map.setZoom(16);
      }
      return;
    }
    const valid = visibleSites.filter(
      (s) => s.lat !== null && s.lon !== null && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180
    );
    const inRegion = valid.filter((s) => s.lat! >= 22 && s.lat! <= 27 && s.lon! >= 51 && s.lon! <= 57);
    const list = inRegion.length >= 3 ? inRegion : valid;
    if (list.length === 0) return;

    const bounds = new google.maps.LatLngBounds();
    for (const s of list) bounds.extend({ lat: s.lat!, lng: s.lon! });
    map.fitBounds(bounds, 48);
  }, [map, fitKey, singleSiteKey, visibleSites.length]);

  // Draw imperative polygons (problem areas, GeoJSON, RF sector rings) and polylines (violations)
  useEffect(() => {
    if (!map || typeof google === 'undefined') return;

    // Clear previous overlays
    for (const p of polygonsRef.current) p.setMap(null);
    for (const l of polylinesRef.current) l.setMap(null);
    polygonsRef.current = [];
    polylinesRef.current = [];

    const palette = getPalette(paletteMode);
    const colorFor = (st: string): string => {
      if (st === 'critical') return palette.critical;
      if (st === 'bad') return palette.bad;
      if (st === 'warning') return palette.warning;
      if (st === 'good') return palette.good;
      if (st === 'low_samples') return palette.lowSamples;
      return palette.noData;
    };

    // GeoJSON boundary overlay
    if (project.geojsonOverlay?.features?.length) {
      for (const feat of project.geojsonOverlay.features) {
        if (feat.geometry.type === 'Polygon') {
          const rings = feat.geometry.coordinates as [number, number][][];
          for (const ring of rings) {
            const path = ring.map(([lo, la]) => ({ lat: la, lng: lo }));
            const poly = new google.maps.Polygon({
              paths: path,
              strokeColor: '#334155',
              strokeOpacity: 0.75,
              strokeWeight: 1.5,
              fillOpacity: 0,
              clickable: false,
              map,
            });
            polygonsRef.current.push(poly);
          }
        }
      }
    }

    // Problem Area convex hulls
    if (showAreas && !singleSiteKey) {
      for (const pa of project.problemAreas) {
        if (pa.spatialClass !== 'Area' && pa.spatialClass !== 'Small group') continue;
        if (pa.hullPolygon.length < 3) continue;
        const isSel = pa.id === selection.problemAreaId;
        const stroke = isSel ? '#0f172a' : pa.spatialClass === 'Area' ? '#dc2626' : '#d97706';
        const poly = new google.maps.Polygon({
          paths: pa.hullPolygon.map(([lo, la]) => ({ lat: la, lng: lo })),
          strokeColor: stroke,
          strokeOpacity: 0.9,
          strokeWeight: isSel ? 3 : 2,
          fillColor: pa.spatialClass === 'Area' ? '#dc2626' : '#d97706',
          fillOpacity: 0.16,
          clickable: false,
          zIndex: 5,
          map,
        });
        polygonsRef.current.push(poly);
      }
    }

    // Ring-mode RF sectors (same geodesic geometry & band order as KML and Canvas map)
    if (showSectors) {
      const siteRadii = computeAdaptiveSiteRadii(project.sites, radiusMode);
      const allBands = [...new Set(visibleCells.map((c) => c.band))].sort(
        (a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b)
      );

      for (const c of visibleCells) {
        if (c.lat === null || c.lon === null) continue;
        const outer = singleSiteKey ? 320 : (siteRadii.get(c.siteKey) ?? 400);
        const { innerM, outerM } = computeCellRingRadii(c, allBands, outer);
        const ring = buildSectorRingPolygon(c.lat, c.lon, c.azimuthDeg, c.beamwidthDeg, innerM, outerM, c.isOmni, 10);
        if (ring.length < 3) continue;
        const st = kpiStatusByCell[c.cellKey] || 'no_data';
        const isSel = c.cellKey === selection.cellKey;
        const fill = c.azimuthDeg === null && !c.isOmni ? '#f59e0b' : colorFor(st);

        const poly = new google.maps.Polygon({
          paths: ring.map(([lo, la]) => ({ lat: la, lng: lo })),
          strokeColor: isSel ? '#0f172a' : c.azimuthDeg === null ? '#dc2626' : '#ffffff',
          strokeOpacity: isSel ? 1 : 0.75,
          strokeWeight: isSel ? 2.5 : 0.9,
          fillColor: fill,
          fillOpacity: isSel ? 0.9 : 0.62,
          zIndex: isSel ? 25 : 12,
          map,
        });
        poly.addListener('click', () => {
          onSelectCellRef.current?.(c.cellKey);
          onSelectSiteRef.current?.(c.siteKey);
        });
        polygonsRef.current.push(poly);
      }
    }

    // Rule violation pair lines
    if (showVios && !singleSiteKey) {
      const cellLookup: Record<string, Cell> = {};
      for (const c of project.cells) cellLookup[c.cellKey] = c;
      for (const v of project.violations) {
        if (v.cells.length < 2 || v.excepted) continue;
        const a = cellLookup[v.cells[0]];
        const b = cellLookup[v.cells[1]];
        if (!a || !b || a.lat === null || b.lat === null || a.lon === null || b.lon === null) continue;
        const isSel = v.id === selection.violationId;
        const line = new google.maps.Polyline({
          path: [
            { lat: a.lat, lng: a.lon },
            { lat: b.lat, lng: b.lon },
          ],
          strokeColor: isSel ? '#0f172a' : '#ea580c',
          strokeOpacity: isSel ? 1 : 0.75,
          strokeWeight: isSel ? 3 : 1.6,
          geodesic: true,
          zIndex: 18,
          map,
        });
        polylinesRef.current.push(line);
      }
    }

    return () => {
      for (const p of polygonsRef.current) p.setMap(null);
      for (const l of polylinesRef.current) l.setMap(null);
      polygonsRef.current = [];
      polylinesRef.current = [];
    };
  }, [
    map,
    project,
    visibleCells,
    kpiStatusByCell,
    paletteMode,
    radiusMode,
    showSectors,
    showAreas,
    showVios,
    selection.cellKey,
    selection.problemAreaId,
    selection.violationId,
    singleSiteKey,
  ]);

  // Distance ruler click listener
  useEffect(() => {
    if (!map || typeof google === 'undefined') return;
    if (!rulerMode) {
      rulerPtsRef.current = [];
      setRulerLabel(null);
      if (rulerLineRef.current) {
        rulerLineRef.current.setMap(null);
        rulerLineRef.current = null;
      }
      return;
    }

    const listener = map.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (!ev.latLng) return;
      const pt = { lat: ev.latLng.lat(), lng: ev.latLng.lng() };
      const next = rulerPtsRef.current.length >= 2 ? [pt] : [...rulerPtsRef.current, pt];
      rulerPtsRef.current = next;

      if (rulerLineRef.current) rulerLineRef.current.setMap(null);
      if (next.length === 2) {
        rulerLineRef.current = new google.maps.Polyline({
          path: next,
          strokeColor: '#0f52ba',
          strokeOpacity: 0.95,
          strokeWeight: 2.5,
          geodesic: true,
          zIndex: 40,
          map,
        });
        const distM = haversineMeters(next[0].lat, next[0].lng, next[1].lat, next[1].lng);
        setRulerLabel(`${(distM / 1000).toFixed(2)} km (${Math.round(distM)} m)`);
      } else {
        setRulerLabel('Click a second point to measure');
      }
    });

    return () => {
      google.maps.event.removeListener(listener);
    };
  }, [map, rulerMode]);

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="absolute inset-0 z-30 bg-slate-50/95 dark:bg-slate-950/95 flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Google Maps could not load right now
        </div>
        <p className="text-xs text-slate-500 max-w-sm">
          Check your network connection, API key restrictions, or Maps JavaScript API quota, or switch to the built-in offline vector map.
        </p>
        {onSwitchToOffline && (
          <button
            type="button"
            onClick={onSwitchToOffline}
            className="h-8 px-3 bg-[var(--rnis-accent)] text-white text-xs font-medium rounded"
          >
            Switch to Offline Vector Map
          </button>
        )}
      </div>
    );
  }

  return rulerLabel ? (
    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 rounded px-3 py-1 text-xs font-mono tabular-nums shadow-sm">
      Ruler: {rulerLabel}
    </div>
  ) : null;
};

export const GoogleSitesMap: React.FC<GoogleSitesMapProps> = ({
  project,
  filters,
  selection,
  paletteMode,
  radiusMode,
  mapType,
  showSites,
  showSectors,
  showAreas,
  showVios,
  rulerMode,
  singleSiteKey = null,
  fitTrigger = 0,
  onSelectSite,
  onSelectCell,
  onOpenSite360,
  onSwitchToOffline,
}) => {
  const apiKey = getMapsApiKey();
  const [openInfoSiteKey, setOpenInfoSiteKey] = useState<string | null>(null);

  const visibleSites = useMemo(() => {
    const base = project.sites.filter(
      (s) => s.lat !== null && s.lon !== null && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180
    );
    if (singleSiteKey) return base.filter((s) => s.siteKey === singleSiteKey);
    const q = filters.search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (s) =>
        s.siteCode.toLowerCase().includes(q) ||
        s.siteName.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q) ||
        s.cluster.toLowerCase().includes(q)
    );
  }, [project.sites, singleSiteKey, filters.search]);

  const visibleSiteKeys = useMemo(() => {
    const lookup: Record<string, true> = {};
    for (const s of visibleSites) lookup[s.siteKey] = true;
    return lookup;
  }, [visibleSites]);

  const visibleCells = useMemo(
    () =>
      project.cells.filter(
        (c) =>
          c.lat !== null &&
          c.lon !== null &&
          Math.abs(c.lat) <= 90 &&
          Math.abs(c.lon) <= 180 &&
          (filters.tech === 'ALL' || c.tech === filters.tech) &&
          (singleSiteKey ? c.siteKey === singleSiteKey : Boolean(visibleSiteKeys[c.siteKey]))
      ),
    [project.cells, filters.tech, singleSiteKey, visibleSiteKeys]
  );

  const kpiStatusByCell = useMemo(() => {
    const out: Record<string, string> = {};
    for (const s of project.kpiSummaries) {
      if (s.kpiId === filters.kpiId) out[s.cellKey] = s.status;
    }
    return out;
  }, [project.kpiSummaries, filters.kpiId]);

  const siteStats = useMemo(() => {
    const severityRank: Record<string, number> = {
      critical: 4,
      bad: 3,
      warning: 2,
      good: 1,
      low_samples: 0,
      no_data: 0,
    };
    const stats: Record<
      string,
      { status: string; cellCount: number; techs: Record<string, true>; degraded: number; violations: number }
    > = {};
    const cellToSite: Record<string, string> = {};

    for (const c of visibleCells) {
      cellToSite[c.cellKey] = c.siteKey;
      const cur = stats[c.siteKey] || { status: 'no_data', cellCount: 0, techs: {}, degraded: 0, violations: 0 };
      cur.cellCount += 1;
      cur.techs[c.tech] = true;
      const st = kpiStatusByCell[c.cellKey] || 'no_data';
      if ((severityRank[st] ?? 0) > (severityRank[cur.status] ?? 0)) cur.status = st;
      if (st === 'bad' || st === 'critical') cur.degraded += 1;
      stats[c.siteKey] = cur;
    }

    for (const v of project.violations) {
      if (v.excepted) continue;
      const touched: Record<string, true> = {};
      for (const ck of v.cells) {
        const sk = cellToSite[ck];
        if (sk && !touched[sk]) {
          touched[sk] = true;
          if (stats[sk]) stats[sk].violations += 1;
        }
      }
    }
    return stats;
  }, [visibleCells, kpiStatusByCell, project.violations]);

  const paletteColors = useMemo(() => getPalette(paletteMode), [paletteMode]);

  const initialCenter = useMemo(() => {
    const s = visibleSites[0];
    if (s && s.lat !== null && s.lon !== null) return { lat: s.lat, lng: s.lon };
    return DEFAULT_CENTER;
  }, [visibleSites]);

  if (!apiKey) {
    return (
      <div className="w-full h-full min-h-[380px] flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-slate-950 gap-3">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Google Maps API key not configured
        </div>
        <p className="text-xs text-slate-500 max-w-sm">
          Set <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code> in your environment to enable interactive Google Maps site locations, or continue with the offline vector map.
        </p>
        {onSwitchToOffline && (
          <button
            type="button"
            onClick={onSwitchToOffline}
            className="h-8 px-3 bg-[var(--rnis-accent)] text-white text-xs font-medium rounded"
          >
            Use Offline Vector Map
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[260px]" data-testid="rnis-google-map">
      <APIProvider apiKey={apiKey} libraries={['marker']} language="en">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={initialCenter}
          defaultZoom={singleSiteKey ? 16 : 12}
          mapTypeId={mapType}
          gestureHandling="greedy"
          streetViewControl={Boolean(singleSiteKey)}
          mapTypeControl={false}
          fullscreenControl={true}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
        >
          {showSites &&
            visibleSites.map((s) => {
              const st = siteStats[s.siteKey] || {
                status: 'no_data',
                cellCount: 0,
                techs: {},
                degraded: 0,
                violations: 0,
              };
              const techSummary = Object.keys(st.techs).sort().join('/');
              return (
                <SitePinMarker
                  key={s.siteKey}
                  site={s}
                  status={st.status}
                  cellCount={st.cellCount}
                  techSummary={techSummary}
                  degradedCount={st.degraded}
                  violationCount={st.violations}
                  isSelected={selection.siteKey === s.siteKey || singleSiteKey === s.siteKey}
                  isInfoOpen={openInfoSiteKey === s.siteKey}
                  onToggleInfo={setOpenInfoSiteKey}
                  onSelectSite={onSelectSite}
                  onOpenSite360={onOpenSite360}
                  paletteColors={paletteColors}
                />
              );
            })}

          <GoogleOverlaysController
            project={project}
            visibleSites={visibleSites}
            visibleCells={visibleCells}
            kpiStatusByCell={kpiStatusByCell}
            paletteMode={paletteMode}
            radiusMode={radiusMode}
            mapType={mapType}
            showSectors={showSectors}
            showAreas={showAreas}
            showVios={showVios}
            rulerMode={rulerMode}
            selection={selection}
            singleSiteKey={singleSiteKey}
            fitTrigger={fitTrigger}
            onSelectCell={onSelectCell}
            onSelectSite={onSelectSite}
            onSwitchToOffline={onSwitchToOffline}
          />
        </GoogleMap>
      </APIProvider>
    </div>
  );
};
