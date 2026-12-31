import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDemoProject } from '../src/demo/generator';
import { SON_FUNCTIONS, evaluateSonReadiness } from '../src/son/catalog';
import { runSonFunction } from '../src/son/solvers';
import { buildSonCsv, buildSonExcelBytes, buildSonRamlPlanXml, detectSonQueueConflicts } from '../src/son/exporters';
import { readXlsxBytes } from '../src/ingest/xlsxCodec';
import type { ProjectState } from '../src/model/types';

function emptyProject(): ProjectState {
  const now = new Date().toISOString();
  return {
    schemaVersion: 2, appVersion: '2.2.0', name: 'Empty', author: 'Test', created: now, modified: now,
    isDirty: false, resultsStale: false, sites: [], nodes: [], sectors: [], cells: [], relations: [],
    mos: [], dumps: [], correlations: [], kpiSummaries: [], kpiRawPoints: [], unmatchedKpiRows: [],
    worstCells: [], problemAreas: [], violations: [], ruleSummaries: [], ruleKpiLinks: [], ruleExceptions: [],
    paramResolver: [], sources: [], templates: [], userSynonyms: {}, auditLog: [],
  };
}

const faulty = generateDemoProject('faulty', 24);

test('all 20 requested SON functions exist in catalog and execute without throwing', () => {
  assert.equal(SON_FUNCTIONS.length, 20);
  for (const fn of SON_FUNCTIONS) {
    const res = runSonFunction(faulty, fn.id);
    assert.equal(res.functionId, fn.id);
    assert.notEqual(res.readinessStatus, 'missing_inputs', `${fn.id} should be runnable on faulty demo`);
    assert.ok(Array.isArray(res.changes));
    assert.ok(res.metrics.length > 0);
  }
});

test('empty project honestly reports missing_inputs instead of fake changes', () => {
  const empty = emptyProject();
  for (const id of ['pci_reuse_lte', 'prach_opt_5g', 'bcch_gfo', 'mro_lte', 'mlb_wcdma', 'cad', 'ncdo', 'energy_saving', 'sleeping_cell_5g'] as const) {
    const rdy = evaluateSonReadiness(empty, id);
    assert.equal(rdy.status, 'missing_inputs', `${id} must be missing_inputs on empty project`);
    const res = runSonFunction(empty, id);
    assert.equal(res.readinessStatus, 'missing_inputs');
    assert.equal(res.changes.length, 0);
  }
});

test('ASC creates conflict-free multi-RAT draft across 2G/3G/4G/5G', () => {
  const res = runSonFunction(faulty, 'asc', {
    siteCode: 'DXB888', lat: 25.25, lon: 55.31, sectors: 3,
    include2g: true, include3g: true, include4g: true, include5g: true,
  });
  assert.ok(res.changes.length >= 13); // 1 site + 4*3 cells
  assert.ok(res.changes.some((c) => c.tech === '2G'));
  assert.ok(res.changes.some((c) => c.tech === '3G'));
  assert.ok(res.changes.some((c) => c.tech === '4G'));
  assert.ok(res.changes.some((c) => c.tech === '5G'));
});

test('PCI_Reuse LTE reduces injected LTE PCI collisions and mod-3 clashes', () => {
  const res = runSonFunction(faulty, 'pci_reuse_lte', { reuseDistKm: 4.0, enforceMod3: true });
  const col = res.metrics.find((m) => m.label === 'Collisions')!;
  const m3 = res.metrics.find((m) => m.label === 'mod 3 Clashes')!;
  assert.ok(Number(col.before) > 0, 'faulty demo should have LTE PCI collisions');
  assert.ok(Number(col.after) < Number(col.before), 'optimizer must reduce collisions');
  assert.ok(Number(m3.after) <= Number(m3.before), 'optimizer must not worsen mod 3 clashes');
  assert.ok(res.changes.every((c) => c.rollbackValue === c.previousValue));
});

test('PRACH_Optimization_LTE fixes wrap-around root overlaps and undersized Ncs', () => {
  const res = runSonFunction(faulty, 'prach_opt_lte', { reuseDistKm: 3.5, autoUpsizeNcs: true });
  const ov = res.metrics.find((m) => m.label === 'Root Overlaps')!;
  const ncs = res.metrics.find((m) => m.label === 'Ncs Upsizes')!;
  assert.ok(Number(ov.before) > 0, 'faulty demo should have wrap-around root overlap');
  assert.ok(Number(ov.after) < Number(ov.before), 'optimizer must reduce root overlaps');
  assert.ok(Number(ncs.before) >= 1, 'faulty demo should upsize undersized Ncs');
});

test('BCCH GFO resolves GSM co-channel and adjacent-channel clashes', () => {
  const res = runSonFunction(faulty, 'bcch_gfo', { reuseDistKm: 3.0, avoidAdjacent: true });
  const co = res.metrics.find((m) => m.label === 'Co-Channel Clashes')!;
  const adj = res.metrics.find((m) => m.label === 'Adjacent Clashes')!;
  assert.ok(Number(co.before) >= 1, 'faulty demo should have GSM BCCH co-channel clash');
  assert.equal(Number(co.after), 0);
  assert.equal(Number(adj.after), 0);
});

