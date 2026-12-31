import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Upload, Globe, Layers, Maximize2 } from 'lucide-react';
import { buildSectorRingPolygon, computeAdaptiveSiteRadii, haversineMeters } from '../../geo/geodesy';
import { bandApproxFreqMHz } from '../../model/bands';
import { computeCellRingRadii, getPalette } from '../../export/kmlExporter';
import { canUseGoogleMaps, GoogleSitesMap, type GoogleMapTypeId } from '../components/GoogleSitesMap';
import type { GeoJSONFeature, ProjectState } from '../../model/types';
import type { AppFilters, SelectionState } from '../types';

interface MapViewProps {
  project: ProjectState;
  filters: AppFilters;
  selection: SelectionState;
  onSelectSite?: (siteKey: string) => void;
  onSelectCell: (cellKey: string) => void;
  onSelectArea: (areaId: string) => void;
  onOpenSite360?: (siteKey: string) => void;
  onLoadGeoJson: (name: string, features: GeoJSONFeature[]) => void;
}

/**
 * Sites Map View:
 * - Interactive Google Maps base layer (site pins, InfoWindow, RF sector rings, hulls, violations, ruler) when online with API key.
 * - Built-in Offline Vector HTML5 Canvas fallback (zero external tiles) with identical ring geometry & palette as KML/KMZ export.
 */
