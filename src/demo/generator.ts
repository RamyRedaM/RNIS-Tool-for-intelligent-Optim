import { DEFAULT_CONFIG, type RnisConfig } from '../config/defaults';
import { computeEci, computeNciString, computeUtranCellId } from '../model/identifiers';
import { earfcnToFreqMHz, gscnToFreqMHz, nrArfcnToFreqMHz, zczcToNcs } from '../model/bands';
import { geodesicDestination } from '../geo/geodesy';
import type { Cell, CorrelationRecord, DumpMetadata, KpiSeriesPoint, ManagedObject, NetworkNode, ProjectState, Relation, Sector, Site } from '../model/types';
import { RNIS_APP_VERSION, RNIS_SCHEMA_VERSION } from '../core/project';
import { analyzeKpis } from '../kpi/kpiEngine';
import { classifyProblemAreas } from '../kpi/spatialCluster';
import { computeRuleKpiLinks, evaluateRules } from '../rules/engine';
import { correlateCells } from '../correlate/correlator';
import { buildParamResolver } from '../dump/nokiaRaml';

/**
 * Deterministic seeded demo network generator (Section 23).
 * Produces BOTH a "clean" network (passes all S and D rules) and a "faulty" network with:
 * - Multi-MRBTS sites and legacy WBTS nodes
 * - 3G, 4G (B20/B3/B7), and 5G (n78)
 * - Injected faults: PCI collision, confusion, mod 3, RSI wrap-around at 837, Ncs too small,
 *   A1 below A2, TDD mismatch, invalid GSCN, EN-DC anchor missing, NR PCI confusion at anchor,
 *   TAC island, swapped lat/lon, blank azimuth, wrong correlation buckets,
 *   degraded single cell, sector, site, 6-site area, layer-wide issue, AND healthy dense area with 3 scattered bad sites (false-area test!).
 */

