import { convexHullBuffered, haversineMeters, pointInPolygon, SpatialGridIndex } from '../geo/geodesy';
import { isValueBad } from './kpiEngine';
import type { Cell, KpiCellSummary, KpiSeriesPoint, ProblemArea, Site, SpatialClass } from '../model/types';
import type { KpiCatalogEntry } from '../config/defaults';
import { uid } from '../core/security';

/**
 * Spatial Degradation Classification (Section 14):
 * - Clusters PHYSICAL SITES, not cells!
 * - DBSCAN minPts = 3, default eps = 1.5 * median distance to 3rd nearest site (clamped 0.5–8 km).
 * - Computes convex hull (+200 m buffer) and degraded share = degradedSites / totalSitesWithKpiInHull.
 * - Order: Layer-wide -> Area -> Small group -> Single site -> Single sector -> Single cell.
 */

export function classifyProblemAreas(
  sites: Site[],
  cells: Cell[],
  summaries: KpiCellSummary[],
  catalog: KpiCatalogEntry[],
  options: { clusterMinSites?: number; clusterDegradedShare?: number; layerWideShare?: number; layerWideMinClusters?: number; epsOverrideKm?: number } = {},
  points: KpiSeriesPoint[] = []
): ProblemArea[] {
  const minPts = options.clusterMinSites ?? 3;
  const minDegShare = options.clusterDegradedShare ?? 0.4;
  const layerShare = options.layerWideShare ?? 0.3;
  const layerMinClusters = options.layerWideMinClusters ?? 3;

  const siteByKey = new Map<string, Site>();
  for (const s of sites) siteByKey.set(s.siteKey, s);
  const cellByKey = new Map<string, Cell>();
  for (const c of cells) cellByKey.set(c.cellKey, c);
  const kpiById = new Map<string, KpiCatalogEntry>();
  for (const k of catalog) kpiById.set(k.id, k);

  // Degraded summaries (bad or critical)
  const isDegraded = (s: KpiCellSummary) => s.degraded ?? (s.status === 'bad' || s.status === 'critical');
  const degraded = summaries.filter(isDegraded);
  if (degraded.length === 0) return [];

  // Map sites that have ANY valid KPI data
  const sitesWithKpi = new Set<string>();
  for (const s of summaries) {
    if (s.status !== 'no_data' && s.status !== 'low_samples') {
      const c = cellByKey.get(s.cellKey);
      if (c) sitesWithKpi.add(c.siteKey);
    }
  }

  // Group degraded cells by siteKey
  const degCellsBySite = new Map<string, { cell: Cell; summary: KpiCellSummary }[]>();
  for (const s of degraded) {
    const c = cellByKey.get(s.cellKey);
    if (!c) continue;
    const arr = degCellsBySite.get(c.siteKey) || [];
    arr.push({ cell: c, summary: s });
    degCellsBySite.set(c.siteKey, arr);
  }

  // Calculate adaptive eps from median distance to 3rd nearest site (clamped 500m..8000m)
  const validSites = sites.filter((s): s is Site & { lat: number; lon: number } => s.lat !== null && s.lon !== null && sitesWithKpi.has(s.siteKey));
  let epsM = 1800;
  if (options.epsOverrideKm && options.epsOverrideKm > 0) {
    epsM = options.epsOverrideKm * 1000;
  } else if (validSites.length >= 4) {
    const grid = new SpatialGridIndex<Site & { lat: number; lon: number }>(0.05);
    for (const s of validSites) grid.insert(s.lat, s.lon, s);
    const thirdDists: number[] = [];
    for (const s of validSites) {
      for (const radius of [3000, 12000, 50000]) {
        const dists = grid.queryRadius(s.lat, s.lon, radius).filter(o => o !== s).map(o => haversineMeters(s.lat, s.lon, o.lat, o.lon)).sort((a, b) => a - b);
        if (dists.length >= 3) { thirdDists.push(dists[2]); break; }
      }
    }
    thirdDists.sort((a, b) => a - b);
    const med = thirdDists[Math.floor(thirdDists.length / 2)] ?? 1200;
    epsM = Math.max(500, Math.min(8000, med * 1.5));
  }

  const areas: ProblemArea[] = [];

  const computeFactors = (clusterSiteKeys: Set<string>, clusterCells: Cell[]) => {
    const insideBands = new Map<string, number>();
    const insideTacs = new Map<string, number>();
    for (const c of clusterCells) {
      insideBands.set(c.band, (insideBands.get(c.band) || 0) + 1);
      const tac = c.lte?.tac || c.nr?.tac || c.umts?.lac || '';
      if (tac) insideTacs.set(tac, (insideTacs.get(tac) || 0) + 1);
    }
    const factors: ProblemArea['commonFactors'] = [];
    const totalIn = Math.max(1, clusterCells.length);
    const outsideCells = cells.filter(c => !clusterSiteKeys.has(c.siteKey));
    const totalOut = Math.max(1, outsideCells.length);

    const topBand = [...insideBands.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topBand) {
      const outCnt = outsideCells.filter(c => c.band === topBand[0]).length;
      factors.push({ factor: 'Carrier Band', value: topBand[0], insideShare: Number((topBand[1] / totalIn).toFixed(2)), outsideShare: Number((outCnt / totalOut).toFixed(2)) });
    }
    const topTac = [...insideTacs.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topTac) {
      const outCnt = outsideCells.filter(c => (c.lte?.tac || c.nr?.tac || c.umts?.lac) === topTac[0]).length;
      factors.push({ factor: 'TAC / LAC', value: topTac[0], insideShare: Number((topTac[1] / totalIn).toFixed(2)), outsideShare: Number((outCnt / totalOut).toFixed(2)) });
    }
    return factors;
  };

  const checklistFor = (cls: SpatialClass): string[] => {
    switch (cls) {
      case 'Layer-wide': return ['Check recent software upgrade or feature rollout on this carrier layer', 'Audit network-wide parameter template changes', 'Compare before/after KPI trend across regions'];
      case 'Area': return ['Check shared transport hub, core gateway or power outage', 'Check external interference or TDD sync drift across area', 'Review area-wide TAC/cluster parameter consistency'];
      case 'Small group': return ['Inspect mutual interference (PCI/RSI clash)', 'Verify neighbour relations and one-way links', 'Check shared microwave or fibre hop'];
      case 'Single site': return ['Inspect site baseband hardware, power and transmission alarms', 'Verify GPS / sync lock status', 'Review site-level configuration changes'];
      case 'Single sector': return ['Check antenna, feeder, RET tilt and azimuth alignment', 'Screen for physical obstruction or sector swap', 'Compare multi-band carriers on this sector'];
      case 'Single cell': return ['Check cell-level PCI, RSI, power and mobility parameters', 'Inspect configured neighbours and blocked handovers', 'Verify radio module alarms'];
    }
  };

  // Onset is read from the KPI series: the start of the latest unbroken run of bad periods for each cell
  const series = new Map<string, KpiSeriesPoint[]>();
  const degradedKeys = new Set(degraded.map(s => `${s.cellKey}|${s.kpiId}`));
  for (const p of points) {
    const k = `${p.cellKey}|${p.kpiId}`;
    if (!degradedKeys.has(k)) continue;
    const arr = series.get(k);
    if (arr) arr.push(p); else series.set(k, [p]);
  }
  const onsetFor = (cellKeys: Iterable<string>, kpiId: string): { onsetTime: string; simultaneousOnset: boolean } => {
    const kpi = kpiById.get(kpiId);
    const starts: string[] = [];
    let fromStart = 0;
    for (const ck of cellKeys) {
      const pts = (series.get(`${ck}|${kpiId}`) ?? []).slice().sort((a, b) => a.ts.localeCompare(b.ts));
      if (!pts.length || !kpi) continue;
      const bad = pts.map(p => {
        const v = p.num != null && p.den != null && p.den > 0 ? (100 * p.num) / p.den : p.value;
        return v !== null && v !== undefined && isValueBad(v, kpi);
      });
      let i = bad.lastIndexOf(true);
      if (i < 0) continue;
      while (i > 0 && bad[i - 1]) i--;
      starts.push(pts[i].ts);
      if (i === 0) fromStart++;
    }
    if (!starts.length) return { onsetTime: 'Not available from the loaded KPI data', simultaneousOnset: false };
    const freq = new Map<string, number>();
    for (const s of starts) freq.set(s, (freq.get(s) ?? 0) + 1);
    const [ts, n] = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const label = ts.replace('T', ' ').replace(/:00(\.000)?Z$/, ' UTC');
    return { onsetTime: fromStart > starts.length / 2 ? `Already degraded at the first sample (${label})` : `${label} (${n} of ${starts.length} cells)`, simultaneousOnset: starts.length > 1 && n / starts.length >= 0.6 };
  };

  // Detect Layer-wide issues first (>= 30% of carrier layer degraded on same KPI in >= 3 separate clusters)
  const layerDegraded = new Map<string, Set<string>>();
  for (const s of degraded) {
    const c = cellByKey.get(s.cellKey);
    if (!c) continue;
    const key = `${c.band}|${s.kpiId}`;
    const set = layerDegraded.get(key) || new Set();
    set.add(c.cellKey);
    layerDegraded.set(key, set);
  }
  const layerReportedKeys = new Set<string>();
  // Count cells with a valid KPI per carrier layer once, not once per layer and cell
  const layerTotals = new Map<string, number>();
  for (const s of summaries) {
    if (s.status === 'no_data' || s.status === 'low_samples') continue;
    const c = cellByKey.get(s.cellKey);
    if (c) layerTotals.set(`${c.band}|${s.kpiId}`, (layerTotals.get(`${c.band}|${s.kpiId}`) ?? 0) + 1);
  }
  /** Separate groups of affected sites on the ground, so the test does not depend on cluster names in the CSDB. */
  const groundGroups = (keys: string[]): number => {
    const pts = [...new Set(keys)].map(k => siteByKey.get(k)).filter((s): s is Site & { lat: number; lon: number } => Boolean(s && s.lat !== null && s.lon !== null));
    const g = new SpatialGridIndex<string>(0.05);
    for (const p of pts) g.insert(p.lat, p.lon, p.siteKey);
    const seen = new Set<string>();
    let groups = 0;
    for (const p of pts) {
      if (seen.has(p.siteKey)) continue;
      groups++;
      const stack = [p]; seen.add(p.siteKey);
      while (stack.length) {
        const cur = stack.pop()!;
        for (const nk of g.queryRadius(cur.lat, cur.lon, epsM)) if (!seen.has(nk)) { seen.add(nk); stack.push(siteByKey.get(nk) as Site & { lat: number; lon: number }); }
      }
    }
    return groups;
  };
  for (const [key, cellSet] of layerDegraded.entries()) {
    const [band, kpiId] = key.split('|');
    const totalOnBand = layerTotals.get(key) ?? 0;
    if (totalOnBand >= 10 && cellSet.size / totalOnBand >= layerShare) {
      const affectedCells = [...cellSet].map(ck => cellByKey.get(ck)!).filter(Boolean);
      const named = new Set(affectedCells.map(c => c.cluster || c.region).filter(n => n && n !== 'Imported'));
      if (Math.max(named.size, groundGroups(affectedCells.map(c => c.siteKey))) >= layerMinClusters) {
        const siteKeys = [...new Set(affectedCells.map(c => c.siteKey))];
        const pts = siteKeys.map(sk => siteByKey.get(sk)).filter((s): s is Site & { lat: number; lon: number } => Boolean(s && s.lat !== null && s.lon !== null));
        const cLat = pts.reduce((a, p) => a + p.lat, 0) / Math.max(1, pts.length);
        const cLon = pts.reduce((a, p) => a + p.lon, 0) / Math.max(1, pts.length);
        const kpiName = kpiById.get(kpiId)?.name || kpiId;
        layerReportedKeys.add(key);
        areas.push({
          id: uid('pa'),
          spatialClass: 'Layer-wide',
          title: `Layer-wide ${band} - ${kpiName} (${Math.round((cellSet.size / totalOnBand) * 100)}% degraded)`,
          dominantKpiId: kpiId,
          dominantKpiName: kpiName,
          tech: affectedCells[0]?.tech || 'Mixed',
          siteKeys,
          cellKeys: [...cellSet],
          hullPolygon: convexHullBuffered(pts.map(p => [p.lat, p.lon]), 250),
          center: [cLat, cLon],
          degradedSites: siteKeys.length,
          totalSitesInHull: new Set(cells.filter(c => c.band === band).map(c => c.siteKey)).size,
          degradedShare: Number((cellSet.size / totalOnBand).toFixed(2)),
          ...onsetFor(cellSet, kpiId),
          commonFactors: computeFactors(new Set(siteKeys), affectedCells),
          checklist: checklistFor('Layer-wide'),
        });
      }
    }
  }

  // Cells already explained by a layer-wide issue do not also form site clusters
  const remaining = (sk: string) => (degCellsBySite.get(sk) ?? []).filter(it => !layerReportedKeys.has(`${it.cell.band}|${it.summary.kpiId}`));

  // Build degraded site points
  const degSites = [...degCellsBySite.keys()]
    .filter(sk => remaining(sk).length > 0)
    .map(sk => siteByKey.get(sk))
    .filter((s): s is Site & { lat: number; lon: number } => Boolean(s && s.lat !== null && s.lon !== null));

  // DBSCAN on physical site points
  const visited = new Set<string>();
  const clustered = new Set<string>();
  const clusters: (Site & { lat: number; lon: number })[][] = [];
  const noise: (Site & { lat: number; lon: number })[] = [];

  const degGrid = new SpatialGridIndex<Site & { lat: number; lon: number }>(0.05);
  for (const s of degSites) degGrid.insert(s.lat, s.lon, s);
  const regionQuery = (pt: Site & { lat: number; lon: number }) => degGrid.queryRadius(pt.lat, pt.lon, epsM);

  for (const s of degSites) {
    if (visited.has(s.siteKey)) continue;
    visited.add(s.siteKey);
    const nbrs = regionQuery(s);
    if (nbrs.length < minPts) {
      noise.push(s);
    } else {
      const cluster: (Site & { lat: number; lon: number })[] = [];
      const queue = [...nbrs];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (!visited.has(cur.siteKey)) {
          visited.add(cur.siteKey);
          const curNbrs = regionQuery(cur);
          if (curNbrs.length >= minPts) {
            for (const nn of curNbrs) {
              if (!visited.has(nn.siteKey)) queue.push(nn);
            }
          }
        }
        if (!clustered.has(cur.siteKey)) {
          clustered.add(cur.siteKey);
          cluster.push(cur);
        }
      }
      clusters.push(cluster);
    }
  }

  // Classify multi-site DBSCAN clusters
  for (const cl of clusters) {
    const hull = convexHullBuffered(cl.map(s => [s.lat, s.lon]), 200);
    // Count ALL sites with KPI data inside the hull (prevents false-area in dense networks!)
    const totalInHull = validSites.filter(vs => pointInPolygon(vs.lat, vs.lon, hull)).length;
    const degShare = cl.length / Math.max(cl.length, totalInHull);
    const spatialClass: SpatialClass = cl.length >= minPts && degShare >= minDegShare ? 'Area' : 'Small group';

    const clCells: Cell[] = [];
    const kpiCounts = new Map<string, number>();
    for (const s of cl) {
      for (const item of remaining(s.siteKey)) {
        clCells.push(item.cell);
        kpiCounts.set(item.summary.kpiId, (kpiCounts.get(item.summary.kpiId) || 0) + 1);
      }
    }
    if (clCells.length === 0) continue;

    const domKpiId = [...kpiCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const domKpiName = kpiById.get(domKpiId)?.name || domKpiId;
    const cLat = cl.reduce((a, p) => a + p.lat, 0) / cl.length;
    const cLon = cl.reduce((a, p) => a + p.lon, 0) / cl.length;
    const techs = new Set(clCells.map(c => c.tech));
    const skSet = new Set(cl.map(s => s.siteKey));

    areas.push({
      id: uid('pa'),
      spatialClass,
      title: spatialClass === 'Area'
        ? `Area: ${cl.length} sites (${Math.round(degShare * 100)}% of ${totalInHull}) - ${domKpiName}`
        : `Small group: ${cl.length} degraded of ${totalInHull} sites in hull (below ${Math.round(minDegShare * 100)}% area test)`,
      dominantKpiId: domKpiId,
      dominantKpiName: domKpiName,
      tech: techs.size === 1 ? [...techs][0] : 'Mixed',
      siteKeys: [...skSet],
      cellKeys: [...new Set(clCells.map(c => c.cellKey))],
      hullPolygon: hull,
      center: [cLat, cLon],
      degradedSites: cl.length,
      totalSitesInHull: totalInHull,
      degradedShare: Number(degShare.toFixed(2)),
      ...onsetFor(new Set(clCells.map(c => c.cellKey)), domKpiId),
      commonFactors: computeFactors(skSet, clCells),
      checklist: checklistFor(spatialClass),
    });
  }

  // Degraded sites without coordinates cannot be clustered, but they must still be reported
  for (const sk of degCellsBySite.keys()) {
    const s = siteByKey.get(sk);
    if (s && s.lat !== null && s.lon !== null) continue;
    if (remaining(sk).length) noise.push({ ...(s ?? { siteKey: sk, siteCode: sk, siteName: sk, region: '', cluster: '', city: '', siteType: 'macro' as const, nodes: [] }), lat: NaN, lon: NaN });
  }

  // Classify remaining noise sites (Single site, Single sector, Single cell) + neighbouring pairs (Small group)
  const usedNoise = new Set<string>();
  for (let i = 0; i < noise.length; i++) {
    const s = noise[i];
    // A site first seen as isolated can later join a cluster. It must not be reported twice.
    if (usedNoise.has(s.siteKey) || clustered.has(s.siteKey)) continue;
    const items = remaining(s.siteKey);
    if (items.length === 0) continue;

    // Check if there is 1 close neighbouring degraded site (Small group pair)
    const partner = noise.find(o => o.siteKey !== s.siteKey && !usedNoise.has(o.siteKey) && !clustered.has(o.siteKey) && haversineMeters(s.lat, s.lon, o.lat, o.lon) <= epsM);
    if (partner && items.length <= 2) {
      const pItems = remaining(partner.siteKey);
      if (pItems.length > 0) {
        usedNoise.add(s.siteKey);
        usedNoise.add(partner.siteKey);
        const allCells = [...items, ...pItems].map(x => x.cell);
        const domKpiId = items[0].summary.kpiId;
        const domKpiName = kpiById.get(domKpiId)?.name || domKpiId;
        areas.push({
          id: uid('pa'),
          spatialClass: 'Small group',
          title: `Small group: 2 neighbouring sites (${s.siteCode}, ${partner.siteCode}) - ${domKpiName}`,
          dominantKpiId: domKpiId,
          dominantKpiName: domKpiName,
          tech: allCells[0].tech,
          siteKeys: [s.siteKey, partner.siteKey],
          cellKeys: [...new Set(allCells.map(c => c.cellKey))],
          hullPolygon: convexHullBuffered([[s.lat, s.lon], [partner.lat, partner.lon]], 200),
          center: [(s.lat + partner.lat) / 2, (s.lon + partner.lon) / 2],
          degradedSites: 2,
          totalSitesInHull: 2,
          degradedShare: 1.0,
          ...onsetFor(new Set(allCells.map(c => c.cellKey)), domKpiId),
          commonFactors: computeFactors(new Set([s.siteKey, partner.siteKey]), allCells),
          checklist: checklistFor('Small group'),
        });
        continue;
      }
    }

    const uniqCells = [...new Map(items.map(it => [it.cell.cellKey, it.cell])).values()];
    const uniqSectors = new Set(uniqCells.map(c => c.sectorKey));
    const uniqTechs = new Set(uniqCells.map(c => c.tech));
    let spatialClass: SpatialClass = 'Single cell';
    if (uniqSectors.size >= 2 || uniqTechs.size >= 2) spatialClass = 'Single site';
    else if (uniqCells.length >= 2) spatialClass = 'Single sector';

    const domKpiId = items[0].summary.kpiId;
    const domKpiName = kpiById.get(domKpiId)?.name || domKpiId;
    areas.push({
      id: uid('pa'),
      spatialClass,
      title: `${spatialClass}: ${s.siteCode}${spatialClass === 'Single cell' ? ` (${uniqCells[0].cellName})` : ''} - ${domKpiName}`,
      dominantKpiId: domKpiId,
      dominantKpiName: domKpiName,
      tech: uniqTechs.size === 1 ? [...uniqTechs][0] : 'Mixed',
      siteKeys: [s.siteKey],
      cellKeys: uniqCells.map(c => c.cellKey),
      hullPolygon: Number.isFinite(s.lat) ? convexHullBuffered([[s.lat, s.lon]], 220) : [],
      center: Number.isFinite(s.lat) ? [s.lat, s.lon] : [0, 0],
      degradedSites: 1,
      totalSitesInHull: 1,
      degradedShare: 1.0,
      ...onsetFor(uniqCells.map(c => c.cellKey), domKpiId),
      commonFactors: computeFactors(new Set([s.siteKey]), uniqCells),
      checklist: checklistFor(spatialClass),
    });
  }

  const order: Record<SpatialClass, number> = { 'Layer-wide': 0, 'Area': 1, 'Small group': 2, 'Single site': 3, 'Single sector': 4, 'Single cell': 5 };
  areas.sort((a, b) => order[a.spatialClass] - order[b.spatialClass] || b.degradedSites - a.degradedSites);
  return areas;
}
