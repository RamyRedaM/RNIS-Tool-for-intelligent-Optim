import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, strToU8, unzipSync, zipSync } from 'fflate';
import { DEFAULT_CONFIG, mergeConfig, validateConfigSection, type RnisConfig } from '../src/config/defaults';
import { applyCoordinateSwap, importKpi, parseKpiTime, resolveDiff, type KpiStage } from '../src/core/pipeline';
import { analyzeKpis } from '../src/kpi/kpiEngine';
import { packProject, unpackProject } from '../src/core/project';
import { generateDemoProject } from '../src/demo/generator';
import { commands } from '../src/worker/commands';
import { exportKmzBytes, validateKmlStructure, type KmlExportOptions } from '../src/export/kmlExporter';
import { anonymiseInventory } from '../src/export/anonymiser';
import { robustBounds } from '../src/geo/geodesy';
import type { KpiSeriesPoint, ProjectState } from '../src/model/types';
import { analyse, bucket, csdb, dump, emptyProject, file, kpi, quiet, rules, textFile } from './helpers';

const C = DEFAULT_CONFIG;
const withRule = (rp: Partial<RnisConfig['ruleParams']>): RnisConfig => ({ ...C, ruleParams: { ...C.ruleParams, ...rp } });
const withAn = (a: Partial<RnisConfig['analysis']>): RnisConfig => ({ ...C, analysis: { ...C.analysis, ...a } });
/** Comparable result without random ids or times. */
const essence = (p: ProjectState) => JSON.stringify({
  v: p.violations.map(v => [v.ruleId, [...v.cells].sort(), v.severity, v.excepted]).sort(), s: p.ruleSummaries.map(s => [s.ruleId, s.status, s.evaluatedCount]),
  a: p.problemAreas.map(a => [a.spatialClass, a.dominantKpiId, [...a.cellKeys].sort(), a.degradedSites, a.totalSitesInHull, a.onsetTime]).sort(),
  k: p.kpiSummaries.map(k => [k.cellKey, k.kpiId, k.value, k.status, k.persistence, k.detectorHits, k.degradedPeriods]).sort(), c: p.correlations.map(c => [c.cellKey, c.bucket, c.diffs]).sort(),
});
async function loaded() {
  let p = (await csdb(emptyProject(), file('csdb_4g.xlsx'))).project;
  p = (await csdb(p, file('csdb_5g.csv'))).project;
  return dump(p, [file('dumps_all.zip')]);
}

test('Excel file from another program (openpyxl) and CSV give the same cells', async () => {
  const a = await csdb(emptyProject(), file('csdb_4g.xlsx')), b = await csdb(emptyProject(), file('csdb_4g.csv'));
  assert.equal(a.project.cells.length, 36);
  assert.deepEqual(a.project.cells.map(c => [c.cellKey, c.cellName, c.lat, c.azimuthDeg, c.lte?.pci]), b.project.cells.map(c => [c.cellKey, c.cellName, c.lat, c.azimuthDeg, c.lte?.pci]));
  assert.equal(a.mapping['Site Type'], 'siteType');
});

test('One row per site becomes one cell per sector, with the source row kept', async () => {
  const { project } = await csdb(emptyProject(), file('csdb_wide.csv'));
  assert.equal(project.cells.length, 36);
  assert.deepEqual(project.cells.slice(0, 3).map(c => [c.azimuthDeg, c.lte?.pci, c.provenance.csdb?.row]), [[0, 0, 2], [120, 1, 2], [240, 2, 2]]);
});

test('Zip with 4G and 5G dumps loads both, and 5G does not disturb 4G', async () => {
  const p = await loaded();
  assert.equal(p.dumps.length, 2);
  assert.deepEqual([bucket(p, 'matched_consistent'), bucket(p, 'matched_discrepancy'), bucket(p, 'dump_only'), bucket(p, 'csdb_only')], [71, 1, 1, 0]);
  assert.ok(p.cells.some(c => c.cellName === 'AUH001_L18_4' && c.source === 'dump'), 'dump-only cell is in the inventory');
  assert.ok(p.relations.every(r => r.tgtCellKey && p.cells.some(c => c.cellKey === r.tgtCellKey)));
});