test('ANR_5G discovers missing EN-DC anchor and generates IPSec delta without secrets', () => {
  const res = runSonFunction(faulty, 'anr_5g', { enableIpsec: true, ikeProfile: 'IKEv2_TEST' });
  assert.ok(res.changes.some((c) => c.moClass === 'LNRELGNBCELL'));
  const ipsec = res.changes.filter((c) => c.action === 'CONFIGURE_IPSEC');
  assert.ok(ipsec.length > 0);
  assert.ok(ipsec.every((c) => c.proposedValue.includes('<OPERATOR_CERT_ALIAS>')));
});

test('ANR_4G IRAT proposes LTE-WCDMA and LTE-GSM relations', () => {
  const res = runSonFunction(faulty, 'anr_4g_irat', { includeWcdma: true, includeGsm: true });
  assert.ok(res.changes.some((c) => c.moClass === 'LNHOW'));
  assert.ok(res.changes.some((c) => c.moClass === 'LNHOG'));
});

test('ANR_4G Cleanup blacklists chronic failing HO pair and flags stale zero-HO pair', () => {
  const res = runSonFunction(faulty, 'anr_4g_cleanup', { noHoDays: 14, minHoSrPct: 85, minAttempts: 25 });
  assert.ok(res.changes.some((c) => c.action === 'BLACKLIST'));
  assert.ok(res.changes.some((c) => c.action === 'DELETE'));
});

test('MRO LTE flags too-early, too-late, and ping-pong pairs', () => {
  const res = runSonFunction(faulty, 'mro_lte', { maxStepDb: 2, earlyLateThresh: 15, includeInterFreq: true });
  assert.ok(Number(res.metrics.find((m) => m.label === 'Too-Late Events')!.before) >= 1);
  assert.ok(Number(res.metrics.find((m) => m.label === 'Too-Early Events')!.before) >= 1);
  assert.ok(Number(res.metrics.find((m) => m.label === 'Ping-Pong Pairs')!.before) >= 1);
});

test('MLB WCDMA identifies congested 3G carrier on DXB002', () => {
  const res = runSonFunction(faulty, 'mlb_wcdma', { highLoadPct: 75, lowLoadPct: 45 });
  assert.ok(res.changes.some((c) => c.targetName.includes('DXB002')));
});

test('CAD detects injected crossed antenna swap on DXB006 B3', () => {
  const res = runSonFunction(faulty, 'cad', { minHoAttempts: 100, minConfidencePct: 15 });
  assert.ok(res.changes.some((c) => c.targetName.includes('DXB006')), 'CAD should flag DXB006 crossed feeder');
});

test('NCDO detects newly added cells against baseline snapshot', () => {
  const res = runSonFunction(faulty, 'ncdo');
  const nc = res.metrics.find((m) => m.label === 'New Cells')!;
  assert.ok(Number(nc.after) >= 3, 'faulty demo baseline omits last 3 cells');
});

test('Energy Saving proposes night sleep windows on eligible capacity layers', () => {
  const res = runSonFunction(faulty, 'energy_saving', { sleepPrbPct: 18, wakePrbPct: 55, minSleepHours: 4 });
  assert.ok(res.changes.length > 0);
  assert.ok(res.chartData?.kind === 'hourly');
  for (const ch of res.changes) {
    assert.ok(!ch.proposedValue.includes('00:00-00:00'), `invalid wrap window: ${ch.proposedValue}`);
    assert.match(ch.proposedValue, /SLEEP \d{2}:00-\d{2}:00 UTC \(\d+h\/day\)/);
  }
  assert.ok(res.changes.some((c) => c.proposedValue.includes('22:00-06:00 UTC (8h/day)')));
});

test('5G Sleeping Cell isolates 1 true sleeping cell and excludes locked + alarmed cells', () => {
  const res = runSonFunction(faulty, 'sleeping_cell_5g', { zeroHours: 3, neighborBusyUsers: 5 });
  const sleeping = Number(res.metrics.find((m) => m.label === 'Sleeping Cells')!.before);
  const locked = Number(res.metrics.find((m) => m.label === 'Excluded (Lock/Maint)')!.before);
  const alarmed = Number(res.metrics.find((m) => m.label === 'Excluded (Alarmed)')!.before);
  assert.equal(sleeping, 1);
  assert.equal(locked, 1);
  assert.equal(alarmed, 1);
});

test('exporters produce valid Nokia RAML XML, readable multi-sheet XLSX, CSV, and detect queue conflicts', () => {
  const r = runSonFunction(faulty, 'pci_reuse_lte');
  const sample = r.changes.slice(0, 3);
  const xml = buildSonRamlPlanXml(sample, 'UnitTest');
  assert.ok(xml.includes('<cmData type="plan"'));
  assert.ok(xml.includes('rollback:'));

  const xlsx = buildSonExcelBytes(sample, { pci_reuse_lte: r }, 'UnitTest');
  const parsed = readXlsxBytes(xlsx, 'test.xlsx');
  assert.equal(parsed.length, 3);
  assert.equal(parsed[1].rows.length, sample.length + 1);

  const csv = buildSonCsv(sample);
  assert.ok(csv.split('\n').length === sample.length + 1);

  // Conflict detection
  const dup = { ...sample[0], id: 'dup_1' };
  const conflicts = detectSonQueueConflicts([sample[0], dup]);
  assert.equal(conflicts.length, 1);
});
