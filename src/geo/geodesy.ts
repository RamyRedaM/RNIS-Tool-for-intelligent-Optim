/**
 * Geodesy, sector ring geometry, adaptive radius, convex hull, and spatial grid index (Sections 14 & 16.2).
 * Earth mean radius: 6,371,008.8 m.
 */

export const EARTH_RADIUS_M = 6371008.8;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Spherical destination point given start (lat, lon), true-north bearing (deg), and distance (m).
 * Matches golden checks (Section 24.1):
 *   (25.2048, 55.2708, 0°, 400m) -> (25.2083973, 55.2708000)
 *   (25.2048, 55.2708, 90°, 400m) -> (25.2047999, 55.2747758)
 *   (25.2048, 55.2708, 240°, 400m) -> (25.2030013, 55.2673569)
 */
export function geodesicDestination(latDeg: number, lonDeg: number, bearingDeg: number, distanceM: number): { lat: number; lon: number } {
  const lat1 = latDeg * DEG2RAD;
  const lon1 = lonDeg * DEG2RAD;
  const brng = bearingDeg * DEG2RAD;
  const dr = distanceM / EARTH_RADIUS_M;

  const sinLat2 = Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 = lon1 + Math.atan2(Math.sin(brng) * Math.sin(dr) * Math.cos(lat1), Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2));

  return {
    lat: Number((lat2 * RAD2DEG).toFixed(7)),
    lon: Number((lon2 * RAD2DEG).toFixed(7)),
  };
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearingDegrees(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

export function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

/** Build a closed counterclockwise ring segment (or circle for omni/indoor) in [lon, lat] order for KML & canvas */
export function buildSectorRingPolygon(
  lat: number,
  lon: number,
  azimuthDeg: number | null,
  beamwidthDeg: number,
  innerRadiusM: number,
  outerRadiusM: number,
  isOmni: boolean,
  stepDeg = 5
): [number, number][] {
  const pts: [number, number][] = [];
  if (isOmni || azimuthDeg === null) {
    // Full circle (if azimuth unknown, caller draws distinct unknown symbol/dashed stroke)
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const ang = (360 * i) / steps;
      const p = geodesicDestination(lat, lon, ang, outerRadiusM);
      pts.push([p.lon, p.lat]);
    }
    return pts;
  }

  const half = Math.max(10, Math.min(180, beamwidthDeg)) / 2;
  const start = azimuthDeg - half;
  const end = azimuthDeg + half;
  // Build outer arc counterclockwise (from end down to start in compass bearing = CCW in lat/lon!)
  for (let a = end; a >= start; a -= stepDeg) {
    const p = geodesicDestination(lat, lon, a, outerRadiusM);
    pts.push([p.lon, p.lat]);
  }
  const pStartOut = geodesicDestination(lat, lon, start, outerRadiusM);
  pts.push([pStartOut.lon, pStartOut.lat]);

  if (innerRadiusM > 2) {
    for (let a = start; a <= end; a += stepDeg) {
      const p = geodesicDestination(lat, lon, a, innerRadiusM);
      pts.push([p.lon, p.lat]);
    }
    const pEndIn = geodesicDestination(lat, lon, end, innerRadiusM);
    pts.push([pEndIn.lon, pEndIn.lat]);
  } else {
    pts.push([lon, lat]);
  }

  // Close ring explicitly
  if (pts.length > 0 && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) {
    pts.push([pts[0][0], pts[0][1]]);
  }
  return pts;
}

/** Label anchor point inside the ring segment */
export function sectorLabelPoint(
  lat: number,
  lon: number,
  azimuthDeg: number | null,
  innerRadiusM: number,
  outerRadiusM: number,
  isOmni: boolean
): { lat: number; lon: number } {
  if (isOmni || azimuthDeg === null) return { lat, lon };
  return geodesicDestination(lat, lon, azimuthDeg, (innerRadiusM + outerRadiusM) * 0.5);
}

/** Adaptive site radius: 45% of nearest neighbour distance, clamped to [80, 1500] m */
export function computeAdaptiveSiteRadii(
  sites: { siteKey: string; lat: number | null; lon: number | null }[],
  mode: 'adaptive' | 'urban' | 'suburban' | 'rural' = 'adaptive'
): Map<string, number> {
  const out = new Map<string, number>();
  const fixed = mode === 'urban' ? 400 : mode === 'suburban' ? 800 : mode === 'rural' ? 1500 : null;
  if (fixed !== null) {
    for (const s of sites) out.set(s.siteKey, fixed);
    return out;
  }

  const valid = sites.filter((s): s is { siteKey: string; lat: number; lon: number } => s.lat !== null && s.lon !== null);
  const idx = new SpatialGridIndex<{ siteKey: string; lat: number; lon: number }>(0.02); // ~2km cells
  for (const s of valid) idx.insert(s.lat, s.lon, s);

  for (const s of valid) {
    let minD = Infinity;
    // Widen the search only until the nearest site is found. In a city 15 km would mean comparing everything with everything.
    for (const reach of [500, 2500, 15000]) {
      for (const other of idx.queryRadius(s.lat, s.lon, reach)) {
        if (other.siteKey === s.siteKey) continue;
        const d = haversineMeters(s.lat, s.lon, other.lat, other.lon);
        if (d > 5 && d < minD) minD = d;
      }
      if (minD <= reach) break;
    }
    const r = Number.isFinite(minD) ? Math.max(80, Math.min(1500, minD * 0.45)) : 450;
    out.set(s.siteKey, r);
  }
  return out;
}

/** Fast in-house spatial grid index (avoids all-pairs O(N^2) loops) */
export class SpatialGridIndex<T> {
  private buckets = new Map<string, { lat: number; lon: number; item: T }[]>();
  private cellSizeDeg: number;

