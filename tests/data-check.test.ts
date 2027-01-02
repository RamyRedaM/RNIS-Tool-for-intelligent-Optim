/** Checkpoints for the contents of a site database. Every value in this file is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkData, describeChecks, plainNumber, tidyText } from '../src/learn/dataCheck';
import { recogniseSheet } from '../src/learn/recognise';
import { importCsdb } from '../src/core/pipeline';
import { DEFAULT_CONFIG as C } from '../src/config/defaults';
import type { ParsedTable } from '../src/ingest/csv';
import { emptyProject } from './helpers';

const HEAD = ['Site', 'Cell Name', 'MRBTS', 'LNCEL', 'Latitude', 'Longitude', 'Azimuth', 'Height', 'PCI', 'EARFCN', 'Band', 'BW', 'TAC', 'Site Type', 'Status', 'Cluster', 'E-Tilt'];
const col = (h: string) => HEAD.indexOf(h);
/** 60 sites with 3 sectors and nothing wrong. */
const clean = (): string[][] => Array.from({ length: 180 }, (_, i) => {
  const s = Math.floor(i / 3), k = i % 3;
  return [`TST${100 + s}`, `TST${100 + s}${k + 1}`, String(7000 + s), String(k + 1), (24 + s * 0.011).toFixed(5), (54 + s * 0.013).toFixed(5), String(k * 120), String(20 + s % 5 * 5), String((s * 3) % 500 + k), s % 2 ? '1300' : '6300', s % 2 ? 'L1800' : 'L800', s % 2 ? '200' : '100', String(1000 + s % 4), s % 7 ? 'Outdoor' : 'Indoor', 'On Air', s % 2 ? 'North' : 'South', String(s % 8)];
});
const run = (edit: (rows: string[][]) => void, choice: Record<string, boolean> = {}, head = HEAD) => {
  const rows = clean(); edit(rows);
  const sheet = recogniseSheet({ sheetName: 'S', rows: [head, ...rows] } as unknown as ParsedTable, '4G.xlsx', C);
  const x = checkData(sheet, C, choice);
  return { x, sheet, by: (id: string) => x.checks.find(c => c.id === id)!, value: (r: number, h: string) => x.rows[r][col(h)], hit: x.checks.filter(c => c.found).map(c => c.id) };
};
const set = (r: number, h: string, v: string) => (rows: string[][]) => { rows[r][col(h)] = v; };

test('A clean database passes every checkpoint and is not changed', () => {
  const { x, sheet, hit } = run(() => {});
  assert.deepEqual(hit, []); assert.deepEqual(x.rows, sheet.rows); assert.equal(x.corrected + x.removedRows, 0);
  assert.ok(x.checks.length >= 20); assert.equal(new Set(x.checks.map(c => c.id)).size, x.checks.length);
});

/** checkpoint, damage, column, value after the check */
const FIXED: [string, number, string, string, string][] = [
  ['spaces', 4, 'Cell Name', '  TST1012\u00a0', 'TST1012'], ['spaces', 5, 'Cluster', 'So\u200buth', 'South'], ['spaces', 6, 'Site', 'TST102\t', 'TST102'],
  ['inner-spaces', 7, 'Cell Name', 'TST 1022', 'TST1022'], ['inner-spaces', 9, 'MRBTS', '70 03', '7003'],
  ['placeholders', 10, 'E-Tilt', '#N/A', ''], ['placeholders', 11, 'Cluster', '-', ''],
  ['spelling', 12, 'Site Type', 'OUTDOOR', 'Outdoor'], ['spelling', 13, 'Status', 'on-air', 'On Air'], ['spelling', 15, 'Band', 'L-1800', 'L1800'],
  ['misspelt', 16, 'Site Type', 'Outdor', 'Outdoor'], ['misspelt', 17, 'Cluster', 'Nroth', 'North'],
  ['number-format', 18, 'Height', '35 m', '35'], ['number-format', 19, 'Azimuth', '12O', '120'], ['number-format', 20, 'E-Tilt', '3,5', '3.5'], ['inner-spaces', 21, 'EARFCN', '1 300', '1300'],
  ['text-in-numbers', 22, 'Height', 'tall', ''], ['text-in-numbers', 23, 'PCI', 'check!', ''],
  ['limits', 24, 'PCI', '777', ''], ['limits', 25, 'Azimuth', '999', ''], ['limits', 26, 'E-Tilt', '90', ''],
  ['bandwidth', 27, 'BW', '170', ''], ['decimal-point', 30, 'Latitude', '2411', '24.11000'],
];
for (const [id, r, h, bad, good] of FIXED) test(`${id}: ${h} ${JSON.stringify(bad)} becomes ${JSON.stringify(good)}`, () => {
  const damage = id === 'decimal-point' ? clean()[r][col(h)].replace('.', '') : bad, want = id === 'decimal-point' ? clean()[r][col(h)] : good;
  const { by, value, hit, x } = run(set(r, h, damage));
  assert.deepEqual(hit, [id]); assert.equal(value(r, h), want); assert.equal(x.corrected, 1);
  assert.deepEqual(by(id).corrections.map(c => [c.row, c.from, c.to]), [[r, damage, want]]);
  // Switched off, the value stays as it is in the file, unless another checkpoint catches it too
  const off = run(set(r, h, damage), { [id]: false });
  assert.equal(off.by(id).active, false);
  if (off.value(r, h) !== damage) assert.ok(off.x.checks.some(c => c.id !== id && c.active && c.corrections.some(k => k.row === r && k.from === damage)));
});