test('Import order does not change the result', async () => {
  const a = await analyse(await loaded());
  let p = await dump(emptyProject(), [file('dump_5g.xml')]);
  p = (await csdb(p, file('csdb_5g.csv'))).project;
  p = await dump(p, [file('dump_4g.xml.gz')]);
  p = (await csdb(p, file('csdb_4g.csv'))).project;
  assert.equal(essence(await analyse(p)), essence(a));
});

test('Loading the same files again changes nothing', async () => {
  const p = (await kpi(await loaded(), file('kpi_counters.csv'))).project;
  let q = (await csdb(p, file('csdb_4g.xlsx'))).project;
  q = await dump(q, [file('dumps_all.zip')]);
  const k = await kpi(q, file('kpi_counters.csv'));
  assert.equal(k.report.duplicates, k.report.points);
  assert.equal(k.project.kpiRawPoints.length, p.kpiRawPoints.length);
  assert.equal(k.project.relations.length, p.relations.length);
  assert.equal(k.project.cells.length, p.cells.length);
  assert.equal(essence(await analyse(k.project)), essence(await analyse(p)));
});

test('Known faults in the fixture dump are found', async () => {
  const p = await analyse(await loaded());
  const names = (id: string) => rules(p, id).map(v => [...v.cellNames].sort().join('|'));
  assert.deepEqual(names('LTE-MOB-003'), ['AUH005_L18_1']);
  assert.equal(rules(p, 'LTE-RSI-002').length, 1);
  assert.match(names('LTE-RSI-002')[0], /AUH006_L18_1\|AUH006_L18_2/);
  assert.match(names('LTE-NBR-006')[0], /AUH007_L18_1\|AUH008_L18_1/);
  assert.equal(rules(p, 'NR-FRQ-003').length, 0, 'automatic GSCN is not a violation');
});

test('Updated site database: new coordinates reach all cells, blanks erase nothing', async () => {
  const p = await loaded();
  const r = await csdb(p, textFile('u.csv', 'Site ID,MRBTS ID,Cell Name,lcrId,Latitude,Longitude,Azimuth,PCI\nAUH001,500001,AUH001_L18_1,11,24.6,54.6,10,\n'));
  assert.equal(r.report.moved, 1);
  assert.ok(r.project.cells.filter(c => c.siteCode === 'AUH001').every(c => c.lat === 24.6));
  const c = r.project.cells.find(x => x.cellName === 'AUH001_L18_1')!;
  assert.deepEqual([c.azimuthDeg, c.lte?.pci, c.lte?.earfcnDl, c.elecTiltDeg], [10, 0, 1300, 4]);
});

test('Resolving a difference: keep, accept, and it survives a new correlation', async () => {
  const p = await loaded();
  const rec = p.correlations.find(c => c.diffs.length)!;
  assert.equal(rec.cellKey, '4G:500003:11');
  const audit = async (q: ProjectState) => rules(await analyse(q), 'LTE-PCI-004').some(v => v.cells.includes(rec.cellKey!));
  assert.equal(await audit(p), true, 'live PCI 400 clashes in mod 3');
  const kept = resolveDiff(p, rec.id, 'PCI', 'kept_csdb', C);
  assert.equal(await audit(kept), false, 'CSDB PCI 6 is used instead');
  const accepted = await analyse(resolveDiff(p, rec.id, 'PCI', 'accepted_dump', C));
  assert.equal(accepted.cells.find(c => c.cellKey === rec.cellKey)!.lte!.pci, 400);
  assert.equal(bucket(accepted, 'matched_discrepancy'), 0);
});