  constructor(cellSizeDeg = 0.05) {
    this.cellSizeDeg = cellSizeDeg;
  }

  private key(lat: number, lon: number): string {
    return `${Math.floor(lat / this.cellSizeDeg)},${Math.floor(lon / this.cellSizeDeg)}`;
  }

  insert(lat: number, lon: number, item: T): void {
    const k = this.key(lat, lon);
    let arr = this.buckets.get(k);
    if (!arr) {
      arr = [];
      this.buckets.set(k, arr);
    }
    arr.push({ lat, lon, item });
  }

  queryRadius(lat: number, lon: number, radiusM: number): T[] {
    const degLat = radiusM / 111000;
    const degLon = radiusM / (111000 * Math.max(0.2, Math.cos(lat * DEG2RAD)));
    const minI = Math.floor((lat - degLat) / this.cellSizeDeg);
    const maxI = Math.floor((lat + degLat) / this.cellSizeDeg);
    const minJ = Math.floor((lon - degLon) / this.cellSizeDeg);
    const maxJ = Math.floor((lon + degLon) / this.cellSizeDeg);

    const out: T[] = [];
    for (let i = minI; i <= maxI; i++) {
      for (let j = minJ; j <= maxJ; j++) {
        const arr = this.buckets.get(`${i},${j}`);
        if (!arr) continue;
        for (const p of arr) {
          if (haversineMeters(lat, lon, p.lat, p.lon) <= radiusM) {
            out.push(p.item);
          }
        }
      }
    }
    return out;
  }
}

/** Monotone chain convex hull in [lon, lat] order, optionally buffered radially by bufferM */
export function convexHullBuffered(pointsLatLon: [number, number][], bufferM = 200): [number, number][] {
  if (pointsLatLon.length === 0) return [];
  const pts = pointsLatLon.map(([lat, lon]) => [lon, lat] as [number, number]);
  if (pts.length === 1) {
    return buildSectorRingPolygon(pts[0][1], pts[0][0], null, 360, 0, bufferM, true);
  }
  const unique = [...new Map(pts.map(p => [`${p[0].toFixed(6)},${p[1].toFixed(6)}`, p])).values()];
  unique.sort((a, b) => a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]);

  let hull: [number, number][];
  if (unique.length <= 2) {
    hull = unique;
  } else {
    const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
      (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const p of unique) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper: [number, number][] = [];
    for (let i = unique.length - 1; i >= 0; i--) {
      const p = unique[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  }

  // Buffer outward from centroid
  const cLon = hull.reduce((a, p) => a + p[0], 0) / hull.length;
  const cLat = hull.reduce((a, p) => a + p[1], 0) / hull.length;
  if (hull.length === 2) {
    const b = bearingDegrees(hull[0][1], hull[0][0], hull[1][1], hull[1][0]);
    const ring: [number, number][] = [];
    for (let a = b + 90; a <= b + 270; a += 30) {
      const p = geodesicDestination(hull[0][1], hull[0][0], a, bufferM);
      ring.push([p.lon, p.lat]);
    }
    for (let a = b - 90; a <= b + 90; a += 30) {
      const p = geodesicDestination(hull[1][1], hull[1][0], a, bufferM);
      ring.push([p.lon, p.lat]);
    }
    ring.push([ring[0][0], ring[0][1]]);
    return ring;
  }

  const buffered = hull.map(([lon, lat]) => {
    const brng = bearingDegrees(cLat, cLon, lat, lon);
    const p = geodesicDestination(lat, lon, brng, bufferM);
    return [p.lon, p.lat] as [number, number];
  });
  buffered.push([buffered[0][0], buffered[0][1]]);
  return buffered;
}

/** Ray-casting point-in-polygon check; polygon is [lon, lat][] */
export function pointInPolygon(lat: number, lon: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface LatLonBounds { minLat: number; maxLat: number; minLon: number; maxLon: number }

/** Bounds of the main body of points. Far outliers, such as swapped coordinates, do not stretch the view. */
export function robustBounds(points: { lat: number; lon: number }[]): { bounds: LatLonBounds; outside: number } | null {
  if (!points.length) return null;
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const cLat = mid(points.map(p => p.lat)), cLon = mid(points.map(p => p.lon));
  const dist = points.map(p => Math.hypot(p.lat - cLat, (p.lon - cLon) * Math.cos((cLat * Math.PI) / 180)));
  const d90 = [...dist].sort((a, b) => a - b)[Math.floor(dist.length * 0.9)] || 0;
  const limit = Math.max(0.05, d90 * 4);
  const b = { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity };
  let outside = 0;
  points.forEach((p, i) => {
    if (dist[i] > limit) { outside++; return; }
    b.minLat = Math.min(b.minLat, p.lat); b.maxLat = Math.max(b.maxLat, p.lat); b.minLon = Math.min(b.minLon, p.lon); b.maxLon = Math.max(b.maxLon, p.lon);
  });
  return { bounds: { minLat: b.minLat - 0.008, maxLat: b.maxLat + 0.008, minLon: b.minLon - 0.008, maxLon: b.maxLon + 0.008 }, outside };
}

/** Outer and inner rings of any GeoJSON polygon or line geometry, including Multi types and collections. */
export function geoJsonLines(geometry: { type: string; coordinates?: unknown; geometries?: unknown } | null | undefined): [number, number][][] {
  if (!geometry) return [];
  const c = geometry.coordinates as never;
  switch (geometry.type) {
    case 'LineString': return [c];
    case 'Polygon': case 'MultiLineString': return c;
    case 'MultiPolygon': return (c as [number, number][][][]).flat();
    case 'GeometryCollection': return ((geometry.geometries as never[]) ?? []).flatMap(g => geoJsonLines(g));
    default: return [];
  }
}
