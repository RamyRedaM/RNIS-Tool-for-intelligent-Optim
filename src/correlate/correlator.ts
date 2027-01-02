import { haversineMeters } from '../geo/geodesy';
import { normalizeCellName, normalizeId } from '../model/identifiers';
import type { Cell, CorrelationDiff, CorrelationRecord, NetworkNode, Site } from '../model/types';
import { uid } from '../core/security';

/**
 * Correlation Engine (Section 11):
 * - Physical Site != MRBTS. Group sites by siteCode or within 50 m.
 * - Attach legacy WBTS via CSDB column / lookup table.
 * - 6-priority 1-to-1 cell matching.
 * - Outcome buckets including "node_not_in_dump_scope".
 * - Field differences with tolerances.
 */

export function resolveSites(sites: Site[], nodes: NetworkNode[], wbtsToMrbtsLookup: Record<string, string> = {}): { sites: Site[]; unresolvedNodes: NetworkNode[] } {
  const unresolvedNodes: NetworkNode[] = [];
  const siteByCode = new Map<string, Site>();
  for (const s of sites) siteByCode.set(s.siteCode.toUpperCase(), s);

  for (const node of nodes) {
    let targetSite: Site | undefined;
    if (node.siteKey) {
      targetSite = sites.find(s => s.siteKey === node.siteKey);
    }
    if (!targetSite && node.wbtsId && wbtsToMrbtsLookup[node.wbtsId]) {
      const mappedMrbts = wbtsToMrbtsLookup[node.wbtsId];
      targetSite = sites.find(s => s.nodes.some(n => n.mrbtsId === mappedMrbts));
    }
    if (!targetSite && node.mrbtsId) {
      targetSite = sites.find(s => s.nodes.some(n => n.mrbtsId === node.mrbtsId));
    }
    if (!targetSite) {
      unresolvedNodes.push(node);
    } else {
      node.siteKey = targetSite.siteKey;
      if (!targetSite.nodes.some(n => n.nodeKey === node.nodeKey)) {
        targetSite.nodes.push({ nodeKey: node.nodeKey, mrbtsId: node.mrbtsId, wbtsId: node.wbtsId, techs: node.techs });
      }
    }
  }

  return { sites, unresolvedNodes };
}

/** Merge co-located sites within 50 m when site code is missing */
export function groupSitesByProximity(sites: Site[], thresholdM = 50): Site[] {
  const result: Site[] = [];
  for (const s of sites) {
    if (s.siteCode) {
      result.push(s);
      continue;
    }
    let matched: Site | undefined;
    if (s.lat !== null && s.lon !== null) {
      for (const existing of result) {
        if (existing.lat !== null && existing.lon !== null) {
          if (haversineMeters(s.lat, s.lon, existing.lat, existing.lon) <= thresholdM) {
            matched = existing;
            break;
          }
        }
      }
    }
    if (matched) {
      matched.nodes.push(...s.nodes);
    } else {
      result.push(s);
    }
  }
  return result;
}