test('Counters: sums, unmatched rows, time zone, area and onset', async () => {
  const { project, report } = await kpi(await loaded(), file('kpi_counters.csv'));
  assert.equal(report.unmatchedRows, 1);
  assert.equal(project.kpiRawPoints[0].ts, '2026-12-24T05:00:00Z', '09:00 in Dubai is 05:00 UTC');
  const p = await analyse(project);
  // Independent total from the raw file
  const raw = (await file('kpi_counters.csv').text()).trim().split('\n').slice(1).map(l => l.split(';')).filter(r => r[1] === 'AUH003_L18_2');
  const sum = (i: number) => raw.reduce((a, r) => a + Number(r[i]), 0);
  const s = p.kpiSummaries.find(k => k.kpiId === 'LTE_RRC_SR' && p.cells.find(c => c.cellKey === k.cellKey)!.cellName === 'AUH003_L18_2')!;
  assert.ok(Math.abs(s.value! - (100 * sum(3)) / sum(2)) < 0.001);
  assert.equal(p.worstCells[0].cellName, 'AUH003_L18_2');
  const areas = p.problemAreas.filter(a => a.dominantKpiId === 'LTE_HOSR');
  assert.equal(areas.length, 1, 'no site is reported twice');
  assert.deepEqual([areas[0].spatialClass, areas[0].degradedSites], ['Area', 4]);
  assert.match(areas[0].onsetTime, /^2026-12-28 05:00/);
  const x = await kpi(await loaded(), file('kpi_counters.xlsx'));
  assert.equal(x.report.points, report.points);
});

test('Long layout, distName keys, percent scale, vendor counters', async () => {
  const p = await loaded();
  assert.equal((await kpi(p, file('kpi_long.csv'))).report.points, 18);
  const dn = p.correlations.find(c => c.csdbCellName === 'AUH002_L18_1')!;
  const path = p.cells.find(c => c.cellKey === dn.cellKey)!.provenance.dump!.path;
  const a = await kpi(p, textFile('a.csv', `Date,distName,LTE_RRC_SR\n2026-12-24,${path},0.9\n`), C, { percentScale: '0-1' });
  assert.equal(a.project.kpiRawPoints[0].value, 90);
  const cfg = { ...C, kpiCatalog: C.kpiCatalog.map(k => (k.id === 'LTE_RRC_SR' ? { ...k, vendorBinding: 'num=VC_OK; den=VC_OK+VC_NOK' } : k)) };
  const b = await kpi(p, textFile('b.csv', 'Date,Cell Name,VC OK,VC NOK\n2026-12-24,AUH002_L18_1,80,20\n'), cfg);
  assert.deepEqual([b.project.kpiRawPoints[0].value, b.project.kpiRawPoints[0].den], [80, 100]);
});

test('Dates and empty values', () => {
  const t = (s: string, o: 'auto' | 'DMY' | 'MDY' = 'auto', z = 'UTC') => parseKpiTime(s, o, z);
  assert.equal(t('24.12.2026 09:00:00', 'DMY', 'Asia/Dubai'), '2026-12-24T05:00:00Z');
  assert.equal(t('03/04/2026', 'MDY'), '2026-03-04T00:00:00Z');
  assert.equal(t('03/04/2026', 'DMY'), '2026-04-03T00:00:00Z');
  assert.equal(t('2026-07-01 12:00', 'auto', 'Europe/Berlin'), '2026-07-01T10:00:00Z');
  assert.equal(t('2026-01-01 12:00', 'auto', 'Europe/Berlin'), '2026-01-01T11:00:00Z');
  assert.equal(t('12/24/2026 3:00 PM', 'MDY'), '2026-12-24T15:00:00Z');
  assert.equal(t('2026122409'), '2026-12-24T09:00:00Z');
  for (const bad of ['31.02.2026', '2026-13-01', 'abc', '']) assert.equal(t(bad), null);
  const st: KpiStage = { fileName: 'x', headers: ['d', 'c', 'v'], dataRows: [['2026-12-24', 'A', ''], ['2026-12-25', 'A', 'N/A'], ['2026-12-26', 'A', '0']], firstDataRow: 2, roles: ['time', 'key', 'value:LTE_RRC_SR'], percentScale: '0-100', timeZone: 'UTC', dateOrder: 'auto', tech: '4G' };
  const p = generateDemoProject('clean', 9); p.kpiRawPoints = []; p.cells[0].cellName = 'A';
  assert.deepEqual(importKpi(p, st, C).project.kpiRawPoints.map(x => x.value), [0], 'blank is missing, zero is a value');
});

