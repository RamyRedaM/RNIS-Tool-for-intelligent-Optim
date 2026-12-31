import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, type RnisConfig } from '../src/config/defaults';
import { generateDemoProject } from '../src/demo/generator';
import { evaluateRules, RULE_CATALOG } from '../src/rules/engine';
import { gscnToFreqMHz } from '../src/model/bands';
import { angleDiffDeg, bearingDegrees, haversineMeters } from '../src/geo/geodesy';
import type { Cell, ProjectState, Relation } from '../src/model/types';

const clean = generateDemoProject('clean', 48);
const run = (p: ProjectState, cfg: RnisConfig = DEFAULT_CONFIG) => evaluateRules(p.sites, p.cells, p.relations, cfg, p.ruleExceptions);
const cfg = (rp: Partial<RnisConfig['ruleParams']>): RnisConfig => ({ ...DEFAULT_CONFIG, ruleParams: { ...DEFAULT_CONFIG.ruleParams, ...rp } });
const fresh = (): ProjectState => structuredClone(clean);
const L = (p: ProjectState, site: number, sec: number, band = 'B3') => p.cells.find(c => c.siteCode === `DXB${String(site).padStart(3, '0')}` && c.band === band && c.sectorKey.endsWith(`S${sec}`))!;
const N = (p: ProjectState, site: number, sec: number) => L(p, site, sec, 'n78');
const U = (p: ProjectState, site: number, sec: number) => L(p, site, sec, 'U2100');
const G = (p: ProjectState, site: number, sec: number) => L(p, site, sec, 'GSM900');
const inter = (p: ProjectState, type: string): { r: Relation; a: Cell; b: Cell } => {
  const by = new Map(p.cells.map(c => [c.cellKey, c]));
  for (const r of p.relations) { const a = by.get(r.srcCellKey)!, b = by.get(r.tgtCellKey!)!; if (r.type === type && a.siteKey !== b.siteKey) return { r, a, b }; }
  throw new Error('none');
};
const back = (p: ProjectState, r: Relation) => p.relations.find(x => x.srcCellKey === r.tgtCellKey && x.tgtCellKey === r.srcCellKey)!;

