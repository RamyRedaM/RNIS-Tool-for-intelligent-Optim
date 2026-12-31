import test from 'node:test';
import assert from 'node:assert/strict';
import { checkpointRows, evaluateCheckpoints, isManual, statusLabel } from '../src/checkpoints/evaluate';
import type { Checkpoint } from '../src/config/checkpoints';
import { DEFAULT_CONFIG as C, mergeConfig, validateConfigSection, type RnisConfig } from '../src/config/defaults';
import { packProject, unpackProject } from '../src/core/project';
import { generateDemoProject } from '../src/demo/generator';
import type { ProjectState } from '../src/model/types';
import { RULE_CATALOG } from '../src/rules/engine';
import { SON_FUNCTIONS } from '../src/son/catalog';
import { analyse, csdb, emptyProject, kpi, textFile } from './helpers';

const faulty = generateDemoProject('faulty', 48), clean = generateDemoProject('clean', 48);
const get = (p: ProjectState, id: string, cfg: RnisConfig = C) => evaluateCheckpoints(p, cfg).find((r) => r.checkpoint.id === id)!;
const edit = (id: string, x: Partial<Checkpoint>): RnisConfig => ({ ...C, checkpoints: C.checkpoints.map((c) => (c.id === id ? { ...c, ...x } : c)) });
const limits = (id: string, x: object): RnisConfig => ({ ...C, kpiCatalog: C.kpiCatalog.map((k) => (k.id === id ? { ...k, ...x } : k)) });

test('Checkpoints: the default framework covers every technology and refers only to things that exist', () => {
  assert.deepEqual(['2G', '3G', '4G', '5G'].map((t) => ['bottleneck', 'kpi', 'lever'].map((g) => C.checkpoints.filter((c) => c.tech === t && c.group === g).length)), [[3, 8, 5], [3, 7, 4], [3, 10, 5], [4, 8, 4]]);
  const kpis = new Map(C.kpiCatalog.map((k) => [k.id, k])), rules = new Set(RULE_CATALOG.map((r) => r.id)), ids = new Set(C.checkpoints.map((c) => c.id)), son = new Set<string>(SON_FUNCTIONS.map((s) => s.id));
  for (const c of C.checkpoints) {
    for (const k of c.kpis) assert.equal(kpis.get(k)?.tech, c.tech, `${c.id} ${k}`);
    for (const r of c.rules) assert.ok(rules.has(r), r);
    for (const l of c.links) assert.ok(ids.has(l), l);
    for (const s of c.son) assert.ok(son.has(s), s);
    assert.ok(c.action, c.id);
  }
  assert.deepEqual(validateConfigSection('checkpoints', C.checkpoints), []); assert.deepEqual(validateConfigSection('kpiCatalog', C.kpiCatalog), []);
});

test('Checkpoints: no data is never shown as good', () => {
  const none = evaluateCheckpoints(emptyProject(), C);
  assert.ok(none.every((r) => r.status === 'NOT_EVALUATED' || r.status === 'MANUAL'));
  assert.equal(get(clean, '5G-B4').status, 'NOT_EVALUATED'); // no slice data in the demo
  const lteOnly = { ...clean, cells: clean.cells.filter((c) => c.tech === '4G') };
  assert.equal(get(lteOnly, '2G-K1').status, 'NOT_APPLICABLE');
});

test('Checkpoints: clean demo has no problem, faulty demo shows the injected ones', () => {
  assert.deepEqual(evaluateCheckpoints(clean, C).filter((r) => r.status === 'FAIL' || r.status === 'WARN').map((r) => r.checkpoint.id), []);
  for (const id of ['2G-B1', '2G-B2', '2G-K2', '2G-L1', '2G-L3', '3G-B2', '4G-B1', '4G-L1', '5G-B2']) assert.ok(['FAIL', 'WARN'].includes(get(faulty, id).status), `${id} ${get(faulty, id).status}`);
  const names = new Map(faulty.cells.map((c) => [c.cellKey, c.siteCode]));
  assert.deepEqual([...new Set(get(faulty, '2G-K2').evidence[0].cells.map((c) => names.get(c)))], ['DXB003']);
  assert.equal(get(faulty, '2G-K3').status, 'PASS');
});