test('KPI engine follows formula, aggregation, thresholds, minimum samples and weight', () => {
  const cells = generateDemoProject('clean', 9).cells.filter(c => c.tech === '4G').slice(0, 1);
  const k = cells[0].cellKey;
  const pts = (id: string, v: [number, number][]): KpiSeriesPoint[] => v.map(([num, den], i) => ({ ts: `2026-12-${20 + i}T10:00:00Z`, cellKey: k, kpiId: id, value: (100 * num) / den, num, den, samples: den }));
  const base = C.kpiCatalog.find(x => x.id === 'LTE_RRC_SR')!;
  const one = (over: Partial<typeof base>, p = pts(base.id, [[90, 100], [990, 1000]])) => analyzeKpis(cells, p, [{ ...base, ...over }]).summaries[0];
  assert.equal(one({}).value, 98.182, 'volume weighted, not the mean 94.5');
  assert.equal(one({ formula: `50 * DIV(${base.numerator}, ${base.denominator})` }).value, 49.091);
  assert.equal(one({ minSamples: 5000 }).status, 'low_samples');
  const vals: KpiSeriesPoint[] = [10, 20, 30, 100].map((v, i) => ({ ts: `2026-12-2${i}T10:00:00Z`, cellKey: k, kpiId: base.id, value: v, samples: v === 100 ? 1000 : 1 }));
  assert.equal(one({ aggregation: 'mean' }, vals).value, 40);
  assert.ok(one({ aggregation: 'weighted_mean' }, vals).value! > 99);
  assert.ok(one({ aggregation: 'p95', direction: 'lower_better' }, vals).value! > 80);
  const wcs = (w: number) => analyzeKpis(cells, [...pts(base.id, [[500, 1000]]), ...pts('LTE_HOSR', [[999, 1000]])], C.kpiCatalog.map(x => (x.id === base.id ? { ...x, weight: w } : x))).worstCells[0].wcs;
  assert.ok(wcs(5) !== wcs(1));
});