/** One deliberate fault per rule. Returns settings when the rule needs them. */
const FAULTS: Record<string, (p: ProjectState) => RnisConfig | void> = {
  'LTE-PCI-001': p => { L(p, 1, 1).lte!.pci = 504; },
  'LTE-PCI-002': p => { const { a, b } = inter(p, 'LNREL'); b.lte!.pci = a.lte!.pci; },
  'LTE-PCI-003': p => { const a = L(p, 10, 1); const n = p.relations.filter(r => r.type === 'LNREL' && r.srcCellKey === a.cellKey).map(r => p.cells.find(c => c.cellKey === r.tgtCellKey)!); n[1].lte!.pci = n[0].lte!.pci; },
  'LTE-PCI-004': p => { L(p, 1, 2).lte!.pci = L(p, 1, 1).lte!.pci! + 300; },
  'LTE-PCI-005': p => { const a = L(p, 1, 1), b = L(p, 1, 2); a.lte!.antennaPorts = 1; b.lte!.pci = a.lte!.pci! + 6; },
  'LTE-PCI-006': p => { const a = L(p, 1, 1), b = L(p, 1, 2); a.lte!.deltaSs = 0; b.lte!.deltaSs = 0; b.lte!.pci = a.lte!.pci! + 30; },
  'LTE-RSI-001': p => { L(p, 1, 1).lte!.rsi = 838; },
  'LTE-RSI-002': p => { const { a, b } = inter(p, 'LNREL'); b.lte!.rsi = a.lte!.rsi! + 1; },
  'LTE-RSI-003': p => { L(p, 1, 1).lte!.plannedRadiusKm = 20; },
  'LTE-RSI-004': p => { inter(p, 'LNREL').a.lte!.highSpeedFlag = true; },
  'LTE-FRQ-001': p => { L(p, 1, 1).lte!.earfcnDl = 1201; },
  'LTE-FRQ-002': p => { const c = structuredClone(L(p, 1, 1)); c.cellKey += 'x'; c.localCellId = '99'; c.lte!.earfcnDl = 1350; p.cells.push(c); },
  'LTE-ID-001': p => { L(p, 1, 2).localCellId = L(p, 1, 1).localCellId; },
  'LTE-TAC-001': p => { L(p, 1, 2).lte!.tac = '7'; },
  'LTE-TDD-001': p => { const { a, b } = inter(p, 'LNREL'); a.lte!.tddConfig = 1; b.lte!.tddConfig = 2; },
  'LTE-NBR-001': p => { const { r } = inter(p, 'LNREL'); const o = back(p, r); p.relations = p.relations.filter(x => x !== r && x !== o); return cfg({ missingNeighborMaxDistanceKm: 5 }); },
  'LTE-NBR-002': p => { const { r } = inter(p, 'LNREL'); p.relations = p.relations.filter(x => x !== r); },
  'LTE-NBR-003': p => { p.relations.push({ ...inter(p, 'LNREL').r, id: 'far', srcCellKey: L(p, 1, 1).cellKey, tgtCellKey: L(p, 40, 1).cellKey, externalPci: null }); },
  'LTE-NBR-004': p => { const k = L(p, 1, 1).cellKey; p.relations = p.relations.filter(r => r.srcCellKey !== k); },
  'LTE-NBR-005': p => { inter(p, 'LNREL').r.externalPci = 499; },
  'LTE-NBR-006': p => { inter(p, 'LNREL').r.blocked = true; },
  'LTE-MOB-001': p => { L(p, 1, 1).lte!.a3OffsetDb = -4; },
  'LTE-MOB-002': p => { const { r } = inter(p, 'LNREL'); r.cioDb = 6; back(p, r).cioDb = 0; },
  'LTE-MOB-003': p => { L(p, 1, 1).lte!.a1ThresholdDbm = -125; },
  'LTE-MOB-004': p => { L(p, 1, 1).lte!.a5Threshold1Dbm = -100; },
  'LTE-MOB-005': p => { const l = L(p, 1, 1).lte!; l.a5Threshold1Dbm = -120; l.a5Threshold2Dbm = -124; },
  'LTE-IDL-001': p => { L(p, 1, 1).lte!.qRxLevMinDbm = -30; },
  'LTE-PWR-001': p => { L(p, 1, 1).lte!.pMaxDbm = 36; },
  'LTE-PHY-001': p => { L(p, 1, 1).taP95Km = 12; },
  'NR-PCI-001': p => { N(p, 1, 1).nr!.pci = 1008; },
  'NR-PCI-002': p => { const { a, b } = inter(p, 'NRREL'); b.nr!.pci = a.nr!.pci; },
  'NR-PCI-003': p => { const a = N(p, 10, 1); const n = p.relations.filter(r => r.srcCellKey === a.cellKey).map(r => p.cells.find(c => c.cellKey === r.tgtCellKey)!); n[1].nr!.pci = n[0].nr!.pci; },
  'NR-PCI-004': p => { N(p, 1, 2).nr!.pci = N(p, 1, 1).nr!.pci! + 300; },
  'NR-PCI-005': p => { N(p, 1, 2).nr!.pci = N(p, 1, 1).nr!.pci! + 400; },
  'NR-PCI-006': p => { N(p, 1, 2).nr!.pci = N(p, 1, 1).nr!.pci! + 330; },
  'NR-RSI-001': p => { N(p, 1, 1).nr!.rsi = 900; },
  'NR-RSI-002': p => { const { a, b } = inter(p, 'NRREL'); b.nr!.rsi = a.nr!.rsi! + 1; },
  'NR-RSI-003': p => { N(p, 1, 1).nr!.plannedRadiusKm = 20; },
  'NR-FRQ-001': p => { N(p, 1, 1).nr!.arfcnDl = 620100; },
  'NR-FRQ-002': p => { N(p, 1, 1).nr!.bwMHz = 37; },
  'NR-FRQ-003': p => { const n = N(p, 1, 1).nr!; n.gscn = 9999; n.deployment = 'SA'; },
  'NR-FRQ-004': p => { N(p, 1, 1).nr!.gscn = 7711; },
  'NR-FRQ-005': p => { N(p, 1, 1).nr!.ssbArfcn = gscnToFreqMHz(7881)!.ssbArfcn; },
  'NR-ID-001': p => { N(p, 1, 1).nr!.gnbId = '99999999'; },
  'NR-ID-002': p => { N(p, 1, 1).nr!.gnbIdLength = 24; },
  'NR-TAC-001': p => { N(p, 1, 1).nr!.tac = '7'; },
  'NR-SSB-001': p => { N(p, 1, 1).nr!.ssbPeriodMs = 30; },
  'NR-SSB-002': p => { N(p, 1, 1).nr!.ssbPeriodMs = 40; },
  'NR-BWP-001': p => { const n = N(p, 1, 1).nr!; n.bwpStartRb = 200; n.bwpNumRb = 200; },
  'NR-TDD-001': p => { N(p, 1, 1).nr!.tddPattern = 'DDDDDDDSUU'; },
  'NR-NBR-001': p => { const { r } = inter(p, 'NRREL'); const o = back(p, r); p.relations = p.relations.filter(x => x !== r && x !== o); },
  'NR-NBR-002': p => { const { r } = inter(p, 'NRREL'); p.relations = p.relations.filter(x => x !== r); },
  'NR-NBR-003': p => { p.relations.push({ ...inter(p, 'NRREL').r, id: 'far', srcCellKey: N(p, 1, 1).cellKey, tgtCellKey: N(p, 40, 1).cellKey, externalPci: null }); },
  'NR-NBR-004': p => { const k = N(p, 1, 1).cellKey; p.relations = p.relations.filter(r => !(r.srcCellKey === k && r.type === 'NRREL')); },
  'NR-NBR-005': p => { inter(p, 'NRREL').r.externalPci = 999; },
  'NR-NBR-006': p => { inter(p, 'NRREL').r.blocked = true; },
  'NR-MOB-001': p => { N(p, 1, 1).nr!.a3OffsetDb = 15; },
  'NR-MOB-002': p => { N(p, 1, 1).nr!.a1ThresholdDbm = -120; },
  'NR-PWR-001': p => { N(p, 1, 1).nr!.pMaxDbm = 30; },
  'ENDC-001': p => { const k = N(p, 1, 1).cellKey; p.relations = p.relations.filter(r => !(r.type === 'ENDC' && r.tgtCellKey === k)); },
  'ENDC-002': p => { const e = p.relations.find(r => r.type === 'ENDC')!; const t = N(p, 2, 1); p.relations.push({ ...e, id: 'e2', tgtCellKey: t.cellKey, externalPci: null }); t.nr!.pci = p.cells.find(c => c.cellKey === e.tgtCellKey)!.nr!.pci; },
  'ENDC-003': p => { p.relations.find(r => r.type === 'ENDC')!.externalPci = 1; },
  'ENDC-004': p => { L(p, 1, 1).lte!.b1NrThresholdDbm = -80; },
  'ENDC-005': p => { const e = p.relations.find(r => r.type === 'ENDC')!; const by = (k: string) => p.cells.find(c => c.cellKey === k)!; by(e.srcCellKey).lte!.b1NrThresholdDbm = -110; by(e.tgtCellKey!).nr!.releaseThresholdDbm = -108; },
  'ENDC-006': p => { N(p, 1, 1).azimuthDeg = 60; },
  'UMTS-PSC-001': p => { U(p, 1, 1).umts!.psc = 512; },
  'UMTS-PSC-002': p => { U(p, 1, 2).umts!.psc = U(p, 1, 1).umts!.psc; },
  'UMTS-NBR-001': p => { U(p, 1, 1).umts!.intraNbrCount = 40; },
  'UMTS-FRQ-001': p => { U(p, 1, 1).umts!.uarfcnDl = 20000; },
  'GSM-BCH-001': p => { G(p, 1, 2).gsm!.bcch = G(p, 1, 1).gsm!.bcch; },
  'GSM-BSI-001': p => { const a = G(p, 1, 1).gsm!, b = G(p, 2, 1).gsm!; b.bcch = a.bcch; b.bsicNcc = a.bsicNcc; b.bsicBcc = a.bsicBcc; },
  'GSM-FRQ-001': p => { G(p, 1, 1).gsm!.bcch = 900; },
  'GSM-LAC-001': p => { G(p, 1, 1).gsm!.lac = '7'; },
  'UMTS-LAC-001': p => { U(p, 1, 1).umts!.lac = '7'; },
};

