import { escapeCsvCell } from '../core/security';
import type { Cell, Site } from '../model/types';

/**
 * Deterministic Anonymiser (Section 21 item 4):
 * Exports a structurally identical copy with consistent fake site/cell names, shifted coordinates, and remapped IDs.
 */

export interface AnonymiseResult {
  csv: string;
  siteMapCount: number;
  cellMapCount: number;
  shiftLat: number;
  shiftLon: number;
  notice: string;
}

export function anonymiseInventory(sites: Site[], cells: Cell[]): AnonymiseResult {
  const shiftLat = 1.2345;
  const shiftLon = -2.3456;
  const siteMap = new Map<string, string>();
  const mrbtsMap = new Map<string, string>();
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
    const aSite = siteMap.get(c.siteCode) || `ANON_S${String(sCounter++).padStart(4, '0')}`;
    if (!cellMap.has(c.cellName)) cellMap.set(c.cellName, `ANON_C${String(cCounter++).padStart(5, '0')}`);
    const aCell = cellMap.get(c.cellName)!;
    const rawMrbts = c.mrbtsId || c.wbtsId || '';
    if (rawMrbts && !mrbtsMap.has(rawMrbts)) mrbtsMap.set(rawMrbts, String(mCounter++));
    const aMrbts = rawMrbts ? mrbtsMap.get(rawMrbts)! : '';

    const lat = c.lat !== null ? Number((c.lat + shiftLat).toFixed(6)) : '';
    const lon = c.lon !== null ? Number((c.lon + shiftLon).toFixed(6)) : '';
    const pci = c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '';
    const arfcn = c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '';
    const tac = c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '';

    lines.push([
      aSite, aCell, aMrbts, c.tech, c.band, c.localCellId, lat, lon,
      c.azimuthDeg ?? '', pci, arfcn, tac,
    ].map(escapeCsvCell).join(','));
  }

  return {
    csv: lines.join('\n'),
    siteMapCount: siteMap.size,
    cellMapCount: cellMap.size,
    shiftLat,
    shiftLon,
    notice: 'Names/IDs were deterministically replaced and coordinates shifted. Note: relative network geometry/layout can still hint at a real operator — review before sharing.',
  };
}
