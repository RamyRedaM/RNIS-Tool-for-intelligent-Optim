import test from 'node:test';
import assert from 'node:assert/strict';
import { runGoldenSelfTests } from '../src/tests/golden';
import { StreamingXmlTokenizer } from '../src/dump/xmlTokenizer';
import { loadRamlObjects, runRamlCensus, extractDumpEntities } from '../src/dump/nokiaRaml';
import { extractDumpEntries } from '../src/dump/archive';
import { evaluateExpression } from '../src/core/expr';
import { parseCsvBytes } from '../src/ingest/csv';
import { detectHeaderAndLayout } from '../src/ingest/headerDetector';
import { learnSchema } from '../src/learn/learner';
import { readXlsxBytes } from '../src/ingest/xlsxCodec';
import { writeXlsxBytes } from '../src/export/xlsxWriter';
import { escapeCsvCell } from '../src/core/security';
import { DEFAULT_CONFIG } from '../src/config/defaults';
import { generateDemoProject, generateSampleCsdbCsv } from '../src/demo/generator';
import { evaluateRules } from '../src/rules/engine';
import { classifyProblemAreas } from '../src/kpi/spatialCluster';
import { buildKmlDocument, validateKmlStructure } from '../src/export/kmlExporter';
import { anonymiseInventory } from '../src/export/anonymiser';
import { packProject, unpackProject } from '../src/core/project';
import { correlateCells } from '../src/correlate/correlator';
import { zipSync, gzipSync, strToU8 } from 'fflate';
import type { Cell, KpiCellSummary, Site } from '../src/model/types';

test('Golden self-test suite (26 checks) passes 100%', () => {
  const results = runGoldenSelfTests();
  assert.ok(results.length >= 26, `Expected >=26 golden checks, got ${results.length}`);
  const failed = results.filter(r => !r.pass);
  assert.equal(failed.length, 0, `Failed golden checks: ${failed.map(f => `${f.name} (exp=${f.expected}, act=${f.actual})`).join('; ')}`);
});

test('Safe AST expression evaluator handles arithmetic, DIV by zero, and null propagation without eval', () => {
  assert.equal(evaluateExpression('100 * DIV(succ, att)', { succ: 98, att: 100 }), 98);
  assert.equal(evaluateExpression('100 * DIV(succ, att)', { succ: 10, att: 0 }), null);
  assert.equal(evaluateExpression('a + b', { a: 5, b: null }), null);
  assert.equal(evaluateExpression('COALESCE(a, 0) + 7', { a: null }), 7);
  assert.equal(evaluateExpression('MIN(10, MAX(3, 5))', {}), 5);
  assert.equal(evaluateExpression('IF(a > 5, 1, 2)', { a: 8 }), 1);
  assert.equal(evaluateExpression('ABS(-12)', {}), 12);
});