test('Clean network: no finding from any rule', () => assert.deepEqual(run(fresh()).violations, []));

test('Every rule in the catalogue has a fault case', () => assert.deepEqual(RULE_CATALOG.map(r => r.id).filter(id => !FAULTS[id]), []));

for (const r of RULE_CATALOG) {
  test(`${r.id} detects its fault, can be switched off, and never counts more than 100%`, () => {
    const p = fresh();
    const c = FAULTS[r.id](p) ?? DEFAULT_CONFIG;
    const out = run(p, c);
    const s = out.summaries.find(x => x.ruleId === r.id)!;
    assert.equal(s.status, 'VIOLATION', JSON.stringify({ s, found: [...new Set(out.violations.map(v => v.ruleId))] }));
    assert.ok(s.evaluatedCount <= s.totalScopeCount);
    const off = run(p, { ...c, analysis: { ...c.analysis, disabledRules: [r.id] } });
    assert.equal(off.violations.filter(v => v.ruleId === r.id).length, 0);
    assert.equal(off.summaries.find(x => x.ruleId === r.id)!.status, 'NOT_EVALUATED');
  });
}

test('No input means NOT_EVALUATED, never PASS', () => {
  const p = fresh();
  p.relations = [];
  for (const c of p.cells) { if (c.lte) c.lte = {}; if (c.nr) c.nr = {}; if (c.umts) c.umts = {}; if (c.gsm) c.gsm = {}; }
  const wrong = run(p).summaries.filter(s => s.status === 'PASS' || s.status === 'VIOLATION').map(s => s.ruleId);
  assert.deepEqual(wrong, []);
});