export function correlateCells(
  csdbCells: Cell[],
  dumpCells: Cell[],
  options: { tiltToleranceDeg?: number } = {}
): CorrelationRecord[] {
  const tiltTol = options.tiltToleranceDeg ?? 0.5;
  const records: CorrelationRecord[] = [];

  const dumpScopeNodes = new Set<string>();
  for (const dc of dumpCells) {
    // Scope is per technology: a 4G dump says nothing about the 5G cells of the same MRBTS
    if (dc.mrbtsId) dumpScopeNodes.add(`${dc.tech}|${normalizeId(dc.mrbtsId)}`);
    if (dc.wbtsId) dumpScopeNodes.add(`${dc.tech}|WBTS:${normalizeId(dc.wbtsId)}`);
  }

  const matchedDumpKeys = new Set<string>();
  const matchedCsdbKeys = new Set<string>();
  const conflictDumpKeys = new Set<string>();

  const tryMatch = (cc: Cell, dc: Cell, method: string, confidence: number) => {
    matchedCsdbKeys.add(cc.cellKey);
    matchedDumpKeys.add(dc.cellKey);
    const diffs = compareCellFields(cc, dc, tiltTol);
    records.push({
      id: uid('cor'),
      cellKey: cc.cellKey,
      dumpCellKey: dc.cellKey,
      csdbCellName: cc.cellName,
      dumpCellName: dc.cellName,
      siteCode: cc.siteCode,
      mrbtsId: cc.mrbtsId || dc.mrbtsId,
      tech: cc.tech,
      bucket: diffs.length > 0 ? 'matched_discrepancy' : 'matched_consistent',
      matchMethod: method,
      confidence,
      diffs,
    });
  };

  // Index dump cells by lookup keys
  const byMrbtsTechLcr = new Map<string, Cell[]>();
  const byCgi = new Map<string, Cell[]>();
  const byNodeIdCell = new Map<string, Cell[]>();
  const byNormName = new Map<string, Cell[]>();
  const byMrbtsCarrierPci = new Map<string, Cell[]>();

  /** Some databases list the object number (NRCELL-3) in place of the local cell ID. */
  const byObjectNo = new Map<string, Cell[]>();
  const objectNo = (dc: Cell) => /-(\d+)$/.exec(dc.provenance.dump?.path ?? '')?.[1] ?? '';

  const pushMap = (map: Map<string, Cell[]>, k: string, c: Cell) => {
    if (!k) return;
    const arr = map.get(k) || [];
    arr.push(c);
    map.set(k, arr);
  };

  for (const dc of dumpCells) {
    // A second copy matches only by its full global identity, never by name or local number
    if (!dc.duplicateOf && dc.mrbtsId && dc.localCellId) pushMap(byMrbtsTechLcr, `${normalizeId(dc.mrbtsId)}|${dc.tech}|${normalizeId(dc.localCellId)}`, dc);
    const cgi = dc.lte?.eci || dc.nr?.nci || dc.umts?.utranCellId || '';
    if (cgi) pushMap(byCgi, `${dc.tech}|${cgi}`, dc);
    const nId = dc.lte?.enbId || dc.nr?.gnbId || dc.umts?.rncId || '';
    if (nId && dc.localCellId) pushMap(byNodeIdCell, `${dc.tech}|${nId}|${normalizeId(dc.localCellId)}`, dc);
    if (dc.duplicateOf) continue;
    if (dc.mrbtsId && objectNo(dc)) pushMap(byObjectNo, `${normalizeId(dc.mrbtsId)}|${dc.tech}|${objectNo(dc)}`, dc);
    if (dc.cellName) pushMap(byNormName, `${dc.tech}|${normalizeCellName(dc.cellName)}`, dc);
    const pci = dc.lte?.pci ?? dc.nr?.pci ?? dc.umts?.psc;
    const carr = dc.lte?.earfcnDl ?? dc.nr?.arfcnDl ?? dc.umts?.uarfcnDl;
    if (dc.mrbtsId && carr !== null && carr !== undefined && pci !== null && pci !== undefined) {
      pushMap(byMrbtsCarrierPci, `${normalizeId(dc.mrbtsId)}|${dc.tech}|${carr}|${pci}`, dc);
    }
  }

  // Cells with a global identity choose first, so that a mere name match cannot take their partner away
  const gid = (cc: Cell) => { const g = cc.lte?.eci || cc.nr?.nci || cc.umts?.utranCellId; return g ? byCgi.get(`${cc.tech}|${g}`)?.length === 1 : false; };
  const order = new Map(csdbCells.map((c, i) => [c.cellKey, i]));
  for (const cc of [...csdbCells.filter(gid), ...csdbCells.filter(c => !gid(c))]) {
    const k1 = cc.mrbtsId && cc.localCellId ? `${normalizeId(cc.mrbtsId)}|${cc.tech}|${normalizeId(cc.localCellId)}` : '';
    const cgi = cc.lte?.eci || cc.nr?.nci || cc.umts?.utranCellId || '';
    const k2 = cgi ? `${cc.tech}|${cgi}` : '';
    const nId = cc.lte?.enbId || cc.nr?.gnbId || cc.umts?.rncId || '';
    const k3 = nId && cc.localCellId ? `${cc.tech}|${nId}|${normalizeId(cc.localCellId)}` : '';
    const k4 = cc.cellName ? `${cc.tech}|${normalizeCellName(cc.cellName)}` : '';
    const pci = cc.lte?.pci ?? cc.nr?.pci ?? cc.umts?.psc;
    const carr = cc.lte?.earfcnDl ?? cc.nr?.arfcnDl ?? cc.umts?.uarfcnDl;
    const k5 = cc.mrbtsId && carr !== null && carr !== undefined && pci !== null && pci !== undefined ? `${normalizeId(cc.mrbtsId)}|${cc.tech}|${carr}|${pci}` : '';

    const c1 = (byMrbtsTechLcr.get(k1) || []).filter(d => !matchedDumpKeys.has(d.cellKey));
    const c4 = (byNormName.get(k4) || []).filter(d => !matchedDumpKeys.has(d.cellKey));

    const c0 = (byObjectNo.get(k1) || []).filter(d => !matchedDumpKeys.has(d.cellKey));
    if (c0.length === 1 && c4.length === 1 && c0[0].cellKey === c4[0].cellKey && c1[0]?.cellKey !== c4[0].cellKey) { tryMatch(cc, c4[0], 'MRBTS + object number + cell name', 1.0); continue; }

    // Detect key conflict: priority 1 points to a different cell than cell name
    if (c1.length === 1 && c4.length === 1 && c1[0].cellKey !== c4[0].cellKey) {
      matchedCsdbKeys.add(cc.cellKey);
      // Both candidates belong to this conflict. Do not also report them as "dump only".
      conflictDumpKeys.add(c1[0].cellKey);
      conflictDumpKeys.add(c4[0].cellKey);
      records.push({
        id: uid('cor'),
        cellKey: cc.cellKey,
        csdbCellName: cc.cellName,
        dumpCellName: `${c1[0].cellName} vs ${c4[0].cellName}`,
        siteCode: cc.siteCode,
        mrbtsId: cc.mrbtsId,
        tech: cc.tech,
        bucket: 'key_conflict',
        matchMethod: 'MRBTS+LCR vs CellName conflict',
        confidence: 0.5,
        diffs: [],
        note: `MRBTS+LocalCellId matched "${c1[0].cellName}", but CellName matched "${c4[0].cellName}".`,
      });
      continue;
    }

    if (c1.length === 1) { tryMatch(cc, c1[0], 'MRBTS + Tech + LocalCellId', 1.0); continue; }
    const c2 = (byCgi.get(k2) || []).filter(d => !matchedDumpKeys.has(d.cellKey));
    if (c2.length === 1) { tryMatch(cc, c2[0], 'ECGI / NCGI / UTRAN CGI', 1.0); continue; }
    const c3 = (byNodeIdCell.get(k3) || []).filter(d => !matchedDumpKeys.has(d.cellKey));
    if (c3.length === 1) { tryMatch(cc, c3[0], 'eNB/gNB/RNC ID + CellId', 0.98); continue; }
    if (c4.length === 1) { tryMatch(cc, c4[0], 'Normalised Cell Name', 0.95); continue; }
    const c5 = (byMrbtsCarrierPci.get(k5) || []).filter(d => !matchedDumpKeys.has(d.cellKey));
    if (c5.length === 1) { tryMatch(cc, c5[0], 'MRBTS + Carrier + PCI/PSC', 0.80); continue; }

    // Unmatched CSDB cell
    const nodeInScope = (cc.mrbtsId && dumpScopeNodes.has(`${cc.tech}|${normalizeId(cc.mrbtsId)}`)) || (cc.wbtsId && dumpScopeNodes.has(`${cc.tech}|WBTS:${normalizeId(cc.wbtsId)}`));
    records.push({
      id: uid('cor'),
      cellKey: cc.cellKey,
      csdbCellName: cc.cellName,
      siteCode: cc.siteCode,
      mrbtsId: cc.mrbtsId,
      tech: cc.tech,
      bucket: nodeInScope ? 'csdb_only' : 'node_not_in_dump_scope',
      diffs: [],
      note: nodeInScope ? 'Node is in dump, but cell is missing from dump.' : 'Node not in loaded dump scope (not reported as missing from network).',
    });
  }

  records.sort((a, b) => (order.get(a.cellKey ?? '') ?? 0) - (order.get(b.cellKey ?? '') ?? 0));

  // Remaining dump-only cells
  for (const dc of dumpCells) {
    if (matchedDumpKeys.has(dc.cellKey) || conflictDumpKeys.has(dc.cellKey)) continue;
    records.push({
      id: uid('cor'),
      cellKey: dc.cellKey,
      dumpCellKey: dc.cellKey,
      dumpCellName: dc.cellName,
      siteCode: dc.siteCode || dc.mrbtsId || 'UNKNOWN',
      mrbtsId: dc.mrbtsId,
      tech: dc.tech,
      bucket: 'dump_only',
      diffs: [],
      note: dc.duplicateOf ? `Second copy of this cell in the dump, under ${dc.cellKey.split('@')[1]}.` : 'Live cell present in dump but missing from CSDB.',
    });
  }

  return records;
}

