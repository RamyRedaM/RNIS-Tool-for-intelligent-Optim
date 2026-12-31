import { DEFAULT_CONFIG, type RnisConfig } from '../config/defaults';
import { computeEci, computeNciString, computeUtranCellId } from '../model/identifiers';
import { earfcnToFreqMHz, gscnToFreqMHz, nrArfcnToFreqMHz, zczcToNcs } from '../model/bands';
import { angleDiffDeg, bearingDegrees, geodesicDestination, haversineMeters } from '../geo/geodesy';
import type {
  AlarmRecord, BaselineSnapshot, Cell, DumpMetadata, HourlyCellProfile, KpiSeriesPoint,
  ManagedObject, NeighborHoStat, NetworkNode, ProjectState, Relation, Sector, Site, TransportLink,
} from '../model/types';
import { RNIS_APP_VERSION, RNIS_SCHEMA_VERSION } from '../core/project';
import { recorrelate, runAnalysis } from '../core/pipeline';
import { FRAMEWORK_KPIS } from '../config/checkpoints';
import { DEFAULT_ASC_POOL } from '../son/catalog';

/**
 * Deterministic seeded demo network generator (Section 23).
 * Produces BOTH a "clean" network (passes all S and D rules) and a "faulty" network with:
 * - Multi-MRBTS sites and legacy WBTS nodes
 * - 3G, 4G (B20/B3/B7), and 5G (n78)
 * - Injected faults: PCI collision, confusion, mod 3, RSI wrap-around at 837, Ncs too small,
 *   A1 below A2, TDD mismatch, invalid GSCN, EN-DC anchor missing, NR PCI confusion at anchor,
 *   TAC island, swapped lat/lon, blank azimuth, wrong correlation buckets,
 *   one degraded cell, one degraded site and one 6-site area.
 * Everything shown is calculated by the same pipeline that handles imported files. No result is written by hand.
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

    // Kept away from the degraded area, so one fault does not hide another
    const isSwappedLatLon = kind === 'faulty' && i === siteCount - 1;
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
        // One PCI and one 4-root PRACH block per sector, and sector number = PCI mod 3
        const pciClean = (i * 3 + sIdx) % 504;
        const rsiClean = ((i * 3 + sIdx) * 4) % 836;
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
            anrActive: false,
          },
          provenance: {
            csdb: { file: 'demo_csdb_4g.csv', sheet: 'CSV', row: cells.length + 2, importVersion: 1 },
            dump: { file: 'demo_nokia_4g.xml', path: `PLMN-PLMN/MRBTS-${mrbts4g}/LNBTS-${mrbts4g}/LNCEL-${lcr}`, importVersion: 1 },
          },
        };
        cells.push(cell);

      }

      // --- 5G NR Cell (n78) ---
      const nrLcr = String(101 + sIdx);
      const nrName = `${siteCode}_N78_${secId}`;
      const nrKey = `5G:${mrbts5g}:${nrLcr}`;
      const nrPciClean = (i * 3 + sIdx + 504) % 1008;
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
          rsi: ((i * 3 + sIdx) * 4) % 836,
          prachSeqLength: 839,
          zczc: 8,
          ncs: zczcToNcs(8, 839),
          prachConfigIndex: 16,
          msg1FreqStart: 0,
          plannedRadiusKm: 1.5,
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
          psc: (i * 3 + sIdx) % 512,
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

      // --- 2G GSM Cell (GSM900) on first 12 sites for BCCH GFO & LTE-GSM IRAT ---
      if (i < 12) {
        const gKey = `2G:BSC01:${siteCode}_G${sIdx + 1}`;
        const bcchClean = 1 + ((i * 3 + sIdx) * 3) % 114;
        const bcchVal = kind === 'faulty' && ((i === 0 && sIdx === 0) || (i === 1 && sIdx === 0)) ? 10
          : kind === 'faulty' && i === 2 && sIdx === 0 ? 11
          : bcchClean;
        cells.push({
          cellKey: gKey,
          nodeKey: `NODE:BSC01`,
          siteKey,
          sectorKey,
          tech: '2G',
          cellName: `${siteCode}_G09_${secId}`,
          localCellId: String(sIdx + 1),
          band: 'GSM900',
          carrierLabel: 'GSM900',
          adminState: 'Unlocked',
          operState: 'Enabled',
          plmnList: ['424-02'],
          azimuthDeg: az,
          isOmni: false,
          isIndoor: false,
          beamwidthDeg: 65,
          mechTiltDeg: 2,
          elecTiltDeg: 3,
          totalTiltDeg: 5,
          heightAglM: 28,
          antennaModel: 'ANT-GSM-65',
          siteCode,
          lat: siteLat,
          lon: siteLon,
          cluster,
          region,
          city: 'Demo City',
          siteType: 'macro',
          source: 'both',
          gsm: {
            bscId: 'BSC01',
            bcfId: String(100 + i),
            btsId: String(i * 3 + sIdx + 1),
            lac: '2001',
            rac: '10',
            ci: String(5000 + i * 10 + sIdx),
            bcch: bcchVal,
            bsicNcc: i % 8,
            bsicBcc: sIdx % 8,
            band: 'GSM900',
            hoppingMode: 'BB',
            hsn: (i % 63) + 1,
            maio: sIdx,
            trxCount: 4,
            txPowerDbm: 43,
          },
          provenance: {
            csdb: { file: 'demo_csdb_2g.csv', sheet: 'CSV', row: cells.length + 2, importVersion: 1 },
          },
        });
      }
    }
  }

  // Neighbour lists: all facing cells on the same carrier within reach, in both directions, plus the co-sited sectors
  const REACH_M = 2600;
  const link = (a: Cell, b: Cell, type: Relation['type'], over: Partial<Relation> = {}) => relations.push({
    id: `rel_${relations.length}`, srcCellKey: a.cellKey, tgtCellKey: b.cellKey, tgtExternalId: b.cellName, type, blocked: false, source: 'demo', ...over,
  });
  // The network was planned with the right coordinates. Only the database has the swapped ones.
  const real = (c: Cell) => (c.lat! > 40 ? { lat: c.lon!, lon: c.lat! } : { lat: c.lat!, lon: c.lon! });
  const gap = (a: Cell, b: Cell) => { const p = real(a), q = real(b); return haversineMeters(p.lat, p.lon, q.lat, q.lon); };
  const looksAt = (a: Cell, b: Cell) => a.azimuthDeg !== null && angleDiffDeg(a.azimuthDeg, bearingDegrees(real(a).lat, real(a).lon, real(b).lat, real(b).lon)) <= a.beamwidthDeg / 2 + 30;
  const groups = new Map<string, Cell[]>();
  for (const c of cells) if (c.tech === '4G' || c.tech === '5G') groups.set(c.band, [...(groups.get(c.band) ?? []), c]);
  for (const g of groups.values()) for (const a of g) for (const b of g) {
    if (a === b) continue;
    if (a.siteKey === b.siteKey || (gap(a, b) <= REACH_M && looksAt(a, b) && looksAt(b, a))) link(a, b, a.tech === '4G' ? 'LNREL' : 'NRREL');
  }

  const l18Cells = cells.filter(c => c.tech === '4G' && c.band === 'B3');
  const nrList = cells.filter(c => c.tech === '5G');
  const faulty = kind === 'faulty' && l18Cells.length >= 30;
  const both = (a: Cell, b: Cell) => { for (const [x, y] of [[a, b], [b, a]]) if (!relations.some(q => q.srcCellKey === x.cellKey && q.tgtCellKey === y.cellKey)) link(x, y, 'LNREL'); };
  /** The first existing inter-site relation of a cell, so a changed relation is always a realistic one. */
  const firstRel = (from: Cell[]) => relations.find(q => q.type === 'LNREL' && from.some(c => c.cellKey === q.srcCellKey) && !from.some(c => c.siteKey === cells.find(x => x.cellKey === q.tgtCellKey)?.siteKey) && !touched.has(q.id));
  const touched = new Set<string>();
  const L = (site: number, sector: number) => l18Cells[site * 3 + sector];

  if (faulty) {
    const fault = (category: string, description: string, list: Cell[], expectedRule?: string) => injectedFaults.push({ category, description, cells: list.map(c => c.cellKey), expectedRule });
    // 1 and 2. PCI 480 on two related cells, and on two neighbours of a third cell
    L(0, 0).lte!.pci = 480; L(1, 0).lte!.pci = 480; both(L(0, 0), L(1, 0));
    fault('PCI', 'PCI collision (480) between two related L18 cells', [L(0, 0), L(1, 0)], 'LTE-PCI-002');
    L(2, 0).lte!.pci = 480; both(L(3, 0), L(0, 0)); both(L(3, 0), L(2, 0));
    fault('PCI', 'PCI confusion (480): one cell has two neighbours with the same PCI', [L(3, 0)], 'LTE-PCI-003');
    // 3. Co-sited mod 3
    L(0, 1).lte!.pci = 483;
    fault('PCI', 'Two sectors of one site share PCI mod 3', [L(0, 0), L(0, 1)], 'LTE-PCI-004');
    // 4. Root sequences that overlap only through the wrap at 837
    L(4, 0).lte!.rsi = 836; L(5, 0).lte!.rsi = 0; both(L(4, 0), L(5, 0));
    fault('PRACH', 'PRACH root overlap through the wrap from 837 to 0', [L(4, 0), L(5, 0)], 'LTE-RSI-002');
    // 5. Ncs
    L(6, 0).lte!.zczc = 1; L(6, 0).lte!.plannedRadiusKm = 3.5;
    fault('PRACH', 'Ncs 13 supports 0.8 km, planned radius is 3.5 km', [L(6, 0)], 'LTE-RSI-003');
    // 6. A1 below A2
    L(7, 0).lte!.a1ThresholdDbm = -122; L(7, 0).lte!.a2ThresholdDbm = -114;
    fault('Mobility', 'A1 stop (-122 dBm) below A2 start (-114 dBm)', [L(7, 0)], 'LTE-MOB-003');
    // 7. TAC
    L(8, 0).lte!.tac = '9999';
    fault('Mobility', 'Mixed TAC on one site', [L(8, 0)], 'LTE-TAC-001');
    // 8. Relations
    const cellOf = (k: string | null) => cells.find(c => c.cellKey === k)!;
    const oneWay = firstRel([L(1, 1), L(1, 2)]);
    if (oneWay) {
      touched.add(oneWay.id);
      const back = relations.findIndex(q => q.srcCellKey === oneWay.tgtCellKey && q.tgtCellKey === oneWay.srcCellKey);
      if (back >= 0) relations.splice(back, 1);
      fault('Neighbours', 'One-way neighbour relation', [cellOf(oneWay.srcCellKey), cellOf(oneWay.tgtCellKey)], 'LTE-NBR-002');
    }
    const blocked = firstRel([L(2, 1), L(2, 2)]);
    if (blocked) { touched.add(blocked.id); blocked.blocked = true; fault('Neighbours', 'Handover forbidden on a neighbour relation', [cellOf(blocked.srcCellKey), cellOf(blocked.tgtCellKey)], 'LTE-NBR-006'); }
    // 9. NR
    nrList[0].nr!.gscn = 9999; nrList[0].nr!.ssbArfcn = gscnToFreqMHz(9999)?.ssbArfcn ?? null; nrList[0].nr!.deployment = 'SA';
    fault('NR', 'GSCN 9999 is not on the n78 raster', [nrList[0]], 'NR-FRQ-003');
    const drop = relations.findIndex(q => q.type === 'ENDC' && q.tgtCellKey === nrList[3].cellKey);
    if (drop >= 0) relations.splice(drop, 1);
    fault('EN-DC', 'NSA NR cell without an LTE anchor relation', [nrList[3]], 'ENDC-001');
  }

  // Neighbour copies of PCI and TAC, taken from the live values
  const cellByKey = new Map(cells.map(c => [c.cellKey, c]));
  for (const q of relations) {
    const tgt = q.tgtCellKey ? cellByKey.get(q.tgtCellKey) : undefined;
    q.externalPci = tgt?.lte?.pci ?? tgt?.nr?.pci ?? null;
  }
  if (faulty) {
    const stale = firstRel([L(5, 1), L(5, 2)]);
    if (stale) { stale.externalPci = 499; injectedFaults.push({ category: 'Neighbours', description: 'Outdated PCI stored in a neighbour relation', cells: [stale.srcCellKey, stale.tgtCellKey!], expectedRule: 'LTE-NBR-005' }); }
  }

  // Synthetic dump, written from the live values with the parameter names of the default dictionary
  const mo = (cls: string, fullClass: string, version: string, dn: string, dumpId: string, params: Record<string, string | number | null | undefined>) => mos.push({
    class: cls, fullClass, version, dn, parentDn: dn.slice(0, dn.lastIndexOf('/')), lists: {}, dumpId,
    params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)])),
  });
  for (const c of cells) {
    const dn = c.provenance.dump?.path;
    if (!dn) continue;
    if (c.lte) {
      mo('LNCEL', 'NOKLTE:LNCEL', 'FL24R1', dn, 'demo_4g', { cellName: c.cellName, lcrId: c.localCellId, phyCellId: c.lte.pci, tac: c.lte.tac, pMax: c.lte.pMaxDbm! * 10, administrativeState: 'unlocked' });
      mo('LNCEL_FDD', 'NOKLTE:LNCEL_FDD', 'FL24R1', `${dn}/LNCEL_FDD-0`, 'demo_4g', { earfcnDL: c.lte.earfcnDl, dlChBw: c.lte.dlBwMHz! * 10, rootSeqIndex: c.lte.rsi, prachCS: c.lte.zczc, prachConfIndex: c.lte.prachConfigIndex, prachFreqOff: c.lte.prachFreqOffset });
    } else if (c.nr) mo('NRCELL', 'com.nokia.srbts.nrbts:NRCELL', 'NR24R1', dn, 'demo_5g', { cellName: c.cellName, lcrId: c.localCellId, physCellId: c.nr.pci, nrarfcn: c.nr.arfcnDl, gscn: c.nr.gscn, chBw: c.nr.bwMHz, fiveGsTac: c.nr.tac });
    else if (c.umts) mo('WCEL', 'NOKRNC:WCEL', 'RNC24', dn, 'demo_3g', { name: c.cellName, CId: c.umts.cid, PriScrCode: c.umts.psc, UARFCN: c.umts.uarfcnDl, LAC: c.umts.lac, RAC: c.umts.rac });
  }
  for (const c of cells) c.source = 'csdb';
  if (faulty) {
    // CSDB errors that the correlation must find
    const wrong = L(1, 1), planned = L(6, 2), missing = L(3, 2);
    wrong.lte!.pci = (wrong.lte!.pci! + 1) % 504;
    injectedFaults.push({ category: 'Correlation', description: 'CSDB PCI differs from the live PCI', cells: [wrong.cellKey] });
    const lcrPlanned = '29';
    cells.push({ ...planned, cellKey: `4G:${planned.mrbtsId}:${lcrPlanned}`, localCellId: lcrPlanned, cellName: `${planned.siteCode}_L18_PLANNED`, azimuthDeg: 300, lte: { ...planned.lte!, pci: 500, rsi: 820, eci: String(computeEci(planned.mrbtsId!, lcrPlanned)) }, provenance: { csdb: planned.provenance.csdb } });
    injectedFaults.push({ category: 'Correlation', description: 'Planned cell in the CSDB that is not on air', cells: [`4G:${planned.mrbtsId}:${lcrPlanned}`] });
    cells.splice(cells.indexOf(missing), 1);
    injectedFaults.push({ category: 'Correlation', description: 'Live cell missing from the CSDB', cells: [missing.cellKey] });
  }

  // Generate 7 days of KPI time-series per cell
  const days = 7;
  // Pick a compact 6-site area in top-left quadrant (faulty demo) for Area classification
  const areaSites = new Set(sites.filter((_, i) => kind === 'faulty' && Math.floor(i / cols) < 2 && i % cols < 3).map(s => s.siteKey));
  // Single degraded cell
  const singleDegCell = kind === 'faulty' ? l18Cells[18]?.cellKey : '';
  // Single degraded site (3 sectors on site 20)
  const singleDegSite = kind === 'faulty' ? sites[Math.min(sites.length - 1, 20)]?.siteKey : '';

  for (let d = 0; d < days; d++) {
    const ts = `2026-12-${String(24 + d).padStart(2, '0')}T14:00:00Z`;
    for (const c of cells) {
      if (c.tech === '4G') {
        // The area degrades from the third day, so onset detection has something to find
        const isArea = d >= 2 && areaSites.has(c.siteKey) && c.band === 'B3';
        const isSingle = c.cellKey === singleDegCell;
        const isSite = c.siteKey === singleDegSite && c.band === 'B3';
        const isPciFault = kind === 'faulty' && (c.lte?.pci === 480 || c.lte?.rsi === 836);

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

  if (kind === 'faulty') { const g = cells.filter(c => c.gsm && (c.gsm.bcch === 10 || c.gsm.bcch === 11) && ['DXB001', 'DXB002', 'DXB003'].includes(c.siteCode)); if (g.length > 1) injectedFaults.push({ category: 'BCCH', description: 'Same and adjacent BCCH on close 2G cells', cells: g.map(c => c.cellKey), expectedRule: 'GSM-BCH-001' }); }
  // Framework KPIs, from their own number series so that the values above stay the same
  let s2 = 20261231;
  const r2 = () => { s2 = (Math.imul(s2, 1103515245) + 12345) & 0x7fffffff; return s2 / 0x7fffffff; };
  const busy2g = kind === 'faulty' ? cells.filter(c => c.tech === '2G' && c.siteCode === 'DXB003') : [];
  const busy3g = kind === 'faulty' ? cells.filter(c => c.tech === '3G' && c.siteCode === 'DXB002') : [];
  if (busy2g.length) injectedFaults.push({ category: 'Capacity', description: 'SDCCH congestion on one 2G site', cells: busy2g.map(c => c.cellKey) });
  if (busy3g.length) injectedFaults.push({ category: 'Capacity', description: 'Code tree nearly full on one 3G site', cells: busy3g.map(c => c.cellKey) });
  const hot = new Map<string, string>([...busy2g.map(c => [c.cellKey, 'GSM_SDCCH_CONG'] as const), ...busy3g.map(c => [c.cellKey, 'UMTS_CODE_UTIL'] as const)]);
  const extra = config.kpiCatalog.filter(k => FRAMEWORK_KPIS.some(f => f.id === k.id) || k.id.startsWith('UMTS_') || k.id === 'NR_ABNORM_REL' || k.id === 'LTE_ERAB_SR').filter(k => k.id !== 'NR_SLICE_SLA'); // no slice data, to show a checkpoint without input
  for (let d = 0; d < days; d++) for (const c of cells) for (const k of extra) {
    if (k.tech !== c.tech) continue;
    const bad = hot.get(c.cellKey) === k.id;
    // Healthy values lie past the Good limit, the injected ones between Bad and Critical
    const v = bad ? k.bad + (k.critical - k.bad) * (0.3 + 0.4 * r2()) : k.unit === '%' ? (k.direction === 'higher_better' ? 100 - (100 - k.good) * (0.2 + 0.6 * r2()) : k.good * (0.3 + 0.5 * r2())) : k.good + Math.abs(k.good - k.bad) * (0.1 + 0.6 * r2()) * (k.direction === 'higher_better' ? 1 : -1);
    const ts = `2026-12-${String(24 + d).padStart(2, '0')}T14:00:00Z`;
    if (k.numerator) { const den = 5000 + Math.round(r2() * 3000), num = Math.round((den * v) / 100); kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: k.id, value: Number(((100 * num) / den).toFixed(2)), num, den, samples: den }); }
    else kpiRawPoints.push({ ts, cellKey: c.cellKey, kpiId: k.id, value: Number(v.toFixed(2)), samples: 1 });
  }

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

  const base: ProjectState = {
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
    correlations: [],
    kpiSummaries: [],
    kpiRawPoints,
    unmatchedKpiRows: kind === 'faulty' ? [{ file: 'demo_kpi_4g.csv', row: 142, cellKey: 'DXB999_L18_S1', reason: 'No matching cell in CSDB/dump' }] : [],
    worstCells: [],
    problemAreas: [],
    violations: [],
    ruleSummaries: [],
    ruleKpiLinks: [],
    ruleExceptions: [],
    paramResolver: [],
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

  // --- Auxiliary SON Feeds (HO matrix, hourly profiles, alarms, baseline snapshot, IPSec links) ---
  const neighborHoStats: NeighborHoStat[] = [];
  const hourlyProfiles: HourlyCellProfile[] = [];
  const alarms: AlarmRecord[] = [];
  const transportLinks: TransportLink[] = [];
  const byKey = new Map(cells.map((c) => [c.cellKey, c]));
  const lteRels = relations.filter((r) => r.type === 'LNREL' && r.tgtCellKey);
  const cadSite = sites[Math.min(5, sites.length - 1)]?.siteKey;

  lteRels.slice(0, 260).forEach((r, idx) => {
    const src = byKey.get(r.srcCellKey);
    const tgt = r.tgtCellKey ? byKey.get(r.tgtCellKey) : undefined;
    if (!src || !tgt) return;
    let att = 120 + (idx % 9) * 25;
    let succ = Math.round(att * 0.985);
    let tooEarly = 2;
    let tooLate = 3;
    let pingPong = 2;

    if (kind === 'faulty') {
      if (idx === 10) { att = 80; succ = 52; } // chronic failing pair -> ANR blacklist
      if (idx === 11) { att = 0; succ = 0; r.noHoDays = 21; } // stale zero-HO -> delete
      if (idx === 14) { tooLate = 34; } // MRO too-late
      if (idx === 15) { tooEarly = 29; } // MRO too-early
      if (idx === 16) { pingPong = 26; } // MRO ping-pong
    }
    neighborHoStats.push({
      srcCellKey: r.srcCellKey,
      tgtCellKey: r.tgtCellKey!,
      periodDays: 7,
      hoAttempts: att,
      hoSuccesses: succ,
      tooEarly,
      tooLate,
      pingPong,
      interFreq: kind === 'faulty' && idx === 17,
    });
  });

  // Inject clear crossed-sector HO bearing pattern on DXB006 B3 in faulty demo (S1 <-> S2 swap)
  if (kind === 'faulty' && cadSite) {
    const sCells = cells.filter((c) => c.siteKey === cadSite && c.tech === '4G' && c.band === 'B3').sort((a, b) => (a.azimuthDeg ?? 0) - (b.azimuthDeg ?? 0));
    if (sCells.length === 3) {
      const others = cells.filter((c) => c.siteKey !== cadSite && c.tech === '4G' && c.band === 'B3' && c.lat !== null && c.lon !== null);
      const findDir = (deg: number) => others
        .map((o) => ({ o, d: angleDiffDeg(deg, bearingDegrees(sCells[0].lat!, sCells[0].lon!, o.lat!, o.lon!)), m: haversineMeters(sCells[0].lat!, sCells[0].lon!, o.lat!, o.lon!) }))
        .filter((x) => x.m < 3200)
        .sort((a, b) => a.d - b.d)[0]?.o;
      const north = findDir(sCells[0].azimuthDeg ?? 0);
      const se = findDir(sCells[1].azimuthDeg ?? 120);
      if (north && se) {
        // S1 gets traffic heading SE, S2 gets traffic heading N -> unmistakable S1 <-> S2 swap
        neighborHoStats.push({ srcCellKey: sCells[0].cellKey, tgtCellKey: se.cellKey, periodDays: 7, hoAttempts: 900, hoSuccesses: 840 });
        neighborHoStats.push({ srcCellKey: sCells[1].cellKey, tgtCellKey: north.cellKey, periodDays: 7, hoAttempts: 920, hoSuccesses: 860 });
      }
    }
  }

  // Hourly 24h profiles (focused set for fast offline generation)
  const sleepingNr = kind === 'faulty' ? nrList[2] : undefined;
  const lockedNr = kind === 'faulty' ? nrList[4] : undefined;
  const alarmedNr = kind === 'faulty' ? nrList[5] : undefined;
  if (lockedNr) lockedNr.adminState = 'Locked';

  const profileCells = [
    ...cells.filter((c) => c.tech === '4G' && c.band === 'B20').slice(0, 18),
    ...cells.filter((c) => c.tech === '4G' && c.band === 'B7').slice(0, 18),
    ...cells.filter((c) => c.tech === '4G' && c.band === 'B3').slice(0, 18),
    ...cells.filter((c) => c.tech === '5G').slice(0, 18),
    ...cells.filter((c) => c.tech === '3G').slice(0, 12),
  ];
  for (const c of profileCells) {
    for (let h = 0; h < 24; h++) {
      const ts = `2026-12-30T${String(h).padStart(2, '0')}:00:00Z`;
      const isNight = h <= 5 || h >= 22;
      const basePrb = isNight ? 9 + (h % 4) : 42 + Math.sin((h - 6) / 16 * Math.PI) * 28;
      const isZeroTail = (c === sleepingNr || c === lockedNr || c === alarmedNr) && h >= 19;
      const isBusy3g = kind === 'faulty' && c.tech === '3G' && c.siteCode === 'DXB002';
      hourlyProfiles.push({
        cellKey: c.cellKey,
        ts,
        prbDlPct: isZeroTail ? 0 : Number(Math.max(4, Math.min(95, c.band === 'B20' ? basePrb * 0.72 : basePrb)).toFixed(1)),
        rrcUsers: isZeroTail ? 0 : Math.max(1, Math.round(basePrb * 0.65)),
        sgnbUsers: c.tech === '5G' ? (isZeroTail ? 0 : Math.max(1, Math.round(basePrb * 0.45))) : undefined,
        trafficMb: isZeroTail ? 0 : Number((basePrb * 12).toFixed(1)),
        rtwpDbm: c.tech === '3G' ? (isBusy3g ? -91.5 : -103.2) : undefined,
        dlPowerPct: c.tech === '3G' ? (isBusy3g ? 86 : 42) : undefined,
        codeUtilPct: c.tech === '3G' ? (isBusy3g ? 82 : 38) : undefined,
      });
    }
  }

  if (kind === 'faulty' && alarmedNr) {
    alarms.push({
      id: 'alm_nr_outage', cellKey: alarmedNr.cellKey, severity: 'critical',
      title: 'RF Module Link Failure', startTs: '2026-12-30T18:30:00Z', active: true,
    });
  }
  if (kind === 'faulty' && lockedNr) {
    alarms.push({
      id: 'alm_nr_maint', cellKey: lockedNr.cellKey, severity: 'warning',
      title: 'Planned Maintenance Window', startTs: '2026-12-30T18:00:00Z', active: true, maintenanceFlag: true,
    });
  }

  // Partial IPSec links so ANR_5G discovers uncovered gNBs
  const nrNodes = [...new Set(nrList.map((c) => c.nodeKey))];
  nrNodes.slice(0, Math.floor(nrNodes.length / 2)).forEach((nk, i) => {
    transportLinks.push({
      id: `tnl_demo_${i}`, srcNodeKey: nk, linkType: 'IPSEC',
      localIp: `10.42.1.${10 + i}`, remoteIp: `10.42.99.${10 + i}`, subnet: '255.255.255.0',
      vlanId: 2100, ipsecEnabled: true, ikeProfile: 'IKEv2_5G_CORP', tunnelStatus: 'up', source: 'demo',
    });
  });

  // Baseline snapshot omits the last 2 cells so NCDO detects newly added cells
  const baselineSnapshot: BaselineSnapshot = {
    id: 'base_demo_prev',
    label: 'Previous Week Dump (2026-12-23)',
    capturedAt: '2026-12-23T04:00:00Z',
    cells: cells.slice(0, Math.max(0, cells.length - (kind === 'faulty' ? 3 : 0))).map((c) => ({
      siteKey: c.siteKey, cellKey: c.cellKey, cellName: c.cellName, tech: c.tech, band: c.band,
      pciOrPscOrBcch: c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? c.gsm?.bcch ?? null,
      rsi: c.lte?.rsi ?? c.nr?.rsi ?? null,
      tacOrLac: c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? c.gsm?.lac ?? null,
    })),
  };

  base.son = {
    runs: {},
    changeQueue: [],
    transportLinks,
    neighborHoStats,
    hourlyProfiles,
    alarms,
    baselineSnapshot,
    ascPool: { ...DEFAULT_ASC_POOL },
  };

  return { ...runAnalysis(recorrelate(base, config), config), isDirty: false };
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