export const MapView: React.FC<MapViewProps> = ({
  project,
  filters,
  selection,
  onSelectSite,
  onSelectCell,
  onSelectArea,
  onOpenSite360,
  onLoadGeoJson,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [baseMap, setBaseMap] = useState<'google' | 'offline'>(() => (canUseGoogleMaps() ? 'google' : 'offline'));
  const [mapType, setMapType] = useState<GoogleMapTypeId>('hybrid');
  const [showSites, setShowSites] = useState(true);
  const [showSectors, setShowSectors] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [paletteMode, setPaletteMode] = useState<'traffic' | 'colorblind'>('traffic');
  const [radiusMode, setRadiusMode] = useState<'adaptive' | 'urban' | 'suburban'>('adaptive');
  const [showAreas, setShowAreas] = useState(true);
  const [showVios, setShowVios] = useState(false);
  const [rulerMode, setRulerMode] = useState(false);
  const [rulerPts, setRulerPts] = useState<{ lat: number; lon: number }[]>([]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [isDarkTheme, setIsDarkTheme] = useState(() => document.documentElement.classList.contains('dark'));
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; px: number; py: number; moved: boolean }>({ active: false, sx: 0, sy: 0, px: 0, py: 0, moved: false });
  const hitTargetsRef = useRef<{ cellKey: string; x: number; y: number; r: number }[]>([]);

  useEffect(() => {
    const sync = () => setIsDarkTheme(document.documentElement.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const visibleCells = useMemo(
    () => project.cells.filter(c => c.lat !== null && c.lon !== null && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 && (filters.tech === 'ALL' || c.tech === filters.tech)),
    [project.cells, filters.tech]
  );

  const visibleSiteCount = useMemo(
    () => project.sites.filter(s => s.lat !== null && s.lon !== null && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180).length,
    [project.sites]
  );

  // Exclude obvious swapped-coord outliers from auto-fit bounds so UAE map doesn't zoom out to whole globe
  const bounds = useMemo(() => {
    const valid = visibleCells.filter(c => c.lat! >= 22 && c.lat! <= 27 && c.lon! >= 51 && c.lon! <= 57);
    const useList = valid.length >= 3 ? valid : visibleCells;
    if (!useList.length) return { minLat: 25.15, maxLat: 25.26, minLon: 55.20, maxLon: 55.34 };
    const lats = useList.map(c => c.lat!);
    const lons = useList.map(c => c.lon!);
    return {
      minLat: Math.min(...lats) - 0.012,
      maxLat: Math.max(...lats) + 0.012,
      minLon: Math.min(...lons) - 0.014,
      maxLon: Math.max(...lons) + 0.014,
    };
  }, [visibleCells]);

  const kpiMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of project.kpiSummaries) {
      if (s.kpiId === filters.kpiId) m.set(s.cellKey, s.status);
    }
    return m;
  }, [project.kpiSummaries, filters.kpiId]);

  const projectPt = (lat: number, lon: number, w: number, h: number) => {
    const nx = (lon - bounds.minLon) / Math.max(1e-6, bounds.maxLon - bounds.minLon);
    const ny = 1 - (lat - bounds.minLat) / Math.max(1e-6, bounds.maxLat - bounds.minLat);
    const baseScale = Math.min(w, h) * 0.88;
    const ox = (w - baseScale) / 2;
    const oy = (h - baseScale) / 2;
    return {
      x: (ox + nx * baseScale - w / 2) * zoom + w / 2 + pan.x,
      y: (oy + ny * baseScale - h / 2) * zoom + h / 2 + pan.y,
    };
  };

  const unprojectPt = (x: number, y: number, w: number, h: number) => {
    const baseScale = Math.min(w, h) * 0.88;
    const ox = (w - baseScale) / 2;
    const oy = (h - baseScale) / 2;
    const nx = ((x - pan.x - w / 2) / zoom + w / 2 - ox) / baseScale;
    const ny = ((y - pan.y - h / 2) / zoom + h / 2 - oy) / baseScale;
    return {
      lat: bounds.minLat + (1 - ny) * (bounds.maxLat - bounds.minLat),
      lon: bounds.minLon + nx * (bounds.maxLon - bounds.minLon),
    };
  };

  useEffect(() => {
    if (baseMap !== 'offline') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const isDark = isDarkTheme;
    ctx.fillStyle = isDark ? '#0b1120' : '#f1f5f9';
    ctx.fillRect(0, 0, w, h);

    // Subtle lat/lon grid
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const gx = (w * i) / 8;
      const gy = (h * i) / 8;
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    // Optional offline GeoJSON overlay
    if (project.geojsonOverlay?.features?.length) {
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.45)' : 'rgba(51,65,85,0.45)';
      ctx.lineWidth = 1.5;
      for (const feat of project.geojsonOverlay.features) {
        if (feat.geometry.type === 'Polygon') {
          const rings = feat.geometry.coordinates as [number, number][][];
          for (const ring of rings) {
            ctx.beginPath();
            ring.forEach(([lo, la], idx) => {
              const p = projectPt(la, lo, w, h);
              if (idx === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
            });
            ctx.closePath();
            ctx.stroke();
          }
        }
      }
    }

    const palette = getPalette(paletteMode);
    const colorFor = (status: string): string => {
      if (status === 'critical') return palette.critical;
      if (status === 'bad') return palette.bad;
      if (status === 'warning') return palette.warning;
      if (status === 'good') return palette.good;
      if (status === 'low_samples') return palette.lowSamples;
      return palette.noData;
    };

    // Problem Area convex hulls
    if (showAreas) {
      for (const pa of project.problemAreas) {
        if (pa.spatialClass !== 'Area' && pa.spatialClass !== 'Small group') continue;
        if (pa.hullPolygon.length < 3) continue;
        ctx.beginPath();
        pa.hullPolygon.forEach(([lo, la], idx) => {
          const p = projectPt(la, lo, w, h);
          if (idx === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.fillStyle = pa.spatialClass === 'Area' ? 'rgba(220,38,38,0.14)' : 'rgba(217,119,6,0.12)';
        ctx.fill();
        ctx.strokeStyle = pa.id === selection.problemAreaId ? '#0f172a' : (pa.spatialClass === 'Area' ? '#dc2626' : '#d97706');
        ctx.lineWidth = pa.id === selection.problemAreaId ? 3 : 2;
        ctx.stroke();
      }
    }

    // Ring-mode sectors (same geometry function as KML!)
    const siteRadii = computeAdaptiveSiteRadii(project.sites, radiusMode);
    const allBands = [...new Set(visibleCells.map(c => c.band))].sort((a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b));
    const hits: { cellKey: string; x: number; y: number; r: number }[] = [];

    for (const c of visibleCells) {
      const outer = siteRadii.get(c.siteKey) ?? 400;
      const { innerM, outerM } = computeCellRingRadii(c, allBands, outer);
      const ring = buildSectorRingPolygon(c.lat!, c.lon!, c.azimuthDeg, c.beamwidthDeg, innerM, outerM, c.isOmni, 10);
      const st = kpiMap.get(c.cellKey) || 'no_data';
      const isSel = c.cellKey === selection.cellKey;

      ctx.beginPath();
      let sx = 0, sy = 0;
      ring.forEach(([lo, la], idx) => {
        const p = projectPt(la, lo, w, h);
        sx += p.x; sy += p.y;
        if (idx === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
      ctx.fillStyle = c.azimuthDeg === null && !c.isOmni ? '#f59e0b' : colorFor(st);
      ctx.globalAlpha = isSel ? 0.95 : 0.72;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = isSel ? (isDark ? '#ffffff' : '#0f172a') : (c.azimuthDeg === null ? '#dc2626' : (isDark ? '#1e293b' : '#ffffff'));
      ctx.lineWidth = isSel ? 2 : 0.75;
      ctx.stroke();

      if (ring.length > 0) hits.push({ cellKey: c.cellKey, x: sx / ring.length, y: sy / ring.length, r: 9 });
    }
    hitTargetsRef.current = hits;

    // Violation pair lines
    if (showVios) {
      const cMap = new Map(project.cells.map(c => [c.cellKey, c]));
      for (const v of project.violations) {
        if (v.cells.length < 2 || v.excepted) continue;
        const a = cMap.get(v.cells[0]);
        const b = cMap.get(v.cells[1]);
        if (!a || !b || a.lat === null || b.lat === null || a.lon === null || b.lon === null) continue;
        const pa = projectPt(a.lat, a.lon, w, h);
        const pb = projectPt(b.lat, b.lon, w, h);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = v.id === selection.violationId ? '#0f172a' : 'rgba(234,88,12,0.75)';
        ctx.lineWidth = v.id === selection.violationId ? 3 : 1.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Distance ruler
    if (rulerPts.length === 2) {
      const p1 = projectPt(rulerPts[0].lat, rulerPts[0].lon, w, h);
      const p2 = projectPt(rulerPts[1].lat, rulerPts[1].lon, w, h);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = '#0f52ba'; ctx.lineWidth = 2; ctx.stroke();
      const d = haversineMeters(rulerPts[0].lat, rulerPts[0].lon, rulerPts[1].lat, rulerPts[1].lon);
      ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(`${(d / 1000).toFixed(2)} km`, (p1.x + p2.x) / 2 + 6, (p1.y + p2.y) / 2 - 6);
    }
  }, [baseMap, project, visibleCells, bounds, paletteMode, radiusMode, showAreas, showVios, pan, zoom, kpiMap, selection, rulerPts, isDarkTheme]);

  const handleGeoJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text()) as { features?: GeoJSONFeature[] };
      if (Array.isArray(json.features)) onLoadGeoJson(f.name, json.features);
    } catch {
      // ignore invalid file
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-2 border-b border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#161617] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08]" role="group" aria-label="Base map engine">
            <button
              type="button"
              onClick={() => setBaseMap('google')}
              className={`h-6.5 px-3 rounded-full flex items-center gap-1.5 font-medium transition-all cursor-pointer ${
                baseMap === 'google'
                  ? 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] shadow-sm'
                  : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
              }`}
            >
              <Globe className="w-3 h-3" /> Google Maps
            </button>
            <button
              type="button"
              onClick={() => setBaseMap('offline')}
              className={`h-6.5 px-3 rounded-full flex items-center gap-1.5 font-medium transition-all cursor-pointer ${
                baseMap === 'offline'
                  ? 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] shadow-sm'
                  : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
              }`}
            >
              <Layers className="w-3 h-3" /> Offline Vector
            </button>
          </div>

          {baseMap === 'google' && (
            <>
              <select
                aria-label="Google Maps style"
                value={mapType}
                onChange={e => setMapType(e.target.value as GoogleMapTypeId)}
                className="h-7 px-2.5 border border-black/[0.1] dark:border-white/[0.12] rounded-full bg-white dark:bg-[#1d1d1f]"
              >
                <option value="hybrid">Hybrid</option>
                <option value="roadmap">Roadmap</option>
                <option value="satellite">Satellite</option>
                <option value="terrain">Terrain</option>
              </select>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={showSites} onChange={e => setShowSites(e.target.checked)} /> Site Pins
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={showSectors} onChange={e => setShowSectors(e.target.checked)} /> Sectors
              </label>
            </>
          )}

          <select aria-label="Radius mode" value={radiusMode} onChange={e => setRadiusMode(e.target.value as 'adaptive' | 'urban' | 'suburban')} className="h-7 px-2.5 border border-black/[0.1] dark:border-white/[0.12] rounded-full bg-white dark:bg-[#1d1d1f]">
            <option value="adaptive">Adaptive radius</option><option value="urban">Urban (400m)</option><option value="suburban">Suburban (800m)</option>
          </select>
          <select aria-label="Color palette" value={paletteMode} onChange={e => setPaletteMode(e.target.value as 'traffic' | 'colorblind')} className="h-7 px-2.5 border border-black/[0.1] dark:border-white/[0.12] rounded-full bg-white dark:bg-[#1d1d1f]">
            <option value="traffic">Traffic-light</option><option value="colorblind">Color-blind safe</option>
          </select>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showAreas} onChange={e => setShowAreas(e.target.checked)} /> Areas</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={showVios} onChange={e => setShowVios(e.target.checked)} /> Violations</label>
          <button
            type="button"
            onClick={() => { setRulerMode(!rulerMode); setRulerPts([]); }}
            className={`h-7 px-2 border rounded ${rulerMode ? 'border-[var(--rnis-accent)] text-[var(--rnis-accent)] font-medium' : 'border-slate-200 dark:border-slate-700'}`}
          >
            {rulerMode ? 'Ruler ON' : 'Ruler'}
          </button>
          <label className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
            <Upload className="w-3 h-3" /> GeoJSON
            <input type="file" accept=".geojson,.json" className="hidden" onChange={handleGeoJsonFile} />
          </label>
        </div>

        <div className="flex items-center gap-1">
          {baseMap === 'google' ? (
            <button
              type="button"
              onClick={() => setFitTrigger(n => n + 1)}
              className="h-7 px-2.5 border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Fit all sites in view"
            >
              <Maximize2 className="w-3 h-3" /> Fit All Sites
            </button>
          ) : (
            <>
              <button type="button" aria-label="Zoom in" onClick={() => setZoom(z => Math.min(8, z * 1.3))} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><ZoomIn className="w-3.5 h-3.5" /></button>
              <button type="button" aria-label="Zoom out" onClick={() => setZoom(z => Math.max(0.5, z / 1.3))} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><ZoomOut className="w-3.5 h-3.5" /></button>
              <button type="button" aria-label="Reset view" onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); }} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><RotateCcw className="w-3.5 h-3.5" /></button>
            </>
          )}
        </div>
      </div>

      {baseMap === 'google' ? (
        <div className="relative flex-1 min-h-[420px]">
          <GoogleSitesMap
            project={project}
            filters={filters}
            selection={selection}
            paletteMode={paletteMode}
            radiusMode={radiusMode}
            mapType={mapType}
            showSites={showSites}
            showSectors={showSectors}
            showAreas={showAreas}
            showVios={showVios}
            rulerMode={rulerMode}
            fitTrigger={fitTrigger}
            onSelectSite={onSelectSite}
            onSelectCell={onSelectCell}
            onOpenSite360={onOpenSite360}
            onSwitchToOffline={() => setBaseMap('offline')}
          />

          <div className="absolute bottom-9 left-3 z-10 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded p-2.5 text-[11px] space-y-1 max-w-xs shadow-sm">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Google Maps ({visibleSiteCount} sites · {visibleCells.length} cells)
            </div>
            <div className="text-slate-500">Click any site pin for summary &amp; Site 360. Ring symbols are schematic, not RF coverage.</div>
            {project.problemAreas.filter(p => p.spatialClass === 'Area').slice(0, 2).map(pa => (
              <button type="button" key={pa.id} onClick={() => onSelectArea(pa.id)} className="block text-left text-red-600 dark:text-red-400 underline">
                Select {pa.title}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="relative flex-1 min-h-[380px]">
          <canvas
            ref={canvasRef}
            data-testid="rnis-map-canvas"
            className={`w-full h-full block ${rulerMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
            onWheel={(e) => {
              e.preventDefault();
              setZoom(z => Math.max(0.5, Math.min(10, z * (e.deltaY < 0 ? 1.15 : 0.87))));
            }}
            onMouseDown={(e) => {
              dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y, moved: false };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.active || rulerMode) return;
              const dx = e.clientX - dragRef.current.sx;
              const dy = e.clientY - dragRef.current.sy;
              if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
              setPan({ x: dragRef.current.px + dx, y: dragRef.current.py + dy });
            }}
            onMouseUp={(e) => {
              const moved = dragRef.current.moved;
              dragRef.current.active = false;
              if (moved) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const mx = e.clientX - rect.left;
              const my = e.clientY - rect.top;
              if (rulerMode) {
                const geo = unprojectPt(mx, my, rect.width, rect.height);
                setRulerPts(prev => prev.length >= 2 ? [geo] : [...prev, geo]);
                return;
              }
              // Hit test nearest cell ring
              let best: { cellKey: string; dist: number } | null = null;
              for (const t of hitTargetsRef.current) {
                const d = Math.hypot(t.x - mx, t.y - my);
                if (d <= 16 && (!best || d < best.dist)) best = { cellKey: t.cellKey, dist: d };
              }
              if (best) onSelectCell(best.cellKey);
            }}
          />

          {/* Quick area chips bottom-left */}
          <div className="absolute bottom-3 left-3 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded p-2.5 text-[11px] space-y-1 max-w-xs">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Offline Vector Map ({visibleCells.length} cells)</div>
            <div className="text-slate-500">Ring mode: low band outside, high inside. Symbols only, not RF coverage.</div>
            {project.problemAreas.filter(p => p.spatialClass === 'Area').slice(0, 2).map(pa => (
              <button type="button" key={pa.id} onClick={() => onSelectArea(pa.id)} className="block text-left text-red-600 dark:text-red-400 underline">
                Select {pa.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