test('Checkpoints: network value and cell share equal a direct calculation from the raw counters', () => {
  for (const c of C.checkpoints.filter((x) => x.kpis.length)) for (const e of get(faulty, c.id).evidence.filter((x) => x.kind === 'kpi' && x.status !== 'NOT_EVALUATED')) {
    const k = C.kpiCatalog.find((x) => x.id === e.id)!, pts = faulty.kpiRawPoints.filter((p) => p.kpiId === k.id);
    const by = new Map<string, typeof pts>(); for (const p of pts) by.set(p.cellKey, [...(by.get(p.cellKey) ?? []), p]);
    const calc = (l: typeof pts) => (k.numerator ? (100 * l.reduce((a, p) => a + p.num!, 0)) / l.reduce((a, p) => a + p.den!, 0) : l.reduce((a, p) => a + p.value!, 0) / l.length);
    const cells = [...by.values()].map(calc);
    assert.equal(e.evaluated, cells.length, k.id); assert.equal(e.affected, cells.filter((v) => (k.direction === 'higher_better' ? v < k.bad : v > k.bad)).length, k.id);
    assert.ok(Math.abs(e.value! - calc(pts)) < 0.01, `${k.id} ${e.value} ${calc(pts)}`);
  }
});

test('Checkpoints: every threshold changes the status at once, without a new analysis', () => {
  for (const k of new Set(C.checkpoints.flatMap((c) => c.kpis))) {
    if (k === 'NR_SLICE_SLA') continue;
    const d = C.kpiCatalog.find((x) => x.id === k)!, c = C.checkpoints.find((x) => x.kpis.includes(k) && x.group === 'kpi') ?? C.checkpoints.find((x) => x.kpis.includes(k))!;
    const ev = (cfg: RnisConfig) => get(clean, c.id, cfg).evidence.find((e) => e.id === k)!;
    const up = d.direction === 'higher_better', far = up ? 1e6 : -1e6;
    assert.equal(ev(C).status, 'PASS', k);
    assert.equal(ev(limits(k, { good: far, bad: far })).status, 'FAIL', `${k} bad`);
    assert.equal(ev(limits(k, { good: far })).status, 'WARN', `${k} good`);
  }
  const s = get(faulty, '2G-K2').evidence[0], share = (100 * s.affected) / s.evaluated; // 3 of 36 cells
  assert.equal(get(faulty, '2G-K2').status, 'FAIL');
  assert.equal(get(faulty, '2G-K2', edit('2G-K2', { failPct: share + 1 })).status, 'WARN'); assert.equal(get(faulty, '2G-K2', edit('2G-K2', { warnPct: share + 1, failPct: share + 1 })).status, 'PASS');
  assert.equal(get(faulty, '4G-B1', edit('4G-B1', { failPct: 0 })).status, 'FAIL');
});

test('Checkpoints: levers follow their checkpoints, also when a user links them in a circle', () => {
  assert.equal(statusLabel(get(faulty, '2G-L3')), 'Use now'); assert.equal(statusLabel(get(clean, '2G-L3')), 'Not needed');
  assert.equal(get(faulty, '2G-L3', edit('2G-B2', { enabled: false })).status, 'NOT_EVALUATED');
  const loop = { ...C, checkpoints: C.checkpoints.map((c) => (c.id === '2G-L2' ? { ...c, links: ['2G-L3'] } : c.id === '2G-L3' ? { ...c, links: ['2G-L2', '2G-B2'] } : c)) };
  assert.equal(get(faulty, '2G-L3', loop).status, 'FAIL'); assert.equal(get(faulty, '2G-L2', loop).status, 'FAIL');
  assert.equal(get(faulty, '2G-L2', edit('2G-L2', { links: ['nope'] })).evidence[0].status, 'NOT_EVALUATED');
});

test('Checkpoints: reviews, switched-off rules and accepted findings count', () => {
  const id = C.checkpoints.find((c) => c.tech === '5G' && isManual(c))!.id;
  const rev = (state: 'open' | 'done' | 'na') => ({ ...clean, checkpointReviews: { [id]: { state, note: 'n', updated: '2026-12-31' } } });
  assert.deepEqual([get(clean, id), get(rev('open'), id), get(rev('done'), id), get(rev('na'), id)].map(statusLabel), ['Manual check', 'Manual check', 'Done', 'Not applicable']);
  const accepted = { ...faulty, violations: faulty.violations.map((v) => ({ ...v, excepted: true })) };
  assert.equal(get(accepted, '4G-B1').status, 'PASS');
  assert.equal(get({ ...faulty, ruleSummaries: faulty.ruleSummaries.map((r) => ({ ...r, evaluatedCount: 0, status: 'NOT_EVALUATED' as const })) }, '4G-B1').status, 'NOT_EVALUATED');
});

