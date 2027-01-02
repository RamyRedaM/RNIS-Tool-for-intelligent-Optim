import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cellMatches } from '../components/TopFilter';
import { ZoomIn, ZoomOut, RotateCcw, Upload, Globe, Layers, Maximize2 } from 'lucide-react';
import type { RnisConfig } from '../../config/defaults';
import { buildSectorRingPolygon, computeAdaptiveSiteRadii, geoJsonLines, haversineMeters, robustBounds } from '../../geo/geodesy';
import { bandApproxFreqMHz } from '../../model/bands';
import { computeCellRingRadii, getPalette } from '../../export/kmlExporter';
import { canUseGoogleMaps, googleMapsBuild, GoogleSitesMap, type GoogleMapTypeId } from '../components/GoogleSitesMap';
import { getMapsKey, hasBuiltInKey, switchGoogle } from '../components/mapsKey';
import { MapsKeyPanel } from '../components/MapsKeyPanel';
import type { GeoJSONFeature, ProjectState } from '../../model/types';
import type { AppFilters, SelectionState } from '../types';

interface MapViewProps {
  project: ProjectState;
  config: RnisConfig;
  onError: (message: string) => void;
  filters: AppFilters;
  selection: SelectionState;
  onSelectSite?: (siteKey: string) => void;
  onSelectCell: (cellKey: string) => void;
  onSelectArea: (areaId: string) => void;
  onOpenSite360?: (siteKey: string) => void;
  onLoadGeoJson: (name: string, features: GeoJSONFeature[]) => void;
}