test('StreamingXmlTokenizer is chunk-boundary invariant and handles malformed XML & XXE safely', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE raml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<raml version="2.0"><cmData type="actual">
  <header><log dateTime="2026-01-01T00:00:00Z"/></header>
  <managedObject class="MRBTS" version="SBTS24" distName="PLMN-PLMN/MRBTS-100">
    <p name="name">&xxe;Site_A&amp;B</p>
  </managedObject>
  <managedObject class="LNCEL" version="SBTS24" distName="PLMN-PLMN/MRBTS-100/LNBTS-100/LNCEL-1">
    <p name="cellName">SITEA_L18_S1</p>
    <p name="phyCellId">120</p>
  </managedObject>
  <managedObject class="BAD" distName="BROKEN
  <managedObject class="LNCEL" version="SBTS24" distName="PLMN-PLMN/MRBTS-100/LNBTS-100/LNCEL-2">
    <p name="cellName">SITEA_L18_S2</p>
    <p name="phyCellId">121</p>
  </managedObject>
</cmData></raml>`;

  const collect = (chunkSize: number) => {
    const events: string[] = [];
    const tok = new StreamingXmlTokenizer((ev) => {
      if (ev.type === 'open') events.push(`+${ev.name}`);
      else if (ev.type === 'close') events.push(`-${ev.name}`);
    });
    for (let i = 0; i < sampleXml.length; i += chunkSize) {
      tok.push(sampleXml.slice(i, i + chunkSize));
    }
    tok.end();
    return events;
  };

  const fullEvents = collect(sampleXml.length);
  const tinyEvents = collect(3);
  const oddEvents = collect(17);
  assert.deepEqual(tinyEvents, fullEvents, '3-byte chunking must match full-buffer tokenization');
  assert.deepEqual(oddEvents, fullEvents, '17-byte chunking must match full-buffer tokenization');

  const census = runRamlCensus(sampleXml, 'test.xml', sampleXml.length);
  assert.ok(census.totalObjects >= 3);
  const { mos } = loadRamlObjects(sampleXml, census.dumpId);
  assert.ok(mos.some(m => m.dn.endsWith('LNCEL-2')), 'Should recover after malformed managedObject');
  const mrbts = mos.find(m => m.class === 'MRBTS');
  assert.ok(mrbts && !String(mrbts.params.name).includes('root:'), 'Must never expand XXE entity');
});

test('Dump archive extractor supports .xml, .gz, and .zip safely', () => {
  const xml = `<raml><cmData type="actual"><managedObject class="MRBTS" distName="PLMN-PLMN/MRBTS-1"><p name="name">N1</p></managedObject></cmData></raml>`;
  const raw = strToU8(xml);
  const gz = gzipSync(raw);
  const zip = zipSync({ 'dump.xml': raw });

  assert.equal(extractDumpEntries('a.xml', raw).length, 1);
  assert.equal(extractDumpEntries('a.xml.gz', gz).length, 1);
  assert.equal(extractDumpEntries('a.zip', zip).length, 1);
});

test('Nokia RAML extractor resolves NRCELL trackingAreaDN reference and correlates with CSDB', () => {
  const xml = `<?xml version="1.0"?><raml version="2.1"><cmData type="actual">
    <managedObject class="MRBTS" distName="PLMN-PLMN/MRBTS-500"><p name="name">Tower500</p></managedObject>
    <managedObject class="NRBTS" distName="PLMN-PLMN/MRBTS-500/NRBTS-500"><p name="gNBId">500</p></managedObject>
    <managedObject class="NRTA" distName="PLMN-PLMN/MRBTS-500/NRBTS-500/NRTA-1"><p name="trackingAreaId">7701</p></managedObject>
    <managedObject class="NRCELL" distName="PLMN-PLMN/MRBTS-500/NRBTS-500/NRCELL-1">
      <p name="cellName">T500_N78_S1</p>
      <p name="lcrId">1</p>
      <p name="physCellId">42</p>
      <p name="nrarfcnDl">633334</p>
      <p name="trackingAreaDN">PLMN-PLMN/MRBTS-500/NRBTS-500/NRTA-1</p>
    </managedObject>
  </cmData></raml>`;
  const { mos } = loadRamlObjects(xml, 'd1');
  const { dumpCells } = extractDumpEntities(mos);
  assert.equal(dumpCells.length, 1);
  assert.equal(dumpCells[0].nr?.tac, '7701');
  assert.equal(dumpCells[0].nr?.pci, 42);

  const csdbCopy: Cell = {
    ...dumpCells[0],
    source: 'csdb',
    nr: { ...dumpCells[0].nr, pci: 99 }, // intentional mismatch
  };
  const corrs = correlateCells([csdbCopy], dumpCells);
  assert.equal(corrs.length, 1);
  assert.equal(corrs[0].bucket, 'matched_discrepancy');
  assert.ok(corrs[0].diffs.some(d => d.field === 'PCI'));
});

test('Schema Learner accurately maps core fields across dev and held-out styles', () => {
  const styles: Array<'clean' | 'abbreviated' | 'multirow' | 'wide' | 'dms' | 'heldout_1' | 'heldout_2'> = [
    'clean', 'abbreviated', 'multirow', 'wide', 'dms', 'heldout_1', 'heldout_2',
  ];
  for (const style of styles) {
    const csv = generateSampleCsdbCsv(style);
    const table = parseCsvBytes(strToU8(csv), `${style}.csv`);
    const det = detectHeaderAndLayout(table.rows, `${style}.csv`, table.sheetName);
    const res = learnSchema(det.headers, det.dataRows, {
      tech: det.suggestedTech,
      synonyms: DEFAULT_CONFIG.synonyms,
      countryBounds: DEFAULT_CONFIG.countryBounds,
    });
    const mapped = new Set(res.decisions.map(d => d.mappedField).filter(Boolean));
    assert.ok(mapped.size >= 4, `Style "${style}" mapped too few fields (${mapped.size}): ${[...mapped].join(', ')}`);
    if (style === 'dms') {
      assert.equal(det.dataRows[0].length, 8, 'sample_dms.csv must parse into 8 distinct columns');
      assert.ok(mapped.has('lat') && mapped.has('lon'), `DMS style must map both lat & lon, got: ${[...mapped].join(', ')}`);
    }
  }
});

test('Pure-TS XLSX roundtrip preserves values and CSV formula-injection escaping works', () => {
  assert.equal(escapeCsvCell('=cmd|"/C calc"!A0'), `"'=cmd|""/C calc""!A0"`);
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), `'+SUM(A1:A2)`);

  const bytes = writeXlsxBytes([
    {
      name: 'Summary',
      headers: ['Site', 'PCI', 'FormulaTest'],
      rows: [
        ['DXB101', 120, '=HYPERLINK("http://evil")'],
        ['DXB102', 121, 'normal text'],
      ],
    },
  ]);
  const tables = readXlsxBytes(bytes, 'roundtrip.xlsx');
  assert.equal(tables.length, 1);
  assert.equal(tables[0].sheetName, 'Summary');
  assert.equal(tables[0].rows[1][0], 'DXB101');
  assert.equal(tables[0].rows[1][1], '120');
  assert.ok(tables[0].rows[1][2].startsWith("'="), 'Formula text must be neutralized');
});

