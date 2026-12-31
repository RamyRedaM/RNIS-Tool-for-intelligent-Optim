import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG } from '../src/config/defaults';
import { auditCells, recorrelate } from '../src/core/pipeline';
import { generateDemoProject } from '../src/demo/generator';
import { extractDumpEntities } from '../src/dump/nokiaRaml';
import { geodesicDestination, haversineMeters } from '../src/geo/geodesy';
import { prachRootsNeeded, prachRootsUsed, zczcToNcs } from '../src/model/bands';
import type { Cell, HourlyCellProfile, NeighborHoStat, ProjectState, Relation, SonChangeItem, SonFunctionId, SonRunResult } from '../src/model/types';
import { evaluateRules } from '../src/rules/engine';
import { SON_FUNCTIONS, createEmptySonState } from '../src/son/catalog';
import { sonDataKey, sonRunKey } from '../src/son/context';
import { buildSonRamlPlanXml, checkSonPlan, detectSonQueueConflicts, mergeIntoQueue } from '../src/son/exporters';
import { importAlarmFile, importHourlyProfileFile, importNeighborHoFile } from '../src/son/importers';
import { MAX_STORED_CHANGES, captureBaselineSnapshot, runSonFunction } from '../src/son/solvers';
import { csdb, dump, emptyProject, file, textFile } from './helpers';

// ---------------------------------------------------------------- small networks built by hand
const O = { lat: 25.2, lon: 55.3 };
let seq = 0;
type P = Partial<Cell> & { site: string; east?: number; north?: number };
function cell(tech: Cell['tech'], { site, east = 0, north = 0, ...x }: P): Cell {
  const a = geodesicDestination(O.lat, O.lon, 90, east), b = geodesicDestination(a.lat, a.lon, 0, north);
  const id = String(++seq);
  return {
    cellKey: `${tech}:${site}:${id}`, nodeKey: `NODE:${site}`, siteKey: `SITE:${site}`, sectorKey: `SITE:${site}:S1`, tech, cellName: `${site}_${tech}_${id}`, localCellId: id, band: tech === '4G' ? 'B3' : tech === '5G' ? 'n78' : tech === '3G' ? 'U2100' : 'GSM900', carrierLabel: '',
    adminState: 'Unlocked', operState: 'Enabled', plmnList: [], azimuthDeg: 0, isOmni: false, isIndoor: false, beamwidthDeg: 65, mechTiltDeg: 0, elecTiltDeg: 0, totalTiltDeg: 0, heightAglM: 30, antennaModel: '',
    siteCode: site, lat: b.lat, lon: b.lon, cluster: '', region: '', city: '', siteType: 'macro', source: 'csdb', provenance: {}, ...x,
  } as Cell;
}
const lte = (p: P, l: Cell['lte'] = {}) => cell('4G', { ...p, lte: { pci: 0, earfcnDl: 1300, dlBwMHz: 20, ...l } });
const nr = (p: P, n: Cell['nr'] = {}) => cell('5G', { ...p, nr: { pci: 0, arfcnDl: 636666, prachSeqLength: 839, bwMHz: 100, ...n } });
const net = (cells: Cell[], relations: Relation[] = [], son: Partial<NonNullable<ProjectState['son']>> = {}): ProjectState => ({
  ...emptyProject(), cells, relations, son: { ...createEmptySonState(), ...son },
  sites: [...new Set(cells.map((c) => c.siteKey))].map((k) => { const c = cells.find((x) => x.siteKey === k)!; return { siteKey: k, siteCode: c.siteCode, siteName: c.siteCode, lat: c.lat, lon: c.lon, region: '', cluster: '', city: '', siteType: 'macro' as const, nodes: [] }; }),
});
const rel = (a: Cell, b: Cell, x: Partial<Relation> = {}): Relation => ({ id: `r${++seq}`, srcCellKey: a.cellKey, tgtCellKey: b.cellKey, tgtExternalId: '', type: a.tech === '5G' ? 'NRREL' : 'LNREL', source: 'demo', ...x });
const ho = (a: Cell, b: Cell, x: Partial<NeighborHoStat> = {}): NeighborHoStat => ({ srcCellKey: a.cellKey, tgtCellKey: b.cellKey, periodDays: 7, hoAttempts: 200, hoSuccesses: 198, ...x });
const day = (c: Cell, f: (h: number) => Partial<HourlyCellProfile>, date = '2026-12-30'): HourlyCellProfile[] => Array.from({ length: 24 }, (_, h) => ({ cellKey: c.cellKey, ts: `${date}T${String(h).padStart(2, '0')}:00:00Z`, ...f(h) }));
const metric = (r: SonRunResult, l: string) => { const m = r.metrics.find((x) => x.label === l); assert.ok(m, `metric ${l}`); return m; };
const brief = (r: SonRunResult) => JSON.stringify([r.changes.map((c) => [c.targetKey, c.parameter, c.proposedValue, c.action, c.confidence, c.reason]), r.metrics, r.readinessStatus]);
const approve = (c: SonChangeItem[]) => c.map((x) => ({ ...x, approvalStatus: 'approved' as const }));