test('Positions: exchanged, far away, blank, and without a majority', () => {
  const at = (r: number) => { const c = clean()[r]; return [c[col('Latitude')], c[col('Longitude')]]; };
  const pos = (v: ReturnType<typeof run>, r: number) => [v.value(r, 'Latitude'), v.value(r, 'Longitude')];
  const put = (r: number, la: string, lo: string) => (rows: string[][]) => { rows[r][col('Latitude')] = la; rows[r][col('Longitude')] = lo; };
  let v = run(put(40, at(40)[1], at(40)[0])); assert.deepEqual(v.hit, ['swapped']); assert.deepEqual(pos(v, 40), at(40));
  v = run(put(43, '25.5', '55.5')); assert.deepEqual(v.hit, ['site-position']); assert.deepEqual(pos(v, 43), at(43));
  const near = String(Number(at(44)[0]) + 0.004);
  v = run(put(44, near, at(44)[1])); assert.deepEqual(v.hit, ['site-near']); assert.equal(pos(v, 44)[0], near);
  v = run(put(44, near, at(44)[1]), { 'site-near': true }); assert.deepEqual(pos(v, 44), at(44));
  v = run(put(46, '', '')); assert.deepEqual(v.hit, ['missing-position']); assert.deepEqual(pos(v, 46), at(46));
  v = run(rows => { rows.splice(50, 1); put(49, '25.5', '55.5')(rows); }); assert.deepEqual(v.hit, ['site-split']); assert.deepEqual(pos(v, 49), ['25.5', '55.5']);
  v = run(rows => { for (const r of [51, 52, 53]) put(r, '40.5', '10.5')(rows); }); assert.deepEqual(v.hit, ['outside-country']); assert.equal(v.by('outside-country').found, 3);
  // A small difference between the sectors of one site is normal
  assert.deepEqual(run(put(55, String(Number(at(55)[0]) + 0.0003), at(55)[1])).hit, []);
});

test('Rows: totals, repeated headers, empty rows and repetitions', () => {
  const v = run(rows => { rows.push([...HEAD], ['Total', ...Array<string>(HEAD.length - 1).fill('')], Array<string>(HEAD.length).fill('').map((_, i) => (i === 7 ? '35' : '')), [...rows[0]], rows[1].map((x, i) => (i === col('PCI') ? '400' : x))); });
  assert.deepEqual(v.by('junk-rows').removed, [180, 181, 182]); assert.deepEqual(v.by('repeated-rows').removed, [183]);
  assert.equal(v.by('conflicting-rows').found, 1); assert.equal(v.x.rows.length, 181); assert.equal(v.x.removedRows, 4);
  assert.deepEqual(v.x.rowIndex.slice(-1), [184]);
});

test('Suggestions wait for the user', () => {
  let v = run(set(60, 'Azimuth', '1200')); assert.equal(v.by('extra-zero').active, false); assert.equal(v.value(60, 'Azimuth'), '');
  v = run(set(60, 'Azimuth', '1200'), { 'extra-zero': true }); assert.equal(v.value(60, 'Azimuth'), '120'); assert.equal(v.by('limits').found, 0);
  v = run(set(61, 'TAC', '10001')); assert.deepEqual(v.hit, ['code-length']); assert.equal(v.value(61, 'TAC'), '10001'); assert.equal(clean()[61][col('TAC')], '1000');
  assert.equal(run(set(61, 'TAC', '10001'), { 'code-length': true }).value(61, 'TAC'), '1000');
  v = run(rows => { for (const r of [63, 64, 65]) rows[r][col('Site')] = 'TST121 - Some Tower'; }, { 'name-format': true }); assert.equal(v.value(64, 'Site'), 'TST121');
});