test('Checkpoints: invalid edits are refused', () => {
  const bad = (x: object) => validateConfigSection('checkpoints', [{ ...C.checkpoints[0], ...x }]).length;
  for (const x of [{ warnPct: NaN }, { warnPct: 9, failPct: 5 }, { failPct: 101 }, { name: '' }, { tech: '6G' }, { group: 'x' }, { kpis: 'GSM_CSSR' }]) assert.ok(bad(x), JSON.stringify(x));
  assert.ok(validateConfigSection('checkpoints', [C.checkpoints[0], C.checkpoints[0]]).length);
});

test('Checkpoints: settings and reviews are saved, and older projects get the defaults', async () => {
  const cfg = { ...edit('4G-K4', { failPct: 33 }), kpiCatalog: C.kpiCatalog.filter((k) => k.id !== 'GSM_HOSR') };
  const p = { ...clean, checkpointReviews: { '2G-B3': { state: 'done' as const, note: 'agreed', updated: '2026-12-31' } } };
  const back = await unpackProject(await packProject(p, cfg));
  assert.equal(back.config!.checkpoints.find((c) => c.id === '4G-K4')!.failPct, 33); assert.equal(back.state.checkpointReviews!['2G-B3'].note, 'agreed');
  assert.ok(!back.config!.kpiCatalog.some((k) => k.id === 'GSM_HOSR'), 'a KPI the user deleted stays deleted'); assert.match(get(clean, '2G-K8', cfg).evidence[0].text, /not in the KPI catalog/);
  const old = mergeConfig({ kpiCatalog: C.kpiCatalog.filter((k) => k.id === 'LTE_RRC_SR').map((k) => ({ ...k, bad: 90 })) });
  assert.equal(old.checkpoints.length, C.checkpoints.length); assert.equal(old.kpiCatalog.length, C.kpiCatalog.length); assert.equal(old.kpiCatalog.find((k) => k.id === 'LTE_RRC_SR')!.bad, 90);
});

test('Checkpoints: new KPIs can be imported by name or by counters, also for 2G', async () => {
  const inv = (await csdb(emptyProject(), textFile('2g.csv', 'Site ID,Cell Name,CI,Latitude,Longitude,Azimuth,BCCH,BSIC,LAC,Technology\nA,A_G1,1,25.20,55.30,0,10,25,900,2G\nB,B_G1,2,25.30,55.30,0,20,31,900,2G\n'))).project;
  const res = await kpi(inv, textFile('k.csv', 'Date,Cell Name,GSM Call Setup SR,GSM RxLev DL,GSM.SdcchBlocked,GSM.SdcchAtt\n2026-12-30,A_G1,90,-100,50,1000\n2026-12-30,B_G1,99.5,-80,0,1000\n'));
  const p = await analyse(res.project);
  assert.equal(get(p, '2G-K1').status, 'FAIL'); assert.equal(get(p, '2G-K1').evidence[0].affected, 1);
  assert.equal(get(p, '2G-K2').evidence[0].value, 2.5); assert.equal(get(p, '2G-K6').evidence[0].value, -90);
});

test('Checkpoints: the added KPIs do not change the 3G, 4G and 5G worst cell score', () => {
  const added = new Set(['GSM_CSSR', ...C.kpiCatalog.filter((k) => k.weight === 0).map((k) => k.id)]);
  assert.ok(added.size > 25);
  for (const w of faulty.worstCells) assert.ok(w.tech === '2G' || !w.contributions.some((c) => added.has(c.kpiId)));
});

test('Checkpoints: export has one row per checkpoint', () => {
  const rows = checkpointRows(evaluateCheckpoints(faulty, C), C); assert.equal(rows.length, C.checkpoints.length); assert.ok(rows.every((r) => r.length === 12 && r.every((v) => v !== undefined)));
});
