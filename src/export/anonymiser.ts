import { escapeCsvCell } from '../core/security';
import type { Cell, Site } from '../model/types';

/**
 * Anonymiser (Section 21 item 4):
 * Exports a structurally identical copy with consistent fake site/cell names, shifted coordinates, and remapped IDs.
 */

export interface AnonymiseResult {
  csv: string;
  siteMapCount: number;
  cellMapCount: number;
  notice: string;
}

export function anonymiseInventory(sites: Site[], cells: Cell[]): AnonymiseResult {
  // A fixed shift in public source code could simply be subtracted again, so it is random for every export and never shown.
  const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  const meanLat = cells.reduce((a, c) => a + (c.lat ?? 0), 0) / Math.max(1, cells.filter(c => c.lat !== null).length);
  const targetLat = (rnd() - 0.5) * 2 * Math.min(50, Math.abs(meanLat) + 5);
  const lonOffset = 360 * rnd();
  const siteMap = new Map<string, string>();
  const mrbtsMap = new Map<string, string>();
  const codeMap = new Map<string, number>();
  /** Area codes identify a real place, so they are replaced too. */
  const area = (v: string | number) => { if (v === '') return ''; const k = String(v); if (!codeMap.has(k)) codeMap.set(k, 1001 + codeMap.size); return codeMap.get(k)!; };
  const cellMap = new Map<string, string>();

  let sCounter = 1;
  let mCounter = 700001;
  let cCounter = 1;

  for (const s of sites) {
    if (!siteMap.has(s.siteCode)) siteMap.set(s.siteCode, `ANON_S${String(sCounter++).padStart(4, '0')}`);
  }
  const headers = ['siteCode', 'cellName', 'mrbtsId', 'tech', 'band', 'localCellId', 'lat', 'lon', 'azimuthDeg', 'pci', 'earfcnOrArfcn', 'tacOrLac'];
  const lines: string[] = [headers.join(',')];

  for (const c of cells) {
    if (!siteMap.has(c.siteCode)) siteMap.set(c.siteCode, `ANON_S${String(sCounter++).padStart(4, '0')}`);
    const aSite = siteMap.get(c.siteCode)!;
    if (!cellMap.has(c.cellName)) cellMap.set(c.cellName, `ANON_C${String(cCounter++).padStart(5, '0')}`);
    const aCell = cellMap.get(c.cellName)!;
    const rawMrbts = c.mrbtsId || c.wbtsId || '';
    if (rawMrbts && !mrbtsMap.has(rawMrbts)) mrbtsMap.set(rawMrbts, String(mCounter++));
    const aMrbts = rawMrbts ? mrbtsMap.get(rawMrbts)! : '';

    const lat = c.lat !== null ? Number(((c.lat - meanLat) + targetLat).toFixed(6)) : '';
    const lon = c.lon !== null ? Number(((((c.lon + lonOffset) % 360) + 540) % 360 - 180).toFixed(6)) : '';
    const pci = c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '';
    const arfcn = c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '';
    const tac = c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '';

    lines.push([
      aSite, aCell, aMrbts, c.tech, c.band, c.localCellId, lat, lon,
      c.azimuthDeg ?? '', pci, arfcn, area(tac),
    ].map(escapeCsvCell).join(','));
  }

  return {
    csv: lines.join('\n'),
    siteMapCount: siteMap.size,
    cellMapCount: cellMap.size,
    notice: 'Names and IDs were replaced and coordinates moved by a random offset. The network layout itself can still identify an operator, so review the file before sharing.',
  };
}