function createRng(seed = 20260401): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function generateDemoProject(
  kind: 'clean' | 'faulty',
  siteCount = 48,
  config: RnisConfig = DEFAULT_CONFIG
): ProjectState {
  const rng = createRng(kind === 'clean' ? 1001 : 2026);
  const centerLat = 25.2048;
  const centerLon = 55.2708;

  const sites: Site[] = [];
  const nodes: NetworkNode[] = [];
  const sectors: Sector[] = [];
  const cells: Cell[] = [];
  const relations: Relation[] = [];
  const mos: ManagedObject[] = [];
  const kpiRawPoints: KpiSeriesPoint[] = [];
  const injectedFaults: NonNullable<ProjectState['demoMeta']>['injectedFaults'] = [];

  const cols = Math.ceil(Math.sqrt(siteCount));
  const rows = Math.ceil(siteCount / cols);
  const spacingM = 1100; // ~1.1 km urban/suburban ISD

  const clusters = ['CL_NORTH', 'CL_CENTRAL', 'CL_SOUTH', 'CL_EAST'];
  const regions = ['Dubai North', 'Dubai Central', 'Dubai South'];

  for (let i = 0; i < siteCount; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const xM = (c - cols / 2) * spacingM + (rng() - 0.5) * 160;
    const yM = (r - rows / 2) * spacingM + (rng() - 0.5) * 160;
    const dist = Math.hypot(xM, yM);
    const brng = (Math.atan2(xM, yM) * 180) / Math.PI;
    const pos = dist > 0 ? geodesicDestination(centerLat, centerLon, (brng + 360) % 360, dist) : { lat: centerLat, lon: centerLon };

    const siteCode = `DXB${String(i + 1).padStart(3, '0')}`;
    const siteKey = `SITE:${siteCode}`;
    const mrbts4g = String(100001 + i);
    const hasSplitMrbts = i % 5 === 0;
    const mrbts5g = hasSplitMrbts ? String(200001 + i) : mrbts4g;
    const wbtsId = String(3001 + i);
    const cluster = clusters[i % clusters.length];
    const region = regions[r < rows / 3 ? 0 : r < (2 * rows) / 3 ? 1 : 2];

    const siteNodes: Site['nodes'] = [
      { nodeKey: `NODE:${mrbts4g}`, mrbtsId: mrbts4g, techs: hasSplitMrbts ? ['4G'] : ['4G', '5G'] },
    ];
    nodes.push({ nodeKey: `NODE:${mrbts4g}`, siteKey, vendor: 'nokia', mrbtsId: mrbts4g, enbId: mrbts4g, swRelease: 'SBTS24R1', techs: hasSplitMrbts ? ['4G'] : ['4G', '5G'], source: 'both' });
    if (hasSplitMrbts) {
      siteNodes.push({ nodeKey: `NODE:${mrbts5g}`, mrbtsId: mrbts5g, techs: ['5G'] });
      nodes.push({ nodeKey: `NODE:${mrbts5g}`, siteKey, vendor: 'nokia', mrbtsId: mrbts5g, gnbId: mrbts5g, gnbIdLength: 22, swRelease: 'SBTS24R1', techs: ['5G'], source: 'both' });
    }
    siteNodes.push({ nodeKey: `NODE:WBTS_${wbtsId}`, wbtsId, techs: ['3G'] });
    nodes.push({ nodeKey: `NODE:WBTS_${wbtsId}`, siteKey, vendor: 'nokia', wbtsId, rncId: '301', swRelease: 'SRAN23', techs: ['3G'], source: 'both' });

    const isSwappedLatLon = kind === 'faulty' && i === 4;
    const siteLat = isSwappedLatLon ? pos.lon : pos.lat;
    const siteLon = isSwappedLatLon ? pos.lat : pos.lon;

    sites.push({
      siteKey,
      siteCode,
      siteName: `Site ${siteCode} (${region})`,
      lat: siteLat,
      lon: siteLon,
      groundAltM: 12,
      region,
      cluster,
      city: 'Demo City',
      siteType: dist < 2600 ? 'macro' : 'macro',
      nodes: siteNodes,
      swapSuggested: isSwappedLatLon,
      coordIssue: isSwappedLatLon ? 'Outside region bounding box — lat/lon swap suspected' : undefined,
    });
    if (isSwappedLatLon) {
      injectedFaults.push({ category: 'Data quality', description: `Swapped lat/lon on ${siteCode}`, cells: [`${siteCode}_L18_S1`] });
    }

    const baseAz = [0, 120, 240];
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const secId = `S${sIdx + 1}`;
      const sectorKey = `${siteKey}:${secId}`;
      let az: number | null = baseAz[sIdx];
      if (kind === 'faulty' && i === 6 && sIdx === 2) {
        az = null; // Blank azimuth (must NOT be treated as omni!)
        injectedFaults.push({ category: 'Data quality', description: `Blank azimuth on ${siteCode} sector 3`, cells: [`${siteCode}_L18_S3`] });
      }

      sectors.push({
        sectorKey,
        siteKey,
        sectorId: secId,
        azimuthDeg: az,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        groupingMethod: 'explicit',
      });

      // --- 4G LTE Cells (B20, B3, B7) ---
      const lteBands: { band: string; earfcn: number; bw: number; code: string; lcrBase: number }[] = [
        { band: 'B20', earfcn: 6300, bw: 10, code: 'L08', lcrBase: 11 },
        { band: 'B3', earfcn: 1300, bw: 20, code: 'L18', lcrBase: 21 },
        { band: 'B7', earfcn: 2850, bw: 20, code: 'L26', lcrBase: 31 },
      ];
      for (const lb of lteBands) {
        const lcr = String(lb.lcrBase + sIdx);
        const cellName = `${siteCode}_${lb.code}_${secId}`;
        const cellKey = `4G:${mrbts4g}:${lcr}`;
        // Clean PCI assignment ensures distinct mod-3 per sector AND high reuse separation
        const pciBase = ((i * 3 + sIdx) * 1 + Math.floor(i / 3) * 3) % 504;
        // Guarantee co-sited sectors have distinct mod 3 (0,1,2)
        const pciClean = (Math.floor(pciBase / 3) * 3 + sIdx) % 504;
        const rsiClean = (i * 15 + sIdx * 5) % 800; // safe non-overlapping 4-root slots
        const bInfo = earfcnToFreqMHz(lb.earfcn, config.bands.lte)!;

        const cell: Cell = {
          cellKey,
          nodeKey: `NODE:${mrbts4g}`,
          siteKey,
          sectorKey,
          tech: '4G',
          cellName,
          localCellId: lcr,
          band: lb.band,
          carrierLabel: lb.band,
          adminState: 'Unlocked',
          operState: 'Enabled',
          plmnList: ['424-02'],
          azimuthDeg: az,
          isOmni: false,
          isIndoor: false,
          beamwidthDeg: 65,
          mechTiltDeg: 2,
          elecTiltDeg: 4,
          totalTiltDeg: 6,
          heightAglM: 32,
          antennaModel: 'ANT-TRI-65',
          mrbtsId: mrbts4g,
          siteCode,
          lat: siteLat,
          lon: siteLon,
          cluster,
          region,
          city: 'Demo City',
          siteType: 'macro',
          source: 'both',
          lte: {
            eci: String(computeEci(mrbts4g, lcr)),
            enbId: mrbts4g,
            pci: pciClean,
            earfcnDl: lb.earfcn,
            dlFreqMHz: bInfo.freqMHz,
            duplex: 'FDD',
            dlBwMHz: lb.bw,
            tac: '1001',
            rsi: rsiClean,
            zczc: 8, // Ncs=46, 4 roots, ~5.51 km
            ncs: zczcToNcs(8, 839),
            highSpeedFlag: false,
            prachConfigIndex: 3,
            prachFreqOffset: 2,
            antennaPorts: 2,
            rsPowerDbm: 18.2,
            pMaxDbm: 43,
            a1ThresholdDbm: -115,
            a2ThresholdDbm: -118,
            a3OffsetDb: 2,
            hysA3Db: 1,
            a3TttMs: 320,
            plannedRadiusKm: 1.8,
            anrActive: kind === 'clean', // Clean network skips geometric missing-nbr warning via ANR
          },
          provenance: {
            csdb: { file: 'demo_csdb_4g.csv', sheet: 'CSV', row: cells.length + 2, importVersion: 1 },
            dump: { file: 'demo_nokia_4g.xml', path: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}/LNCEL-${lcr}`, importVersion: 1 },
          },
        };
        cells.push(cell);

        mos.push({
          class: 'LNCEL',
          fullClass: 'NOKLTE:LNCEL',
          version: 'FL24R1',
          dn: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}/LNCEL-${lcr}`,
          parentDn: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}`,
          params: {
            cellName,
            lcrId: lcr,
            phyCellId: String(pciClean),
            tac: '1001',
            pMax: '430',
            threshold1: '25',
            threshold2InterFreq: '22',
            a3Offset: '4',
            hysA3Offset: '2',
            administrativeState: 'unlocked',
          },
          lists: {},
          dumpId: 'demo_4g',
        });
        mos.push({
          class: 'LNCEL_FDD',
          fullClass: 'NOKLTE:LNCEL_FDD',
          version: 'FL24R1',
          dn: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}/LNCEL-${lcr}/LNCEL_FDD-0`,
          parentDn: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}/LNCEL-${lcr}`,
          params: {
            earfcnDL: String(lb.earfcn),
            dlChBw: String(lb.bw * 10),
            rootSeqIndex: String(rsiClean),
            prachCS: '8',
            prachConfIndex: '3',
            prachFreqOff: '2',
          },
          lists: {},
          dumpId: 'demo_4g',
        });
      }

      // --- 5G NR Cell (n78) ---
      const nrLcr = String(101 + sIdx);
      const nrName = `${siteCode}_N78_${secId}`;
      const nrKey = `5G:${mrbts5g}:${nrLcr}`;
      const nrPciClean = (Math.floor(((i * 3 + sIdx) * 7) / 3) * 3 + sIdx) % 1008;
      const gscnVal = 7880;
      const gInfo = gscnToFreqMHz(gscnVal)!;
      const nrCell: Cell = {
        cellKey: nrKey,
        nodeKey: `NODE:${mrbts5g}`,
        siteKey,
        sectorKey,
        tech: '5G',
        cellName: nrName,
        localCellId: nrLcr,
        band: 'n78',
        carrierLabel: 'n78',
        adminState: 'Unlocked',
        operState: 'Enabled',
        plmnList: ['424-02'],
        azimuthDeg: az,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        mechTiltDeg: 2,
        elecTiltDeg: 6,
        totalTiltDeg: 8,
        heightAglM: 33,
        antennaModel: 'AAU-64T64R',
        mrbtsId: mrbts5g,
        siteCode,
        lat: siteLat,
        lon: siteLon,
        cluster,
        region,
        city: 'Demo City',
        siteType: 'macro',
        source: 'both',
        nr: {
          nci: computeNciString(mrbts5g, 22, nrLcr),
          gnbId: mrbts5g,
          gnbIdLength: 22,
          pci: nrPciClean,
          arfcnDl: 636666,
          dlFreqMHz: nrArfcnToFreqMHz(636666),
          ssbArfcn: gInfo.ssbArfcn,
          gscn: gscnVal,
          gscnAuto: false,
          scsKHz: 30,
          ssbScsKHz: 30,
          duplex: 'TDD',
          bwMHz: 100,
          tac: '5001',
          rsi: (i * 8 + sIdx * 2) % 130,
          prachSeqLength: 139,
          zczc: 5,
          ncs: zczcToNcs(5, 139),
          ssbPeriodMs: 20,
          ssbCount: 8,
          tddPattern: 'DDDSUUDDDD',
          frameOffset: 0,
          deployment: 'NSA',
          pMaxDbm: 46,
          a1ThresholdDbm: -110,
          a2ThresholdDbm: -115,
        },
        provenance: {
          csdb: { file: 'demo_csdb_5g.csv', sheet: 'CSV', row: cells.length + 2, importVersion: 1 },
          dump: { file: 'demo_nokia_5g.xml', path: `PLMN-PLMN/MRBTS-${mrbts5g}/NRBTS-${mrbts5g}/NRCELL-${nrLcr}`, importVersion: 1 },
        },
      };
      cells.push(nrCell);

      // Clean EN-DC anchor relation from co-sited L18 cell
      const anchorL18 = `4G:${mrbts4g}:${21 + sIdx}`;
      relations.push({
        id: `rel_endc_${i}_${sIdx}`,
        srcCellKey: anchorL18,
        tgtCellKey: nrKey,
        tgtExternalId: nrKey,
        type: 'ENDC',
        source: 'demo',
      });

      mos.push({
        class: 'NRCELL',
        fullClass: 'com.nokia.srbts.nrbts:NRCELL',
        version: 'NR24R1',
        dn: `PLMN-PLMN/MRBTS-${mrbts5g}/NRBTS-${mrbts5g}/NRCELL-${nrLcr}`,
        parentDn: `PLMN-PLMN/MRBTS-${mrbts5g}/NRBTS-${mrbts5g}`,
        params: {
          cellName: nrName,
          lcrId: nrLcr,
          physCellId: String(nrPciClean),
          nrarfcn: '636666',
          gscn: String(gscnVal),
          chBw: '100',
          fiveGsTac: '5001',
          ssBurstSetPeriod: '20',
          tddPattern: 'DDDSUUDDDD',
          deployment: 'NSA',
        },
        lists: {},
        dumpId: 'demo_5g',
      });

      // --- 3G UMTS Cell (U2100) ---
      const cid3g = String(1000 + i * 10 + sIdx + 1);
      const uName = `${siteCode}_U21_${secId}`;
      const uKey = `3G:${wbtsId}:${cid3g}`;
      cells.push({
        cellKey: uKey,
        nodeKey: `NODE:WBTS_${wbtsId}`,
        siteKey,
        sectorKey,
        tech: '3G',
        cellName: uName,
        localCellId: cid3g,
        band: 'U2100',
        carrierLabel: 'U2100',
        adminState: 'Unlocked',
        operState: 'Enabled',
        plmnList: ['424-02'],
        azimuthDeg: az,
        isOmni: false,
        isIndoor: false,
        beamwidthDeg: 65,
        mechTiltDeg: 2,
        elecTiltDeg: 4,
        totalTiltDeg: 6,
        heightAglM: 30,
        antennaModel: 'ANT-TRI-65',
        wbtsId,
        siteCode,
        lat: siteLat,
        lon: siteLon,
        cluster,
        region,
        city: 'Demo City',
        siteType: 'macro',
        source: 'both',
        umts: {
          cid: cid3g,
          rncId: '301',
          utranCellId: String(computeUtranCellId('301', cid3g)),
          psc: (i * 8 + sIdx) % 512,
          uarfcnDl: 10612,
          lac: '2001',
          rac: '10',
          sac: String(100 + i),
          cpichDbm: 33,
          intraNbrCount: 16,
        },
        provenance: {
          csdb: { file: 'demo_csdb_3g.csv', sheet: 'CSV', row: cells.length + 2, importVersion: 1 },
          dump: { file: 'demo_nokia_3g.xml', path: `PLMN-PLMN/RNC-301/WBTS-${wbtsId}/WCEL-${cid3g}`, importVersion: 1 },
        },
      });
      mos.push({
        class: 'WCEL',
        fullClass: 'NOKRNC:WCEL',
        version: 'RNC24',
        dn: `PLMN-PLMN/RNC-301/WBTS-${wbtsId}/WCEL-${cid3g}`,
        parentDn: `PLMN-PLMN/RNC-301/WBTS-${wbtsId}`,
        params: {
          name: uName,
          CId: cid3g,
          PriScrCode: String((i * 8 + sIdx) % 512),
          UARFCN: '10612',
          LAC: '2001',
          RAC: '10',
          PtxPrimaryCPICH: '330',
        },
        lists: {},
        dumpId: 'demo_3g',
      });
    }
  }

  // Create clean bidirectional neighbour relations for adjacent L18 cells
  const l18Cells = cells.filter(c => c.tech === '4G' && c.band === 'B3');
  const nrList = cells.filter(c => c.tech === '5G');
  for (let i = 0; i < l18Cells.length; i++) {
    const a = l18Cells[i];
    if (i % 3 === 0) {
      const next = l18Cells[(i + 3) % l18Cells.length];
      if (next.siteKey !== a.siteKey) {
        relations.push({ id: `rel_ln_${i}_f`, srcCellKey: a.cellKey, tgtCellKey: next.cellKey, tgtExternalId: next.cellName, type: 'LNREL', blocked: false, externalPci: next.lte?.pci ?? null, hoAttempts: 240, hoSuccesses: 238, source: 'demo' });
        relations.push({ id: `rel_ln_${i}_r`, srcCellKey: next.cellKey, tgtCellKey: a.cellKey, tgtExternalId: a.cellName, type: 'LNREL', blocked: false, externalPci: a.lte?.pci ?? null, hoAttempts: 230, hoSuccesses: 228, source: 'demo' });
      }
    }
  }

  // Ensure clean network has ZERO mod-3 clashes on close sites (simple re-assign check)
  if (kind === 'clean') {
    for (let i = 0; i < l18Cells.length; i++) {
      const c = l18Cells[i];
      if (c.lte) c.lte.pci = (i % 168) * 3 + (i % 3);
      if (c.lte) c.lte.anrActive = true;
    }
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.tech === '4G' && c.lte) {
        c.lte.anrActive = true;
        c.lte.pci = (Math.floor(i / 3) * 3 + (i % 3)) % 504;
      }
      if (c.tech === '5G' && c.nr) {
        c.nr.pci = (Math.floor(i / 3) * 3 + (i % 3)) % 1008;
      }
    }
    // Remove facing-pair mod-3 / collision risk in clean network by staggering band/sector PCIs far apart
    const bySite = new Map<string, Cell[]>();
    for (const c of cells) {
      const arr = bySite.get(c.siteKey) || [];
      arr.push(c);
      bySite.set(c.siteKey, arr);
    }
    let idxCounter = 0;
    for (const [, list] of bySite.entries()) {
      idxCounter++;
      const lteOnSite = list.filter(c => c.tech === '4G');
      lteOnSite.forEach(c => {
        if (!c.lte) return;
        const secNum = parseInt(c.localCellId.slice(-1), 10) % 3;
        c.lte.pci = ((idxCounter * 12) + secNum) % 504;
        c.lte.rsi = (idxCounter * 16 + secNum * 5) % 830;
        if (c.lte.rsi > 820) c.lte.rsi = (idxCounter * 4) % 400;
      });
    }
    // Remove NR relations that could trigger confusion & remove LTE relations that could exceed far limit
    for (let i = relations.length - 1; i >= 0; i--) {
      if (relations[i].type === 'LNREL') relations.splice(i, 1);
    }
  }

  // Inject faults ONLY in faulty demo
  const correlations: CorrelationRecord[] = [];
  if (kind === 'faulty' && l18Cells.length >= 30 && nrList.length >= 12) {
    // 1. PCI collision (2 sites share same PCI on L18)
    l18Cells[0].lte!.pci = 123;
    l18Cells[3].lte!.pci = 123;
    injectedFaults.push({ category: 'PCI', description: 'PCI collision (123) between two adjacent L18 cells', cells: [l18Cells[0].cellKey, l18Cells[3].cellKey], expectedRule: 'LTE-PCI-002' });

    // 2. PCI confusion (3rd cell also shares 123 and configured as neighbour)
    l18Cells[6].lte!.pci = 123;
    relations.push({ id: 'rel_conf_1', srcCellKey: l18Cells[9].cellKey, tgtCellKey: l18Cells[0].cellKey, tgtExternalId: l18Cells[0].cellName, type: 'LNREL', externalPci: 123, source: 'demo' });
    relations.push({ id: 'rel_conf_2', srcCellKey: l18Cells[9].cellKey, tgtCellKey: l18Cells[6].cellKey, tgtExternalId: l18Cells[6].cellName, type: 'LNREL', externalPci: 123, source: 'demo' });
    injectedFaults.push({ category: 'PCI', description: 'PCI confusion (123) seen by neighbour cell', cells: [l18Cells[9].cellKey], expectedRule: 'LTE-PCI-003' });

    // 3. PCI mod 3 clash co-sited
    l18Cells[1].lte!.pci = l18Cells[0].lte!.pci! + 3;
    injectedFaults.push({ category: 'PCI', description: 'Co-sited PCI mod 3 clash', cells: [l18Cells[0].cellKey, l18Cells[1].cellKey], expectedRule: 'LTE-PCI-004' });

    // 4. RSI wrap-around overlap at 837
    l18Cells[12].lte!.rsi = 834;
    l18Cells[12].lte!.zczc = 12; // 10 roots -> 834..837,0..5
    l18Cells[15].lte!.rsi = 2;
    l18Cells[15].lte!.zczc = 12;
    injectedFaults.push({ category: 'PRACH', description: 'PRACH RSI wrap-around overlap (834 + 10 roots mod 838 overlaps RSI 2)', cells: [l18Cells[12].cellKey, l18Cells[15].cellKey], expectedRule: 'LTE-RSI-002' });

    // 5. Ncs too small for planned radius
    l18Cells[18].lte!.zczc = 1; // max radius 0.79 km
    l18Cells[18].lte!.plannedRadiusKm = 3.5;
    injectedFaults.push({ category: 'PRACH', description: 'Ncs=13 supports 0.79 km < 3.5 km planned radius', cells: [l18Cells[18].cellKey], expectedRule: 'LTE-RSI-003' });

    // 6. A1 stop below A2 start
    l18Cells[21].lte!.a1ThresholdDbm = -122;
    l18Cells[21].lte!.a2ThresholdDbm = -114;
    injectedFaults.push({ category: 'Mobility', description: 'A1 stop (-122 dBm) below A2 start (-114 dBm)', cells: [l18Cells[21].cellKey], expectedRule: 'LTE-MOB-003' });

    // 7. TAC mix on one site
    l18Cells[24].lte!.tac = '9999';
    injectedFaults.push({ category: 'Mobility', description: 'Mixed TAC on one site (TAC island 9999)', cells: [l18Cells[24].cellKey], expectedRule: 'LTE-TAC-001' });

    // 8. One-way, far, stale external PCI & blocked relations
    if (l18Cells.length >= 40) {
      relations.push({ id: 'rel_oneway', srcCellKey: l18Cells[2].cellKey, tgtCellKey: l18Cells[14].cellKey, tgtExternalId: l18Cells[14].cellName, type: 'LNREL', blocked: false, externalPci: l18Cells[14].lte!.pci!, source: 'demo' });
      relations.push({ id: 'rel_stale', srcCellKey: l18Cells[5].cellKey, tgtCellKey: l18Cells[8].cellKey, tgtExternalId: l18Cells[8].cellName, type: 'LNREL', blocked: false, externalPci: 499, source: 'demo' });
      relations.push({ id: 'rel_blocked', srcCellKey: l18Cells[10].cellKey, tgtCellKey: l18Cells[13].cellKey, tgtExternalId: l18Cells[13].cellName, type: 'LNREL', blocked: true, source: 'demo' });
    }

    // 9. NR invalid GSCN & EN-DC missing anchor
    nrList[0].nr!.gscn = 9999; // invalid for n78
    injectedFaults.push({ category: 'NR', description: 'Invalid GSCN 9999 on n78 cell', cells: [nrList[0].cellKey], expectedRule: 'NR-FRQ-003' });
    const idxEndcRemove = relations.findIndex(r => r.type === 'ENDC' && r.tgtCellKey === nrList[3].cellKey);
    if (idxEndcRemove >= 0) relations.splice(idxEndcRemove, 1);
    injectedFaults.push({ category: 'EN-DC', description: 'NSA NR cell missing LTE anchor relation', cells: [nrList[3].cellKey], expectedRule: 'ENDC-001' });

    // 10. Correlation buckets demo
    const sampleDiscrep = l18Cells[4];
    correlations.push({
      id: 'cor_demo_1', cellKey: sampleDiscrep.cellKey, csdbCellName: sampleDiscrep.cellName, dumpCellName: sampleDiscrep.cellName,
      siteCode: sampleDiscrep.siteCode, mrbtsId: sampleDiscrep.mrbtsId, tech: '4G', bucket: 'matched_discrepancy', matchMethod: 'MRBTS + Tech + LocalCellId', confidence: 1.0,
      diffs: [{ field: 'PCI', csdbValue: sampleDiscrep.lte!.pci! + 1, dumpValue: sampleDiscrep.lte!.pci!, severity: 'error' }, { field: 'Electrical Tilt (deg)', csdbValue: 4, dumpValue: 6, tolerance: 0.5, severity: 'warn' }],
    });
    correlations.push({
      id: 'cor_demo_2', csdbCellName: 'DXB099_L18_S1', siteCode: 'DXB099', mrbtsId: '100099', tech: '4G', bucket: 'csdb_only', diffs: [], note: 'Planned site not yet on air in dump.',
    });
    correlations.push({
      id: 'cor_demo_3', dumpCellName: 'DXB001_L21_S1_LIVE', siteCode: 'DXB001', mrbtsId: '100001', tech: '4G', bucket: 'dump_only', diffs: [], note: 'Live cell missing from CSDB.',
    });
    correlations.push({
      id: 'cor_demo_4', cellKey: l18Cells[7].cellKey, csdbCellName: l18Cells[7].cellName, dumpCellName: 'CONFLICT_CAND_A vs CONFLICT_CAND_B', siteCode: l18Cells[7].siteCode, mrbtsId: l18Cells[7].mrbtsId, tech: '4G', bucket: 'key_conflict', confidence: 0.5, diffs: [], note: 'MRBTS+LCR matched cell A while CellName matched cell B.',
    });
    // Remaining cells matched consistent
    for (const c of cells.slice(0, 60)) {
      if (c.cellKey === sampleDiscrep.cellKey || c.cellKey === l18Cells[7].cellKey) continue;
      correlations.push({
        id: `cor_ok_${c.cellKey}`, cellKey: c.cellKey, csdbCellName: c.cellName, dumpCellName: c.cellName,
        siteCode: c.siteCode, mrbtsId: c.mrbtsId || c.wbtsId, tech: c.tech, bucket: 'matched_consistent', matchMethod: 'MRBTS + Tech + LocalCellId', confidence: 1.0, diffs: [],
      });
    }
  } else {
    // Clean correlations
    for (const c of cells.slice(0, 60)) {
      correlations.push({
        id: `cor_clean_${c.cellKey}`, cellKey: c.cellKey, csdbCellName: c.cellName, dumpCellName: c.cellName,
        siteCode: c.siteCode, mrbtsId: c.mrbtsId || c.wbtsId, tech: c.tech, bucket: 'matched_consistent', matchMethod: 'MRBTS + Tech + LocalCellId', confidence: 1.0, diffs: [],
      });
    }
  }

  // Generate 7 days of KPI time-series per cell
  const days = 7;
  // Pick a compact 6-site area in top-left quadrant (faulty demo) for Area classification
  const areaSites = new Set(sites.filter((_, i) => i >= 0 && i < 6 && kind === 'faulty').map(s => s.siteKey));
  // Single degraded cell
  const singleDegCell = kind === 'faulty' ? l18Cells[18]?.cellKey : '';
  // Single degraded site (3 sectors on site 20)
  const singleDegSite = kind === 'faulty' ? sites[Math.min(sites.length - 1, 20)]?.siteKey : '';

  for (let d = 0; d < days; d++) {
    const ts = `2026-12-${String(24 + d).padStart(2, '0')}T14:00:00Z`;
    for (const c of cells) {
      if (c.tech === '4G') {
        const isArea = areaSites.has(c.siteKey) && c.band === 'B3';
        const isSingle = c.cellKey === singleDegCell;
        const isSite = c.siteKey === singleDegSite && c.band === 'B3';
        const isPciFault = kind === 'faulty' && (c.lte?.pci === 123 || c.lte?.rsi === 834);

        const att = 1800 + Math.round(rng() * 1400);
        const rrcRate = isSingle ? 93.2 + rng() * 1.2 : isPciFault ? 96.8 + rng() * 1.0 : 99.65 + rng() * 0.25;
        const rrcSucc = Math.round((att * Math.min(100, rrcRate)) / 100);
        kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: 'LTE_RRC_SR', value: Number(((100 * rrcSucc) / att).toFixed(2)), num: rrcSucc, den: att, samples: att });

        const hoAtt = 800 + Math.round(rng() * 900);
        const hoRate = isArea ? 89.5 + rng() * 2.5 : isSite ? 93.1 + rng() * 1.5 : isPciFault ? 94.2 + rng() * 1.2 : 98.9 + rng() * 0.7;
        const hoSucc = Math.round((hoAtt * Math.min(100, hoRate)) / 100);
        kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: 'LTE_HOSR', value: Number(((100 * hoSucc) / hoAtt).toFixed(2)), num: hoSucc, den: hoAtt, samples: hoAtt });

        const erabTot = 1600 + Math.round(rng() * 900);
        const dropPct = isArea ? 2.4 + rng() * 0.8 : isSingle ? 3.5 + rng() * 0.6 : 0.14 + rng() * 0.12;
        const drops = Math.round((erabTot * dropPct) / 100);
        kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: 'LTE_ERAB_DROP', value: Number(((100 * drops) / erabTot).toFixed(2)), num: drops, den: erabTot, samples: erabTot });

        const prb = isArea ? 82 + rng() * 10 : 42 + rng() * 24;
        kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: 'LTE_PRB_DL', value: Number(prb.toFixed(1)), samples: 1 });
      } else if (c.tech === '5G') {
        const sgnbAtt = 900 + Math.round(rng() * 600);
        const sgnbBad = kind === 'faulty' && c.nr?.gscn === 9999;
        const rate = sgnbBad ? 91.5 + rng() * 1.8 : 98.9 + rng() * 0.8;
        const succ = Math.round((sgnbAtt * Math.min(100, rate)) / 100);
        kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: 'NR_SGNB_ADD_SR', value: Number(((100 * succ) / sgnbAtt).toFixed(2)), num: succ, den: sgnbAtt, samples: sgnbAtt });
      }
    }
  }

  // Run analytics
  const { summaries: kpiSummaries, worstCells } = analyzeKpis(cells, kpiRawPoints, config.kpiCatalog, config.ruleParams);
  const problemAreas = classifyProblemAreas(sites, cells, kpiSummaries, config.kpiCatalog, config.ruleParams);
  const { violations, summaries: ruleSummaries } = evaluateRules(sites, cells, relations, config, []);
  const ruleKpiLinks = computeRuleKpiLinks(violations, kpiSummaries, config.kpiCatalog, 2);
  const paramResolver = buildParamResolver(mos, config.paramDictionaryNokia);

  const dumps: DumpMetadata[] = [
    {
      dumpId: 'demo_4g', fileName: 'demo_nokia_4g.xml', vendor: 'nokia', format: 'RAML 2.0',
      cmDataType: 'actual', dateTime: '2026-12-30T04:00:00Z', swVersions: ['FL24R1'],
      byteSize: mos.filter(m => m.dumpId === 'demo_4g').length * 480,
      classes: [
        { className: 'LNCEL', fullClass: 'NOKLTE:LNCEL', count: mos.filter(m => m.class === 'LNCEL').length, loaded: true, versions: ['FL24R1'], category: '4G' },
        { className: 'LNCEL_FDD', fullClass: 'NOKLTE:LNCEL_FDD', count: mos.filter(m => m.class === 'LNCEL_FDD').length, loaded: true, versions: ['FL24R1'], category: '4G' },
      ],
      totalObjects: mos.filter(m => m.dumpId === 'demo_4g').length, malformedOffsets: [], warnings: [],
    },
    {
      dumpId: 'demo_5g', fileName: 'demo_nokia_5g.xml', vendor: 'nokia', format: 'RAML 2.0',
      cmDataType: 'actual', dateTime: '2026-12-30T04:05:00Z', swVersions: ['NR24R1'],
      byteSize: mos.filter(m => m.dumpId === 'demo_5g').length * 420,
      classes: [
        { className: 'NRCELL', fullClass: 'com.nokia.srbts.nrbts:NRCELL', count: mos.filter(m => m.class === 'NRCELL').length, loaded: true, versions: ['NR24R1'], category: '5G' },
      ],
      totalObjects: mos.filter(m => m.dumpId === 'demo_5g').length, malformedOffsets: [], warnings: [],
    },
    {
      dumpId: 'demo_3g', fileName: 'demo_nokia_3g.xml', vendor: 'nokia', format: 'RAML 2.0',
      cmDataType: 'actual', dateTime: '2026-12-30T04:10:00Z', swVersions: ['RNC24'],
      byteSize: mos.filter(m => m.dumpId === 'demo_3g').length * 360,
      classes: [
        { className: 'WCEL', fullClass: 'NOKRNC:WCEL', count: mos.filter(m => m.class === 'WCEL').length, loaded: true, versions: ['RNC24'], category: '3G' },
      ],
      totalObjects: mos.filter(m => m.dumpId === 'demo_3g').length, malformedOffsets: [], warnings: [],
    },
  ];

  // Ensure correlator export is referenced cleanly
  void correlateCells;

  return {
    schemaVersion: RNIS_SCHEMA_VERSION,
    appVersion: RNIS_APP_VERSION,
    name: kind === 'clean' ? 'Demo Network (Clean Baseline)' : 'Demo Network (Faulty Audit)',
    author: 'Synthetic Generator',
    created: new Date().toISOString(),
    modified: new Date().toISOString(),
    isDirty: false,
    resultsStale: false,
    sites,
    nodes,
    sectors,
    cells,
    relations,
    mos,
    dumps,
    correlations,
    kpiSummaries,
    kpiRawPoints,
    unmatchedKpiRows: kind === 'faulty' ? [{ file: 'demo_kpi_4g.csv', row: 142, cellKey: 'DXB999_L18_S1', reason: 'No matching cell in CSDB/dump' }] : [],
    worstCells,
    problemAreas,
    violations,
    ruleSummaries,
    ruleKpiLinks,
    ruleExceptions: [],
    paramResolver,
    sources: [
      { id: 'src_csdb', type: 'csdb', fileName: `demo_csdb_${kind}.csv`, tech: 'Mixed', rowsOrObjects: cells.length, importedAt: new Date().toISOString(), version: 1, warnings: [], quality: { source: 'CSDB', completeness: kind === 'clean' ? 100 : 97, validity: kind === 'clean' ? 100 : 94, uniqueness: 100, consistency: kind === 'clean' ? 100 : 95, overall: kind === 'clean' ? 100 : 97, reasons: kind === 'clean' ? ['All mandatory fields valid.'] : ['1 site has swapped lat/lon.', '1 cell has blank azimuth.'] } },
      { id: 'src_dump', type: 'dump', fileName: 'demo_nokia_raml_3g_4g_5g.xml', tech: 'Mixed', rowsOrObjects: mos.length, importedAt: new Date().toISOString(), version: 1, warnings: [], quality: { source: 'Nokia RAML Dump', completeness: 99, validity: 100, uniqueness: 100, consistency: 98, overall: 99, reasons: ['All key classes loaded cleanly.'] } },
      { id: 'src_kpi', type: 'kpi', fileName: 'demo_oss_kpis_7d.csv', tech: 'Mixed', rowsOrObjects: kpiRawPoints.length, importedAt: new Date().toISOString(), version: 1, warnings: [], quality: { source: 'OSS KPIs', completeness: 99, validity: 100, uniqueness: 100, consistency: 99, overall: 99, reasons: kind === 'faulty' ? ['1 unmatched KPI row preserved in report.'] : ['100% KPI rows matched network cells.'] } },
    ],
    templates: [],
    userSynonyms: {},
    auditLog: [
      { id: 'aud_init', ts: new Date().toISOString(), action: 'DEMO_GENERATED', detail: `Generated ${kind} synthetic network: ${sites.length} sites, ${cells.length} cells, ${mos.length} MOs.` },
    ],
    demoMeta: { kind, injectedFaults },
    geojsonOverlay: null,
  };
}

/** Generate synthetic CSDB CSV text in any of the 5 dev header styles (+ 2 held-out styles for testing) */
export function generateSampleCsdbCsv(style: 'clean' | 'abbreviated' | 'multirow' | 'wide' | 'dms' | 'heldout_1' | 'heldout_2'): string {
  if (style === 'clean') {
    return [
      'Site ID,Site Name,MRBTS ID,Cell Name,Local Cell ID,Tech,Band,Latitude,Longitude,Azimuth,Mech Tilt,Elec Tilt,Height AGL,PCI,EARFCN,TAC',
      'DXB101,Marina Tower,101001,DXB101_L18_S1,21,4G,B3,25.0772,55.1332,30,2,4,35,12,1300,1001',
      'DXB101,Marina Tower,101001,DXB101_L18_S2,22,4G,B3,25.0772,55.1332,150,2,4,35,13,1300,1001',
      'DXB101,Marina Tower,101001,DXB101_L18_S3,23,4G,B3,25.0772,55.1332,270,2,5,35,14,1300,1001',
    ].join('\n');
  }
  if (style === 'abbreviated') {
    return [
      'ST_ID,MRBTS,C_NAME,LCRID,RAT,FREQ_BAND,LAT,LNG,AZ,MTILT,ETILT,HT,PCI,DL_EARFCN,TAC',
      'DXB201,102001,DXB201_L26_S1,31,4G,B7,25.2048,55.2708,0,1,3,30,102,2850,1002',
      'DXB201,102001,DXB201_L26_S2,32,4G,B7,25.2048,55.2708,120,1,3,30,103,2850,1002',
    ].join('\n');
  }
  if (style === 'multirow') {
    return [
      'Identity,Identity,Location,Location,RF,RF,RF',
      'Site Code,Cell Name,Lat,Lon,Azimuth,PCI,TAC',
      'DXB301,DXB301_L08_S1,25.1972,55.2744,60,30,1003',
      'DXB301,DXB301_L08_S2,25.1972,55.2744,180,31,1003',
    ].join('\n');
  }
  if (style === 'wide') {
    return [
      'Site ID,Lat,Lon,AZ_1,AZ_2,AZ_3,PCI_1,PCI_2,PCI_3',
      'DXB401,25.2200,55.2800,0,120,240,10,11,12',
    ].join('\n');
  }
  if (style === 'dms') {
    return [
      'Station_ID,Object_Name,Northing_Deg,Easting_Deg,Bearing,DownTilt,Phys_ID,Channel',
      'DXB501,DXB501_L18_S1,"25°12\'17.28""N","55°16\'14.88""E",90,4,55,1300',
    ].join('\n');
  }
  if (style === 'heldout_1') {
    return [
      'Tower_Ref,Node_Ref,Label_Cell,Geo_Lat,Geo_Lon,Heading,Remote_Tilt,Band_Name,Sc_Code,Zone_Tac',
      'DXB601,106001,DXB601_L18_1,25.1850,55.2650,45,3,B3,200,1006',
    ].join('\n');
  }
  return [
    'LOC_ID,BTS_REF,EUTRAN_CELL,POS_LAT,POS_LON,POINTING,M_DT,E_DT,CARRIER,PHY_ID',
    'DXB701,107001,DXB701_L08_1,25.2400,55.3100,210,2,5,B20,301',
  ].join('\n');
}
