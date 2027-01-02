/** Site database import: any layout, any order, any name. Every value in this file is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandwidthReader, learnSchema } from '../src/learn/learner';
import { recogniseSheet as recognise, usefulSheets } from '../src/learn/recognise';
import { importCsdb, recorrelate } from '../src/core/pipeline';
import { DEFAULT_CONFIG as C, type RnisConfig } from '../src/config/defaults';
import { bandOfText, isBlankValue, normalizeNodeId, normalizeState } from '../src/model/identifiers';
import { computeAdaptiveSiteRadii, haversineMeters } from '../src/geo/geodesy';
import type { ParsedTable } from '../src/ingest/csv';
import type { Cell, ProjectState, Tech } from '../src/model/types';
import { emptyProject } from './helpers';

type Sheet = Pick<ParsedTable, 'sheetName' | 'rows'>;
const recogniseSheet = (t: Sheet, name: string, c: RnisConfig, memory?: Parameters<typeof recognise>[3]) => recognise(t as ParsedTable, name, c, memory);

let seed = 1;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
type Col = [header: string, field: string | null, value: (x: Row) => string | number];
interface Row { n: number; s: number; l: number; lat: number; lon: number; az: number; pci: number; layer: [string, number, string]; indoor: boolean }

const LAYERS: Record<'3G' | '4G' | '5G', [string, number, string][]> = {
  '3G': [['U 900', 2950, ''], ['U-900', 2950, ''], ['U 2100', 10700, '']], '4G': [['L 800', 6300, '100'], ['L 1800', 1300, '200'], ['L 2100', 300, '150']],
  '5G': [['N78', 636576, '100MHz'], ['N41', 504990, '60MHz']],
};
const sites = Array.from({ length: 120 }, (_, n) => ({ n: n + 101, lat: 24 + Math.floor(rnd() * 1e6) / 1e6, lon: 54 + Math.floor(rnd() * 1e6) / 1e6, indoor: n % 6 === 0, turn: Math.floor(rnd() * 12) * 10 }));
const build = (tech: '3G' | '4G' | '5G'): Row[] => sites.flatMap(s => LAYERS[tech].filter((_, l) => tech !== '3G' || l !== s.n % 2).flatMap((layer, l) => [0, 1, 2].map(k => ({ n: s.n, s: k + 1, l, lat: s.lat, lon: s.lon, az: (s.turn + k * 120) % 360, pci: ((s.n * 7 + l * 31) % 160) * 3 + k, layer, indoor: s.indoor }))));
const cellNo = (x: Row) => x.l * 3 + x.s;

const common = (mark: string): Col[] => [
  ['SiteName', 'siteCode', x => `TST${mark}0${x.n}${x.s === 2 ? ' ' : ''}`], ['CellName', 'cellName', x => `TST${mark}0${x.n}${cellNo(x)}`], ['SectorID', 'sectorId', x => `S${x.s}`],
  ['Latitude', 'lat', x => x.lat], ['Longitude', 'lon', x => x.lon], ['Azimuth', 'azimuthDeg', x => (x.n === 105 ? 3590 : x.az)], ['Height', 'heightAglM', x => (x.indoor ? 0 : 20 + x.n % 5 * 5)],
  ['Site type', 'siteType', x => (x.indoor ? 'Indoor' : 'Outdoor')], ['Status', 'adminState', () => 'On Air'], ['E-Tilt', 'elecTiltDeg', x => (x.n % 17 === 0 ? '#N/A' : x.n % 9)],
  ['SC 1', 'pci', x => x.pci], ['Band', 'band', x => x.layer[0]],
  // Columns that must stay unused
  ['System', null, x => ['GSM', 'DCS', 'UMTS1'][x.l]], ['BeamWidth', null, x => 40 - x.l * 5], ['ObjectSize', null, x => 1.4 - x.l / 10], ['HSN', null, () => 0], ['Cell Count', null, x => 3 + x.n % 3 * 3], ['Configuration', null, x => `${1 + x.n % 4}CC`],
];
const FILES: Record<'3G' | '4G' | '5G', Col[]> = {
  '3G': [...common(''), ['RNC', 'rncId', x => 10 + x.n % 3], ['LAC', 'tac', x => 2000 + x.n % 4], ['CI', 'localCellId', x => x.n * 100 + cellNo(x)], ['DL UARFCN', 'earfcnDl', x => x.layer[1]], ['CPICH', 'cpichDbm', () => pick([330, 360])]],
  '4G': [...common('L'), ['MRBTS', 'mrbtsId', x => 7000 + x.n], ['LNBTS', 'enbId', x => 7000 + x.n], ['LNCEL', 'localCellId', x => cellNo(x)], ['TAC', 'tac', x => 1 + x.n % 4], ['dlChBw', 'dlBwMHz', x => x.layer[2]], ['EARFCN1', 'earfcnDl', x => x.layer[1]]],
  '5G': [...common('NR'), ['MrBts', 'mrbtsId', x => 9000 + x.n], ['NRBTS', 'gnbId', x => 8000 + x.n], ['id', 'localCellId', x => cellNo(x)], ['NRARFCN', 'ssbArfcn', x => x.layer[1]], ['Bandwidth', 'dlBwMHz', x => x.layer[2]], ['TAC', 'tac', x => 1 + x.n % 4]],
};
const shuffle = <T,>(xs: T[]) => xs.map(x => [rnd(), x] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
const sheet = (cols: Col[], rows: Row[], head: (h: string, i: number) => string = h => h, name = 'Sheet1') => ({ sheetName: name, rows: [cols.map(([h], i) => head(h, i)), ...rows.map(r => cols.map(c => String(c[2](r))))] });
const mapOf = (r: ReturnType<typeof recogniseSheet>) => r.decisions.map(d => d.mappedField);
const load = (p: ProjectState, r: ReturnType<typeof recogniseSheet>, name = 'x.xlsx', config: RnisConfig = C) =>
  importCsdb(p, { fileName: name, headers: r.headers, dataRows: r.rows, firstDataRow: r.firstDataRow, rowIndex: r.rowIndex, mapping: Object.fromEntries(r.decisions.filter(d => d.mappedField).map(d => [d.columnIndex, d.mappedField!])), tech: r.tech }, config);

for (const tech of ['3G', '4G', '5G'] as const) {
  const rows = build(tech), cols = FILES[tech];
  test(`${tech} database: technology and every column, in any order`, () => {
    for (let k = 0; k < 4; k++) {
      const order = k ? shuffle(cols) : cols;
      const r = recogniseSheet(sheet(order, rows), 'data.xlsx', C);
      assert.equal(r.tech, tech);
      assert.deepEqual(Object.fromEntries(order.map((c, i) => [c[0], mapOf(r)[i]])), Object.fromEntries(order.map(c => [c[0], c[1]])));
    }
  });
  test(`${tech} database: misspelt and restyled names give no wrong column`, () => {
    const typo = (s: string) => { if (s.length < 5) return s; const i = 1 + Math.floor(rnd() * (s.length - 2)); return pick([s.slice(0, i) + s.slice(i + 1), s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2), s.slice(0, i) + s[i] + s.slice(i)]); };
    const styles = [(h: string) => h.toUpperCase().replace(/[ -]/g, '_'), (h: string) => `  ${h.toLowerCase()} `, typo, typo, typo];
    for (const style of styles) {
      const order = shuffle(cols), m = mapOf(recogniseSheet(sheet(order, rows, style), 'data.xlsx', C));
      const wrong = order.filter((c, i) => m[i] && m[i] !== c[1]).map((c, i) => `${c[0]} as ${m[i]}`);
      assert.deepEqual(wrong, []);
      assert.ok(order.filter((c, i) => c[1] && m[i] === c[1]).length >= order.filter(c => c[1]).length - 2);
    }
  });
  test(`${tech} database without any column name: the key columns are found by their contents`, () => {
    const order = shuffle(cols), t = sheet(order, rows);
    const r = recogniseSheet({ ...t, rows: t.rows.slice(1) }, 'data.csv', C);
    assert.equal(r.rows.length, rows.length); assert.equal(r.firstDataRow, 1); assert.equal(r.tech, tech); assert.match(r.notes.join(), /no header row/);
    const m = mapOf(r), at = (f: string) => order[m.indexOf(f)]?.[1];
    for (const f of ['cellName', 'lat', 'lon', 'azimuthDeg', 'pci', 'band', 'siteType', tech === '5G' ? 'ssbArfcn' : 'earfcnDl']) assert.equal(at(f), f, f);
  });
}

test('Other names and languages', () => {
  const rows = build('4G');
  const cols: Col[] = [['Station Ref', 'siteCode', x => `TSTL0${x.n}`], ['Sector Label', 'cellName', x => `TSTL0${x.n}_${cellNo(x)}`], ['Latitud', 'lat', x => x.lat], ['Longitud', 'lon', x => x.lon], ['Azimut (°)', 'azimuthDeg', x => x.az], ['Ant. Height (m)', 'heightAglM', x => 20 + x.n % 5],
    ['Phys. Cell Identity', 'pci', x => x.pci], ['DL Channel', 'earfcnDl', x => x.layer[1]], ['BW [MHz]', 'dlBwMHz', x => Number(x.layer[2]) / 10], ['Tracking Area Code', 'tac', x => 1 + x.n % 4], ['SRAN ID', 'mrbtsId', x => `MRBTS-${7000 + x.n}`], ['Cell No.', 'localCellId', x => cellNo(x)], ['RET tilt', 'elecTiltDeg', x => x.n % 9], ['Mechanical Downtilt', 'mechTiltDeg', x => x.n % 4]];
  const r = recogniseSheet(sheet(cols, rows), 'data.xlsx', C);
  assert.deepEqual(mapOf(r), cols.map(c => c[1]));
  assert.equal(load(emptyProject(), r).project.cells[0].mrbtsId, '7101');
});

test('Coordinates in one column, in degrees and minutes, and a title above the header', () => {
  const rows = build('4G').slice(0, 60), rest = FILES['4G'].filter(c => !['Latitude', 'Longitude'].includes(c[0]));
  const t = sheet([['Coordinates', null, x => `${x.lat.toFixed(5)}, ${x.lon.toFixed(5)}`], ...rest], rows);
  const a = recogniseSheet({ ...t, rows: [['Monthly export'], [], ...t.rows] }, 'x.xlsx', C);
  const p = load(emptyProject(), a).project;
  assert.ok(Math.abs(p.cells[0].lat! - rows[0].lat) < 1e-4 && Math.abs(p.cells[0].lon! - rows[0].lon) < 1e-4);
  const dms = (v: number, h: string) => { const d = Math.floor(v), mm = Math.floor((v - d) * 60), s = ((v - d) * 60 - mm) * 60; return `${d}°${mm}'${s.toFixed(1)}"${h}`; };
  const b = load(emptyProject(), recogniseSheet(sheet([['Lat', 'lat', x => dms(x.lat, 'N')], ['Long', 'lon', x => dms(x.lon, 'E')], ...rest], rows), 'x.xlsx', C)).project;
  assert.ok(Math.abs(b.cells[0].lat! - rows[0].lat) < 1e-4);
});

test('A workbook: cell sheets are used, lists are left out', () => {
  const tables = [{ sheetName: 'List', rows: [['SiteName', ''], ...sites.map(s => [`TST${s.n}`, ''])] }, sheet(FILES['3G'], build('3G'), undefined, 'Layer A'), sheet(FILES['4G'], build('4G'), undefined, 'Layer B')];
  const u = usefulSheets(tables as ParsedTable[], i => recogniseSheet(tables[i], 'all.xlsx', C));
  assert.deepEqual(u.map(x => [x.sheet, x.data.tech]), [[1, '3G'], [2, '4G']]);
});

test('Several technologies in one sheet', () => {
  const rows = (['3G', '4G', '5G'] as const).flatMap(t => build(t).map(x => ({ x, t })));
  const r = recogniseSheet({ sheetName: 'S', rows: [['RAT', 'Site', 'Cell', 'Lat', 'Lon', 'Az', 'PCI/PSC', 'Channel', 'BW'], ...rows.map(({ x, t }) => [t, `TST${x.n}`, `TST${x.n}_${t}_${cellNo(x)}`, String(x.lat), String(x.lon), String(x.az), String(x.pci), String(x.layer[1]), x.layer[2]])] }, 'x.xlsx', C);
  assert.equal(r.tech, 'Mixed'); assert.equal(mapOf(r)[0], 'tech');
  const p = load(emptyProject(), r).project;
  for (const t of ['3G', '4G', '5G'] as Tech[]) assert.equal(p.cells.filter(c => c.tech === t).length, build(t as '3G').length);
  assert.deepEqual([...new Set(p.cells.filter(c => c.tech === '4G').map(c => c.lte!.dlBwMHz))].sort(), [10, 15, 20]);
  assert.deepEqual([...new Set(p.cells.filter(c => c.tech === '5G').map(c => c.nr!.bwMHz))].sort(), [100, 60]);
});

test('Your own choice for a column is remembered and wins', () => {
  const t = sheet([...FILES['4G'].filter(c => c[1] !== 'pci'), ['QX7', 'pci', x => x.pci]], build('4G'));
  const r = recogniseSheet(t, 'x.xlsx', C, { userSynonyms: { rsi: ['qx7'] }, templates: [] });
  assert.equal(r.decisions.at(-1)!.mappedField, 'rsi'); assert.match(r.decisions.at(-1)!.reason, /earlier choice/);
});

test('Bandwidth units: MHz, 0.1 MHz, kHz and resource blocks', () => {
  const read = (v: string[], t: Tech) => { const r = bandwidthReader(v, t); return [r.unit, ...v.map(r.read)]; };
  assert.deepEqual(read(['5', '15', '20'], '4G'), ['MHz', 5, 15, 20]);
  assert.deepEqual(read(['14', '50', '150', '200'], '4G'), ['0.1 MHz', 1.4, 5, 15, 20]);
  assert.deepEqual(read(['10000', '20000'], '4G'), ['kHz', 10, 20]);
  assert.deepEqual(read(['25', '50', '75', '100'], '4G'), ['resource blocks', 5, 10, 15, 20]);
  assert.deepEqual(read(['100MHz', '15 MHz'], '5G'), ['MHz', 100, 15]);
});

test('One spelling per band, placeholders are blank, node numbers without their prefix', () => {
  assert.deepEqual(['U900', 'U 900', 'U-900', ' U 900 C1'].map(b => bandOfText(b, '3G')), ['U900', 'U900', 'U900', 'U900']);
  assert.deepEqual(['L 1800', 'L1800+', 'LTE800', 'B20', '3'].map(b => bandOfText(b, '4G')), ['B3', 'B3', 'B20', 'B20', 'B3']);
  assert.deepEqual(['N78', 'n3 FDD', 'n78 C2', 'NR3500', 'n78+n41', '#N/A'].map(b => bandOfText(b, '5G')), ['n78', 'n3', 'n78', 'n78', null, null]);
  for (const v of ['', '#N/A', 'n/a', '-', 'NULL', '#REF!']) assert.equal(isBlankValue(v), true, v);
  for (const v of ['0', '-1', 'A']) assert.equal(isBlankValue(v), false, v);
  assert.deepEqual(['MRBTS-123', 'RNC 7', '55', 'AB-1-2'].map(normalizeNodeId), ['123', '7', '55', 'AB-1-2']);
  assert.equal(normalizeState('On-Air'), 'Unlocked'); assert.equal(normalizeState('Off Air'), 'Locked');
});

test('Databases of 3G, 4G and 5G with other site codes become one place', () => {
  const all = (config: RnisConfig = C) => (['3G', '4G', '5G'] as const).reduce((p, t) => load(p, recogniseSheet(sheet(FILES[t], build(t)), `${t}.xlsx`, config), t, config).project, emptyProject());
  const p = all();
  assert.equal(p.sites.length, sites.length);
  assert.deepEqual([p.sites[1].siteCode, p.sites[1].aliases], ['TST0102', ['TSTL0102', 'TSTNR0102']]);
  const at = p.cells.filter(c => c.siteKey === p.sites[1].siteKey);
  assert.deepEqual([...new Set(at.map(c => c.siteCode))], ['TST0102', 'TSTL0102', 'TSTNR0102']);
  // Importing the same files again changes nothing
  const again = (['3G', '4G', '5G'] as const).reduce((q, t) => load(q, recogniseSheet(sheet(FILES[t], build(t)), t, C), t).project, p);
  assert.deepEqual([again.sites.length, again.cells.length], [p.sites.length, p.cells.length]);
  assert.equal(all({ ...C, ruleParams: { ...C.ruleParams, siteGroupDistanceM: 0 } }).sites.length, sites.length * 3);
  assert.deepEqual([...new Set(p.cells.filter(c => c.tech !== '5G').map(c => c.band))].sort(), ['B1', 'B20', 'B3', 'U2100', 'U900']);
});

test('The same 3G cell number under two RNCs is two cells, and the live one is the main one', () => {
  const head = ['Site', 'Cell Name', 'RNC', 'CI', 'Lat', 'Lon', 'PSC', 'UARFCN'];
  const row = (rnc: number, ci: number) => ['TST1', `TST1_${ci}`, String(rnc), String(ci), '24.5001', '54.5001', '7', '10700'];
  const r = recogniseSheet({ sheetName: 'S', rows: [head, row(1, 11), row(2, 11), row(1, 12)] }, '3G.csv', C);
  const { project: p, report } = load(emptyProject(), r);
  assert.equal(p.cells.length, 3); assert.equal(report.issues.length, 0);
  assert.deepEqual(p.cells.map(c => c.duplicateOf ?? null), [null, '3G:TST1:11', null]);
  const mo = { class: 'WCEL', fullClass: 'WCEL', version: 'T', dn: 'PLMN-PLMN/RNC-2/WBTS-1/WCEL-1', parentDn: 'PLMN-PLMN/RNC-2/WBTS-1', params: { CId: '11', name: 'TST1_11', PriScrCode: '7', UARFCN: '10700' }, lists: {}, dumpId: 'd' };
  const q = recorrelate({ ...p, mos: [mo] }, C), by = (rnc: string) => q.cells.find((c: Cell) => c.umts!.rncId === rnc && c.umts!.cid === '11')!;
  assert.equal(by('2').source, 'both'); assert.equal(by('2').duplicateOf, undefined); assert.equal(by('1').duplicateOf, by('2').cellKey);
});

test('Global cell IDs give the node and the cell', () => {
  const r = recogniseSheet({ sheetName: 'S', rows: [['Site', 'Cell Name', 'ECI', 'Lat', 'Lon', 'EARFCN'], ...[1, 2, 3].map(i => ['TST1', `TST1_${i}`, String(7001 * 256 + i), '24.5001', '54.5001', '1300'])] }, 'LTE.csv', C);
  const p = load(emptyProject(), r).project;
  assert.deepEqual(p.cells.map(c => [c.lte!.enbId, c.localCellId, c.lte!.eci]), [1, 2, 3].map(i => ['7001', String(i), String(7001 * 256 + i)]));
});

test('5G: SSB positions are compared with the SSB of the dump, and object numbers find the cell', () => {
  const r = recogniseSheet(sheet(FILES['5G'], build('5G')), '5G.xlsx', C);
  assert.match(r.notes.join(), /SSB positions/);
  const p = load(emptyProject(), r).project, c = p.cells[0];
  assert.deepEqual([c.nr!.ssbArfcn, c.nr!.arfcnDl, c.band], [636576, null, 'n78']);
  // NRCELL-1 has the local cell ID 900 in the dump, while another cell of the node has the local cell ID 1
  const nr = (no: number, lcr: number, name: string, ssb: number) => ({ class: 'NRCELL', fullClass: 'NRCELL', version: 'T', dn: `PLMN-PLMN/MRBTS-${c.mrbtsId}/NRBTS-1/NRCELL-${no}`, parentDn: `PLMN-PLMN/MRBTS-${c.mrbtsId}/NRBTS-1`, params: { lcrId: String(lcr), cellName: name, physCellId: String(c.nr!.pci), arfcnSsbPbch: String(ssb) }, lists: {}, dumpId: 'd' });
  const q = recorrelate({ ...p, mos: [nr(1, 900, c.cellName, 637056), nr(9, 1, 'OTHER', 1)] }, C), m = q.correlations.find(x => x.cellKey === c.cellKey)!;
  assert.match(m.matchMethod!, /object number/); assert.deepEqual(m.diffs.map(d => [d.field, d.csdbValue, d.dumpValue]), [['SSB ARFCN', 636576, 637056]]);
  assert.equal(q.cells.find(x => x.cellKey === c.cellKey)!.localCellId, '900');
});

test('Values that contradict the name are refused with a reason', () => {
  const r = learnSchema(['Site', 'Cell Name', 'Latitude', 'Longitude', 'Azimuth'], Array.from({ length: 20 }, (_, i) => [`T${100 + (i >> 1)}`, `T${100 + (i >> 1)}_${i}`, String(24.1234 + (i >> 1) / 100), String(54.1234 + (i >> 1) / 100), String(1000 + i * 37)]), { tech: '4G' });
  assert.equal(r.decisions[4].mappedField, null); assert.match(r.decisions[4].reason, /Not used as azimuthDeg/);
});

test('Symbol sizes on the map are the same as with a full search, and quick for a dense city', () => {
  const pts = Array.from({ length: 400 }, (_, i) => ({ siteKey: `S${i}`, lat: 24 + rnd() * 0.3, lon: 54 + rnd() * 0.3 }));
  const got = computeAdaptiveSiteRadii(pts);
  for (const a of pts) { const d = Math.min(...pts.filter(b => b !== a).map(b => haversineMeters(a.lat, a.lon, b.lat, b.lon)).filter(x => x > 5)); assert.ok(Math.abs(got.get(a.siteKey)! - Math.max(80, Math.min(1500, d * 0.45))) < 1e-6); }
  const many = Array.from({ length: 10000 }, (_, i) => ({ siteKey: `S${i}`, lat: 24 + rnd() * 0.1, lon: 54 + rnd() * 0.1 })), t = performance.now();
  computeAdaptiveSiteRadii(many); assert.ok(performance.now() - t < 4000);
});
