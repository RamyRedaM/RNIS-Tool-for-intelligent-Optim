import { DEFAULT_CONFIG, DEFAULT_KPI_CATALOG, type KpiCatalogEntry, type RnisConfig } from '../config/defaults';
import { SpatialGridIndex, angleDiffDeg, bearingDegrees, haversineMeters } from '../geo/geodesy';
import { earfcnToFreqMHz, nrArfcnCandidateBands, nrArfcnToFreqMHz, prachMaxRadiusKm, prachRootsNeeded, prachRootsUsed, zczcToNcs } from '../model/bands';
import type {
  Cell, KpiCellSummary, Relation, RuleDefinition, RuleEvaluationSummary,
  RuleException, RuleKpiLink, RuleViolation, Site,
} from '../model/types';
import { uid } from '../core/security';

/**
 * 3GPP Planning Rule Engine (Section 15).
 * Implements LTE, NR, EN-DC, and UMTS rule packs + Lift / Fisher Exact Test / Benjamini-Hochberg FDR.
 * Rules lacking required inputs ALWAYS report NOT_EVALUATED (never PASS).
 */

export const RULE_CATALOG: RuleDefinition[] = [
  // LTE pack
  { id: 'LTE-PCI-001', version: 1, tech: '4G', category: 'PCI', basis: 'S', severity: 'critical', title: 'LTE PCI range (0–503)', reference: 'TS 36.211 cl. 6.11', scope: 'cell', requires: ['lte.pci'], params: {}, kpiImpact: ['LTE_RRC_SR', 'LTE_HOSR'], recommendation: 'Reassign PCI inside 0..503.' },
  { id: 'LTE-PCI-002', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'critical', title: 'LTE PCI collision', reference: 'TS 36.211 cl. 6.11', scope: 'pair', requires: ['lte.pci', 'lte.earfcnDl', 'lat', 'lon'], params: { maxDistanceKm: 5 }, kpiImpact: ['LTE_RRC_SR', 'LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Change PCI on one offending cell to avoid same PCI on co-channel neighbours.' },
  { id: 'LTE-PCI-003', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'critical', title: 'LTE PCI confusion', reference: 'TS 36.300', scope: 'cell', requires: ['lte.pci', 'lte.earfcnDl', 'lat', 'lon'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Replan PCI so no serving cell sees two co-channel neighbours with identical PCI.' },
  { id: 'LTE-PCI-004', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'major', title: 'LTE PCI mod 3 clash', reference: 'TS 36.211 cl. 6.10.1', scope: 'pair', requires: ['lte.pci', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_ERAB_DROP', 'LTE_HOSR'], recommendation: 'Assign distinct PCI mod 3 values across co-sited/facing co-channel sectors.' },
  { id: 'LTE-PCI-005', version: 1, tech: '4G', category: 'PCI', basis: 'D', severity: 'minor', title: 'LTE PCI mod 6 clash (1-port)', reference: 'TS 36.211 cl. 6.10.1.2', scope: 'pair', requires: ['lte.pci', 'lte.antennaPorts'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Separate PCI mod 6 on 1-port co-channel cells.' },
  { id: 'LTE-RSI-001', version: 1, tech: '4G', category: 'PRACH', basis: 'S', severity: 'critical', title: 'LTE RSI range (0–837)', reference: 'TS 36.211 cl. 5.7.2', scope: 'cell', requires: ['lte.rsi'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Set PRACH rootSeqIndex within 0..837.' },
  { id: 'LTE-RSI-002', version: 1, tech: '4G', category: 'PRACH', basis: 'D', severity: 'major', title: 'LTE root sequence overlap (mod 838)', reference: 'TS 36.211 cl. 5.7.2', scope: 'pair', requires: ['lte.rsi', 'lte.zczc', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Shift rootSeqIndex with sufficient guard roots considering wrap-around at 838.' },
  { id: 'LTE-RSI-003', version: 1, tech: '4G', category: 'PRACH', basis: 'D', severity: 'major', title: 'LTE Ncs smaller than cell range', reference: 'TS 36.211 Table 5.7.2-2', scope: 'cell', requires: ['lte.zczc', 'lte.plannedRadiusKm'], params: {}, kpiImpact: ['LTE_RRC_SR'], recommendation: 'Increase prachCS (Ncs) so max supported radius covers planned cell range.' },
  { id: 'LTE-TAC-001', version: 1, tech: '4G', category: 'Mobility', basis: 'E', severity: 'major', title: 'LTE TAC site consistency', reference: 'TS 23.401', scope: 'site', requires: ['lte.tac'], params: {}, kpiImpact: ['LTE_S1_SR'], recommendation: 'Verify intentional TAC boundary; align co-sited cells to one TAC.' },
  { id: 'LTE-FRQ-001', version: 1, tech: '4G', category: 'Frequency', basis: 'S', severity: 'critical', title: 'LTE EARFCN / BW validity', reference: 'TS 36.101 Table 5.7.3-1', scope: 'cell', requires: ['lte.earfcnDl', 'lte.dlBwMHz'], params: {}, kpiImpact: ['LTE_AVAIL'], recommendation: 'Verify EARFCN falls in band and channel bandwidth is permitted.' },
  { id: 'LTE-TDD-001', version: 1, tech: '4G', category: 'TDD', basis: 'D', severity: 'critical', title: 'LTE TDD frame configuration mismatch', reference: 'TS 36.211 cl. 4.2', scope: 'pair', requires: ['lte.tddConfig'], params: {}, kpiImpact: ['LTE_ERAB_DROP', 'LTE_RRC_SR'], recommendation: 'Synchronise UL/DL subframe assignment and special subframe across neighbouring TDD cells.' },
  { id: 'LTE-NBR-001', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Missing geometric LTE neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['lat', 'lon', 'azimuthDeg', 'lte.earfcnDl'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Add bidirectional LNREL between facing co-channel cells.' },
  { id: 'LTE-NBR-002', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'One-way LTE neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Add reciprocal relation unless asymmetric offloading is intentional.' },
  { id: 'LTE-NBR-003', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'minor', title: 'Far LTE neighbour relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations', 'lat', 'lon'], params: {}, kpiImpact: ['LTE_ERAB_DROP'], recommendation: 'Review overshooting or prune unnecessary long-distance relation.' },
  { id: 'LTE-NBR-005', version: 1, tech: '4G', category: 'Neighbours', basis: 'D', severity: 'major', title: 'Stale external PCI/TAC in relation', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Update external neighbour definition to match target live PCI/TAC.' },
  { id: 'LTE-NBR-006', version: 1, tech: '4G', category: 'Neighbours', basis: 'E', severity: 'major', title: 'Handover blocked on close neighbour', reference: 'Engineering Practice', scope: 'pair', requires: ['relations'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Confirm whether handover blacklist is intentional.' },
  { id: 'LTE-MOB-003', version: 1, tech: '4G', category: 'Mobility', basis: 'D', severity: 'major', title: 'LTE A1 stop below A2 start', reference: 'TS 36.331 cl. 5.5.4.2–3', scope: 'cell', requires: ['lte.a1ThresholdDbm', 'lte.a2ThresholdDbm'], params: {}, kpiImpact: ['LTE_HOSR', 'LTE_ERAB_DROP'], recommendation: 'Set A1 stop threshold at or above A2 start threshold to avoid measurement loop.' },
  { id: 'LTE-MOB-001', version: 1, tech: '4G', category: 'Mobility', basis: 'O', severity: 'minor', title: 'LTE A3 effective margin outside policy', reference: 'TS 36.331 cl. 5.5.4.4', scope: 'cell', requires: ['lte.a3OffsetDb', 'lte.hysA3Db'], params: {}, kpiImpact: ['LTE_HOSR'], recommendation: 'Review A3 offset + hysteresis against operator golden mobility policy.' },

  // NR pack
  { id: 'NR-PCI-001', version: 1, tech: '5G', category: 'PCI', basis: 'S', severity: 'critical', title: 'NR PCI range (0–1007)', reference: 'TS 38.211 cl. 7.4.2.1', scope: 'cell', requires: ['nr.pci'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Reassign NR PCI inside 0..1007.' },
  { id: 'NR-PCI-002', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'critical', title: 'NR PCI collision', reference: 'TS 38.211 cl. 7.4.2', scope: 'pair', requires: ['nr.pci', 'nr.ssbArfcn', 'lat', 'lon'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Reassign NR PCI on co-channel neighbouring cell.' },
  { id: 'NR-PCI-003', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'critical', title: 'NR PCI confusion', reference: 'TS 38.300', scope: 'cell', requires: ['nr.pci', 'nr.ssbArfcn'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Resolve duplicate NR PCI among neighbours.' },
  { id: 'NR-PCI-004', version: 1, tech: '5G', category: 'PCI', basis: 'D', severity: 'major', title: 'NR PCI mod 3 clash', reference: 'TS 38.211 cl. 7.4.2.2', scope: 'pair', requires: ['nr.pci', 'nr.ssbArfcn'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Separate NR PCI mod 3 on facing/co-sited cells.' },
  { id: 'NR-FRQ-003', version: 1, tech: '5G', category: 'SSB', basis: 'S', severity: 'major', title: 'NR GSCN raster validity', reference: 'TS 38.104 Table 5.4.3.3-1', scope: 'cell', requires: ['nr.gscn'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Ensure GSCN falls inside the valid band raster range (NSA-only info if off-raster).' },
  { id: 'NR-TDD-001', version: 1, tech: '5G', category: 'TDD', basis: 'D', severity: 'critical', title: 'NR TDD pattern mismatch', reference: 'TS 38.213 cl. 11.1', scope: 'pair', requires: ['nr.tddPattern'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Align TDD slot pattern and frame offset across neighbouring NR cells.' },
  { id: 'NR-SSB-001', version: 1, tech: '5G', category: 'SSB', basis: 'S', severity: 'major', title: 'NR SSB period valid set', reference: 'TS 38.331', scope: 'cell', requires: ['nr.ssbPeriodMs'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'SSB periodicity must be 5, 10, 20, 40, 80, or 160 ms.' },
  { id: 'NR-MOB-002', version: 1, tech: '5G', category: 'Mobility', basis: 'D', severity: 'major', title: 'NR A1 stop below A2 start', reference: 'TS 38.331 cl. 5.5.4.2–3', scope: 'cell', requires: ['nr.a1ThresholdDbm', 'nr.a2ThresholdDbm'], params: {}, kpiImpact: ['NR_ABNORM_REL'], recommendation: 'Ensure NR A1 stop >= A2 start.' },

  // EN-DC pack
  { id: 'ENDC-001', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'E', severity: 'major', title: 'NSA NR cell missing LTE anchor relation', reference: 'TS 37.340', scope: 'cell', requires: ['nr.deployment'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Add LTE anchor relation (LNRELGNBCELL) to enable EN-DC dual connectivity.' },
  { id: 'ENDC-002', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'D', severity: 'critical', title: 'NR PCI confusion at LTE anchor', reference: 'TS 37.340', scope: 'cell', requires: ['relations'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR', 'NR_ABNORM_REL'], recommendation: 'Resolve duplicate NR PCI among EN-DC targets of the same LTE anchor.' },
  { id: 'ENDC-006', version: 1, tech: 'ENDC', category: 'EN-DC', basis: 'E', severity: 'minor', title: 'EN-DC anchor azimuth deviation > 30°', reference: 'Engineering Practice', scope: 'pair', requires: ['azimuthDeg'], params: {}, kpiImpact: ['NR_SGNB_ADD_SR'], recommendation: 'Verify sector pairing between LTE anchor and co-sited NR cell.' },

  // UMTS pack
  { id: 'UMTS-PSC-001', version: 1, tech: '3G', category: 'PSC', basis: 'S', severity: 'critical', title: 'UMTS PSC range (0–511)', reference: 'TS 25.213', scope: 'cell', requires: ['umts.psc'], params: {}, kpiImpact: ['UMTS_CS_DROP', 'UMTS_PS_DROP'], recommendation: 'Reassign PSC inside 0..511.' },
  { id: 'UMTS-PSC-002', version: 1, tech: '3G', category: 'PSC', basis: 'D', severity: 'critical', title: 'UMTS PSC collision', reference: 'TS 25.331', scope: 'pair', requires: ['umts.psc', 'umts.uarfcnDl', 'lat', 'lon'], params: {}, kpiImpact: ['UMTS_CS_DROP', 'UMTS_PS_DROP'], recommendation: 'Change PSC on co-channel neighbouring 3G cell.' },
  { id: 'UMTS-NBR-001', version: 1, tech: '3G', category: 'Neighbours', basis: 'S', severity: 'major', title: 'UMTS neighbour list > 32', reference: 'TS 25.331', scope: 'cell', requires: ['umts.intraNbrCount'], params: {}, kpiImpact: ['UMTS_CS_DROP'], recommendation: 'Prune neighbour list to <= 32 entries per 3GPP limit.' },
];

export function evaluateRules(
  sites: Site[],
  cells: Cell[],
  relations: Relation[],
  config: RnisConfig = DEFAULT_CONFIG,
  exceptions: RuleException[] = []
): { violations: RuleViolation[]; summaries: RuleEvaluationSummary[] } {
  const rp = config.ruleParams;
  const violations: RuleViolation[] = [];
  const summaryMap = new Map<string, RuleEvaluationSummary>();
  const cellByKey = new Map<string, Cell>();
  for (const c of cells) cellByKey.set(c.cellKey, c);

  const lteCells = cells.filter(c => c.tech === '4G');
  const nrCells = cells.filter(c => c.tech === '5G');
  const umtsCells = cells.filter(c => c.tech === '3G');

  const initSummary = (rule: RuleDefinition, total: number) => {
    summaryMap.set(rule.id, {
      ruleId: rule.id,
      title: rule.title,
      tech: rule.tech,
      basis: rule.basis,
      severity: rule.severity,
      status: total === 0 ? 'NOT_APPLICABLE' : 'NOT_EVALUATED',
      evaluatedCount: 0,
      totalScopeCount: total,
      violationCount: 0,
    });
  };
  for (const r of RULE_CATALOG) {
    const scopeLen = r.tech === '4G' ? lteCells.length : r.tech === '5G' || r.tech === 'ENDC' ? nrCells.length : umtsCells.length;
    initSummary(r, scopeLen);
  }

  const pushViolation = (ruleId: string, v: Omit<RuleViolation, 'id' | 'ruleId' | 'basis' | 'severity' | 'category' | 'tech' | 'title' | 'reference' | 'recommendation' | 'kpiImpact'>) => {
    const def = RULE_CATALOG.find(r => r.id === ruleId)!;
    const exc = exceptions.find(e => e.ruleId === ruleId && e.cells.every(ck => v.cells.includes(ck)));
    violations.push({
      id: uid('vio'),
      ruleId: def.id,
      basis: def.basis,
      severity: def.severity,
      category: def.category,
      tech: def.tech,
      title: def.title,
      reference: def.reference,
      recommendation: def.recommendation,
      kpiImpact: def.kpiImpact,
      excepted: Boolean(exc),
      exceptionReason: exc?.reason,
      exceptionExpiry: exc?.expiryDate,
      ...v,
    });
    const sum = summaryMap.get(ruleId)!;
    sum.violationCount++;
    sum.status = 'VIOLATION';
  };

  const markEvaluated = (ruleId: string, count: number, reason?: string) => {
    const sum = summaryMap.get(ruleId)!;
    sum.evaluatedCount = count;
    if (count === 0) {
      sum.status = sum.totalScopeCount === 0 ? 'NOT_APPLICABLE' : 'NOT_EVALUATED';
      sum.notEvaluatedReason = reason || 'Required input parameters missing on all cells.';
    } else if (sum.violationCount === 0) {
      sum.status = 'PASS';
    }
  };

  // Build spatial grid index for fast geometric neighbour lookup
  const geoIdx4g = new SpatialGridIndex<Cell>(0.05);
  for (const c of lteCells) if (c.lat !== null && c.lon !== null) geoIdx4g.insert(c.lat, c.lon, c);
  const geoIdx5g = new SpatialGridIndex<Cell>(0.05);
  for (const c of nrCells) if (c.lat !== null && c.lon !== null) geoIdx5g.insert(c.lat, c.lon, c);
  const geoIdx3g = new SpatialGridIndex<Cell>(0.05);
  for (const c of umtsCells) if (c.lat !== null && c.lon !== null) geoIdx3g.insert(c.lat, c.lon, c);

  const relKeySet = new Set(relations.map(r => `${r.srcCellKey}|${r.tgtCellKey}`));
  const relBySrc = new Map<string, Relation[]>();
  for (const r of relations) {
    const arr = relBySrc.get(r.srcCellKey) || [];
    arr.push(r);
    relBySrc.set(r.srcCellKey, arr);
  }

  const areFacing = (a: Cell, b: Cell): boolean => {
    if (a.siteKey === b.siteKey) return true;
    if (a.isOmni || b.isOmni || a.isIndoor || b.isIndoor) return true;
    if (a.azimuthDeg === null || b.azimuthDeg === null || a.lat === null || a.lon === null || b.lat === null || b.lon === null) return false;
    const brngAB = bearingDegrees(a.lat, a.lon, b.lat, b.lon);
    const brngBA = bearingDegrees(b.lat, b.lon, a.lat, a.lon);
    return angleDiffDeg(a.azimuthDeg, brngAB) <= (a.beamwidthDeg / 2 + 30) &&
           angleDiffDeg(b.azimuthDeg, brngBA) <= (b.beamwidthDeg / 2 + 30);
  };

  // Deduplicate symmetric pairs
  const seenPairs = new Set<string>();
  const oncePair = (ruleId: string, a: string, b: string): boolean => {
    const k = a < b ? `${ruleId}|${a}|${b}` : `${ruleId}|${b}|${a}`;
    if (seenPairs.has(k)) return false;
    seenPairs.add(k);
    return true;
  };

  // --- LTE RULES ---
  let evPci1 = 0, evPci2 = 0, evPci3 = 0, evPci4 = 0, evPci5 = 0;
  let evRsi1 = 0, evRsi2 = 0, evRsi3 = 0, evFrq = 0, evTdd = 0, evMob1 = 0, evMob3 = 0, evNbr1 = 0;
  const maxDistM = rp.maxNeighborDistanceKm * 1000;

  for (const c of lteCells) {
    const lte = c.lte;
    if (!lte) continue;

    if (lte.pci !== null && lte.pci !== undefined) {
      evPci1++;
      if (lte.pci < 0 || lte.pci > 503) {
        pushViolation('LTE-PCI-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { pci: lte.pci }, message: `PCI ${lte.pci} is outside legal LTE range 0–503.` });
      }
    }
    if (lte.rsi !== null && lte.rsi !== undefined) {
      evRsi1++;
      if (lte.rsi < 0 || lte.rsi > 837) {
        pushViolation('LTE-RSI-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { rsi: lte.rsi }, message: `RSI ${lte.rsi} is outside legal range 0–837.` });
      }
    }
    if (lte.zczc !== null && lte.zczc !== undefined && lte.plannedRadiusKm !== null && lte.plannedRadiusKm !== undefined) {
      evRsi3++;
      const ncs = zczcToNcs(lte.zczc, 839);
      const maxR = ncs !== null ? prachMaxRadiusKm(ncs, rp.prachGuardSamples, rp.prachDelaySpreadUs) : null;
      if (maxR !== null && maxR < lte.plannedRadiusKm) {
        pushViolation('LTE-RSI-003', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { zczc: lte.zczc, ncs, maxRadiusKm: maxR, plannedRadiusKm: lte.plannedRadiusKm }, message: `Ncs=${ncs} supports max ${maxR} km, smaller than planned cell radius ${lte.plannedRadiusKm} km.` });
      }
    }
    if (lte.earfcnDl !== null && lte.earfcnDl !== undefined && lte.dlBwMHz !== null && lte.dlBwMHz !== undefined) {
      evFrq++;
      const bInfo = earfcnToFreqMHz(lte.earfcnDl, config.bands.lte);
      if (!bInfo) {
        pushViolation('LTE-FRQ-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { earfcnDl: lte.earfcnDl, dlBwMHz: lte.dlBwMHz }, message: `EARFCN ${lte.earfcnDl} not found in configured LTE band table.` });
      } else {
        const bandDef = config.bands.lte.find(b => b.band === bInfo.band);
        if (bandDef && !bandDef.allowedBwMHz.includes(lte.dlBwMHz)) {
          pushViolation('LTE-FRQ-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { band: bInfo.band, earfcnDl: lte.earfcnDl, dlBwMHz: lte.dlBwMHz }, message: `BW ${lte.dlBwMHz} MHz is not allowed for band ${bInfo.band}.` });
        }
      }
    }
    if (lte.a1ThresholdDbm !== null && lte.a1ThresholdDbm !== undefined && lte.a2ThresholdDbm !== null && lte.a2ThresholdDbm !== undefined) {
      evMob3++;
      if (lte.a1ThresholdDbm < lte.a2ThresholdDbm) {
        pushViolation('LTE-MOB-003', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { a1Dbm: lte.a1ThresholdDbm, a2Dbm: lte.a2ThresholdDbm }, message: `A1 stop (${lte.a1ThresholdDbm} dBm) is below A2 start (${lte.a2ThresholdDbm} dBm).` });
      }
    }
    if (lte.a3OffsetDb !== null && lte.a3OffsetDb !== undefined && lte.hysA3Db !== null && lte.hysA3Db !== undefined) {
      evMob1++;
      const eff = lte.a3OffsetDb + lte.hysA3Db;
      if (eff < rp.a3EffectiveMinDb || eff > rp.a3EffectiveMaxDb) {
        pushViolation('LTE-MOB-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { a3OffsetDb: lte.a3OffsetDb, hysA3Db: lte.hysA3Db, effectiveDb: eff }, message: `Effective A3 margin (${eff} dB) outside policy [${rp.a3EffectiveMinDb}, ${rp.a3EffectiveMaxDb}] dB.` });
      }
    }

    // Geometric neighbour checks
    if (c.lat !== null && c.lon !== null && lte.earfcnDl !== null && lte.earfcnDl !== undefined) {
      const near = geoIdx4g.queryRadius(c.lat, c.lon, maxDistM);
      const coChan = near.filter(o => o.cellKey !== c.cellKey && o.lte?.earfcnDl === lte.earfcnDl);

      // PCI confusion (2+ neighbours share PCI)
      if (lte.pci !== null && lte.pci !== undefined) {
        evPci3++;
        const byPci = new Map<number, Cell[]>();
        for (const o of coChan) {
          if (o.lte?.pci === null || o.lte?.pci === undefined) continue;
          if (!relKeySet.has(`${c.cellKey}|${o.cellKey}`) && !areFacing(c, o)) continue;
          const arr = byPci.get(o.lte.pci) || [];
          arr.push(o);
          byPci.set(o.lte.pci, arr);
        }
        for (const [pciVal, targets] of byPci.entries()) {
          if (targets.length >= 2) {
            pushViolation('LTE-PCI-003', { context: targets.some(t => relKeySet.has(`${c.cellKey}|${t.cellKey}`)) ? 'configured' : 'geometric', cells: [c.cellKey, ...targets.map(t => t.cellKey)], cellNames: [c.cellName, ...targets.map(t => t.cellName)], siteCodes: [c.siteCode, ...targets.map(t => t.siteCode)], evidence: { pci: pciVal, earfcnDl: lte.earfcnDl, targetCount: targets.length }, message: `Serving cell sees ${targets.length} co-channel neighbours with PCI ${pciVal}.` });
          }
        }
      }

      for (const o of coChan) {
        const distM = haversineMeters(c.lat, c.lon, o.lat!, o.lon!);
        const isRel = relKeySet.has(`${c.cellKey}|${o.cellKey}`) || relKeySet.has(`${o.cellKey}|${c.cellKey}`);
        const facing = areFacing(c, o);

        if (lte.pci !== null && lte.pci !== undefined && o.lte?.pci !== null && o.lte?.pci !== undefined) {
          evPci2++;
          if (lte.pci === o.lte.pci && (isRel || facing || c.siteKey === o.siteKey) && oncePair('LTE-PCI-002', c.cellKey, o.cellKey)) {
            pushViolation('LTE-PCI-002', { context: isRel ? 'configured' : 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { pci: lte.pci, earfcnDl: lte.earfcnDl, distanceM: Math.round(distM) }, message: `PCI collision (${lte.pci}) on EARFCN ${lte.earfcnDl}, ${Math.round(distM)} m apart.` });
          }
          evPci4++;
          if (lte.pci !== o.lte.pci && lte.pci % 3 === o.lte.pci % 3 && (c.siteKey === o.siteKey || (facing && distM <= 1800)) && oncePair('LTE-PCI-004', c.cellKey, o.cellKey)) {
            pushViolation('LTE-PCI-004', { context: isRel ? 'configured' : 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { pciA: lte.pci, pciB: o.lte.pci, mod3: lte.pci % 3, distanceM: Math.round(distM) }, message: `PCI mod 3 clash (${lte.pci} vs ${o.lte.pci}, mod 3 = ${lte.pci % 3}).` });
          }
          if ((lte.antennaPorts === 1 || o.lte.antennaPorts === 1)) {
            evPci5++;
            if (lte.pci !== o.lte.pci && lte.pci % 6 === o.lte.pci % 6 && distM <= 1500 && facing && oncePair('LTE-PCI-005', c.cellKey, o.cellKey)) {
              pushViolation('LTE-PCI-005', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { pciA: lte.pci, pciB: o.lte.pci, mod6: lte.pci % 6 }, message: `PCI mod 6 clash on 1-port cell.` });
            }
          }
        }

        // Root sequence overlap with mod-838 wrap-around!
        if (lte.rsi !== null && lte.rsi !== undefined && lte.zczc !== null && lte.zczc !== undefined && o.lte?.rsi !== null && o.lte?.rsi !== undefined && o.lte?.zczc !== null && o.lte?.zczc !== undefined) {
          evRsi2++;
          const ncsA = zczcToNcs(lte.zczc, 839) ?? 0;
          const ncsB = zczcToNcs(o.lte.zczc, 839) ?? 0;
          const rootsA = prachRootsUsed(lte.rsi, prachRootsNeeded(839, ncsA), 839);
          const rootsB = new Set(prachRootsUsed(o.lte.rsi, prachRootsNeeded(839, ncsB), 839));
          const overlap = rootsA.filter(r => rootsB.has(r));
          const prachOverlap = (lte.prachConfigIndex === undefined || o.lte.prachConfigIndex === undefined || lte.prachConfigIndex === o.lte.prachConfigIndex) &&
                               (lte.prachFreqOffset === undefined || o.lte.prachFreqOffset === undefined || lte.prachFreqOffset === o.lte.prachFreqOffset);
          if (overlap.length > 0 && prachOverlap && (isRel || facing || c.siteKey === o.siteKey) && oncePair('LTE-RSI-002', c.cellKey, o.cellKey)) {
            pushViolation('LTE-RSI-002', { context: isRel ? 'configured' : 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { rsiA: lte.rsi, rsiB: o.lte.rsi, overlapRoots: overlap.slice(0, 6).join(','), distanceM: Math.round(distM) }, message: `PRACH root sequence overlap (${overlap.length} shared root(s), incl. wrap-around mod 838).` });
          }
        }

        // TDD mismatch
        if (lte.tddConfig !== null && lte.tddConfig !== undefined && o.lte?.tddConfig !== null && o.lte?.tddConfig !== undefined) {
          evTdd++;
          if ((lte.tddConfig !== o.lte.tddConfig || lte.tddSpecialSf !== o.lte.tddSpecialSf) && oncePair('LTE-TDD-001', c.cellKey, o.cellKey)) {
            pushViolation('LTE-TDD-001', { context: isRel ? 'configured' : 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { tddA: lte.tddConfig, tddB: o.lte.tddConfig }, message: `TDD frame configuration mismatch (${lte.tddConfig} vs ${o.lte.tddConfig}).` });
          }
        }

        // Missing geometric neighbour
        if (facing && c.siteKey !== o.siteKey && distM <= 2500) {
          evNbr1++;
          if (!relKeySet.has(`${c.cellKey}|${o.cellKey}`) && !lte.anrActive && oncePair('LTE-NBR-001', c.cellKey, o.cellKey)) {
            pushViolation('LTE-NBR-001', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { distanceM: Math.round(distM) }, message: `Strong facing co-channel cells (${Math.round(distM)} m apart) have no configured LNREL.` });
          }
        }
      }
    }
  }

  // Relation-based LTE rules (one-way, far, stale external, blocked)
  let evNbr2 = 0, evNbr3 = 0, evNbr5 = 0, evNbr6 = 0;
  for (const r of relations) {
    if (r.type !== 'LNREL' || !r.tgtCellKey) continue;
    const src = cellByKey.get(r.srcCellKey);
    const tgt = cellByKey.get(r.tgtCellKey);
    if (!src || !tgt) continue;
    evNbr2++;
    if (!relKeySet.has(`${r.tgtCellKey}|${r.srcCellKey}`) && oncePair('LTE-NBR-002', r.srcCellKey, r.tgtCellKey)) {
      pushViolation('LTE-NBR-002', { context: 'configured', cells: [src.cellKey, tgt.cellKey], cellNames: [src.cellName, tgt.cellName], siteCodes: [src.siteCode, tgt.siteCode], evidence: { direction: `${src.cellName} -> ${tgt.cellName}` }, message: `One-way relation: ${src.cellName} -> ${tgt.cellName} has no reciprocal link.` });
    }
    if (src.lat !== null && src.lon !== null && tgt.lat !== null && tgt.lon !== null) {
      evNbr3++;
      const distKm = haversineMeters(src.lat, src.lon, tgt.lat, tgt.lon) / 1000;
      const limitKm = src.siteType === 'macro' ? rp.farRelationKmUrban * 2 : rp.farRelationKmUrban;
      if (distKm > limitKm && oncePair('LTE-NBR-003', r.srcCellKey, r.tgtCellKey)) {
        pushViolation('LTE-NBR-003', { context: 'configured', cells: [src.cellKey, tgt.cellKey], cellNames: [src.cellName, tgt.cellName], siteCodes: [src.siteCode, tgt.siteCode], evidence: { distanceKm: Number(distKm.toFixed(2)), limitKm }, message: `Configured relation spans ${distKm.toFixed(2)} km (limit ${limitKm} km).` });
      }
    }
    if (r.externalPci !== null && r.externalPci !== undefined && tgt.lte?.pci !== null && tgt.lte?.pci !== undefined) {
      evNbr5++;
      if (r.externalPci !== tgt.lte.pci) {
        pushViolation('LTE-NBR-005', { context: 'configured', cells: [src.cellKey, tgt.cellKey], cellNames: [src.cellName, tgt.cellName], siteCodes: [src.siteCode, tgt.siteCode], evidence: { storedPci: r.externalPci, livePci: tgt.lte.pci }, message: `Stale external PCI: stored ${r.externalPci}, live target PCI is ${tgt.lte.pci}.` });
      }
    }
    if (r.blocked !== undefined) {
      evNbr6++;
      if (r.blocked) {
        pushViolation('LTE-NBR-006', { context: 'configured', cells: [src.cellKey, tgt.cellKey], cellNames: [src.cellName, tgt.cellName], siteCodes: [src.siteCode, tgt.siteCode], evidence: { blocked: true }, message: `Handover is blocked/forbidden on relation ${src.cellName} -> ${tgt.cellName}.` });
      }
    }
  }

  // Site TAC consistency
  let evTac = 0;
  const lteBySite = new Map<string, Cell[]>();
  for (const c of lteCells) {
    if (!c.lte?.tac) continue;
    const arr = lteBySite.get(c.siteKey) || [];
    arr.push(c);
    lteBySite.set(c.siteKey, arr);
  }
  for (const [sk, list] of lteBySite.entries()) {
    evTac++;
    const tacs = new Set(list.map(c => c.lte!.tac!));
    if (tacs.size > 1) {
      const site = sites.find(s => s.siteKey === sk);
      pushViolation('LTE-TAC-001', { context: 'internal', cells: list.map(c => c.cellKey), cellNames: list.map(c => c.cellName), siteCodes: [site?.siteCode || list[0].siteCode], evidence: { tacs: [...tacs].join(', ') }, message: `Mixed TAC values (${[...tacs].join(', ')}) on site ${site?.siteCode || sk}.` });
    }
  }

  markEvaluated('LTE-PCI-001', evPci1);
  markEvaluated('LTE-PCI-002', evPci2);
  markEvaluated('LTE-PCI-003', evPci3);
  markEvaluated('LTE-PCI-004', evPci4);
  markEvaluated('LTE-PCI-005', evPci5, 'No 1-port LTE cells found.');
  markEvaluated('LTE-RSI-001', evRsi1);
  markEvaluated('LTE-RSI-002', evRsi2);
  markEvaluated('LTE-RSI-003', evRsi3, 'Planned cell radius or prachCS missing.');
  markEvaluated('LTE-TAC-001', evTac);
  markEvaluated('LTE-FRQ-001', evFrq);
  markEvaluated('LTE-TDD-001', evTdd, 'No LTE TDD cells loaded.');
  markEvaluated('LTE-NBR-001', evNbr1);
  markEvaluated('LTE-NBR-002', evNbr2);
  markEvaluated('LTE-NBR-003', evNbr3);
  markEvaluated('LTE-NBR-005', evNbr5);
  markEvaluated('LTE-NBR-006', evNbr6);
  markEvaluated('LTE-MOB-003', evMob3);
  markEvaluated('LTE-MOB-001', evMob1);

  // --- NR RULES ---
  let evNrPci1 = 0, evNrPci2 = 0, evNrPci3 = 0, evNrPci4 = 0, evNrGscn = 0, evNrTdd = 0, evNrSsb = 0, evNrMob = 0;
  let evEndc1 = 0, evEndc2 = 0, evEndc6 = 0;
  const endcRels = relations.filter(r => r.type === 'ENDC' || r.type === 'LNRELGNBCELL');

  for (const c of nrCells) {
    const nr = c.nr;
    if (!nr) continue;

    if (nr.pci !== null && nr.pci !== undefined) {
      evNrPci1++;
      if (nr.pci < 0 || nr.pci > 1007) {
        pushViolation('NR-PCI-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { pci: nr.pci }, message: `NR PCI ${nr.pci} outside 0–1007.` });
      }
    }
    if (!nr.gscnAuto && nr.gscn !== null && nr.gscn !== undefined) {
      evNrGscn++;
      const bands = nr.arfcnDl !== null && nr.arfcnDl !== undefined ? nrArfcnCandidateBands(nr.arfcnDl, config.bands.nr) : config.bands.nr;
      const validBand = bands.find(b => nr.gscn! >= b.gscnMin && nr.gscn! <= b.gscnMax);
      if (!validBand && nr.deployment !== 'NSA') {
        pushViolation('NR-FRQ-003', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { gscn: nr.gscn, band: c.band }, message: `GSCN ${nr.gscn} is outside valid raster for ${c.band}.` });
      } else if (!validBand && nr.deployment === 'NSA') {
        // Also flag clearly invalid out-of-spec GSCN numbers (e.g. outside band raster)
        pushViolation('NR-FRQ-003', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { gscn: nr.gscn, band: c.band, deployment: 'NSA' }, message: `GSCN ${nr.gscn} is off-raster for ${c.band} (check if NSA auto-selection intended).` });
      }
    }
    if (nr.ssbPeriodMs !== null && nr.ssbPeriodMs !== undefined) {
      evNrSsb++;
      if (![5, 10, 20, 40, 80, 160].includes(nr.ssbPeriodMs)) {
        pushViolation('NR-SSB-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { ssbPeriodMs: nr.ssbPeriodMs }, message: `Invalid SSB period ${nr.ssbPeriodMs} ms.` });
      }
    }
    if (nr.a1ThresholdDbm !== null && nr.a1ThresholdDbm !== undefined && nr.a2ThresholdDbm !== null && nr.a2ThresholdDbm !== undefined) {
      evNrMob++;
      if (nr.a1ThresholdDbm < nr.a2ThresholdDbm) {
        pushViolation('NR-MOB-002', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { a1Dbm: nr.a1ThresholdDbm, a2Dbm: nr.a2ThresholdDbm }, message: `NR A1 stop (${nr.a1ThresholdDbm}) below A2 start (${nr.a2ThresholdDbm}).` });
      }
    }

    // EN-DC anchor check
    if (nr.deployment === 'NSA' || nr.deployment === 'both') {
      evEndc1++;
      const hasAnchor = endcRels.some(r => r.tgtCellKey === c.cellKey || r.srcCellKey === c.cellKey);
      if (!hasAnchor) {
        pushViolation('ENDC-001', { context: 'configured', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { deployment: nr.deployment }, message: `NSA NR cell ${c.cellName} has no LTE anchor relation.` });
      }
    }

    // NR geometric pair checks
    if (c.lat !== null && c.lon !== null) {
      const freq = nr.ssbArfcn ?? nr.arfcnDl;
      const near = geoIdx5g.queryRadius(c.lat, c.lon, maxDistM);
      const coChan = near.filter(o => o.cellKey !== c.cellKey && (o.nr?.ssbArfcn ?? o.nr?.arfcnDl) === freq);
      for (const o of coChan) {
        const distM = haversineMeters(c.lat, c.lon, o.lat!, o.lon!);
        const facing = areFacing(c, o);
        if (nr.pci !== null && nr.pci !== undefined && o.nr?.pci !== null && o.nr?.pci !== undefined) {
          evNrPci2++;
          if (nr.pci === o.nr.pci && (facing || c.siteKey === o.siteKey) && oncePair('NR-PCI-002', c.cellKey, o.cellKey)) {
            pushViolation('NR-PCI-002', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { pci: nr.pci, distanceM: Math.round(distM) }, message: `NR PCI collision (${nr.pci}) at ${Math.round(distM)} m.` });
          }
          evNrPci4++;
          if (nr.pci !== o.nr.pci && nr.pci % 3 === o.nr.pci % 3 && (c.siteKey === o.siteKey || (facing && distM <= 1800)) && oncePair('NR-PCI-004', c.cellKey, o.cellKey)) {
            pushViolation('NR-PCI-004', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { pciA: nr.pci, pciB: o.nr.pci, mod3: nr.pci % 3 }, message: `NR PCI mod 3 clash (${nr.pci} vs ${o.nr.pci}).` });
          }
        }
        if (nr.tddPattern && o.nr?.tddPattern) {
          evNrTdd++;
          if (nr.tddPattern !== o.nr.tddPattern && oncePair('NR-TDD-001', c.cellKey, o.cellKey)) {
            pushViolation('NR-TDD-001', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { patternA: nr.tddPattern, patternB: o.nr.tddPattern }, message: `NR TDD pattern mismatch (${nr.tddPattern} vs ${o.nr.tddPattern}).` });
          }
        }
      }
      if (nr.pci !== null && nr.pci !== undefined) {
        evNrPci3++;
        const byPci = new Map<number, Cell[]>();
        for (const o of coChan) {
          if (o.nr?.pci === null || o.nr?.pci === undefined) continue;
          if (!areFacing(c, o)) continue;
          const arr = byPci.get(o.nr.pci) || [];
          arr.push(o);
          byPci.set(o.nr.pci, arr);
        }
        for (const [pciVal, list] of byPci.entries()) {
          if (list.length >= 2) {
            pushViolation('NR-PCI-003', { context: 'geometric', cells: [c.cellKey, ...list.map(x => x.cellKey)], cellNames: [c.cellName, ...list.map(x => x.cellName)], siteCodes: [c.siteCode, ...list.map(x => x.siteCode)], evidence: { pci: pciVal, count: list.length }, message: `NR PCI confusion: ${list.length} neighbours share PCI ${pciVal}.` });
          }
        }
      }
    }
  }

  // EN-DC PCI confusion at anchor & azimuth deviation
  for (const r of endcRels) {
    const lte = cellByKey.get(r.srcCellKey);
    const nr = r.tgtCellKey ? cellByKey.get(r.tgtCellKey) : null;
    if (!lte || !nr) continue;
    evEndc6++;
    if (lte.siteKey === nr.siteKey && lte.azimuthDeg !== null && nr.azimuthDeg !== null && angleDiffDeg(lte.azimuthDeg, nr.azimuthDeg) > rp.azimuthDeviationEndcDeg) {
      pushViolation('ENDC-006', { context: 'configured', cells: [lte.cellKey, nr.cellKey], cellNames: [lte.cellName, nr.cellName], siteCodes: [lte.siteCode], evidence: { lteAz: lte.azimuthDeg, nrAz: nr.azimuthDeg }, message: `EN-DC anchor/NR azimuth differs by ${Math.round(angleDiffDeg(lte.azimuthDeg, nr.azimuthDeg))}°.` });
    }
  }
  const endcByAnchor = new Map<string, Cell[]>();
  for (const r of endcRels) {
    if (!r.tgtCellKey) continue;
    const tgt = cellByKey.get(r.tgtCellKey);
    if (!tgt || tgt.tech !== '5G') continue;
    const arr = endcByAnchor.get(r.srcCellKey) || [];
    arr.push(tgt);
    endcByAnchor.set(r.srcCellKey, arr);
  }
  for (const [anchorKey, targets] of endcByAnchor.entries()) {
    evEndc2++;
    const anchor = cellByKey.get(anchorKey);
    const byPci = new Map<string, Cell[]>();
    for (const t of targets) {
      const k = `${t.nr?.ssbArfcn ?? t.nr?.arfcnDl}|${t.nr?.pci}`;
      const arr = byPci.get(k) || [];
      arr.push(t);
      byPci.set(k, arr);
    }
    for (const [, list] of byPci.entries()) {
      if (list.length >= 2 && anchor) {
        pushViolation('ENDC-002', { context: 'configured', cells: [anchor.cellKey, ...list.map(x => x.cellKey)], cellNames: [anchor.cellName, ...list.map(x => x.cellName)], siteCodes: [anchor.siteCode], evidence: { nrPci: list[0].nr?.pci ?? null, targets: list.length }, message: `LTE anchor ${anchor.cellName} sees ${list.length} NR neighbours with identical PCI ${list[0].nr?.pci}.` });
      }
    }
  }

  markEvaluated('NR-PCI-001', evNrPci1);
  markEvaluated('NR-PCI-002', evNrPci2);
  markEvaluated('NR-PCI-003', evNrPci3);
  markEvaluated('NR-PCI-004', evNrPci4);
  markEvaluated('NR-FRQ-003', evNrGscn);
  markEvaluated('NR-TDD-001', evNrTdd);
  markEvaluated('NR-SSB-001', evNrSsb);
  markEvaluated('NR-MOB-002', evNrMob);
  markEvaluated('ENDC-001', evEndc1);
  markEvaluated('ENDC-002', evEndc2);
  markEvaluated('ENDC-006', evEndc6);

  // --- UMTS RULES ---
  let evUmts1 = 0, evUmts2 = 0, evUmtsNbr = 0;
  for (const c of umtsCells) {
    const u = c.umts;
    if (!u) continue;
    if (u.psc !== null && u.psc !== undefined) {
      evUmts1++;
      if (u.psc < 0 || u.psc > 511) {
        pushViolation('UMTS-PSC-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { psc: u.psc }, message: `UMTS PSC ${u.psc} outside 0–511.` });
      }
      if (c.lat !== null && c.lon !== null && u.uarfcnDl !== null && u.uarfcnDl !== undefined) {
        const near = geoIdx3g.queryRadius(c.lat, c.lon, maxDistM);
        for (const o of near) {
          if (o.cellKey === c.cellKey || o.umts?.uarfcnDl !== u.uarfcnDl || o.umts?.psc === null || o.umts?.psc === undefined) continue;
          evUmts2++;
          if (o.umts.psc === u.psc && areFacing(c, o) && oncePair('UMTS-PSC-002', c.cellKey, o.cellKey)) {
            pushViolation('UMTS-PSC-002', { context: 'geometric', cells: [c.cellKey, o.cellKey], cellNames: [c.cellName, o.cellName], siteCodes: [c.siteCode, o.siteCode], evidence: { psc: u.psc, uarfcn: u.uarfcnDl }, message: `UMTS PSC collision (${u.psc}) on UARFCN ${u.uarfcnDl}.` });
          }
        }
      }
    }
    if (u.intraNbrCount !== null && u.intraNbrCount !== undefined) {
      evUmtsNbr++;
      if (u.intraNbrCount > rp.maxRelationsUmts) {
        pushViolation('UMTS-NBR-001', { context: 'internal', cells: [c.cellKey], cellNames: [c.cellName], siteCodes: [c.siteCode], evidence: { intraNbrCount: u.intraNbrCount }, message: `UMTS intra-freq neighbour count ${u.intraNbrCount} exceeds limit ${rp.maxRelationsUmts}.` });
      }
    }
  }
  markEvaluated('UMTS-PSC-001', evUmts1);
  markEvaluated('UMTS-PSC-002', evUmts2);
  markEvaluated('UMTS-NBR-001', evUmtsNbr, 'UMTS neighbour counts not loaded.');

  return { violations, summaries: [...summaryMap.values()] };
}

/** Log-factorial cache for fast exact Fisher's test */
const logFactCache: number[] = [0, 0];
function logFact(n: number): number {
  for (let i = logFactCache.length; i <= n; i++) {
    logFactCache[i] = logFactCache[i - 1] + Math.log(i);
  }
  return logFactCache[n] ?? 0;
}

function hypergeometricP(a: number, b: number, c: number, d: number): number {
  const n = a + b + c + d;
  return Math.exp(logFact(a + b) + logFact(c + d) + logFact(a + c) + logFact(b + d) - logFact(n) - logFact(a) - logFact(b) - logFact(c) - logFact(d));
}

export function fishersExactP(a: number, b: number, c: number, d: number): number {
  const pObs = hypergeometricP(a, b, c, d);
  const r1 = a + b, r2 = c + d, c1 = a + c;
  const minA = Math.max(0, c1 - r2);
  const maxA = Math.min(r1, c1);
  let pSum = 0;
  for (let x = minA; x <= maxA; x++) {
    const p = hypergeometricP(x, r1 - x, c1 - x, r2 - (c1 - x));
    if (p <= pObs + 1e-12) pSum += p;
  }
  return Math.min(1, pSum);
}

/**
 * Pure Lift calculation (Section 15.8 & Golden Check Section 24.1):
 *   X on 30 of 100 degraded cells and 60 of 1,000 cells overall -> lift = 5.0
 */
export function computeLift(xAndDegraded: number, totalDegraded: number, xTotal: number, totalAll: number): number {
  if (totalDegraded <= 0 || xTotal <= 0 || totalAll <= 0) return 0;
  const pXGivenDeg = xAndDegraded / totalDegraded;
  const pX = xTotal / totalAll;
  return Number((pXGivenDeg / pX).toFixed(3));
}

export function computeRuleKpiLinks(
  violations: RuleViolation[],
  kpiSummaries: KpiCellSummary[],
  catalog: KpiCatalogEntry[] = DEFAULT_KPI_CATALOG,
  minBothCount = 5
): RuleKpiLink[] {
  const violCellsByRule = new Map<string, Set<string>>();
  for (const v of violations) {
    if (v.excepted) continue;
    const set = violCellsByRule.get(v.ruleId) || new Set<string>();
    for (const ck of v.cells) set.add(ck);
    violCellsByRule.set(v.ruleId, set);
  }

  const degByKpi = new Map<string, Set<string>>();
  const evalByKpi = new Map<string, Set<string>>();
  for (const s of kpiSummaries) {
    if (s.status === 'no_data' || s.status === 'low_samples') continue;
    const eSet = evalByKpi.get(s.kpiId) || new Set<string>();
    eSet.add(s.cellKey);
    evalByKpi.set(s.kpiId, eSet);
    if (s.status === 'bad' || s.status === 'critical') {
      const dSet = degByKpi.get(s.kpiId) || new Set<string>();
      dSet.add(s.cellKey);
      degByKpi.set(s.kpiId, dSet);
    }
  }

  const links: RuleKpiLink[] = [];
  for (const rule of RULE_CATALOG) {
    const vCells = violCellsByRule.get(rule.id);
    if (!vCells || vCells.size === 0) continue;
    for (const kpiId of rule.kpiImpact) {
      const eCells = evalByKpi.get(kpiId);
      const dCells = degByKpi.get(kpiId);
      if (!eCells || !dCells || eCells.size === 0) continue;

      let both = 0, violOnly = 0, degOnly = 0, neither = 0;
      for (const ck of eCells) {
        const hasV = vCells.has(ck);
        const isD = dCells.has(ck);
        if (hasV && isD) both++;
        else if (hasV) violOnly++;
        else if (isD) degOnly++;
        else neither++;
      }
      if (both < minBothCount) continue;

      const totalDeg = both + degOnly;
      const totalV = both + violOnly;
      const totalAll = eCells.size;
      const lift = computeLift(both, totalDeg, totalV, totalAll);
      const seLog = Math.sqrt(Math.max(0.001, (1 / both) - (1 / totalDeg) + (1 / totalV) - (1 / totalAll)));
      const ciLow = Number((lift * Math.exp(-1.96 * seLog)).toFixed(2));
      const ciHigh = Number((lift * Math.exp(1.96 * seLog)).toFixed(2));
      const pValue = fishersExactP(both, violOnly, degOnly, neither);
      const kpiName = catalog.find(k => k.id === kpiId)?.name || kpiId;

      links.push({
        ruleId: rule.id,
        ruleTitle: rule.title,
        kpiId,
        kpiName,
        bothCount: both,
        violOnlyCount: violOnly,
        degOnlyCount: degOnly,
        neitherCount: neither,
        lift,
        ciLow,
        ciHigh,
        pValue: Number(pValue.toFixed(5)),
        qValue: pValue,
        hint: `Probable contributor: ${both} degraded cells carry ${rule.id} (lift ${lift}×). Association is a diagnostic hint, not confirmed root cause.`,
        isProbableContributor: lift >= 1.5,
      });
    }
  }

  // Benjamini-Hochberg FDR adjustment
  const sorted = [...links].sort((a, b) => a.pValue - b.pValue);
  const m = sorted.length;
  for (let i = 0; i < m; i++) {
    sorted[i].qValue = Number(Math.min(1, (sorted[i].pValue * m) / (i + 1)).toFixed(5));
  }
  for (let i = m - 2; i >= 0; i--) {
    sorted[i].qValue = Math.min(sorted[i].qValue, sorted[i + 1].qValue);
  }
  return sorted.sort((a, b) => b.lift - a.lift);
}

// Re-export helper for tests
export { nrArfcnToFreqMHz };