test('Clean demo has ZERO S/D rule findings; Faulty demo detects injected faults and 6-site Area', () => {
  const clean = generateDemoProject('clean', 48, DEFAULT_CONFIG);
  const cleanEval = evaluateRules(clean.sites, clean.cells, clean.relations, DEFAULT_CONFIG);
  const sdViolations = cleanEval.violations.filter(v => v.basis === 'S' || v.basis === 'D');
  assert.equal(
    sdViolations.length,
    0,
    `Clean demo must have 0 S/D findings, got ${sdViolations.length}: ${sdViolations.slice(0, 6).map(v => `${v.ruleId}:${v.message}`).join(' | ')}`
  );

  const faulty = generateDemoProject('faulty', 48, DEFAULT_CONFIG);
  assert.ok(faulty.violations.length > 0, 'Faulty demo must detect rule violations');
  assert.ok(faulty.violations.some(v => v.basis === 'S'), 'Faulty demo must include basis-S findings');
  assert.ok(faulty.problemAreas.some(a => a.spatialClass === 'Area'), `Faulty demo should classify a 6-site Area, got: ${faulty.problemAreas.map(a => a.spatialClass).join(', ')}`);
});

test('False-area test: 2 degraded sites inside a dense 10-site cluster are NOT classified as Area', () => {
  const sites: Site[] = [];
  const cells: Cell[] = [];
  const summaries: KpiCellSummary[] = [];
  for (let i = 0; i < 10; i++) {
    const lat = 25.20 + (i % 5) * 0.002;
    const lon = 55.27 + Math.floor(i / 5) * 0.002;
    const siteKey = `SITE:S${i}`;
    sites.push({
      siteKey, siteCode: `S${i}`, siteName: `Site ${i}`, lat, lon,
      region: 'R', cluster: 'C', city: 'Dubai', siteType: 'macro', nodes: [],
    });
    const cellKey = `4G:10${i}:1`;
    cells.push({
      cellKey, nodeKey: `NODE:10${i}`, siteKey, sectorKey: `${siteKey}:1`, tech: '4G',
      cellName: `S${i}_C1`, localCellId: '1', band: 'B3', carrierLabel: 'L1800',
      adminState: 'Unlocked', operState: 'Enabled', plmnList: [], azimuthDeg: 0,
      isOmni: false, isIndoor: false, beamwidthDeg: 65, mechTiltDeg: 2, elecTiltDeg: 4,
      totalTiltDeg: 6, heightAglM: 30, antennaModel: 'ANT', siteCode: `S${i}`,
      lat, lon, cluster: 'C', region: 'R', city: 'Dubai', siteType: 'macro', source: 'csdb',
      provenance: { csdb: { file: 'synthetic.csv', row: i + 2, importVersion: 1 } },
    });
    summaries.push({
      cellKey, kpiId: 'LTE_CSSR', value: i < 2 ? 91.0 : 99.5,
      numSum: i < 2 ? 910 : 995, denSum: 1000, failures: i < 2 ? 90 : 5, samples: 1000,
      weighted: true, status: i < 2 ? 'critical' : 'good',
      baseline: 99.5, robustZ: i < 2 ? -6.0 : 0,
      degradedPeriods: i < 2 ? 5 : 0, totalPeriods: 7,
      persistence: i < 2 ? 'chronic' : 'healthy',
      detectorHits: i < 2 ? ['absolute', 'statistical'] : [],
    });
  }
  const areas = classifyProblemAreas(sites, cells, summaries, DEFAULT_CONFIG.kpiCatalog);
  assert.ok(!areas.some(a => a.spatialClass === 'Area'), `Dense healthy cluster with 2 bad sites must not be Area: ${JSON.stringify(areas.map(a => a.spatialClass))}`);
});