test('NSA cell off the SSB raster is information, SA is a violation', () => {
  const p = fresh(); const n = N(p, 1, 1).nr!; n.gscn = 9999; n.deployment = 'NSA';
  assert.equal(run(p).violations.find(v => v.ruleId === 'NR-FRQ-003')!.severity, 'info');
});

test('Unknown band is not judged', () => {
  const p = fresh(); L(p, 1, 1).lte!.earfcnDl = 60000;
  assert.equal(run(p).violations.filter(v => v.ruleId === 'LTE-FRQ-001').length, 0);
});

test('Exception hides one finding until it expires', () => {
  const p = fresh(); FAULTS['LTE-TAC-001'](p);
  const v = run(p).violations.find(x => x.ruleId === 'LTE-TAC-001')!;
  const e = { id: 'e', violationId: v.id, ruleId: v.ruleId, cells: [...v.cells].reverse(), reason: 'r', expiryDate: '2999-01-01', createdAt: '' };
  p.ruleExceptions = [e];
  assert.equal(run(p).violations.find(x => x.ruleId === 'LTE-TAC-001')!.excepted, true);
  p.ruleExceptions = [{ ...e, expiryDate: '2020-01-01' }];
  assert.equal(run(p).violations.find(x => x.ruleId === 'LTE-TAC-001')!.excepted, false);
});

