/** Dump storage and dump reading. Every value in this file is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PackedObject, paramValue, reviveObjects } from '../src/dump/moStore';
import { buildParamResolver, convertRaw, extractDumpEntities, loadRamlObjects, runRamlCensus } from '../src/dump/nokiaRaml';
import { importDump, recorrelate, runAnalysis } from '../src/core/pipeline';
import { packProject, unpackProject } from '../src/core/project';
import { DEFAULT_CONFIG, mergeConfig } from '../src/config/defaults';
import { DumpIndex } from '../src/son/context';
import type { ProjectState } from '../src/model/types';
import { emptyProject } from './helpers';

const p = (o: Record<string, string | number>) => Object.entries(o).map(([k, v]) => `<p name="${k}">${v}</p>`).join('');
const mo = (cls: string, dn: string, body: string) => `<managedObject class="${cls}" version="TEST1" distName="PLMN-PLMN/${dn}" id="1">${body}</managedObject>`;
const raml = (...m: string[]) => `<?xml version="1.0"?><raml version="2.0"><cmData type="actual"><header><log dateTime="2020-01-01T00:00:00"/></header>${m.join('\n')}</cmData></raml>`;
const load = (...m: string[]) => loadRamlObjects(raml(...m), 'd1').mos;
const cells = (...m: string[]) => extractDumpEntities(load(...m));
const project = (...m: string[]): ProjectState => {
  const xml = raml(...m), meta = runRamlCensus(xml, 'test.xml', xml.length);
  return importDump(emptyProject(), loadRamlObjects(xml, meta.dumpId).mos, [meta], DEFAULT_CONFIG);
};
const nr = (id: number, over: Record<string, string | number> = {}, extra = '') => mo('NRCELL', `MRBTS-1/NRBTS-1/NRCELL-${id}`, p({ cellName: `T${id}`, lcrId: id, physCellId: id, administrativeState: 2, operationalState: 1, nrarfcn: 636000, chBw: 100, ssbScs: 30, ...over }) + extra);
const wcel = (rnc: number, adm: number, lac = 10) => mo('WCEL', `RNC-${rnc}/WBTS-5/WCEL-1`, p({ name: 'TEST51', CId: 51, PriScrCode: 7, UARFCN: 10700, LAC: lac, AdminCellState: adm }));

test('Packed objects read exactly like plain ones, whatever the chunk size', () => {
  const xml = raml(
    mo('A:LNCEL', 'MRBTS-1/LNBTS-1/LNCEL-1', `${p({ phyCellId: 12, longName: 'x &amp; y, more than thirteen characters' })}<list name="l1"><item>${p({ a: 1, b: 2 })}</item><item>${p({ a: 3 })}</item></list><list name="l2"><p>v1</p><p>v2</p></list><list name="none"/>${p({ tac: 9, __proto__: 1 })}<p name="empty"/><p name="tac">10</p>`),
    '<managedObject class="MRBTS" version="V" distName="PLMN-PLMN/MRBTS-2"/>');
  for (const size of [7, 64, 1 << 20]) {
    const { mos } = loadRamlObjects(xml, 'd1', undefined, size);
    const [a, b] = mos;
    assert.ok(a instanceof PackedObject);
    assert.deepEqual([a.class, a.fullClass, a.version, a.dn, a.parentDn, a.dumpId], ['LNCEL', 'A:LNCEL', 'TEST1', 'PLMN-PLMN/MRBTS-1/LNBTS-1/LNCEL-1', 'PLMN-PLMN/MRBTS-1/LNBTS-1', 'd1']);
    assert.deepEqual({ ...a.params }, { phyCellId: '12', longName: 'x & y, more than thirteen characters', tac: '10', empty: '' });
    assert.deepEqual(JSON.parse(JSON.stringify(a.lists)), { l1: [{ a: '1', b: '2' }, { a: '3' }], l2: [{ _val: 'v1' }, { _val: 'v2' }], none: [] });
    assert.equal(a.params.missing, undefined); assert.equal('tac' in a.params, true); assert.equal('x' in a.params, false);
    assert.equal(paramValue(a, 'PHYCELLID'), '12');
    const memo = new Map();
    assert.equal(a.matches('phycellid=12', memo), true); assert.equal(a.matches('phycellid=13', new Map()), false);
    assert.deepEqual([b.class, Object.keys(b.params), b.lists], ['MRBTS', [], Object.assign(Object.create(null), {})]);
    assert.equal(JSON.parse(JSON.stringify(a)).params.tac, '10');
  }
});

test('Equal texts are stored once, and copies to the worker keep the data', () => {
  const mos = load(...Array.from({ length: 500 }, (_, i) => nr(i + 1)));
  const st = (mos[0] as PackedObject).st;
  assert.equal(st.shapes.length, 1);
  assert.equal(new Set(st.pool).size, st.pool.length);
  const copy = reviveObjects(structuredClone(mos));
  assert.ok(copy[0] instanceof PackedObject && copy.every(m => (m as PackedObject).st === (copy[0] as PackedObject).st));
  assert.deepEqual({ ...copy[499].params }, { ...mos[499].params });
});

test('A project with packed objects is saved and opened without loss', async () => {
  const a = project(nr(1, {}, '<list name="tddFrameStructure"><item><p name="frameStructureType">1</p></item></list>'), wcel(1, 1));
  const { state, integrityOk, warnings } = await unpackProject(await packProject(a, DEFAULT_CONFIG));
  assert.equal(integrityOk, true); assert.deepEqual(warnings, []);
  assert.equal(JSON.stringify(state.mos), JSON.stringify(a.mos));
  assert.deepEqual(recorrelate(state, DEFAULT_CONFIG).cells.map(c => c.cellKey), a.cells.map(c => c.cellKey));
  assert.equal((await unpackProject(await packProject(a, DEFAULT_CONFIG, { mode: 'lite' }))).state.mos.length, 0);
});

test('5G state codes: 0 locked, 1 shutting down, 2 unlocked. 4G keeps its own order', () => {
  const { dumpCells } = cells(nr(1, { administrativeState: 0 }), nr(2, { administrativeState: 1 }), nr(3), nr(4, { administrativeState: 'unlocked' }),
    ...[1, 2, 3].map(s => mo('LNCEL', `MRBTS-1/LNBTS-1/LNCEL-${s}`, p({ lcrId: s, administrativeState: s }))));
  assert.deepEqual(dumpCells.map(c => c.adminState), ['Locked', 'ShuttingDown', 'Unlocked', 'Unlocked', 'Unlocked', 'ShuttingDown', 'Locked']);
});

test('A cell under two controllers stays visible twice, and the copy in service is used', () => {
  for (const order of [[wcel(1, 0, 10), wcel(2, 1, 20)], [wcel(2, 1, 20), wcel(1, 0, 10)]]) {
    const a = project(...order);
    assert.equal(a.cells.length, 2);
    const main = a.cells.find(c => !c.duplicateOf)!, copy = a.cells.find(c => c.duplicateOf)!;
    assert.deepEqual([main.cellKey, main.umts!.rncId, copy.cellKey, copy.duplicateOf], ['3G:5:51', '2', '3G:5:51@RNC-1', '3G:5:51']);
    assert.match(a.dumpNotes!.join(), /1 cell\(s\) exist twice/);
    const r = runAnalysis(a, DEFAULT_CONFIG);
    assert.equal(r.violations.filter(v => v.ruleId === 'UMTS-LAC-001').length, 1);
    // With coordinates, the two copies must not be reported as a code collision with each other
    const site = { ...a, sites: a.sites.map(s => ({ ...s, lat: 25, lon: 55, coordIssue: undefined })) };
    assert.equal(runAnalysis(site, DEFAULT_CONFIG).violations.filter(v => v.ruleId === 'UMTS-PSC-002').length, 0);
  }
  const csdb = { ...project(wcel(1, 0), wcel(2, 1)) };
  const cell = { ...csdb.cells[0], source: 'csdb' as const, duplicateOf: undefined, cellKey: 'X', umts: { cid: '51', psc: 7 } };
  const m = recorrelate({ ...csdb, cells: [cell] }, DEFAULT_CONFIG).correlations;
  assert.equal(m.find(x => x.cellKey === 'X')!.dumpCellKey, '3G:5:51');
});

test('5G band, SSB channel, TDD frame and TAC are read from the dump', () => {
  const tdd = `<list name="tddFrameStructure"><item>${p({ frameStructureType: 1, ulDlDataSlotRatio: 4, guardPeriodLength: 6, lteToNrFrameShift: 2 })}</item></list>`;
  const { dumpCells } = cells(
    nr(1, { freqBandIndicatorNR: 78, gscnOrSsPbchArfcn: 7880, trackingAreaDN: 'MRBTS-1/NRBTS-1/TRACKINGAREA-1' }, tdd), nr(2, { gscnOrSsPbchArfcn: 1 }), nr(3, { gscnOrSsPbchArfcn: 1, arfcnSsbPbch: 636576 }),
    nr(4, { gscnOrSsPbchArfcn: 636576 }), nr(5), mo('TRACKINGAREA', 'MRBTS-1/NRBTS-1/TRACKINGAREA-1', p({ fiveGsTac: 77 })));
  const [a, b, c, d, e] = dumpCells;
  assert.deepEqual([a.band, a.nr!.gscn, a.nr!.ssbArfcn, a.nr!.gscnAuto, a.nr!.tac, a.nr!.duplex], ['n78', 7880, 636576, false, '77', 'TDD']);
  assert.deepEqual([a.nr!.tddPattern, a.nr!.frameOffset], ['frame type 1, DL/UL ratio 4, guard 6', 2]);
  assert.deepEqual([b.nr!.gscn, b.nr!.ssbArfcn, b.nr!.gscnAuto], [null, null, true]);
  assert.deepEqual([c.nr!.ssbArfcn, c.nr!.gscnAuto], [636576, true]);
  assert.deepEqual([d.nr!.gscn, d.nr!.ssbArfcn, d.nr!.gscnAuto], [null, 636576, false]);
  assert.deepEqual([e.nr!.gscn, e.nr!.gscnAuto, e.nr!.tddPattern, e.band], [null, false, null, 'n77/n78']);
});

test('A 4G cell without its carrier object has no invented duplex mode', () => {
  const L = (i: number) => mo('LNCEL', `MRBTS-1/LNBTS-1/LNCEL-${i}`, p({ lcrId: i }));
  const { dumpCells, notes } = cells(L(1), L(2), L(3), mo('LNCEL_FDD', 'MRBTS-1/LNBTS-1/LNCEL-2/LNCEL_FDD-0', p({ earfcnDL: 1300 })), mo('LNCEL_TDD', 'MRBTS-1/LNBTS-1/LNCEL-3/LNCEL_TDD-0', p({ earfcn: 38000 })));
  assert.deepEqual(dumpCells.map(c => c.lte!.duplex), [undefined, 'FDD', 'TDD']);
  assert.match(notes.join(), /^1 4G cell/);
});

test('Time to trigger codes become milliseconds, and are written back as codes', () => {
  const entry = DEFAULT_CONFIG.paramDictionaryNokia.find(e => e.field === 'lte.a3TttMs')!;
  assert.deepEqual(['0', '8', '11', '15', '320'].map(v => convertRaw(v, entry.candidates[0])), [0, 320, 640, 5120, 320]);
  const a = project(mo('LNCEL', 'MRBTS-1/LNBTS-1/LNCEL-1', p({ lcrId: 1, a3TimeToTrigger: 8 })));
  assert.equal(a.cells[0].lte!.a3TttMs, 320);
  assert.equal(buildParamResolver(a.mos).find(e => e.field === 'lte.a3TttMs')!.sampleConverted[0], '320');
  const ix = new DumpIndex(a.mos, DEFAULT_CONFIG);
  assert.deepEqual(ix.field(a.cells[0], 'lte.a3TttMs', 320, 640).plan!.param, { name: 'a3TimeToTrigger', raw: '11', rollbackRaw: '8' });
  assert.equal(ix.field(a.cells[0], 'lte.a3TttMs', 320, 333).plan, undefined);
});

test('Saved projects get the corrected dictionary entries, but keep entries the user edited', () => {
  const old = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as typeof DEFAULT_CONFIG;
  const at = (c: typeof DEFAULT_CONFIG, f: string) => c.paramDictionaryNokia.find(e => e.field === f)!;
  at(old, 'nr.gscn').candidates = [{ class: 'NRCELL', param: 'gscn', scale: 1, offset: 0, confidence: 'C', note: '' }];
  at(old, 'lte.a3TttMs').candidates = [{ class: 'LNCEL', param: 'a3TimeToTrigger', scale: 2, offset: 0, confidence: 'C', note: '' }];
  const c = mergeConfig(old);
  assert.equal(at(c, 'nr.gscn').candidates[0].param, 'gscnOrSsPbchArfcn');
  assert.equal(at(c, 'lte.a3TttMs').candidates[0].scale, 2);
});