test('KML exporter emits valid OGC KML 2.2 (both Pro and Web-safe profiles)', () => {
  const faulty = generateDemoProject('faulty', 18, DEFAULT_CONFIG);
  const kmlPro = buildKmlDocument(
    faulty.sites, faulty.cells, faulty.kpiSummaries, faulty.worstCells, faulty.problemAreas, faulty.violations,
    {
      profile: 'pro', radiusMode: 'adaptive', palette: 'traffic', topN: 10,
      kpiId: DEFAULT_CONFIG.kpiCatalog[0].id, projectName: 'Test', periodLabel: 'Last 7d',
      includeTechs: ['3G', '4G', '5G'], includeProblemAreas: true, includeViolations: true,
      includeNeighbors: false, includeLabels: true,
    },
    DEFAULT_CONFIG.kpiCatalog, true
  );
  const kmlWeb = buildKmlDocument(
    faulty.sites, faulty.cells, faulty.kpiSummaries, faulty.worstCells, faulty.problemAreas, faulty.violations,
    {
      profile: 'web_safe', radiusMode: 'adaptive', palette: 'colorblind', topN: 10,
      kpiId: DEFAULT_CONFIG.kpiCatalog[0].id, projectName: 'Test', periodLabel: 'Last 7d',
      includeTechs: ['3G', '4G', '5G'], includeProblemAreas: true, includeViolations: true,
      includeNeighbors: false, includeLabels: true,
    },
    DEFAULT_CONFIG.kpiCatalog, false
  );
  assert.equal(validateKmlStructure(kmlPro.kml).valid, true, validateKmlStructure(kmlPro.kml).errors.join('; '));
  assert.equal(validateKmlStructure(kmlWeb.kml).valid, true, validateKmlStructure(kmlWeb.kml).errors.join('; '));
  assert.ok(!kmlWeb.kml.includes('<ScreenOverlay>'), 'Web-safe KML profile must omit ScreenOverlays');
});

test('Anonymiser removes original site codes and coordinates; .rnisproj pack/unpack roundtrips with SHA-256 verification', async () => {
  const proj = generateDemoProject('faulty', 12, DEFAULT_CONFIG);
  const origCode = proj.sites[0].siteCode;
  const origCell = proj.cells[0].cellName;
  const anon = anonymiseInventory(proj.sites, proj.cells);
  assert.ok(!anon.csv.includes(origCode), 'Anonymised CSV must not contain original site code');
  assert.ok(!anon.csv.includes(origCell), 'Anonymised CSV must not contain original cell name');
  assert.equal(anon.siteMapCount, proj.sites.length);

  const bytes = await packProject(proj, DEFAULT_CONFIG, { mode: 'full' });
  const unpacked = await unpackProject(bytes);
  assert.equal(unpacked.integrityOk, true);
  assert.equal(unpacked.warnings.length, 0);
  assert.equal(unpacked.state.sites.length, proj.sites.length);
  assert.equal(unpacked.state.cells.length, proj.cells.length);
});