test('Findings to review are never changed', () => {
  let v = run(set(70, 'EARFCN', '9999')); assert.deepEqual(v.hit, ['channel']); assert.equal(v.value(70, 'EARFCN'), '9999');
  v = run(set(70, 'Band', v.value(70, 'Band') === 'L800' ? 'L1800' : 'L800')); assert.deepEqual(v.hit, ['band-channel']);
  v = run(set(70, 'Band', 'L99x')); assert.deepEqual(v.hit, ['band-name']); assert.equal(v.value(70, 'Band'), clean()[70][col('Band')]);
  v = run(set(70, 'Status', 'hello')); assert.deepEqual(v.hit, ['state']);
  v = run(set(70, 'Cell Name', 'XYZ9991')); assert.deepEqual(v.hit, ['name-site']);
  v = run(set(70, 'Cell Name', 'TST1001')); assert.ok(v.hit.includes('repeated-names'));
});

test('Values that only look alike are left alone', () => {
  assert.deepEqual(run(rows => rows.forEach((r, i) => { r[col('Cluster')] = i === 9 ? 'Zone12' : i % 2 ? 'Zone1' : 'Zone2'; })).hit, []);
  assert.deepEqual(run(rows => rows.forEach((r, i) => { r[col('Cluster')] = i % 2 ? 'Zone1-2' : 'Zone12'; })).hit, []);
  assert.deepEqual(run(rows => { rows[3][col('Cluster')] = 'West'; }).hit, []);
});

test('Node numbers in the range of 5G channels do not change the technology of a 4G file', () => {
  for (const name of ['MRBTS', 'Column 3']) {
    const rows = clean().slice(0, 30).flatMap(r => [r, r.map((x, i) => (i === 1 ? `${x}9` : i === 3 ? '9' : x))]).map(r => r.map((x, i) => (i === 2 ? String(500000 + Number(x)) : x)));
    const s = recogniseSheet({ sheetName: 'S', rows: [HEAD.map(h => (h === 'MRBTS' ? name : h)), ...rows] } as unknown as ParsedTable, 'plain.csv', C);
    assert.equal(s.tech, '4G', name);
  }
});

test('Number reading', () => {
  const n = Object.entries({ '35 m': '35', '120°': '120', '24,5': '24.5', '1,300': '1.300', '1 300': '1300', '12,345,678': '12345678', '300.0': '300', '1.2E+05': '120000', "'45": '45', '1O5': '105', 'l20': '120', 'tall': null, 'OIl': null, '12-15': null, '-3': '-3' });
  for (const [a, b] of n) assert.equal(plainNumber(a), b, a);
  assert.equal(tidyText(' A\u00a0\u00a0B\r\n'), 'A B');
});

test('The import uses the checked rows, keeps the row numbers of the file and logs the corrections', () => {
  const { x, sheet } = run(rows => { rows.splice(3, 0, [...HEAD]); set(5, 'PCI', 'bad')(rows); set(8, 'Height', '35 m')(rows); });
  const mapping = Object.fromEntries(sheet.decisions.filter(d => d.mappedField).map(d => [d.columnIndex, d.mappedField!]));
  const { project: p, report } = importCsdb(emptyProject(), { fileName: 'f.xlsx', headers: sheet.headers, dataRows: x.rows, rowIndex: x.rowIndex, firstDataRow: sheet.firstDataRow, mapping, tech: sheet.tech, cleaned: describeChecks(x) }, C);
  assert.equal(p.cells.length, 180); assert.equal(p.cells[0].provenance.csdb.row, 2); assert.equal(p.cells[3].provenance.csdb.row, 6); assert.equal(p.cells[4].lte!.pci, null); assert.equal(p.cells[7].heightAglM, 35);
  const log = report.issues.filter(i => i.code === 'DATA_CHECK').map(i => i.message).join(' ');
  assert.match(log, /1 row\(s\) left out/); assert.match(log, /Text in a number column: 1 value/); assert.match(log, /Numbers with units.*: 1 value/);
});