// ---- Every setting must change something -------------------------------------------------------
const demo = generateDemoProject('faulty', 48);
// siteGroupDistanceM works during the import. tests/importer.test.ts checks it.
const SENS: Record<Exclude<keyof RnisConfig['ruleParams'], 'siteGroupDistanceM'>, [number, ((p: ProjectState) => void)?]> = {
  maxNeighborDistanceKm: [0.3], indoorNeighborDistanceKm: [0, p => { for (const c of p.cells) c.isIndoor = true; p.sites.forEach((s, i) => { s.lat = 25 + i * 0.0006; s.lon = 55; }); for (const c of p.cells) { const s = p.sites.find(x => x.siteKey === c.siteKey)!; c.lat = s.lat; c.lon = s.lon; } p.relations = p.relations.slice(0, 200); }],
  isdMultiplier: [0.5], overshootTaIsdRatio: [0.5, p => { p.cells.forEach(c => { c.taP95Km = 1.2; }); }], farRelationKmUrban: [0.5], farRelationKmRural: [0.5, undefined], maxRelationsLte: [1], maxRelationsNr: [1], maxRelationsUmts: [5], tiltToleranceDeg: [9],
  azimuthDeviationEndcDeg: [0, p => { p.cells.filter(c => c.tech === '5G').forEach(c => { if (c.azimuthDeg !== null) c.azimuthDeg += 10; }); }], a3EffectiveMinDb: [5], a3EffectiveMaxDb: [2], b1MinDbm: [-100, p => { p.cells.forEach(c => { if (c.lte) c.lte.b1NrThresholdDbm = -110; }); }], b1MaxDbm: [-115, p => { p.cells.forEach(c => { if (c.lte) c.lte.b1NrThresholdDbm = -110; }); }],
  prachGuardSamples: [44], prachDelaySpreadUs: [35], clusterMinSites: [7], clusterDegradedShare: [1.01], layerWideShare: [0.01], layerWideMinClusters: [99, undefined], relativeDropPct: [0.01, p => { p.kpiRawPoints = p.kpiRawPoints.map(x => (x.kpiId === 'LTE_HOSR' && x.ts.startsWith('2026-12-30') ? { ...x, num: x.den! * 0.965 } : x)); }], robustZThreshold: [60, p => { p.kpiRawPoints = p.kpiRawPoints.map(x => (x.kpiId === 'LTE_HOSR' && x.ts.startsWith('2026-12-30') ? { ...x, num: x.den! * 0.965 } : x)); }], persistenceMinN: [6], persistenceWindowM: [2],
  mod3MaxDistanceKm: [9, p => { p.cells.forEach((c, i) => { if (c.lte) c.lte.pci = (i * 7) % 504; }); }], missingNeighborMaxDistanceKm: [4], ruralIsdKm: [0.5, p => { p.relations.push({ ...p.relations.find(r => r.type === 'LNREL')!, id: 'far', srcCellKey: p.cells[3].cellKey, tgtCellKey: p.cells.filter(c => c.band === p.cells[3].band)[130].cellKey, externalPci: null }); }],
  cioSymmetryMaxDb: [9, p => { p.relations.forEach(r => { if (r.type === 'LNREL') r.cioDb = 2; }); }], powerToleranceDb: [0, p => { p.cells.forEach((c, i) => { if (c.lte) c.lte.pMaxDbm = 43 + (i % 2); }); }],
  bcchReuseKm: [0.1],
};
const noDump = (p: ProjectState) => { p.mos = []; p.correlations = []; for (const c of p.cells) delete c.dumpLogical; };
for (const [k, [value, prep]] of Object.entries(SENS) as [keyof typeof SENS, typeof SENS[keyof typeof SENS]][]) {
  test(`Setting ${k} changes the result`, async () => {
    const p = structuredClone(demo);
    if (prep) { noDump(p); prep(p); }
    if (k === 'tiltToleranceDeg') { // needs a dump with tilt
      const run = async (cfg: RnisConfig) => { const { correlateCells } = await import('../src/correlate/correlator'); const a = p.cells.slice(0, 5), b = structuredClone(a).map(c => ({ ...c, elecTiltDeg: (c.elecTiltDeg ?? 0) + 2 })); return correlateCells(a, b, { tiltToleranceDeg: cfg.ruleParams.tiltToleranceDeg }).filter(r => r.diffs.length).length; };
      assert.notEqual(await run(C), await run(withRule({ [k]: value })));
      return;
    }
    // Some limits only matter together with another one
    const ctx: Partial<RnisConfig['ruleParams']> = k === 'farRelationKmRural' ? { ruralIsdKm: 0.5 } : k === 'layerWideMinClusters' ? { layerWideShare: 0.01 } : {};
    assert.notEqual(essence(await analyse(p, withRule({ ...ctx, [k]: value }))), essence(await analyse(p, withRule(ctx))));
  });
}
test('Analysis settings change the result: period, detectors, source, time zone, disabled rules', async () => {
  const base = essence(await analyse(demo));
  for (const [n, cfg] of Object.entries({ period: withAn({ periodDays: 1 }), detectors: withAn({ detectors: [] }), source: withAn({ logicalSource: 'csdb' }), rules: withAn({ disabledRules: ['LTE-PCI-002'] }), zone: { ...C, defaultTimeZone: 'Pacific/Kiritimati' }, catalog: { ...C, kpiCatalog: C.kpiCatalog.map(k => ({ ...k, bad: k.direction === 'higher_better' ? 99.9 : 0.01, good: k.direction === 'higher_better' ? 99.95 : 0.005 })) }, bands: { ...C, bands: { ...C.bands, lte: C.bands.lte.filter(b => b.band !== 'B3') } } })) {
    const p = n === 'zone' ? { ...demo, kpiRawPoints: demo.kpiRawPoints.flatMap(x => [x, { ...x, ts: x.ts.replace('T14', 'T03'), value: 1, num: x.num === undefined ? undefined : 1 }]) } : demo;
    assert.notEqual(essence(await analyse(p, cfg)), n === 'zone' ? essence(await analyse(p)) : base, n);
  }
});
test('Repeated analysis is stable', async () => {
  const a = await analyse(demo); let p = a;
  for (let i = 0; i < 5; i++) p = await analyse(p);
  assert.equal(essence(p), essence(a)); assert.equal(p.cells.length, a.cells.length); assert.equal(p.sites.length, a.sites.length);
});
test('Settings validation rejects bad input and older files are completed', () => {
  assert.ok(validateConfigSection('ruleParams', { ...C.ruleParams, isdMultiplier: 'x' }).length);
  assert.ok(validateConfigSection('ruleParams', { ...C.ruleParams, clusterDegradedShare: 5 }).length);
  assert.ok(validateConfigSection('countryBounds', { ...C.countryBounds, latMin: 40, latMax: 30 }).length);
  assert.ok(validateConfigSection('kpiCatalog', [{ id: 'x' }]).length);
  for (const s of ['ruleParams', 'analysis', 'countryBounds', 'kpiCatalog', 'bands', 'synonyms', 'paramDictionaryNokia', 'diagnosticPatterns', 'viewerLimits', 'ui', 'checkpoints'] as const) assert.deepEqual(validateConfigSection(s, C[s]), [], s);
  const old = mergeConfig({ ruleParams: { isdMultiplier: 9 } });
  assert.equal(old.ruleParams.isdMultiplier, 9); assert.equal(old.ruleParams.mod3MaxDistanceKm, C.ruleParams.mod3MaxDistanceKm);
});

