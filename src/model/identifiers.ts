/**
 * Canonical identifier, coordinate, azimuth and tilt normalisation rules (Section 7.1).
 * Identifiers are ALWAYS strings. NCI is 36-bit — never use JS bitwise operators on it.
 */

export function normalizeId(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim();
  // Strip leading apostrophe from Excel text escaping
  if (s.startsWith("'")) s = s.slice(1).trim();
  // Strip trailing .0 (or .00) from Excel numeric export
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

/** ECI = eNB_ID * 256 + cellId (28-bit) */
export function computeEci(enbId: string | number, cellId: string | number): number {
  const e = Number(normalizeId(enbId));
  const c = Number(normalizeId(cellId));
  if (!Number.isFinite(e) || !Number.isFinite(c) || e < 0 || c < 0 || c > 255) {
    return NaN;
  }
  return Math.floor(e) * 256 + Math.floor(c);
}

/**
 * NCI = gNB_ID * 2^(36 - gnbIdLength) + cellLocalId (36-bit).
 * Uses BigInt/multiplication — NEVER bitwise operators.
 */
export function computeNci(gnbId: string | number, gnbIdLength: number, cellLocalId: string | number): number {
  const g = BigInt(normalizeId(gnbId));
  const l = Number(gnbIdLength);
  const c = BigInt(normalizeId(cellLocalId));
  if (l < 22 || l > 32) return NaN;
  const shift = BigInt(36 - l);
  const nciBig = g * (2n ** shift) + c;
  return Number(nciBig);
}

export function computeNciString(gnbId: string | number, gnbIdLength: number, cellLocalId: string | number): string {
  const n = computeNci(gnbId, gnbIdLength, cellLocalId);
  return Number.isFinite(n) ? String(n) : '';
}

/** UTRAN cell ID = RNC_ID * 65536 + CId */
export function computeUtranCellId(rncId: string | number, cid: string | number): number {
  const r = Number(normalizeId(rncId));
  const c = Number(normalizeId(cid));
  if (!Number.isFinite(r) || !Number.isFinite(c) || r < 0 || c < 0 || c > 65535) {
    return NaN;
  }
  return Math.floor(r) * 65536 + Math.floor(c);
}

/**
 * Parse decimal degrees, decimal minutes, or DMS strings with hemisphere letters & decimal commas.
 * Examples: "25.2048", "25,2048", "25°12'17.28\"N", "55 16 14.88 E", "25° 12.288' N"
 */
export function parseCoordinate(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  let s = String(raw).trim();
  if (!s) return null;

  // Detect hemisphere sign
  let sign = 1;
  const hemiMatch = s.match(/[NSEWnsew]/g);
  if (hemiMatch && hemiMatch.length > 0) {
    const h = hemiMatch[hemiMatch.length - 1].toUpperCase();
    if (h === 'S' || h === 'W') sign = -1;
    s = s.replace(/[NSEWnsew]/g, ' ').trim();
  }
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }

  // Handle single decimal comma (e.g. "25,2048")
  if (/^\d+,\d+$/.test(s)) {
    const val = Number(s.replace(',', '.'));
    return Number.isFinite(val) ? Number((sign * val).toFixed(7)) : null;
  }

  // Extract numeric parts for DMS / DDM / DD
  const normalized = s
    .replace(/,/g, '.')
    .replace(/[°ºd]/gi, ' ')
    .replace(/['’′m]/gi, ' ')
    .replace(/["”″s]/gi, ' ')
    .trim();

  const parts = normalized.split(/\s+/).filter(Boolean).map(Number);
  if (parts.length === 0 || parts.some(p => !Number.isFinite(p))) return null;

  let deg = 0;
  if (parts.length === 1) {
    deg = parts[0];
  } else if (parts.length === 2) {
    deg = Math.abs(parts[0]) + Math.abs(parts[1]) / 60;
  } else {
    deg = Math.abs(parts[0]) + Math.abs(parts[1]) / 60 + Math.abs(parts[2]) / 3600;
  }
  if (deg > 180) return null;
  return Number((sign * deg).toFixed(7));
}

export interface CoordCheckResult {
  valid: boolean;
  issue?: string;
  swapSuggested: boolean;
}

export function checkCoordinateBounds(
  lat: number | null,
  lon: number | null,
  bounds: { latMin: number; latMax: number; lonMin: number; lonMax: number }
): CoordCheckResult {
  if (lat === null || lon === null) {
    return { valid: false, issue: 'Missing coordinates', swapSuggested: false };
  }
  if (lat === 0 && lon === 0) {
    return { valid: false, issue: 'Zero coordinates (0, 0)', swapSuggested: false };
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    // Check if swap makes it legal & inside bounds
    if (lon >= bounds.latMin && lon <= bounds.latMax && lat >= bounds.lonMin && lat <= bounds.lonMax) {
      return { valid: false, issue: 'Coordinates out of range (lat/lon appear swapped)', swapSuggested: true };
    }
    return { valid: false, issue: 'Coordinates out of WGS84 range', swapSuggested: false };
  }
  const inBounds = lat >= bounds.latMin && lat <= bounds.latMax && lon >= bounds.lonMin && lon <= bounds.lonMax;
  if (!inBounds) {
    const swappedInBounds = lon >= bounds.latMin && lon <= bounds.latMax && lat >= bounds.lonMin && lat <= bounds.lonMax;
    if (swappedInBounds) {
      return { valid: false, issue: 'Outside region bounding box — lat/lon swap suspected', swapSuggested: true };
    }
    return { valid: false, issue: 'Outside configured country bounding box', swapSuggested: false };
  }
  return { valid: true, swapSuggested: false };
}

/**
 * Azimuth normalisation (Section 7.1):
 * - 0..360, stores 360 as 0
 * - "OMNI" or confirmed sentinel (-1) => omni
 * - Blank/null => MISSING DATA (azimuthDeg: null, isOmni: false), NEVER omni!
 */
export function normalizeAzimuth(raw: unknown, declinationDeg = 0, omniCode = '-1'): { azimuthDeg: number | null; isOmni: boolean; missing: boolean; issue?: string } {
  if (raw === null || raw === undefined) {
    return { azimuthDeg: null, isOmni: false, missing: true, issue: 'Blank azimuth (missing data, not omni)' };
  }
  const s = String(raw).trim();
  if (!s) {
    return { azimuthDeg: null, isOmni: false, missing: true, issue: 'Blank azimuth (missing data, not omni)' };
  }
  if (/^omni$/i.test(s) || s === omniCode) {
    return { azimuthDeg: null, isOmni: true, missing: false };
  }
  const num = Number(s.replace(',', '.'));
  if (!Number.isFinite(num)) {
    return { azimuthDeg: null, isOmni: false, missing: true, issue: `Unparseable azimuth "${s}"` };
  }
  if (num < 0 || num > 360) {
    return { azimuthDeg: null, isOmni: false, missing: true, issue: `Azimuth out of 0..360 range (${num})` };
  }
  let corrected = (num + declinationDeg) % 360;
  if (corrected < 0) corrected += 360;
  if (Math.abs(corrected - 360) < 1e-9 || Math.abs(corrected) < 1e-9) corrected = 0;
  return { azimuthDeg: Number(corrected.toFixed(2)), isOmni: false, missing: false };
}

export function normalizeTilt(raw: unknown, flipSign = false): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return flipSign ? -n : n;
}

export function normalizeState(raw: unknown): 'Unlocked' | 'Locked' | 'ShuttingDown' | 'Unknown' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'Unknown';
  if (['unlocked', '1', 'active', 'on-air', 'on air', 'enabled', 'true', 'open', 'in service'].includes(s)) return 'Unlocked';
  if (['locked', '0', '3', 'disabled', 'off', 'false', 'blocked', 'closed', 'planned'].includes(s)) return 'Locked';
  if (['shuttingdown', 'shutting_down', '2', 'shutting down'].includes(s)) return 'ShuttingDown';
  return 'Unknown';
}

/** A cell that the dump lists a second time under another controller, as opposed to another cell with the same local number. */
export function secondCopies(cells: { cellKey: string; cellName: string; duplicateOf?: string }[]): Set<string> {
  const dup = cells.filter(c => c.duplicateOf);
  if (!dup.length) return new Set();
  const name = new Map(cells.map(c => [c.cellKey, c.cellName]));
  return new Set(dup.filter(c => name.get(c.duplicateOf!) === c.cellName).map(c => c.cellKey));
}

export function normalizeCellName(name: string): string {
  return String(name ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