export function compareCellFields(cc: Cell, dc: Cell, tiltToleranceDeg = 0.5): CorrelationDiff[] {
  const diffs: CorrelationDiff[] = [];
  const check = (field: string, cv: string | number | null | undefined, dv: string | number | null | undefined, tol?: number, sev: 'warn' | 'error' | 'info' = 'warn') => {
    if (cv === undefined || cv === null || dv === undefined || dv === null || cv === '' || dv === '') return;
    if (tol !== undefined && typeof cv === 'number' && typeof dv === 'number') {
      if (Math.abs(cv - dv) > tol) diffs.push({ field, csdbValue: cv, dumpValue: dv, tolerance: tol, severity: sev });
    } else if (String(cv).trim().toUpperCase() !== String(dv).trim().toUpperCase()) {
      diffs.push({ field, csdbValue: cv, dumpValue: dv, severity: sev });
    }
  };

  if (cc.tech === '4G') {
    check('RSI', cc.lte?.rsi, dc.lte?.rsi, undefined, 'warn');
    check('PCI', cc.lte?.pci, dc.lte?.pci, undefined, 'error');
    check('TAC', cc.lte?.tac, dc.lte?.tac, undefined, 'error');
    check('EARFCN DL', cc.lte?.earfcnDl, dc.lte?.earfcnDl, undefined, 'error');
    check('BW (MHz)', cc.lte?.dlBwMHz, dc.lte?.dlBwMHz, 0.1, 'warn');
  } else if (cc.tech === '5G') {
    check('RSI', cc.nr?.rsi, dc.nr?.rsi, undefined, 'warn');
    check('PCI', cc.nr?.pci, dc.nr?.pci, undefined, 'error');
    check('TAC', cc.nr?.tac, dc.nr?.tac, undefined, 'error');
    check('NR-ARFCN', cc.nr?.arfcnDl, dc.nr?.arfcnDl, undefined, 'error');
    check('SSB ARFCN', cc.nr?.ssbArfcn, dc.nr?.ssbArfcn, undefined, 'error');
    check('BW (MHz)', cc.nr?.bwMHz, dc.nr?.bwMHz, 0.1, 'warn');
  } else if (cc.tech === '3G') {
    check('PSC', cc.umts?.psc, dc.umts?.psc, undefined, 'error');
    check('LAC', cc.umts?.lac, dc.umts?.lac, undefined, 'error');
    check('UARFCN', cc.umts?.uarfcnDl, dc.umts?.uarfcnDl, undefined, 'error');
  }
  check('Cell Name', cc.cellName, dc.cellName, undefined, 'info');
  if (cc.adminState !== 'Unknown' && dc.adminState !== 'Unknown') check('Admin State', cc.adminState, dc.adminState, undefined, 'warn');
  check('Electrical Tilt (deg)', cc.elecTiltDeg, dc.elecTiltDeg, tiltToleranceDeg, 'warn');
  return diffs;
}