/** Apply a plan file to the dump the way a network manager would, then rebuild the project from it. */
function applyXml(p: ProjectState, xml: string): ProjectState {
  const mos = p.mos.map((m) => ({ ...m, params: { ...m.params } }));
  const at = new Map(mos.map((m) => [m.dn, m]));
  const gone = new Set<string>();
  for (const m of xml.matchAll(/<managedObject class="([^"]+)" version="([^"]*)" distName="([^"]+)" operation="(\w+)">([\s\S]*?)<\/managedObject>/g)) {
    const mo = at.get(m[3]);
    if (m[4] === 'create') { assert.equal(mo, undefined); const [dn, cls] = [m[3], m[1]]; mos.push({ class: cls.split(':').pop()!, fullClass: cls, version: m[2], dn, parentDn: dn.slice(0, dn.lastIndexOf('/')), params: Object.fromEntries([...m[5].matchAll(/<p name="([^"]+)">([^<]*)<\/p>/g)].map((x) => [x[1], x[2]])), lists: {}, dumpId: 'x' }); continue; }
    assert.ok(mo, `object exists in the dump: ${m[3]}`); assert.equal(mo.fullClass || mo.class, m[1]); assert.equal(mo.version, m[2]);
    if (m[4] === 'delete') { gone.add(m[3]); continue; }
    for (const q of m[5].matchAll(/<p name="([^"]+)">([^<]*)<\/p>/g)) { assert.ok(q[1] in mo.params, `parameter exists: ${q[1]}`); mo.params[q[1]] = q[2]; }
  }
  return recorrelate({ ...p, mos: mos.filter((m) => !gone.has(m.dn)) }, DEFAULT_CONFIG);
}
const faulty = generateDemoProject('faulty', 24);
const clean = generateDemoProject('clean', 24);

// ---------------------------------------------------------------- inputs and honesty
test('SON: every function without its inputs says so, also when other data is loaded, and none crashes', () => {
  const bare = { ...faulty, son: createEmptySonState() };
  for (const id of ['mro_lte', 'cad', 'ncdo', 'energy_saving', 'sleeping_cell_5g', 'mlb_wcdma'] as const) {
    const r = runSonFunction(bare, id);
    assert.equal(r.readinessStatus, 'missing_inputs', id); assert.equal(r.changes.length, 0); assert.match(r.notes[0], /Not evaluated/);
  }
  for (const f of SON_FUNCTIONS) if (f.id !== 'asc') assert.equal(runSonFunction(emptyProject(), f.id).readinessStatus, 'missing_inputs', f.id);
  assert.equal(runSonFunction(emptyProject(), 'asc', { siteCode: ' ' }).readinessStatus, 'missing_inputs');
  assert.ok(runSonFunction(emptyProject(), 'asc').changes.every((c) => c.confidence !== 'A'));
});

test('SON: values come from the live dump, not from a wrong site database', () => {
  const wrong = faulty.cells.find((c) => c.dumpLogical?.lte?.pci != null && c.lte?.pci != null && c.lte.pci !== c.dumpLogical.lte.pci)!;
  assert.ok(wrong, 'demo has a cell whose database PCI is wrong');
  const a = lte({ site: 'A', dumpLogical: { lte: { pci: 7 } } }, { pci: 5 }), b = lte({ site: 'B', east: 900 }, { pci: 7 });
  const r = runSonFunction(net([a, b]), 'pci_reuse_lte');
  assert.equal(metric(r, 'Collisions').before, 1); assert.equal(r.changes[0].previousValue, '7');
  assert.equal(metric(runSonFunction(net([a, b]), 'pci_reuse_lte', {}, { ...DEFAULT_CONFIG, analysis: { ...DEFAULT_CONFIG.analysis, logicalSource: 'csdb' } }), 'Collisions').before, 0);
});

test('SON: settings outside their range are limited and reported', () => {
  const r = runSonFunction(faulty, 'pci_reuse_lte', { reuseDistKm: 9999, maxRetunes: 'abc' as never });
  assert.equal(r.paramsUsed.reuseDistKm, 20); assert.equal(r.paramsUsed.maxRetunes, 60); assert.equal(r.notes.filter((n) => /range|not a number/.test(n)).length, 2);
});

// ---------------------------------------------------------------- every setting must matter
test('SON: each of the settings changes the result', () => {
  const tri = (site: string, east: number, pci: number[]) => pci.map((p, i) => nr({ site, east, azimuthDeg: i * 120 }, { pci: p, rsi: 0, zczc: 5, plannedRadiusKm: 3 }));
  const nrNet = net([...tri('N1', 0, [0, 3, 4]), ...tri('N2', 1500, [0, 1, 2]), ...tri('N3', 6000, [0, 1, 6])]);
  const l4 = (site: string, east: number, pci: number[]) => pci.map((p, i) => lte({ site, east, azimuthDeg: i * 120 }, { pci: p, rsi: 0, zczc: 5, plannedRadiusKm: 3 }));
  const lteNet = net([...l4('L1', 0, [0, 3, 7]), ...l4('L2', 1500, [0, 1, 2]), ...l4('L3', 6000, [0, 1, 6])]);
  const mod6 = net(l4('M', 0, [0, 1, 2, 6]));
  const A = lte({ site: 'A', azimuthDeg: 90 }), W = cell('3G', { site: 'W', east: 1500, azimuthDeg: 270, umts: { psc: 1 } }), G = cell('2G', { site: 'W', east: 1500, azimuthDeg: 270, gsm: { bcch: 5 } });
  const X = lte({ site: 'X', azimuthDeg: 90 }), Y = lte({ site: 'Y', east: 800 }, { earfcnDl: 6300 });
  const noCoord = lte({ site: 'Q', lat: null, lon: null });
  // Handovers of sectors 1 and 2 are partly crossed, so the swap fits only a little better
  const [c1, c2, c3] = [0, 120, 240].map((azimuthDeg) => lte({ site: 'K', azimuthDeg })), north = lte({ site: 'KN', north: 1500 }), east = lte({ site: 'KE', east: 1300, north: -750 }), west = lte({ site: 'KW', east: -1300, north: -750 });
  const crossed = net([c1, c2, c3, north, east, west], [], { neighborHoStats: [ho(c1, east, { hoAttempts: 300 }), ho(c1, north), ho(c2, north, { hoAttempts: 300 }), ho(c2, east), ho(c3, west)] });
  const over: Partial<Record<SonFunctionId, ProjectState>> = {
    gnb_auto_plan: nrNet, enb_auto_plan: lteNet, pci_opt_5g: nrNet, pci_reuse: nrNet, prach_opt_5g: nrNet, prach_opt_lte: lteNet, prach_opt: lteNet,
    anr_4g_irat: net([A, W, G]), mro_lte: net([X, Y], [], { neighborHoStats: [ho(X, Y, { tooLate: 40 })] }),
    cad: crossed, ncdo: net([noCoord], [], { baselineSnapshot: { ...captureBaselineSnapshot(net([])), cells: [] } }),
  };
  const alts: Record<string, (string | number | boolean)[]> = { siteCode: ['ZZ1'], targetFilter: ['N1', 'L1', 'DXB001'], ikeProfile: ['OTHER'], allowedArfcn: ['60-70'], lat: [25.3], lon: [55.4] };
  let n = 0;
  for (const f of SON_FUNCTIONS) for (const q of f.params) {
    const nets = q.key === 'enforceMod6' ? [mod6] : [over[f.id] ?? faulty, faulty];
    const values = alts[q.key] ?? (q.type === 'boolean' ? [!q.defaultValue] : [q.min!, q.max!, (q.min! + q.max!) / 2]);
    assert.ok(nets.some((p) => { const b = brief(runSonFunction(p, f.id)); return values.some((v) => brief(runSonFunction(p, f.id, { [q.key]: v })) !== b); }), `${f.id}.${q.key} has no effect`);
    n++;
  }
  assert.ok(n >= 60, `${n} settings`);
});

test('SON: same input gives the same result, in any relation order', () => {
  const norm = (r: SonRunResult) => JSON.stringify([r.metrics, r.changes.map((c) => c.targetKey + c.parameter).sort()]);
  const flipped = { ...faulty, relations: [...faulty.relations].reverse() };
  for (const f of SON_FUNCTIONS) { assert.equal(brief(runSonFunction(faulty, f.id)), brief(runSonFunction(faulty, f.id)), f.id); assert.equal(norm(runSonFunction(faulty, f.id)), norm(runSonFunction(flipped, f.id)), f.id); }
});

test('SON: the input project is never modified', () => {
  const before = JSON.stringify(faulty);
  for (const f of SON_FUNCTIONS) runSonFunction(faulty, f.id);
  assert.equal(JSON.stringify(faulty), before);
});

// ---------------------------------------------------------------- PCI and PRACH against independent checks
const rnd = (s: number) => () => { s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32; };
test('SON: PCI and root counts equal a brute-force count on random networks, and plans never make them worse', () => {
  for (let s = 1; s <= 8; s++) {
    const r = rnd(s), cells: Cell[] = [];
    for (let i = 0; i < 40; i++) { const east = r() * 12000, north = r() * 12000; for (let k = 0; k < 3; k++) cells.push(lte({ site: `S${i}`, east, north, azimuthDeg: k * 120 }, { pci: Math.floor(r() * 60), rsi: Math.floor(r() * 838), zczc: 5 + Math.floor(r() * 8) })); }
    const rels = Array.from({ length: 200 }, () => rel(cells[Math.floor(r() * 120)], cells[Math.floor(r() * 120)])).filter((x) => x.srcCellKey !== x.tgtCellKey);
    const p = net(cells, rels), linked = new Set(rels.flatMap((x) => [`${x.srcCellKey}|${x.tgtCellKey}`, `${x.tgtCellKey}|${x.srcCellKey}`]));
    const count = (km: number, bad: (a: Cell, b: Cell) => boolean, list = cells) => { let n = 0; for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i], b = list[j]; if ((a.siteKey === b.siteKey || linked.has(`${a.cellKey}|${b.cellKey}`) || haversineMeters(a.lat!, a.lon!, b.lat!, b.lon!) <= km * 1000) && bad(a, b)) n++; } return n; };
    const samePci = (a: Cell, b: Cell) => a.lte!.pci === b.lte!.pci;
    const roots = (c: Cell) => prachRootsUsed(c.lte!.rsi!, prachRootsNeeded(839, zczcToNcs(c.lte!.zczc!, 839)!), 839);
    const sameRoot = (a: Cell, b: Cell) => { const x = new Set(roots(a)); return roots(b).some((v) => x.has(v)); };
    const pci = runSonFunction(p, 'pci_reuse_lte', { maxRetunes: 5000 }), pr = runSonFunction(p, 'prach_opt_lte');
    assert.equal(metric(pci, 'Collisions').before, count(4, samePci)); assert.equal(metric(pr, 'Root Overlaps').before, count(3.5, sameRoot));
    const np = new Map(pci.changes.map((c) => [c.targetKey, Number(c.proposedValue)])), nr2 = new Map(pr.changes.map((c) => [c.targetKey, Number(c.proposedValue)]));
    const after = cells.map((c) => ({ ...c, lte: { ...c.lte!, pci: np.get(c.cellKey) ?? c.lte!.pci, rsi: nr2.get(c.cellKey) ?? c.lte!.rsi } }));
    assert.equal(metric(pci, 'Collisions').after, count(4, samePci, after)); assert.equal(metric(pr, 'Root Overlaps').after, count(3.5, sameRoot, after));
    assert.equal(metric(pci, 'Collisions').after, 0); assert.ok(Number(metric(pr, 'Root Overlaps').after) <= Number(metric(pr, 'Root Overlaps').before));
    for (const l of ['Confusions', 'mod 3 Clashes']) assert.ok(Number(metric(pci, l).after) <= Number(metric(pci, l).before), l);
  }
});

test('SON: automatic planning respects live cells, plans cells without values, and names unknown sites', () => {
  const live = lte({ site: 'LIVE', east: 1000 }, { pci: 0, rsi: 0, zczc: 12 });
  const fresh = lte({ site: 'NEW' }, { pci: null, rsi: null, zczc: 12 });
  const r = runSonFunction(net([live, fresh]), 'enb_auto_plan', { targetFilter: 'new, nope' });
  assert.ok(r.changes.every((c) => c.targetKey === fresh.cellKey)); assert.deepEqual(r.changes.map((c) => c.previousValue), ['not set', 'not set']);
  const rsi = Number(r.changes.find((c) => /root/i.test(c.parameter))!.proposedValue);
  const used = prachRootsUsed(0, prachRootsNeeded(839, zczcToNcs(12, 839)!), 839);
  assert.ok(prachRootsUsed(rsi, prachRootsNeeded(839, zczcToNcs(12, 839)!), 839).every((x) => !used.includes(x)), 'the roots of the live cell are respected');
  assert.ok(r.notes.some((n) => n.includes('NOPE')));
});

test('SON: missing PRACH values are reported and not replaced', () => {
  const r = runSonFunction(net([lte({ site: 'A' }, { rsi: 1, zczc: null, plannedRadiusKm: 20 }), nr({ site: 'B', east: 500 }, { rsi: 1, zczc: 5, prachSeqLength: null })]), 'prach_opt');
  assert.equal(r.changes.length, 0); assert.equal(metric(r, 'Cells Evaluated').after, 0); assert.ok(r.notes.some((n) => /2 cells not evaluated/.test(n)));
});

test('SON: mod 3 is not applied to 3G scrambling codes', () => {
  const u = (site: string, psc: number, az: number) => cell('3G', { site, azimuthDeg: az, umts: { psc, uarfcnDl: 10612 } });
  const r = runSonFunction(net([u('A', 0, 0), u('A', 3, 120), u('A', 6, 240)]), 'pci_reuse');
  assert.equal(metric(r, 'mod 3 Clashes').before, 0); assert.equal(r.changes.length, 0);
});

// ---------------------------------------------------------------- plan file, end to end
test('SON: the plan XML uses real objects and, once applied, the independent rule audit is clean', () => {
  const runs = (['pci_reuse', 'prach_opt'] as const).map((f) => runSonFunction(faulty, f));
  const queue = approve(runs.flatMap((r) => r.changes));
  const plan = checkSonPlan(queue, sonDataKey(faulty, DEFAULT_CONFIG));
  assert.equal(plan.blockers.length, 0); assert.ok(plan.exportable.length >= 4, JSON.stringify(plan.excluded.map((x) => x.reason)));
  const xml = buildSonRamlPlanXml(plan.exportable, 'T');
  assert.ok(!/<!--(?:(?!-->)[\s\S])*--(?!>)/.test(xml), 'comments are valid'); assert.ok(!/PLMN-PLMN\/LNCEL-/.test(xml), 'no invented address');
  const ids = ['LTE-PCI-002', 'LTE-PCI-003', 'LTE-RSI-002', 'LTE-RSI-003'];
  const found = (p: ProjectState) => { const v = evaluateRules(p.sites, auditCells(p.cells, DEFAULT_CONFIG), p.relations, DEFAULT_CONFIG, []).violations; return ids.map((i) => v.filter((x) => x.ruleId === i).length); };
  assert.ok(found(faulty).every((n) => n > 0));
  const next = applyXml(faulty, xml);
  assert.deepEqual(found(next), [0, 0, 0, 0]);
  const back = applyXml(next, buildSonRamlPlanXml(plan.exportable, 'T', true));
  const live = (p: ProjectState) => JSON.stringify(p.mos.map((m) => [m.dn, m.params]).sort());
  assert.equal(live(back), live(faulty), 'the rollback file restores every value');
});

test('SON: plan files work with an imported Nokia-format dump', async () => {
  let p = await dump((await csdb(emptyProject(), file('csdb_4g.csv'))).project, [file('dump_4g.xml')]);
  const twins = p.mos.filter((m) => m.class === 'LNCEL').slice(0, 2);
  p = recorrelate({ ...p, mos: p.mos.map((m) => (m === twins[1] ? { ...m, params: { ...m.params, phyCellId: twins[0].params.phyCellId } } : m)) }, DEFAULT_CONFIG);
  const r = runSonFunction(p, 'pci_reuse_lte');
  assert.ok(r.changes.length); for (const c of r.changes) assert.ok(c.plan && p.mos.some((m) => m.dn === c.plan!.dn && m.params[c.plan!.param!.name] === c.plan!.param!.rollbackRaw), c.planBlock);
  const after = extractDumpEntities(applyXml(p, buildSonRamlPlanXml(r.changes, 'T')).mos).dumpCells;
  for (const c of r.changes) assert.equal(String(after.find((x) => x.cellKey === c.targetKey)!.lte!.pci), c.proposedValue);
});

test('SON: raw values keep the notation of the dump', async () => {
  const base = await dump(emptyProject(), [file('dump_4g.xml')]);
  const mo = base.mos.find((m) => m.class === 'LNCEL')!;
  const p0 = recorrelate({ ...base, mos: base.mos.map((m) => (m === mo ? { ...m, params: { ...m.params, hysA3Offset: '4' } } : m)) }, DEFAULT_CONFIG);
  const a = p0.cells.find((c) => c.provenance.dump?.path === mo.dn)!, b = p0.cells.find((c) => c.tech === '4G' && c !== a && c.lte?.earfcnDl === a.lte?.earfcnDl)!;
  const r = runSonFunction({ ...p0, son: { ...createEmptySonState(), neighborHoStats: [ho(a, b, { pingPong: 50 })] } }, 'mro_lte');
  assert.deepEqual([r.changes[0].previousValue, r.changes[0].proposedValue, r.changes[0].plan?.param], ['2 dB', '3 dB', { name: 'hysA3Offset', raw: '6', rollbackRaw: '4' }]);
  const inter = recorrelate({ ...base, mos: [...base.mos, { ...mo, class: 'LNHOIF', fullClass: 'LNHOIF', dn: `${mo.dn}/LNHOIF-1`, parentDn: mo.dn, params: { eutraCarrierInfo: '6300', threshold3InterFreq: '30' } }] }, DEFAULT_CONFIG);
  const far = lte({ site: 'Z', east: 900 }, { earfcnDl: 6300 });
  const q = runSonFunction({ ...inter, cells: [...inter.cells, far], son: { ...createEmptySonState(), neighborHoStats: [ho(a, far, { tooLate: 50 })] } }, 'mro_lte');
  assert.deepEqual([q.changes[0].previousValue, q.changes[0].proposedValue, q.changes[0].plan?.param?.raw], ['-110 dBm', '-108 dBm', '32']);
});

test('SON: only approved, current and free of conflict goes into the XML', () => {
  const r = runSonFunction(faulty, 'pci_reuse_lte'), key = sonDataKey(faulty, DEFAULT_CONFIG);
  assert.equal(checkSonPlan(r.changes, key).exportable.length, 0);
  assert.equal(checkSonPlan(approve(r.changes), 'other').exportable.length, 0);
  const again = runSonFunction(faulty, 'pci_reuse');
  const m = mergeIntoQueue(approve(r.changes), approve(again.changes));
  assert.equal(m.added, 0, 'the same change from two functions is kept once'); assert.equal(m.queue.length, r.changes.length);
  const other = { ...approve(r.changes)[0], id: 'x', proposedValue: '499' };
  assert.ok(checkSonPlan([...m.queue, other], key).blockers.length);
  const a = lte({ site: 'A' }), b = lte({ site: 'B', east: 9000 });
  const p = net([a, b], [rel(a, b, { cioDb: 0 })], { neighborHoStats: [ho(a, b, { hoAttempts: 100, hoSuccesses: 50, tooLate: 40 })] });
  assert.ok(detectSonQueueConflicts([...runSonFunction(p, 'mro_lte').changes, ...runSonFunction(p, 'anr_4g_cleanup').changes]).length, 'tuning and blocking one relation contradict each other');
  const moved = { ...faulty, cells: faulty.cells.map((c, i) => (i ? c : { ...c, azimuthDeg: 77 })) };
  assert.notEqual(sonRunKey(moved, DEFAULT_CONFIG), sonRunKey(faulty, DEFAULT_CONFIG)); assert.equal(sonRunKey({ ...faulty, cells: [...faulty.cells], name: 'n' }, DEFAULT_CONFIG), sonRunKey(faulty, DEFAULT_CONFIG));
});

// ---------------------------------------------------------------- neighbours
test('SON: ANR adds both directions, nearest first, within the limit', () => {
  const a = lte({ site: 'A', azimuthDeg: 90 }), b = lte({ site: 'B', east: 1000, azimuthDeg: 270 }), c = lte({ site: 'C', east: 2000, azimuthDeg: 270 });
  const r = runSonFunction(net([a, b, c]), 'anr', { maxPerCell: 1 });
  assert.deepEqual(r.changes.map((x) => x.targetKey).sort(), [`${a.cellKey}->${b.cellKey}`, `${b.cellKey}->${a.cellKey}`].sort());
  assert.deepEqual([metric(r, 'Missing Facing Pairs').before, metric(r, 'Missing Facing Pairs').after], [2, 1]);
  const all = runSonFunction(clean, 'anr', { maxPerCell: 20 }); const keys = new Set(all.changes.map((x) => x.targetKey));
  assert.ok(all.changes.length > 120, 'no hidden limit'); for (const k of keys) assert.ok(keys.has(k.split('->').reverse().join('->')));
  const g = cell('2G', { site: 'G', gsm: { bcch: 1 } }), u = cell('3G', { site: 'U', east: 500, umts: { psc: 1 } });
  assert.equal(runSonFunction(net([g, u], [rel(u, g, { type: 'ADJG' })]), 'anr').changes[0].moClass, 'ADJW');
});

test('SON: 5G neighbours, anchors and IPsec contain no invented address', () => {
  const l = lte({ site: 'A', azimuthDeg: 120 }), l2 = lte({ site: 'A', azimuthDeg: 0 }), n = nr({ site: 'A', azimuthDeg: 0 }), sa = nr({ site: 'B', east: 9000 }, { deployment: 'SA' });
  const r = runSonFunction(net([l, l2, n, sa]), 'anr_5g');
  assert.deepEqual(r.changes.filter((c) => c.moClass === 'LNRELGNBCELL').map((c) => c.targetKey), [`${l2.cellKey}->${n.cellKey}`]);
  const ip = r.changes.filter((c) => c.action === 'CONFIGURE_IPSEC'); assert.ok(ip.length && ip.every((c) => !/\d+\.\d+\.\d+\.\d+/.test(c.proposedValue) && c.previousValue === 'unknown' && c.confidence === 'C'));
});

test('SON: cleanup never deletes without evidence', () => {
  const a = lte({ site: 'A' }), far = lte({ site: 'F', east: 9000 }), b = lte({ site: 'B', east: 1000 });
  const run = (r: Relation[], s: NeighborHoStat[] = []) => runSonFunction(net([a, b, far], r, { neighborHoStats: s }), 'anr_4g_cleanup');
  assert.equal(run([rel(a, far)]).changes[0].action, 'CHECKLIST');
  assert.equal(run([rel(a, far)], [ho(a, far, { hoAttempts: 1 })]).changes[0].action, 'DELETE');
  assert.equal(run([rel(a, b)], [ho(a, b, { hoAttempts: 0, hoSuccesses: 0, periodDays: 7 })]).changes.length, 0, '7 days are not 14');
  assert.equal(run([rel(a, b)], [ho(a, b, { hoAttempts: 0, periodDays: null })]).changes.length, 0, 'an unknown period is not 14 days');
  assert.equal(run([rel(a, b)], [ho(a, b, { hoAttempts: 0, periodDays: 14 })]).changes[0].action, 'DELETE');
  assert.equal(run([rel(a, b)], [ho(a, b, { hoSuccesses: undefined })]).changes.length, 0);
});

test('SON: MRO starts from the real offset and gives one change per cell', () => {
  const a = lte({ site: 'A' }, { hysA3Db: 2 }), b = lte({ site: 'B', east: 900 }), c = lte({ site: 'C', east: -900 });
  const p = net([a, b, c], [rel(a, b, { cioDb: 3 })], { neighborHoStats: [ho(a, b, { tooLate: 40 }), ho(a, c, { tooEarly: 40 }), ho(b, a, { pingPong: 30 }), ho(b, c, { pingPong: 30 })] });
  const r = runSonFunction(p, 'mro_lte');
  const by = (k: string) => r.changes.find((x) => x.targetKey === k)!;
  assert.deepEqual([by(`${a.cellKey}->${b.cellKey}`).previousValue, by(`${a.cellKey}->${b.cellKey}`).proposedValue], ['3 dB', '5 dB']);
  assert.equal(by(`${a.cellKey}->${c.cellKey}`).previousValue, 'not in the data');
  assert.equal(r.changes.filter((x) => x.targetKey === b.cellKey).length, 1);
});

// ---------------------------------------------------------------- 2G, load, energy, faults
test('SON: BCCH plan stays in the allowed channels and separates equal BSIC', () => {
  const g = (site: string, east: number, bcch: number, bcc = 0) => cell('2G', { site, east, gsm: { bcch, bsicNcc: 1, bsicBcc: bcc } });
  const p = net([g('A', 0, 10), g('B', 500, 10, 1), g('C', 1000, 20, 2), g('D', 9000, 30)]);
  const r = runSonFunction(p, 'bcch_gfo'); assert.equal(r.changes[0].proposedValue, '30');
  assert.equal(runSonFunction(p, 'bcch_gfo', { allowedArfcn: '60-62' }).changes[0].proposedValue, '60');
  const none = runSonFunction(net([g('A', 0, 10), g('B', 500, 10, 1)]), 'bcch_gfo'); assert.equal(metric(none, 'Co-Channel Clashes').after, 1); assert.ok(none.notes.some((n) => /found no clean/.test(n)));
  const id = runSonFunction(net([g('A', 0, 10), g('B', 5000, 10)]), 'bcch_gfo'); assert.deepEqual([id.changes.length, id.changes[0].parameter, metric(id, 'Same BCCH and BSIC').after], [1, 'BSIC (BCC)', 0]);
});

test('SON: 3G load uses the busy hours, and a target must have free capacity', () => {
  const u = cell('3G', { site: 'A', umts: { psc: 1, uarfcnDl: 10612 } }), l = lte({ site: 'A' });
  const hot = day(u, (h) => ({ dlPowerPct: h >= 18 && h < 21 ? 90 : 5 }));
  const run = (x: HourlyCellProfile[]) => runSonFunction(net([u, l], [], { hourlyProfiles: [...hot, ...x] }), 'mlb_wcdma').changes[0];
  assert.match(run(day(l, () => ({ prbDlPct: 20 }))).proposedValue, /Move load/); assert.match(run(day(l, () => ({ prbDlPct: 80 }))).proposedValue, /more capacity/); assert.match(run([]).proposedValue, /Import the load/);
  assert.equal(runSonFunction(net([u], [], { hourlyProfiles: day(u, () => ({ codeUtilPct: 10 })) }), 'mlb_wcdma').changes.length, 0, 'missing RTWP is not a value');
});

test('SON: energy saving adds up all traffic moved to one anchor', () => {
  const anchor = lte({ site: 'A', band: 'B20' }, { earfcnDl: 6300, dlBwMHz: 10 }), b3 = lte({ site: 'A' }), b7 = lte({ site: 'A', band: 'B7' }, { earfcnDl: 3000 });
  const run = (cells: Cell[], x: HourlyCellProfile[], q = {}) => runSonFunction(net(cells, [], { hourlyProfiles: x }), 'energy_saving', q);
  const load = [...day(anchor, () => ({ prbDlPct: 10 })), ...day(b3, () => ({ prbDlPct: 15 })), ...day(b7, () => ({ prbDlPct: 15 }))];
  assert.equal(run([anchor, b3, b7], load).changes.length, 1, '10 + 30 fits in 55, 10 + 30 + 30 does not'); assert.equal(run([anchor, b3, b7], load, { wakePrbPct: 75 }).changes.length, 2);
  assert.equal(run([anchor, b3], day(b3, () => ({ prbDlPct: 5 }))).changes.length, 0, 'unknown anchor load is not zero');
  assert.equal(run([{ ...anchor, adminState: 'Locked' }, b3], load).changes.length, 0);
  const night = run([anchor, b3], [...day(anchor, () => ({ prbDlPct: 5 })), ...day(b3, (h) => ({ prbDlPct: h < 5 || h > 22 ? 5 : 60 }))]);
  assert.equal(night.changes[0].proposedValue, 'SLEEP 23:00-05:00 (6h/day)'); assert.equal(night.changes[0].confidence, 'C');
});

test('SON: a sleeping cell needs real zeros, recent data and busy LTE', () => {
  const n = nr({ site: 'A' }), l = lte({ site: 'A' });
  const run = (np: HourlyCellProfile[], lp = day(l, () => ({ rrcUsers: 20 }))) => runSonFunction(net([n, l], [], { hourlyProfiles: [...np, ...lp] }), 'sleeping_cell_5g');
  const zero = day(n, (h) => ({ sgnbUsers: h < 18 ? 5 : 0, trafficMb: h < 18 ? 9 : 0 }));
  assert.equal(run(zero).changes[0].action, 'RESET');
  assert.equal(run(zero, []).changes[0].action, 'CHECKLIST', 'without LTE data no reset is proposed');
  assert.equal(run(zero, day(l, () => ({ rrcUsers: 1 }))).changes.length, 0);
  assert.equal(run(day(n, () => ({ prbDlPct: 0 }))).changes.length, 0, 'missing users and traffic are not zero');
  assert.ok(run(zero.slice(0, 20)).notes.some((x) => /no recent data/.test(x)));
});

test('SON: baseline finds changed root, area code and removed cells', () => {
  const a = lte({ site: 'A' }, { rsi: 1, tac: '10' }), b = lte({ site: 'B' });
  const snap = captureBaselineSnapshot(net([a, b]));
  const r = runSonFunction(net([{ ...a, lte: { ...a.lte, rsi: 2, tac: '11' } }], [], { baselineSnapshot: snap }), 'ncdo');
  assert.equal(metric(r, 'Changed Cells').after, 1); assert.equal(metric(r, 'Removed Cells').after, 1); assert.match(r.changes.map((c) => c.previousValue).join(), /RSI=1, TAC=10/);
});

test('SON: site draft uses free IDs and codes and the values of the nearest cell', () => {
  const near = lte({ site: 'N', enbId: '1' } as P, { enbId: '120001', pci: 0, rsi: 0, zczc: 12, tac: '777', earfcnDl: 1500 });
  const r = runSonFunction(net([near]), 'asc', { siteCode: 'S1', lat: O.lat, lon: O.lon, include2g: false, include3g: false, include5g: false });
  const v = r.changes.filter((c) => c.tech === '4G').map((c) => c.proposedValue);
  assert.equal(v.length, 3); for (const x of v) { assert.match(x, /eNB=120002/); assert.match(x, /EARFCN=1500/); assert.match(x, /TAC=777/); assert.doesNotMatch(x, /PCI=0;|RSI=0;/); }
  assert.equal(new Set(v.map((x) => Number(/PCI=(\d+)/.exec(x)![1]) % 3)).size, 3); assert.equal(new Set(v.map((x) => /RSI=(\d+)/.exec(x)![1])).size, 3);
});

// ---------------------------------------------------------------- feeds and 2G import
test('SON: feed files with awkward headers are read correctly', async () => {
  const a = lte({ site: 'A', cellName: 'A1' }), b = lte({ site: 'B', cellName: 'B1' });
  const p = net([a, b]);
  const h = await importNeighborHoFile(textFile('h.csv', 'Total,Too Late HO,Source Cell,Target Cell,HO Success Rate,HO Attempts,HO Successes,Date\n1,3,A1,B1,99.0,"1,200",1100,30.12.2026\n1,4,A1,B1,98.0,100,90,31.12.2026\n1,1,A1,ZZ,1,1,1,31.12.2026\n'), p);
  assert.deepEqual([h.stats.length, h.skipped], [1, 1]); assert.deepEqual({ ...h.stats[0], srcCellKey: 0, tgtCellKey: 0 }, { srcCellKey: 0, tgtCellKey: 0, periodDays: 2, hoAttempts: 1300, hoSuccesses: 1190, tooEarly: undefined, tooLate: 7, pingPong: undefined, interFreq: undefined });
  assert.equal((await importNeighborHoFile(textFile('h.csv', 'src,tgt,attempts\nA1,B1,5\n'), p)).stats[0].hoSuccesses, undefined);
  const q = await importHourlyProfileFile(textFile('p.csv', 'Site Code,Cell Name,Start Time,DL PRB Utilization (%),SgNB Users,RRC Users,Code Tree Usage %\nX1,A1,31/12/2026 05:00,12.5,3,7,40\n'), p);
  assert.deepEqual(q.profiles[0], { cellKey: a.cellKey, ts: '2026-12-31T05:00:00Z', prbDlPct: 12.5, rrcUsers: 7, sgnbUsers: 3, trafficMb: undefined, rtwpDbm: undefined, dlPowerPct: undefined, codeUtilPct: 40 });
  const al = await importAlarmFile(textFile('a.csv', 'Cell Name,Alarm Text,Severity,Start Time,Cleared Time,Maintenance\nA1,VSWR,Major,2026-12-30 01:00,2026-12-30 02:00,\nB1,Power,critical,2026-12-30 01:00,,yes\n'), p);
  assert.deepEqual(al.alarms.map((x) => [x.active, x.maintenanceFlag, x.severity]), [[false, false, 'major'], [true, true, 'critical']]);
  await assert.rejects(importNeighborHoFile(textFile('h.csv', 'src,tgt,attempts\nQ,R,5\n'), p), /None of the 1 rows/); await assert.rejects(importHourlyProfileFile(textFile('e.csv', ''), p), /empty/);
});

test('SON: GSM cells can be imported from a site database', async () => {
  const { project, mapping } = await csdb(emptyProject(), textFile('2g.csv', 'Site ID,Cell Name,CI,Latitude,Longitude,Azimuth,BCCH,BSIC,LAC,Technology\nA,A_G1,1,25.20,55.30,0,10,25,900,2G\nB,B_G1,2,25.201,55.30,0,10,3,900,2G\nC,C_G1,3,25.40,55.30,0,600,99,900,2G\n'));
  assert.equal(mapping.BCCH, 'earfcnDl'); assert.equal(mapping.BSIC, 'bsic');
  assert.deepEqual(project.cells.map((c) => [c.tech, c.band, c.gsm?.bcch, c.gsm?.bsicNcc, c.gsm?.bsicBcc, c.gsm?.lac]), [['2G', 'GSM900', 10, 2, 5, '900'], ['2G', 'GSM900', 10, 0, 3, '900'], ['2G', 'DCS1800', 600, null, null, '900']]);
  assert.equal(metric(runSonFunction(project, 'bcch_gfo', { allowedArfcn: '1-60' }), 'Co-Channel Clashes').before, 1);
});

// ---------------------------------------------------------------- size
test('SON: 60,000 cells', () => {
  const r = rnd(5), cells: Cell[] = [];
  for (let i = 0; i < 10000; i++) { const east = r() * 90000, north = r() * 90000; for (const e of [1300, 3000]) for (let k = 0; k < 3; k++) cells.push(lte({ site: `S${i}`, east, north, azimuthDeg: k * 120, band: e === 1300 ? 'B3' : 'B7' }, { pci: Math.floor(r() * 504), rsi: Math.floor(r() * 838), zczc: 8, earfcnDl: e })); }
  const p = net(cells, cells.slice(0, 50000).map((c, i) => rel(c, cells[i + 6])));
  for (const f of ['pci_reuse_lte', 'prach_opt_lte', 'anr', 'enb_auto_plan', 'anr_4g_cleanup'] as const) {
    const t = Date.now(), x = runSonFunction(p, f, { maxRetunes: 5000 });
    console.log(`# ${f}: ${((Date.now() - t) / 1000).toFixed(1)} s, ${x.changes.length} stored, ${x.metrics.map((m) => `${m.label} ${m.before} > ${m.after}`).join(', ')}`);
    assert.ok(x.changes.length <= MAX_STORED_CHANGES); assert.ok(Date.now() - t < 90000, f);
  }
});
