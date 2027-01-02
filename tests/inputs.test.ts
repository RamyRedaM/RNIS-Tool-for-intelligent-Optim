/** Every editable input must change a result. All data in this file is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG as C, mergeConfig, validateConfigSection, type KpiCatalogEntry, type RnisConfig } from '../src/config/defaults';
import { analyzeKpis } from '../src/kpi/kpiEngine';
import { importKpi, resolveDiff, suggestKpiRoles } from '../src/core/pipeline';
import { generateDemoProject } from '../src/demo/generator';
import { checkpointRows, evaluateCheckpoints } from '../src/checkpoints/evaluate';
import { evaluateRules } from '../src/rules/engine';
import { recogniseSheet } from '../src/learn/recognise';
import type { ParsedTable } from '../src/ingest/csv';
import type { Cell, KpiSeriesPoint } from '../src/model/types';
import { packProject, unpackProject } from '../src/core/project';
import { analyse, csdb, dump, emptyProject, file, textFile } from './helpers';

const J = JSON.stringify;
const faulty = generateDemoProject('faulty', 48);
const fails = (bad: string[]) => assert.deepEqual(bad, [], `${bad.length} inputs without effect`);

test('KPI catalogue: every editable field of every KPI changes the KPI result', () => {
  const bad: string[] = [];
  for (const k of C.kpiCatalog) {
    const cells = Array.from({ length: 7 }, (_, i) => ({ ...faulty.cells.find(c => c.tech === k.tech)!, cellKey: `X${i}` })) as Cell[];
    const mid = (a: number, b: number) => (a + b) / 2, up = k.direction === 'higher_better' ? 1 : -1;
    const levels = [k.good + up * 0.05, mid(k.good, k.bad), mid(k.bad, k.critical), k.critical - up * 0.5, k.good, k.bad, k.critical];
    const ratio = k.aggregation === 'ratio_from_counters';
    const pts: KpiSeriesPoint[] = cells.flatMap((c, i) => [0, 1, 2, 3, 4].map(d => { const v = levels[i] * (1 + (d - 2) * 0.01), den = 40 * (i + 1) * (d + 1);
      return { cellKey: c.cellKey, kpiId: k.id, ts: `2026-12-2${d}T10:00:00Z`, value: v, samples: ratio ? den : undefined, num: ratio ? (v / 100) * den : undefined, den: ratio ? den : undefined } as KpiSeriesPoint; }));
    // A second KPI of the same technology, so that the weight matters
    const other: KpiCatalogEntry = { ...k, id: 'OTHER', weight: 1, minSamples: 0 };
    const all = [...pts, ...pts.map(p => ({ ...p, kpiId: 'OTHER', value: k.critical, num: undefined, den: undefined }))];
    const run = (x: KpiCatalogEntry) => J(analyzeKpis(cells, all, [x, other]));
    const base = run(k);
    const tries: [string, Partial<KpiCatalogEntry>[]][] = [['good', [{ good: k.good + up * 1 }]], ['bad', [{ bad: mid(k.bad, k.good) }, { bad: mid(k.bad, k.critical) }]], ['critical', [{ critical: mid(k.bad, k.critical) }]], ['weight', [{ weight: k.weight + 3 }]], ['direction', [{ direction: k.direction === 'higher_better' ? 'lower_better' : 'higher_better' }]],
      ['aggregation', [{ aggregation: ratio ? 'p95' : 'ratio_from_counters' }, { aggregation: 'p95' }]]];
    if (ratio) tries.push(['minSamples', [{ minSamples: 700 }]], ['formula', [{ formula: `50 * DIV(${k.numerator}, ${k.denominator})` }]]);
    for (const [f, alts] of tries) if (!alts.some(a => run({ ...k, ...a }) !== base)) bad.push(`${k.id}.${f}`);
  }
  fails(bad);
});

test('KPI catalogue: names, counters and vendor bindings decide which file columns are used', () => {
  const bad: string[] = [];
  const p = { ...emptyProject(), cells: faulty.cells, sites: faulty.sites };
  for (const k of C.kpiCatalog) {
    const cell = faulty.cells.find(c => c.tech === k.tech)!;
    const go = (head: string[], row: string[], x: KpiCatalogEntry) => { const cat = [x]; try { return importKpi(p, { fileName: 'k.csv', headers: head, dataRows: [row], firstDataRow: 2, roles: suggestKpiRoles(head, [row], cat), percentScale: '0-100', timeZone: 'UTC', dateOrder: 'auto', tech: 'Mixed' } as never, { ...C, kpiCatalog: cat }).project.kpiRawPoints.length; } catch { return 0; } };
    const counters = k.numerator && k.denominator ? ['Cell Name', 'Time', k.numerator, k.denominator] : null;
    const row = [cell.cellName, '2026-12-20 10:00', '90', '100'];
    if (counters) { if (!go(counters, row, k)) bad.push(`${k.id} by counters`); if (go(counters, row, { ...k, numerator: 'ZZ.Other' }) && !/drop$/i.test(k.numerator)) bad.push(`${k.id}.numerator`); if (!go(['Cell Name', 'Time', 'V_A', 'V_B'], row, { ...k, vendorBinding: 'num=V_A; den=V_B' })) bad.push(`${k.id}.vendorBinding`); }
    else if (!go(['Cell Name', 'Time', 'V_A'], row.slice(0, 3), { ...k, vendorBinding: 'value=V_A' })) bad.push(`${k.id}.vendorBinding value`);
    if (!go(['Cell Name', 'Time', k.name], row.slice(0, 3), k)) bad.push(`${k.id} by name`);
  }
  fails(bad);
});

test('Nokia dictionary: every class, parameter, scale and offset reaches the cell', async () => {
  const CHILD: Record<string, string> = { LNCEL: '', LNCEL_FDD: 'LNCEL_FDD-0', LNCEL_TDD: 'LNCEL_TDD-0', SIB: 'SIB-0' };
  const bad: string[] = [];
  for (const e of C.paramDictionaryNokia) for (const c of e.candidates) {
    if (e.field === 'common.retTilt') continue; // shown in Dump Explorer only
    const nr = e.tech === '5G', g3 = e.tech === '3G';
    const dn = g3 ? 'PLMN-PLMN/RNC-1/WBTS-10/WCEL-1' : nr ? 'PLMN-PLMN/MRBTS-1/NRBTS-1/NRCELL-1' : 'PLMN-PLMN/MRBTS-1/LNBTS-1/LNCEL-1';
    const own = g3 ? 'WCEL' : nr ? 'NRCELL' : 'LNCEL', ref = /DN$/.test(c.param);
    const val = ref ? 'PLMN-PLMN/MRBTS-1/NRBTS-1/TRACKINGAREA-1' : c.enumMap ? Object.keys(c.enumMap).at(-1)! : '30';
    const p = `<p name="${c.param}">${val}</p>`;
    const mo = (cls: string, d: string, body: string) => `<managedObject class="X:${cls}" version="V1" distName="${d}">${body}</managedObject>`;
    const child = c.class === own ? '' : c.class === 'NRCELLGRP' ? mo('NRCELLGRP', 'PLMN-PLMN/MRBTS-1/NRBTS-1/NRCELLGRP-1', p) : mo(c.class, `${dn}/${CHILD[c.class] ?? c.class + '-1'}`, p);
    const xml = `<?xml version="1.0"?><raml version="2.0"><cmData type="actual">${ref ? mo('TRACKINGAREA', val, '<p name="fiveGsTac">77</p>') : ''}${mo(own, dn, (c.class === own ? p : '') + (c.class === 'NRCELLGRP' ? '<p name="nrCellGrpDN">PLMN-PLMN/MRBTS-1/NRBTS-1/NRCELLGRP-1</p>' : ''))}${child}</cmData></raml>`;
    const run = async (x: Partial<typeof c>) => { const cfg: RnisConfig = { ...C, paramDictionaryNokia: C.paramDictionaryNokia.map(d => (d === e ? { ...d, candidates: [{ ...c, ...x }] } : d)) }; const r = await dump(emptyProject(), [textFile('d.xml', xml)], cfg); return J(r.cells.map(q => [q.cellKey, q.lte, q.nr, q.umts, q.localCellId])); };
    const base = await run({});
    if (await run({ param: 'somethingElse' }) === base) bad.push(`${e.field}: ${c.class}.${c.param}`);
    if (await run({ class: 'NOCLASS' }) === base) bad.push(`${e.field}: class ${c.class}`);
    if (!ref && !c.enumMap && c.engineeringUpTo === undefined) { if (await run({ scale: 7 }) === base) bad.push(`${e.field}: scale of ${c.param}`); if (await run({ offset: 3 }) === base) bad.push(`${e.field}: offset of ${c.param}`); }
    if (c.enumMap && await run({ enumMap: { [val]: '7' } }) === base) bad.push(`${e.field}: enumMap of ${c.param}`);
    if (c.engineeringUpTo !== undefined && await run({ engineeringUpTo: c.engineeringUpTo > 30 ? 1 : 100 }) === base && c.scale !== 1) bad.push(`${e.field}: engineeringUpTo of ${c.param}`);
  }
  fails(bad);
});

test('Checkpoints: every field of every checkpoint changes its row', () => {
  const p = faulty, row = (cfg: RnisConfig, id: string) => J(checkpointRows(evaluateCheckpoints(p, cfg), cfg).find(r => r[0] === id)), bad: string[] = [];
  for (const c of C.checkpoints) {
    const base = row(C, c.id);
    const tries: Record<string, object> = { enabled: { enabled: false }, name: { name: 'Other' }, action: { action: 'Other step' }, warnPct: { warnPct: 0.123 }, failPct: { failPct: 99.9, warnPct: c.warnPct } };
    if (c.kpis.length) tries.kpis = { kpis: [] }; if (c.rules.length) tries.rules = { rules: [] }; if (c.links.length) tries.links = { links: [] };
    for (const [f, x] of Object.entries(tries)) if (row({ ...C, checkpoints: C.checkpoints.map(y => (y === c ? { ...y, ...x } : y)) }, c.id) === base) bad.push(`${c.id}.${f}`);
  }
  fails(bad);
});

test('Band tables: every number of every band changes the frequency rules', () => {
  const bad: string[] = [];
  const lte = faulty.cells.find(c => c.lte && c.lat)!, nr = faulty.cells.find(c => c.nr && c.lat)!;
  const brief = (cells: Cell[], cfg: RnisConfig) => { const r = evaluateRules(faulty.sites, cells, [], cfg, []); return J([r.violations.map(v => [v.ruleId, v.cells, v.evidence]), r.summaries.map(s => [s.ruleId, s.evaluatedCount])]); };
  C.bands.lte.forEach((b, i) => {
    const cells = [b.nDlMin, b.nDlMin + 49, b.nDlMin + 51, b.nDlMax - 50, b.nDlMax].flatMap((n, j) => b.allowedBwMHz.map((bw, q) => ({ ...lte, cellKey: `L${j}_${q}`, localCellId: `${j}${q}`, band: b.band, lte: { ...lte.lte!, earfcnDl: n, dlBwMHz: bw } }) as Cell));
    const base = brief(cells, C);
    for (const [f, v] of Object.entries({ nDlMin: b.nDlMin + 20, nDlMax: b.nDlMax - 20, fDlLow: b.fDlLow + 30, nOffsDl: b.nOffsDl + 30, allowedBwMHz: [b.allowedBwMHz[0]] })) if (brief(cells, { ...C, bands: { ...C.bands, lte: C.bands.lte.map((x, k) => (k === i ? { ...x, [f]: v } : x)) } }) === base) bad.push(`${b.band}.${f}`);
  });
  C.bands.nr.forEach((b, i) => {
    const only = { ...C, bands: { ...C.bands, nr: [{ ...b, verified: true }] } }, kHz = b.fDlLow >= 3000 ? 15 : 5; // width of one channel number
    const st = b.dlSteps.at(-1)!, last = b.dlArfcnMin + Math.floor((b.dlArfcnMax - b.dlArfcnMin) / st) * st;
    const top = last - st * Math.ceil(((b.allowedBwMHz[0] / 2 + 2) * 1000) / kHz / st);
    const cells = [b.dlArfcnMin, b.dlArfcnMin + b.dlSteps[0], b.dlArfcnMin + 2000 * 5 / 5 - ((2000) % st), top, last - st, last].flatMap((n, j) => [b.allowedBwMHz[0], b.allowedBwMHz[1]].map((bw, q) => ({ ...nr, cellKey: `N${j}_${q}`, localCellId: `${j}${q}`, band: b.band, nr: { ...nr.nr!, arfcnDl: n, bwMHz: bw, deployment: 'SA', gscn: j % 2 ? b.gscnMax - (b.gscnMax - b.gscnMin) % b.gscnSteps[0] : b.gscnMin + b.gscnSteps[0] } }) as Cell));
    const base = brief(cells, only);
    for (const [f, v] of Object.entries({ dlArfcnMin: b.dlArfcnMin + st * 2 + 1, dlArfcnMax: last - 5 * st, dlSteps: [b.dlSteps[0] * 7 + 1], gscnMin: b.gscnMin + 2 * b.gscnSteps[0], gscnMax: b.gscnMax - 2 * b.gscnSteps[0] - 1, gscnSteps: [b.gscnSteps[0] * 7 + 3], fDlLow: b.fDlLow + 30, fDlHigh: b.fDlHigh - 30, allowedBwMHz: [999] })) if (brief(cells, { ...only, bands: { ...only.bands, nr: only.bands.nr.map(x => ({ ...x, [f]: v })) } }) === base) bad.push(`${b.band}.${f} ${i}`);
  });
  fails(bad);
});

test('Column synonyms: an own name is recognised for every field', () => {
  const bad: string[] = [];
  for (const f of Object.keys(C.synonyms)) {
    if (f === 'time') continue;
    const cfg = { ...C, synonyms: { ...C.synonyms, [f]: [...C.synonyms[f], 'qqzz_wert'] } };
    const src = faulty.cells.filter(c => c.tech === (['bsic'].includes(f) ? '2G' : ['cpichDbm', 'rncId', 'wbtsId'].includes(f) ? '3G' : ['gnbId', 'ssbArfcn'].includes(f) ? '5G' : '4G')).slice(0, 60);
    const v: Record<string, (c: Cell, i: number) => unknown> = { siteCode: c => c.siteCode, siteName: c => `Tower ${c.siteCode}`, mrbtsId: c => c.mrbtsId, wbtsId: c => c.wbtsId ?? 100 + Number(c.siteCode.slice(3)), cellName: c => c.cellName, localCellId: c => c.localCellId, lat: c => c.lat, lon: c => c.lon, azimuthDeg: c => c.azimuthDeg, mechTiltDeg: (_, i) => i % 5, elecTiltDeg: (_, i) => i % 7, totalTiltDeg: (_, i) => i % 9, heightAglM: (_, i) => 20 + i % 12, antennaModel: (_, i) => `ANT-${i % 4}-V1`, beamwidthDeg: (_, i) => [65, 90, 33][i % 3], band: c => c.band, carrierLabel: (_, i) => `F${i % 3}`, pci: c => c.lte?.pci, earfcnDl: c => c.lte?.earfcnDl ?? c.umts?.uarfcnDl ?? c.gsm?.bcch, bsic: (_, i) => `${i % 8}${i % 7}`, tac: c => c.lte?.tac, rsi: (_, i) => i * 10 % 838, zczc: (_, i) => i % 15, region: c => ['North', 'South'][Number(c.siteCode.slice(3)) % 2], cluster: c => `CL${Number(c.siteCode.slice(3)) % 5}`, city: c => ['Aville', 'Btown'][Number(c.siteCode.slice(3)) % 2], siteType: c => ['Macro', 'Indoor'][Number(c.siteCode.slice(3)) % 2], sectorId: (_, i) => i % 3 + 1, dlBwMHz: (_, i) => [10, 20][i % 2], adminState: (_, i) => ['Unlocked', 'Locked'][i % 2], tech: c => c.tech, enbId: c => c.mrbtsId, eci: c => Number(c.mrbtsId) * 256 + Number(c.localCellId), ssbArfcn: c => c.nr?.ssbArfcn ?? 636000, cpichDbm: (_, i) => 33 + i % 3, gnbId: c => c.mrbtsId, rncId: (_, i) => 1 + i % 2, pMaxDbm: () => 43, plannedRadiusKm: (_, i) => 1 + i % 4, taP95Km: (_, i) => 0.5 + i % 4 };
    const base = ['siteCode', 'cellName', 'lat', 'lon'].filter(x => x !== f);
    const names: Record<string, string> = { siteCode: 'Site ID', cellName: 'Cell Name', lat: 'Latitude', lon: 'Longitude' };
    const t = { sheetName: 'S', rows: [[...base.map(x => names[x]), 'qqzz_wert'], ...src.map((c, i) => [...base, f].map(x => String(v[x](c, i) ?? '')))] } as unknown as ParsedTable;
    const got = recogniseSheet(t, 'x.csv', cfg).decisions.at(-1)!.mappedField;
    if (got !== f) bad.push(`${f} -> ${got}`);
  }
  fails(bad);
});

test('Settings with missing, wrong or contradictory values are refused, in every section', () => {
  const no = (s: keyof RnisConfig, v: unknown, why: RegExp) => assert.match(validateConfigSection(s, v).join(' '), why);
  const kpi = (x: object) => [{ ...C.kpiCatalog[0], ...x }], lte = (x: object) => ({ ...C.bands, lte: [{ ...C.bands.lte[0], ...x }] }), nr = (x: object) => ({ ...C.bands, nr: [{ ...C.bands.nr[0], ...x }] });
  const par = (x: object, c: object = {}) => [{ ...C.paramDictionaryNokia[0], ...x, candidates: [{ ...C.paramDictionaryNokia[0].candidates[0], ...c }] }];
  no('kpiCatalog', kpi({ direction: 'up' }), /direction/); no('kpiCatalog', kpi({ aggregation: 'sum' }), /aggregation/); no('kpiCatalog', kpi({ unit: 'x' }), /unit/); no('kpiCatalog', kpi({ tech: '6G' }), /tech/); no('kpiCatalog', kpi({ formula: '100 * (' }), /formula/); no('kpiCatalog', kpi({ weight: -1 }), /negative/);
  no('bands', lte({ allowedBwMHz: 'x' }), /allowedBwMHz/); no('bands', lte({ nDlMin: 900 }), /lowest channel/); no('bands', lte({ duplex: 'X' }), /FDD or TDD/); no('bands', nr({ dlSteps: [0] }), /above 0/); no('bands', { ...C.bands, umts: [{}] }, /missing/);
  no('paramDictionaryNokia', par({}, { scale: 0 }), /scale/); no('paramDictionaryNokia', par({}, { param: '' }), /blank/); no('paramDictionaryNokia', par({ field: 'lte.nothing' }), /not a field/); no('paramDictionaryNokia', [{ ...C.paramDictionaryNokia[0], candidates: [] }], /at least one/);
  no('synonyms', { ...C.synonyms, pci: 'pci' }, /pci/); no('viewerLimits', { ...C.viewerLimits, webSafeMaxFeatures: 0 }, /at least 1/); no('diagnosticPatterns', [{ id: 1 }], /missing|must be/);
});
test('Older projects lose the fields that never had an effect, and keep everything else', () => {
  const m = mergeConfig({ kpiCatalog: [{ ...C.kpiCatalog[0], warning: 98, good: 99.9 }], checkpoints: C.checkpoints, bands: { ...C.bands, lte: [{ ...C.bands.lte[0], fUlLow: 1, nOffsUl: 2 }] } });
  assert.ok(!('warning' in m.kpiCatalog[0]) && m.kpiCatalog[0].good === 99.9 && !('fUlLow' in m.bands.lte[0]));
  for (const s of ['kpiCatalog', 'bands', 'paramDictionaryNokia'] as const) assert.deepEqual(validateConfigSection(s, m[s]), []);
});
test('A project without raw data keeps its KPI results when it is recalculated', async () => {
  const { state } = await unpackProject(await packProject(faulty, C, { mode: 'lite' }));
  const r = await analyse(state);
  assert.ok(faulty.kpiSummaries.length > 100); assert.deepEqual([r.kpiSummaries.length, r.worstCells.length, r.problemAreas.length], [faulty.kpiSummaries.length, faulty.worstCells.length, faulty.problemAreas.length]); assert.equal(r.correlations.length, faulty.correlations.length);
});
test('Undo of a decision restores the database value', async () => {
  let p = (await csdb(emptyProject(), file('csdb_4g.xlsx'))).project; p = await dump(p, [file('dumps_all.zip')]);
  const r = p.correlations.find(c => c.diffs.length)!, d = r.diffs[0], pci = (x: typeof p) => x.cells.find(c => c.cellKey === r.cellKey)!.lte!.pci;
  const before = pci(p), acc = resolveDiff(p, r.id, d.field, 'accepted_dump', C), un = resolveDiff(acc, r.id, d.field, 'reopened', C);
  assert.equal(pci(acc), d.dumpValue); assert.equal(pci(un), before); assert.equal(un.correlations.find(c => c.id === r.id)!.diffs[0].resolution, undefined);
  const kept = resolveDiff(resolveDiff(p, r.id, d.field, 'kept_csdb', C), r.id, d.field, 'reopened', C); assert.deepEqual(kept.cells.find(c => c.cellKey === r.cellKey)!.keptCsdbKeys, []);
});