const MapLegend: React.FC<{ palette: 'traffic' | 'colorblind'; kpiName: string }> = ({ palette, kpiName }) => {
  const p = getPalette(palette);
  return (
    <div className="pt-1 space-y-1">
      <div className="font-medium">{kpiName}</div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
        {([['Good', p.good], ['Warning', p.warning], ['Bad', p.bad], ['Critical', p.critical], ['Low samples', p.lowSamples], ['No data', p.noData]] as const).map(([l, c]) => <span key={l} className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}
      </div>
    </div>
  );
};

/**
 * Sites Map View:
 * - Interactive Google Maps base layer (site pins, InfoWindow, RF sector rings, hulls, violations, ruler) when online with API key.
 * - Built-in Offline Vector HTML5 Canvas fallback (zero external tiles) with identical ring geometry & palette as KML/KMZ export.
 */
export const MapView: React.FC<MapViewProps> = ({
  project,
  config,
  onError,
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
  const [askKey, setAskKey] = useState(false);
  const openGoogle = () => { if (!getMapsKey()) { setAskKey(true); return; } switchGoogle(true); setAskKey(false); setBaseMap('google'); };
  const openOffline = () => { if (!hasBuiltInKey()) switchGoogle(false); setAskKey(false); setBaseMap('offline'); };
  const [mapType, setMapType] = useState<GoogleMapTypeId>('hybrid');
  const [showSites, setShowSites] = useState(true);
  const [showSectors, setShowSectors] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [paletteMode, setPaletteMode] = useState<'traffic' | 'colorblind'>(config.ui.defaultPalette === 'colorblind' ? 'colorblind' : 'traffic');
  const [radiusMode, setRadiusMode] = useState<'adaptive' | 'urban' | 'suburban' | 'rural'>(config.ui.defaultRadiusMode);
  const [showAreas, setShowAreas] = useState(true);
  const [showVios, setShowVios] = useState(false);
  const [rulerMode, setRulerMode] = useState(false);
  const [rulerPts, setRulerPts] = useState<{ lat: number; lon: number }[]>([]);
  /** Map centre and zoom. Zoom 1 shows the whole network. */
  const [view, setView] = useState<{ lat: number; lon: number; zoom: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [isDarkTheme, setIsDarkTheme] = useState(() => document.documentElement.classList.contains('dark'));
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; lat: number; lon: number; moved: boolean }>({ active: false, sx: 0, sy: 0, lat: 0, lon: 0, moved: false });
  const hitTargetsRef = useRef<{ cellKey: string; path: Path2D }[]>([]);

  useEffect(() => {
    const sync = () => setIsDarkTheme(document.documentElement.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const techCells = useMemo(
    () => project.cells.filter(c => c.lat !== null && c.lon !== null && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 && (filters.tech === 'ALL' || c.tech === filters.tech)),
    [project.cells, filters.tech]
  );

  const visibleCells = useMemo(() => (filters.search.trim() ? techCells.filter(c => cellMatches(c, filters)) : techCells), [techCells, filters]);
  const visibleSiteCount = useMemo(() => new Set(visibleCells.map(c => c.siteKey)).size, [visibleCells]);

  const { bounds, outside } = useMemo(
    () => robustBounds(techCells.map(c => ({ lat: c.lat!, lon: c.lon! }))) ?? { bounds: { minLat: config.countryBounds.latMin, maxLat: config.countryBounds.latMax, minLon: config.countryBounds.lonMin, maxLon: config.countryBounds.lonMax }, outside: 0 },
    [techCells, config.countryBounds]
  );
  const home = { lat: (bounds.minLat + bounds.maxLat) / 2, lon: (bounds.minLon + bounds.maxLon) / 2, zoom: 1 };
  const cur = view ?? home;
  const cosLat = Math.max(0.1, Math.cos((home.lat * Math.PI) / 180));
  const pxPerDeg = (w: number, h: number) => Math.min((h * 0.92) / Math.max(1e-6, bounds.maxLat - bounds.minLat), (w * 0.92) / Math.max(1e-6, (bounds.maxLon - bounds.minLon) * cosLat)) * cur.zoom;
  const zoomBy = (f: number) => setView({ ...cur, zoom: Math.max(0.2, Math.min(500, cur.zoom * f)) });

  // Follow the selection made here or on another screen
  useEffect(() => {
    const area = project.problemAreas.find(p => p.id === selection.problemAreaId);
    if (area && area.hullPolygon.length > 2) {
      const lats = area.hullPolygon.map(p => p[1]), lons = area.hullPolygon.map(p => p[0]);
      const span = Math.max(Math.max(...lats) - Math.min(...lats), (Math.max(...lons) - Math.min(...lons)) * cosLat, 0.005);
      const full = Math.max(bounds.maxLat - bounds.minLat, (bounds.maxLon - bounds.minLon) * cosLat);
      setView({ lat: area.center[0], lon: area.center[1], zoom: Math.max(1, Math.min(200, full / span / 2)) });
      return;
    }
    const vio = project.violations.find(v => v.id === selection.violationId);
    const c = project.cells.find(x => x.cellKey === (selection.cellKey ?? vio?.cells[0]));
    const s = c ?? project.sites.find(x => x.siteKey === selection.siteKey);
    if (!s || s.lat === null || s.lon === null || Math.abs(s.lat) > 90) return;
    const { lat, lon } = s;
    setView(prev => {
      const p = prev ?? home;
      const canvas = canvasRef.current;
      if (prev && canvas) { // already in view: do not move the map under the pointer
        const k = pxPerDeg(canvas.clientWidth, canvas.clientHeight);
        if (Math.abs((lon - p.lon) * cosLat * k) < canvas.clientWidth * 0.45 && Math.abs((lat - p.lat) * k) < canvas.clientHeight * 0.45) return prev;
      }
      return { lat, lon, zoom: Math.max(p.zoom, Math.min(200, (Math.max(bounds.maxLat - bounds.minLat, 0.01)) / 0.03)) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.siteKey, selection.cellKey, selection.problemAreaId, selection.violationId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => setSize({ w: canvas.clientWidth, h: canvas.clientHeight }));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [baseMap]);

  const siteRadii = useMemo(() => computeAdaptiveSiteRadii(project.sites, radiusMode), [project.sites, radiusMode]);
  const allBands = useMemo(() => [...new Set(visibleCells.map(c => c.band))].sort((a, b) => bandApproxFreqMHz(a) - bandApproxFreqMHz(b)), [visibleCells]);

  const kpiMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of project.kpiSummaries) {
      if (s.kpiId === filters.kpiId) m.set(s.cellKey, s.status);
    }
    return m;
  }, [project.kpiSummaries, filters.kpiId]);

  const projectPt = (lat: number, lon: number, w: number, h: number) => {
    const k = pxPerDeg(w, h);
    return { x: w / 2 + (lon - cur.lon) * cosLat * k, y: h / 2 - (lat - cur.lat) * k };
  };
  const unprojectPt = (x: number, y: number, w: number, h: number) => {
    const k = pxPerDeg(w, h);
    return { lat: cur.lat - (y - h / 2) / k, lon: cur.lon + (x - w / 2) / (cosLat * k) };
  };

  // React attaches wheel listeners as passive, so the page would scroll as well
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e) => {
    e.preventDefault();
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const f = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    const zoom = Math.max(0.2, Math.min(500, cur.zoom * f));
    const g = unprojectPt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    const k = cur.zoom / zoom;
    setView({ lat: g.lat + (cur.lat - g.lat) * k, lon: g.lon + (cur.lon - g.lon) * k, zoom }); // the point under the pointer stays in place
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    canvas.addEventListener('wheel', h, { passive: false });
    return () => canvas.removeEventListener('wheel', h);
  }, [baseMap]);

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
        {
          for (const ring of geoJsonLines(feat.geometry)) {
            ctx.beginPath();
            ring.forEach(([lo, la], idx) => {
              const p = projectPt(la, lo, w, h);
              if (idx === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
            });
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
    const hits: { cellKey: string; path: Path2D }[] = [];
    const dots = new Map<string, number>();

    for (const c of visibleCells) {
      const outer = siteRadii.get(c.siteKey) ?? 400;
      const { innerM, outerM } = computeCellRingRadii(c, allBands, outer);
      const st = kpiMap.get(c.cellKey) || 'no_data';
      const isSel = c.cellKey === selection.cellKey;

      const centre = projectPt(c.lat!, c.lon!, w, h);
      const reachPx = (outerM / 111320) * pxPerDeg(w, h);
      if (centre.x < -reachPx || centre.y < -reachPx || centre.x > w + reachPx || centre.y > h + reachPx) continue;
      if (reachPx < 4) {
        // Zoomed far out: a sector would be smaller than a pixel, so draw a dot and keep problem cells visible
        const bad = st === 'critical' || st === 'bad';
        if (bad || !dots.has(c.siteKey)) { const r = bad ? 4 : 2.5; ctx.fillStyle = colorFor(st); ctx.fillRect(centre.x - r / 2, centre.y - r / 2, r, r); if (bad) dots.set(c.siteKey, 1); else dots.set(c.siteKey, 0); }
        continue;
      }
      const ring = buildSectorRingPolygon(c.lat!, c.lon!, c.azimuthDeg, c.beamwidthDeg, innerM, outerM, c.isOmni, 10);
      const path = new Path2D();
      ring.forEach(([lo, la], idx) => {
        const p = projectPt(la, lo, w, h);
        if (idx === 0) path.moveTo(p.x, p.y); else path.lineTo(p.x, p.y);
      });
      path.closePath();
      ctx.fillStyle = c.azimuthDeg === null && !c.isOmni ? '#f59e0b' : colorFor(st);
      ctx.globalAlpha = isSel ? 0.95 : 0.72;
      ctx.fill(path);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = isSel ? (isDark ? '#ffffff' : '#0f172a') : (c.azimuthDeg === null ? '#dc2626' : (isDark ? '#1e293b' : '#ffffff'));
      ctx.lineWidth = isSel ? 2 : 0.75;
      ctx.stroke(path);

      hits.push({ cellKey: c.cellKey, path });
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
  }, [baseMap, project, visibleCells, bounds, paletteMode, siteRadii, allBands, showAreas, showVios, view, size, kpiMap, selection, rulerPts, isDarkTheme]);

  const handleGeoJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const json = JSON.parse(await f.text()) as { type?: string; features?: GeoJSONFeature[]; geometry?: unknown };
      const all = Array.isArray(json.features) ? json.features : json.type === 'Feature' ? [json as unknown as GeoJSONFeature] : [{ type: 'Feature', properties: {}, geometry: json } as unknown as GeoJSONFeature];
      const usable = all.filter(x => geoJsonLines(x.geometry).length > 0);
      if (!usable.length) onError(`${f.name} contains no line or polygon in GeoJSON format.`); else onLoadGeoJson(f.name, usable);
    } catch {
      onError(`${f.name} is not a valid GeoJSON file.`);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-2 border-b border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#161617] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {googleMapsBuild && <div className="inline-flex p-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08]" role="group" aria-label="Base map engine">
            <button
              type="button"
              aria-pressed={baseMap === 'google'}
              onClick={openGoogle}
              className={`h-6.5 px-3 rounded-full flex items-center gap-1.5 font-medium transition-all cursor-pointer ${
                baseMap === 'google'
                  ? 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] shadow-sm'
                  : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
              }`}
            >
              <Globe className="w-3 h-3" /> Satellite (Google)
            </button>
            <button
              type="button"
              aria-pressed={baseMap === 'offline'}
              onClick={openOffline}
              className={`h-6.5 px-3 rounded-full flex items-center gap-1.5 font-medium transition-all cursor-pointer ${
                baseMap === 'offline'
                  ? 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] shadow-sm'
                  : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
              }`}
            >
              <Layers className="w-3 h-3" /> Offline Vector
            </button>
          </div>}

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
              {!hasBuiltInKey() && <button type="button" onClick={() => setAskKey(true)} className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded">API key</button>}
            </>
          )}

          <select aria-label="Radius mode" value={radiusMode} onChange={e => setRadiusMode(e.target.value as 'adaptive' | 'urban' | 'suburban' | 'rural')} className="h-7 px-2.5 border border-black/[0.1] dark:border-white/[0.12] rounded-full bg-white dark:bg-[#1d1d1f]">
            <option value="adaptive">Adaptive radius</option><option value="urban">Urban (400m)</option><option value="suburban">Suburban (800m)</option><option value="rural">Rural (1500m)</option>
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
              <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.4)} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><ZoomIn className="w-3.5 h-3.5" /></button>
              <button type="button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.4)} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><ZoomOut className="w-3.5 h-3.5" /></button>
              <button type="button" aria-label="Reset view" onClick={() => setView(null)} className="h-7 w-7 border border-slate-200 dark:border-slate-700 rounded flex items-center justify-center"><RotateCcw className="w-3.5 h-3.5" /></button>
            </>
          )}
        </div>
      </div>

      {baseMap === 'google' ? (
        <div className="relative flex-1 min-h-[420px]">
          {askKey && <MapsKeyPanel onReady={openGoogle} onCancel={() => { setAskKey(false); if (!getMapsKey()) openOffline(); }} />}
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
            onSwitchToOffline={openOffline}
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
          {askKey && <MapsKeyPanel onReady={openGoogle} onCancel={() => setAskKey(false)} />}
          <canvas
            ref={canvasRef}
            data-testid="rnis-map-canvas"
            className={`w-full h-full block ${rulerMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
            onMouseDown={(e) => {
              dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, lat: cur.lat, lon: cur.lon, moved: false };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.active || rulerMode) return;
              const dx = e.clientX - dragRef.current.sx;
              const dy = e.clientY - dragRef.current.sy;
              if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
              const k = pxPerDeg(e.currentTarget.clientWidth, e.currentTarget.clientHeight);
              setView({ zoom: cur.zoom, lat: dragRef.current.lat + dy / k, lon: dragRef.current.lon - dx / (cosLat * k) });
            }}
            onMouseLeave={() => { dragRef.current.active = false; }}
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
              const ctx = e.currentTarget.getContext('2d')!;
              const dpr = window.devicePixelRatio || 1;
              // Last drawn is on top
              const best = [...hitTargetsRef.current].reverse().find(q => ctx.isPointInPath(q.path, mx * dpr, my * dpr));
              if (best) onSelectCell(best.cellKey);
            }}
          />

          {/* Quick area chips bottom-left */}
          <div className="absolute bottom-3 left-3 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded p-2.5 text-[11px] space-y-1 max-w-xs">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Offline Vector Map ({visibleCells.length} cells)</div>
            {filters.search.trim() && <div className="text-slate-500">Only cells that match "{filters.search.trim()}"</div>}
            <div className="text-slate-500">Low bands outside, high bands inside. Symbols only, not RF coverage.</div>
            {!googleMapsBuild && <div className="text-slate-500">For satellite imagery, use the online map edition of this tool, or export a KMZ for Google Earth.</div>}
            {outside > 0 && <div className="text-amber-600">{outside} cell(s) lie far away from the network. Check their coordinates.</div>}
            <MapLegend palette={paletteMode} kpiName={config.kpiCatalog.find(k => k.id === filters.kpiId)?.name ?? 'KPI'} />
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