test('Save and open: same results, encryption, wrong password, damage', async () => {
  const bytes = await packProject(demo, C, { mode: 'full', password: 'pw' });
  await assert.rejects(unpackProject(bytes), /PASSWORD_REQUIRED/);
  await assert.rejects(unpackProject(bytes, 'no'), /Invalid password/);
  const { state, integrityOk } = await unpackProject(bytes, 'pw');
  assert.ok(integrityOk);
  assert.equal(essence(await analyse(state)), essence(await analyse(demo)));
  await assert.rejects(unpackProject(new Uint8Array([1, 2, 3])), /not a valid/);
  const z = unzipSync(await packProject(demo, C)); z['kpi/raw.json'] = strToU8('{"points":[]}');
  assert.equal((await unpackProject(zipSync(z))).integrityOk, false);
});

test('Google Earth export: every option changes the file and it stays valid', async () => {
  const o: KmlExportOptions = { projectName: 'P', periodLabel: 'x', profile: 'web_safe', radiusMode: 'adaptive', palette: 'traffic', kpiId: 'LTE_HOSR', topN: 10, includeTechs: ['3G', '4G', '5G'], includeProblemAreas: true, includeViolations: true, includeNeighbors: false, includeLabels: true };
  const kml = async (x: Partial<KmlExportOptions>) => { const r = await exportKmzBytes(demo, { ...o, ...x }, C.kpiCatalog); return { ...r, text: new TextDecoder().decode(unzipSync(r.bytes)['doc.kml']) }; };
  const base = await kml({});
  assert.match(base.text, /Top 10 worst cells/);
  const variants: Partial<KmlExportOptions>[] = [{ profile: 'pro' }, { radiusMode: 'rural' }, { palette: 'colorblind' }, { kpiId: 'LTE_RRC_SR' }, { topN: 3 }, { includeTechs: ['5G'] }, { includeProblemAreas: false }, { includeViolations: false }, { includeNeighbors: true }, { includeLabels: false }, { includeSitePins: false }, { includeTopWorst: false }, { worstBy: 'wcs' }, { regions: ['Dubai North'] }, { clusters: ['CL_EAST'] }, { bands: ['B3'] }, { kpiClasses: ['critical', 'bad'] }, { cellKeys: [demo.cells[0].cellKey] }, { periodLabel: 'y' }, { projectName: 'Q' }];
  for (const v of variants) { const r = await kml(v); if (!('profile' in v)) assert.notEqual(r.text, base.text, JSON.stringify(v)); assert.deepEqual(validateKmlStructure(r.text).errors, [], JSON.stringify(v)); }
  assert.ok((await kml({ includeNeighbors: true, maxLines: 5 })).warnings.some(w => /neighbour lines/.test(w)));
  // The worst list belongs to the chosen KPI
  const first = /#1 ([^:]+):/.exec(base.text)![1];
  const worst = demo.kpiSummaries.filter(s => s.kpiId === 'LTE_HOSR' && s.status === 'critical').sort((a, b) => a.value! - b.value!)[0];
  assert.equal(first, demo.cells.find(c => c.cellKey === worst.cellKey)!.cellName);
});