// Independent brute-force check. Written from the rule text, without the engine's grid or pair logic.
test('PCI collision, mod 3 and missing neighbours equal a brute-force calculation on random networks', () => {
  for (let seed = 1; seed <= 6; seed++) {
    let s = seed * 7919;
    const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const cells: Cell[] = [], sites: ProjectState['sites'] = [], relations: Relation[] = [];
    for (let i = 0; i < 60; i++) {
      const lat = 25 + rnd() * 0.08, lon = 55 + rnd() * 0.08, siteKey = `S${i}`;
      sites.push({ siteKey, siteCode: siteKey, siteName: '', lat, lon, region: '', cluster: '', city: '', siteType: 'macro', nodes: [] });
      for (let k = 0; k < 3; k++) cells.push({ ...structuredClone(clean.cells[0]), cellKey: `${i}-${k}`, cellName: `${i}-${k}`, siteKey, siteCode: siteKey, sectorKey: `${siteKey}${k}`, lat, lon, azimuthDeg: Math.floor(rnd() * 360), lte: { pci: Math.floor(rnd() * 30), earfcnDl: rnd() < 0.7 ? 1300 : 1500 } });
    }
    for (const a of cells) for (const b of cells) if (a !== b && rnd() < 0.01) relations.push({ id: `${relations.length}`, srcCellKey: a.cellKey, tgtCellKey: b.cellKey, tgtExternalId: '', type: 'LNREL', source: 'dump' });
    const rp = DEFAULT_CONFIG.ruleParams;
    const d = (a: Cell, b: Cell) => haversineMeters(a.lat!, a.lon!, b.lat!, b.lon!);
    const reach = (a: Cell) => { const near = sites.filter(x => x.siteKey !== a.siteKey).map(x => haversineMeters(a.lat!, a.lon!, x.lat!, x.lon!)).filter(x => x > 50).sort((x, y) => x - y).slice(0, 3); return Math.min(rp.maxNeighborDistanceKm * 1000, Math.max(500, (near.reduce((x, y) => x + y, 0) / near.length) * rp.isdMultiplier)); };
    const looks = (a: Cell, b: Cell) => angleDiffDeg(a.azimuthDeg!, bearingDegrees(a.lat!, a.lon!, b.lat!, b.lon!)) <= a.beamwidthDeg / 2 + 30;
    const rel = (a: Cell, b: Cell) => relations.some(r => (r.srcCellKey === a.cellKey && r.tgtCellKey === b.cellKey) || (r.srcCellKey === b.cellKey && r.tgtCellKey === a.cellKey));
    const want = { col: new Set<string>(), mod: new Set<string>(), miss: new Set<string>() };
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i], b = cells[j];
      if (a.lte!.earfcnDl !== b.lte!.earfcnDl) continue;
      const same = a.siteKey === b.siteKey, dist = d(a, b), near = dist <= Math.max(reach(a), reach(b)), face = same || (looks(a, b) && looks(b, a)), r = rel(a, b);
      if (!near && !r) continue;
      const id = [a.cellKey, b.cellKey].sort().join('|');
      if (a.lte!.pci === b.lte!.pci) { if (r || face) want.col.add(id); }
      else if (a.lte!.pci! % 3 === b.lte!.pci! % 3 && face && (same || dist <= rp.mod3MaxDistanceKm * 1000)) want.mod.add(id);
      if (!same && face && !r && dist <= rp.missingNeighborMaxDistanceKm * 1000) want.miss.add(id);
    }
    const out = evaluateRules(sites, cells.map(c => ({ ...c, source: 'dump' as const })), relations, DEFAULT_CONFIG).violations;
    const got = (id: string) => new Set(out.filter(v => v.ruleId === id).map(v => [...v.cells].sort().join('|')));
    assert.deepEqual([...got('LTE-PCI-002')].sort(), [...want.col].sort(), `collision, seed ${seed}`);
    assert.deepEqual([...got('LTE-PCI-004')].sort(), [...want.mod].sort(), `mod 3, seed ${seed}`);
    assert.deepEqual([...got('LTE-NBR-001')].sort(), [...want.miss].sort(), `missing, seed ${seed}`);
    assert.ok(want.col.size > 5 && want.mod.size > 5 && want.miss.size > 5);
  }
});

test('Very long finding lists are capped in detail, but every finding is counted', () => {
  const p = fresh();
  for (const c of p.cells) if (c.lte) c.lte.pMaxDbm = c.localCellId.endsWith('1') ? 30 : 43;
  const full = evaluateRules(p.sites, p.cells, p.relations), cut = evaluateRules(p.sites, p.cells, p.relations, DEFAULT_CONFIG, [], 10);
  const n = (o: typeof full) => o.summaries.find(s => s.ruleId === 'LTE-PWR-001')!;
  assert.ok(n(full).violationCount > 100);
  assert.equal(n(cut).violationCount, n(full).violationCount);
  assert.equal(cut.violations.filter(v => v.ruleId === 'LTE-PWR-001').length, 10);
  assert.equal(n(cut).notListed, n(full).violationCount - 10);
});