test('Anonymised export: random offset, nothing original left, shape kept', () => {
  const a = anonymiseInventory(demo.sites, demo.cells).csv, b = anonymiseInventory(demo.sites, demo.cells).csv;
  assert.notEqual(a.split('\n')[1], b.split('\n')[1]);
  assert.ok(!/DXB|10000\d/.test(a));
  const pos = a.split('\n').slice(1, 60).map(l => l.split(',')).map(r => [Number(r[6]), Number(r[7])]);
  assert.ok(pos.every(([la, lo]) => Math.abs(la) <= 90 && Math.abs(lo) <= 180));
  assert.ok(Math.abs((pos[50][0] - pos[0][0]) - (demo.cells[50].lat! - demo.cells[0].lat!)) < 1e-5);
});

test('Swapped coordinates: detected, excluded from the view, and corrected on request', () => {
  const s = demo.sites.find(x => x.swapSuggested)!;
  const pts = demo.cells.map(c => ({ lat: c.lat!, lon: c.lon! }));
  assert.equal(robustBounds(pts)!.outside, 15);
  const fixed = applyCoordinateSwap(demo, s.siteKey, C);
  assert.equal(fixed.sites.find(x => x.siteKey === s.siteKey)!.swapSuggested, false);
  assert.equal(robustBounds(fixed.cells.map(c => ({ lat: c.lat!, lon: c.lon! })))!.outside, 0);
});

test('Hostile and broken files give a message, not a crash', async () => {
  let s = 42; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const junk = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
  const xlsx = new Uint8Array(await file('csdb_4g.xlsx').arrayBuffer()), xml = new TextEncoder().encode(await file('dump_4g.xml').text());
  const files = [new File([], 'empty.csv'), new File([junk(5000)], 'j.xlsx'), new File([junk(5000)], 'j.csv'), new File([xlsx.slice(0, 3000)], 'cut.xlsx'), textFile('one.csv', 'a'), new File([Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])], 'old.xls')];
  for (const r of await commands.readTables({ files }, quiet)) assert.ok(r.error || r.tables.length, r.fileName);
  const mut = Array.from({ length: 40 }, () => { const b = xml.slice(0, 20000); for (let i = 0; i < 30; i++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256); return new File([b], 'm.xml'); });
  for (const f of [...mut, new File([junk(9000)], 'j.xml'), new File([], 'e.xml'), new File([gzipSync(xml).slice(0, 900)], 'cut.gz')]) {
    const c = await commands.dumpCensus({ files: [f] }, quiet);
    for (const m of c.metas) if (m.classes.length) await dump(emptyProject(), [f]).catch(e => assert.ok(e instanceof Error));
  }
  const bomb = gzipSync(new Uint8Array(120 * 1024 * 1024), { level: 9 });
  assert.match((await commands.dumpCensus({ files: [new File([bomb], 'b.gz')] }, quiet)).errors.join(), /unsafe size/);
  const x = await csdb(emptyProject(), textFile('i.csv', 'Site ID,Cell Name,Latitude,Longitude,Azimuth\n__proto__,=1+1,24,54,0\nconstructor,<img src=x onerror=alert(1)>,24,54,0\n'));
  assert.equal(x.project.cells.length, 2);
});
