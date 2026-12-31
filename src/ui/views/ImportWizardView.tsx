import React, { useState } from 'react';
import { Upload, CheckCircle2, AlertCircle, Save } from 'lucide-react';
import { parseCsvBytes, type ParsedTable } from '../../ingest/csv';
import { readXlsxBytes } from '../../ingest/xlsxCodec';
import { detectHeaderAndLayout, type HeaderDetectionResult } from '../../ingest/headerDetector';
import { headerFingerprint, learnSchema, type ColumnMappingDecision } from '../../learn/learner';
import { extractDumpEntries } from '../../dump/archive';
import { buildParamResolver, extractDumpEntities, loadRamlObjects, mergeManagedObjects, runRamlCensus } from '../../dump/nokiaRaml';
import { correlateCells } from '../../correlate/correlator';
import { generateSampleCsdbCsv } from '../../demo/generator';
import { checkCoordinateBounds, normalizeAzimuth, normalizeId, normalizeState, normalizeTilt, parseCoordinate } from '../../model/identifiers';
import { earfcnToFreqMHz, nrArfcnToFreqMHz } from '../../model/bands';
import { uid } from '../../core/security';
import type { RnisConfig } from '../../config/defaults';
import type { Cell, DumpMetadata, ImportTemplate, KpiSeriesPoint, ProjectState, Sector, Site, Tech } from '../../model/types';

interface ImportWizardViewProps {
  project: ProjectState;
  config: RnisConfig;
  onUpdateProject: (updater: (prev: ProjectState) => ProjectState) => void;
  onLog: (action: string, detail: string) => void;
}

const CANONICAL_FIELDS = [
  'siteCode', 'siteName', 'mrbtsId', 'wbtsId', 'cellName', 'localCellId',
  'tech', 'band', 'carrierLabel', 'lat', 'lon', 'azimuthDeg', 'mechTiltDeg',
  'elecTiltDeg', 'totalTiltDeg', 'heightAglM', 'antennaModel', 'beamwidthDeg',
  'pci', 'earfcnDl', 'dlBwMHz', 'tac', 'rsi', 'zczc', 'region', 'cluster',
  'city', 'siteType', 'sectorId', 'adminState', 'enbId', 'gnbId', 'rncId', 'pMaxDbm', 'time',
];

export const ImportWizardView: React.FC<ImportWizardViewProps> = ({ project, config, onUpdateProject, onLog }) => {
  const [mode, setMode] = useState<'csdb' | 'dump' | 'kpi'>('csdb');
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // CSDB staging state
  const [tables, setTables] = useState<ParsedTable[]>([]);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [layout, setLayout] = useState<HeaderDetectionResult | null>(null);
  const [decisions, setDecisions] = useState<ColumnMappingDecision[]>([]);
  const [techTag, setTechTag] = useState<Tech | 'Mixed'>('4G');
  const [templateName, setTemplateName] = useState('');
  const [fileName, setFileName] = useState('');
  const [flipTilt, setFlipTilt] = useState(false);

  // Dump staging state
  const [dumpCensus, setDumpCensus] = useState<DumpMetadata | null>(null);
  const [dumpXml, setDumpXml] = useState('');
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set());

  // KPI staging state
  const [kpiPctScale, setKpiPctScale] = useState<'0-100' | '0-1'>('0-100');
  const [kpiTimeZone, setKpiTimeZone] = useState(config.defaultTimeZone);

  const runLearnerOnTable = (tbl: ParsedTable, fName: string) => {
    const det = detectHeaderAndLayout(tbl.rows, fName, tbl.sheetName);
    setLayout(det);
    setTechTag(det.suggestedTech);
    const { decisions: decs, matchedTemplate, templateMatchType } = learnSchema(det.headers, det.dataRows, {
      tech: det.suggestedTech,
      synonyms: config.synonyms,
      userSynonyms: project.userSynonyms,
      countryBounds: config.countryBounds,
      templates: project.templates,
    });
    setDecisions(decs);
    if (matchedTemplate) {
      setStatusMsg(`Template "${matchedTemplate.name}" matched (${templateMatchType}).`);
    } else {
      setStatusMsg(`Detected ${det.headers.length} columns, ${det.dataRows.length} data rows (${det.suggestedTech}).`);
    }
  };

  const handleFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = ev.target.files;
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setStatusMsg(null);
    const file = fileList[0];
    setFileName(file.name);

    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();

      if (mode === 'dump') {
        const entries = extractDumpEntries(file.name, buf);
        if (entries.length === 0) throw new Error('No XML entries found in archive.');
        const xmlText = new TextDecoder('utf-8').decode(entries[0].bytes);
        const census = runRamlCensus(xmlText, entries[0].name, entries[0].bytes.byteLength);
        setDumpCensus(census);
        setDumpXml(xmlText);
        const keyClasses = new Set(census.classes.filter(c => c.category !== 'other').map(c => c.className));
        setSelectedClasses(keyClasses.size ? keyClasses : new Set(census.classes.map(c => c.className)));
        setStatusMsg(`Census complete: ${census.totalObjects.toLocaleString()} managed objects across ${census.classes.length} classes.`);
        return;
      }

      if (lower.endsWith('.xls') || lower.endsWith('.xlsb')) {
        throw new Error('Legacy binary .xls/.xlsb is not supported in the offline pure-TS reader. Save as .xlsx or .csv first.');
      }

      let parsed: ParsedTable[];
      if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
        parsed = readXlsxBytes(buf, file.name);
      } else {
        parsed = [parseCsvBytes(buf, file.name)];
      }
      setTables(parsed);
      setSelectedSheetIdx(0);
      runLearnerOnTable(parsed[0], file.name);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleLoadSampleStyle = (style: 'clean' | 'abbreviated' | 'multirow' | 'wide' | 'dms') => {
    setError(null);
    const csv = generateSampleCsdbCsv(style);
    const bytes = new TextEncoder().encode(csv);
    const tbl = parseCsvBytes(bytes, `sample_${style}.csv`);
    setFileName(`sample_${style}.csv`);
    setTables([tbl]);
    setSelectedSheetIdx(0);
    runLearnerOnTable(tbl, `sample_${style}.csv`);
  };

  const updateMapping = (colIdx: number, newField: string) => {
    setDecisions(prev => prev.map(d => d.columnIndex === colIdx ? {
      ...d,
      mappedField: newField || null,
      status: newField ? 'accepted' : 'unmapped',
      reason: newField ? 'Manually mapped by user (raises synonym weight).' : 'Unmapped by user.',
    } : d));
  };

  const saveTemplate = () => {
    if (!layout) return;
    const name = templateName.trim() || `Template ${fileName}`;
    const mapping: Record<string, string> = {};
    for (const d of decisions) {
      if (d.mappedField) mapping[d.header] = d.mappedField;
    }
    const tmpl: ImportTemplate = {
      id: uid('tmpl'),
      name,
      headers: layout.headers,
      fingerprint: headerFingerprint(layout.headers),
      mapping,
      tech: techTag,
      createdAt: new Date().toISOString(),
    };
    onUpdateProject(prev => ({ ...prev, templates: [...prev.templates, tmpl], isDirty: true }));
    onLog('TEMPLATE_SAVED', `Saved CSDB mapping template "${name}".`);
    setStatusMsg(`Template "${name}" saved. Future exact-match files will auto-apply it.`);
    setTemplateName('');
  };

  const commitCsdb = () => {
    if (!layout) return;
    const colMap = new Map<string, number>();
    for (const d of decisions) {
      if (d.mappedField) colMap.set(d.mappedField, d.columnIndex);
    }
    const val = (row: string[], field: string) => {
      const idx = colMap.get(field);
      return idx !== undefined ? String(row[idx] ?? '').trim() : '';
    };

    const newSites: Site[] = [...project.sites];
    const newSectors: Sector[] = [...project.sectors];
    const newCells: Cell[] = [...project.cells];
    const siteByCode = new Map(newSites.map(s => [s.siteCode.toUpperCase(), s]));
    let added = 0;
    let updated = 0;
    let warnings = 0;

    layout.dataRows.forEach((row, rIdx) => {
      const siteCode = normalizeId(val(row, 'siteCode'));
      const cellName = val(row, 'cellName') || `${siteCode}_C${rIdx + 1}`;
      if (!siteCode && !cellName) return;

      const lat = parseCoordinate(val(row, 'lat'));
      const lon = parseCoordinate(val(row, 'lon'));
      const boundCheck = checkCoordinateBounds(lat, lon, config.countryBounds);
      if (!boundCheck.valid) warnings++;

      const mrbtsId = normalizeId(val(row, 'mrbtsId'));
      const wbtsId = normalizeId(val(row, 'wbtsId'));
      const rawTech = val(row, 'tech').toUpperCase();
      const tech: Tech = rawTech.includes('5G') || rawTech.includes('NR') ? '5G'
        : rawTech.includes('3G') || rawTech.includes('UMTS') ? '3G'
          : rawTech.includes('2G') || rawTech.includes('GSM') ? '2G'
            : (techTag === 'Mixed' ? '4G' : techTag);

      const azRes = normalizeAzimuth(val(row, 'azimuthDeg'), config.azimuthDeclinationDeg);
      if (azRes.missing) warnings++;

      let site = siteByCode.get(siteCode.toUpperCase());
      if (!site) {
        site = {
          siteKey: `SITE:${siteCode || cellName}`,
          siteCode: siteCode || cellName,
          siteName: val(row, 'siteName') || siteCode || cellName,
          lat, lon,
          region: val(row, 'region') || 'Imported',
          cluster: val(row, 'cluster') || 'Imported',
          city: val(row, 'city') || '',
          siteType: 'macro',
          nodes: mrbtsId ? [{ nodeKey: `NODE:${mrbtsId}`, mrbtsId, techs: [tech] }] : [],
          swapSuggested: boundCheck.swapSuggested,
          coordIssue: boundCheck.issue,
        };
        newSites.push(site);
        siteByCode.set(site.siteCode.toUpperCase(), site);
      }

      const lcr = normalizeId(val(row, 'localCellId')) || String(rIdx + 1);
      const earfcnNum = Number(val(row, 'earfcnDl')) || null;
      const pciNum = val(row, 'pci') !== '' ? Number(val(row, 'pci')) : null;
      const band = val(row, 'band') || (tech === '5G' ? 'n78' : tech === '3G' ? 'U2100' : (earfcnNum ? earfcnToFreqMHz(earfcnNum)?.band || 'B3' : 'B3'));
      const cellKey = `${tech}:${mrbtsId || wbtsId || site.siteCode}:${lcr}`;

      const cellObj: Cell = {
        cellKey,
        nodeKey: `NODE:${mrbtsId || wbtsId || site.siteCode}`,
        siteKey: site.siteKey,
        sectorKey: `${site.siteKey}:S${val(row, 'sectorId') || rIdx + 1}`,
        tech,
        cellName,
        localCellId: lcr,
        band,
        carrierLabel: val(row, 'carrierLabel') || band,
        adminState: normalizeState(val(row, 'adminState')),
        operState: 'Enabled',
        plmnList: [],
        azimuthDeg: azRes.azimuthDeg,
        isOmni: azRes.isOmni,
        isIndoor: false,
        beamwidthDeg: Number(val(row, 'beamwidthDeg')) || 65,
        mechTiltDeg: normalizeTilt(val(row, 'mechTiltDeg'), flipTilt),
        elecTiltDeg: normalizeTilt(val(row, 'elecTiltDeg'), flipTilt),
        totalTiltDeg: normalizeTilt(val(row, 'totalTiltDeg'), flipTilt),
        heightAglM: Number(val(row, 'heightAglM')) || null,
        antennaModel: val(row, 'antennaModel'),
        mrbtsId: mrbtsId || undefined,
        wbtsId: wbtsId || undefined,
        siteCode: site.siteCode,
        lat: site.lat,
        lon: site.lon,
        cluster: site.cluster,
        region: site.region,
        city: site.city,
        siteType: 'macro',
        source: 'csdb',
        lte: tech === '4G' ? { pci: pciNum, earfcnDl: earfcnNum, dlFreqMHz: earfcnNum ? earfcnToFreqMHz(earfcnNum)?.freqMHz ?? null : null, tac: val(row, 'tac') || null, rsi: val(row, 'rsi') !== '' ? Number(val(row, 'rsi')) : null, zczc: val(row, 'zczc') !== '' ? Number(val(row, 'zczc')) : null } : undefined,
        nr: tech === '5G' ? { pci: pciNum, arfcnDl: earfcnNum, dlFreqMHz: earfcnNum ? nrArfcnToFreqMHz(earfcnNum) : null, tac: val(row, 'tac') || null } : undefined,
        umts: tech === '3G' ? { psc: pciNum, uarfcnDl: earfcnNum, lac: val(row, 'tac') || null } : undefined,
        provenance: { csdb: { file: fileName, sheet: tables[selectedSheetIdx]?.sheetName, row: rIdx + 2, importVersion: 1 } },
      };

      const existingIdx = newCells.findIndex(c => c.cellKey === cellKey);
      if (existingIdx >= 0) {
        newCells[existingIdx] = { ...newCells[existingIdx], ...cellObj };
        updated++;
      } else {
        newCells.push(cellObj);
        added++;
      }
    });

    onUpdateProject(prev => ({
      ...prev,
      sites: newSites,
      sectors: newSectors,
      cells: newCells,
      isDirty: true,
      resultsStale: true,
      sources: [
        ...prev.sources,
        {
          id: uid('src'), type: 'csdb', fileName, tech: techTag, rowsOrObjects: added + updated,
          importedAt: new Date().toISOString(), version: prev.sources.length + 1, warnings: [],
          quality: { source: 'CSDB', completeness: Math.max(50, 100 - warnings * 3), validity: Math.max(50, 100 - warnings * 4), uniqueness: 100, consistency: 95, overall: Math.max(50, 100 - warnings * 3), reasons: warnings ? [`${warnings} coordinate/azimuth warning(s) flagged.`] : ['All rows valid.'] },
        },
      ],
    }));
    onLog('CSDB_IMPORTED', `${fileName}: added ${added}, updated ${updated} cells (${warnings} warnings).`);
    setStatusMsg(`Committed ${added} new and ${updated} updated cells from ${fileName}.`);
  };

  const commitDump = () => {
    if (!dumpCensus || !dumpXml) return;
    const { mos, malformedOffsets } = loadRamlObjects(dumpXml, dumpCensus.dumpId, selectedClasses);
    const { merged, conflicts } = mergeManagedObjects(project.mos, mos);
    const { dumpCells, dumpRelations } = extractDumpEntities(mos);
    const resolver = buildParamResolver(merged, config.paramDictionaryNokia);

    onUpdateProject(prev => {
      const nextCorrs = prev.cells.length > 0 ? correlateCells(prev.cells, dumpCells, { tiltToleranceDeg: config.ruleParams.tiltToleranceDeg }) : prev.correlations;
      return {
        ...prev,
        mos: merged,
        relations: [...prev.relations, ...dumpRelations],
        correlations: nextCorrs,
        dumps: [...prev.dumps, { ...dumpCensus, malformedOffsets, classes: dumpCensus.classes.map(c => ({ ...c, loaded: selectedClasses.has(c.className) })) }],
        paramResolver: resolver,
        isDirty: true,
        resultsStale: true,
        sources: [...prev.sources, { id: uid('src'), type: 'dump', fileName: dumpCensus.fileName, tech: 'Mixed', rowsOrObjects: mos.length, importedAt: new Date().toISOString(), version: prev.sources.length + 1, warnings: conflicts }],
      };
    });
    onLog('DUMP_IMPORTED', `${dumpCensus.fileName}: loaded ${mos.length} MOs, extracted ${dumpCells.length} cells, ${dumpRelations.length} relations.`);
    setStatusMsg(`Loaded ${mos.length.toLocaleString()} managed objects from ${dumpCensus.fileName} (${dumpCells.length} cells extracted). Check Dump Explorer & Correlation.`);
  };

  const commitKpi = () => {
    if (!layout) return;
    const headers = layout.headers;
    const timeIdx = headers.findIndex(h => /time|date|period|ts/i.test(h));
    const cellIdx = headers.findIndex(h => /cell|lncel|nrcell|wcel|name/i.test(h));
    if (cellIdx < 0) {
      setError('Could not locate a Cell Name column in KPI file.');
      return;
    }
    const cellByName = new Map(project.cells.map(c => [c.cellName.toUpperCase(), c]));
    const pts: KpiSeriesPoint[] = [];
    const unmatched: ProjectState['unmatchedKpiRows'] = [];
    const kpiCols = headers.map((h, i) => ({ h, i })).filter(x => x.i !== timeIdx && x.i !== cellIdx);

    layout.dataRows.forEach((row, rIdx) => {
      const cName = String(row[cellIdx] ?? '').trim();
      const cell = cellByName.get(cName.toUpperCase());
      if (!cell) {
        unmatched.push({ file: fileName, row: rIdx + 2, cellKey: cName, reason: 'No matching cell in project inventory' });
        return;
      }
      const ts = timeIdx >= 0 && row[timeIdx] ? String(row[timeIdx]) : new Date().toISOString();
      for (const col of kpiCols) {
        const raw = String(row[col.i] ?? '').trim();
        if (raw === '') continue;
        let numVal = Number(raw.replace(',', '.'));
        if (!Number.isFinite(numVal)) continue;
        if (kpiPctScale === '0-1' && numVal <= 1) numVal *= 100;
        const catalogMatch = config.kpiCatalog.find(k => col.h.toUpperCase().includes(k.id) || k.name.toLowerCase() === col.h.toLowerCase());
        pts.push({ ts, cellKey: cell.cellKey, kpiId: catalogMatch?.id || col.h, value: numVal, samples: 100 });
      }
    });

    onUpdateProject(prev => ({
      ...prev,
      kpiRawPoints: [...prev.kpiRawPoints, ...pts],
      unmatchedKpiRows: [...prev.unmatchedKpiRows, ...unmatched],
      isDirty: true,
      resultsStale: true,
      sources: [...prev.sources, { id: uid('src'), type: 'kpi', fileName, tech: techTag, rowsOrObjects: pts.length, importedAt: new Date().toISOString(), version: prev.sources.length + 1, warnings: [] }],
    }));
    onLog('KPI_IMPORTED', `${fileName}: imported ${pts.length} points (${unmatched.length} unmatched rows preserved, TZ ${kpiTimeZone}).`);
    setStatusMsg(`Imported ${pts.length.toLocaleString()} KPI points (${unmatched.length} unmatched rows logged).`);
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Import Wizard</h1>
          <p className="text-xs text-slate-500">All parsing runs locally in the browser with zero network calls.</p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded">
          {(['csdb', 'dump', 'kpi'] as const).map(m => (
            <button
              key={m}
              onClick={() => { setMode(m); setError(null); setStatusMsg(null); setLayout(null); setDumpCensus(null); }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${mode === m ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              {m === 'csdb' ? 'CSDB (Excel/CSV)' : m === 'dump' ? 'Nokia RAML Dump' : 'OSS KPIs'}
            </button>
          ))}
        </div>
      </div>

      {/* Upload Drop Zone */}
      <div className="p-6 bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="space-y-1 text-center sm:text-left">
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {mode === 'csdb' && 'Select CSDB file (.xlsx, .xlsm, .csv)'}
            {mode === 'dump' && 'Select Nokia RAML dump (.xml, .xml.gz, .zip)'}
            {mode === 'kpi' && 'Select OSS KPI export (.csv, .xlsx)'}
          </div>
          <div className="text-xs text-slate-500">
            {mode === 'csdb' && 'Detects header row, multi-row merged headers, wide sector layouts, and DMS coordinates.'}
            {mode === 'dump' && 'Two-pass streaming parser: census first, then load selected object classes.'}
            {mode === 'kpi' && 'Preserves null vs 0 and logs unmatched cell rows.'}
          </div>
        </div>
        <label className="h-9 px-4 bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white text-xs font-medium rounded flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0">
          <Upload className="w-3.5 h-3.5" />
          <span>Choose File</span>
          <input
            type="file"
            className="hidden"
            accept={mode === 'dump' ? '.xml,.gz,.zip' : '.csv,.xlsx,.xlsm,.xls,.xlsb'}
            onChange={handleFileUpload}
          />
        </label>
      </div>

      {mode === 'csdb' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Try synthetic CSDB header style:</span>
          {(['clean', 'abbreviated', 'multirow', 'wide', 'dms'] as const).map(st => (
            <button key={st} onClick={() => handleLoadSampleStyle(st)} className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
              {st}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="p-3 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {statusMsg}
        </div>
      )}

      {/* CSDB Schema Learner mapping screen */}
      {mode === 'csdb' && layout && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden space-y-0">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Schema Learner Mapping</span>
              {tables.length > 1 && (
                <select
                  value={selectedSheetIdx}
                  onChange={(e) => { const idx = Number(e.target.value); setSelectedSheetIdx(idx); runLearnerOnTable(tables[idx], fileName); }}
                  className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800"
                >
                  {tables.map((t, i) => <option key={i} value={i}>{t.sheetName}</option>)}
                </select>
              )}
              <select value={techTag} onChange={e => setTechTag(e.target.value as Tech | 'Mixed')} className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
                <option value="Mixed">Mixed</option><option value="2G">2G</option><option value="3G">3G</option><option value="4G">4G</option><option value="5G">5G</option>
              </select>
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <input type="checkbox" checked={flipTilt} onChange={e => setFlipTilt(e.target.checked)} /> Flip tilt sign
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={templateName}
                onChange={e => setTemplateName(e.target.value)}
                placeholder="Template name"
                className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 text-xs w-36"
              />
              <button onClick={saveTemplate} className="h-7 px-2.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1">
                <Save className="w-3 h-3" /> Save Template
              </button>
              <button onClick={commitCsdb} className="h-7 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium">
                Commit Import
              </button>
            </div>
          </div>

          {layout.isWideSectorLayout && (
            <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs border-b border-amber-200 dark:border-amber-900">
              Wide sector layout detected (repeated columns: {layout.repeatedSectorGroups.join(', ')}). Review mapping before commit.
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Source Column</th>
                  <th className="px-3 py-2 text-left font-medium">Sample Values</th>
                  <th className="px-3 py-2 text-left font-medium">Canonical Field</th>
                  <th className="px-3 py-2 text-right font-medium">Confidence</th>
                  <th className="px-3 py-2 text-left font-medium">Why this mapping?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {decisions.map((d) => (
                  <tr key={d.columnIndex}>
                    <td className="px-3 py-2 font-mono font-medium text-slate-900 dark:text-slate-100">{d.header}</td>
                    <td className="px-3 py-2 text-slate-500 font-mono text-[11px] truncate max-w-[200px]">{d.profile.sampleValues.slice(0, 3).join(', ')}</td>
                    <td className="px-3 py-2">
                      <select
                        aria-label={`Map column ${d.header}`}
                        value={d.mappedField || ''}
                        onChange={(e) => updateMapping(d.columnIndex, e.target.value)}
                        className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-xs"
                      >
                        <option value="">-- Unmapped --</option>
                        {CANONICAL_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums font-medium ${d.status === 'accepted' ? 'text-emerald-600 dark:text-emerald-400' : d.status === 'ambiguous' ? 'text-red-600 dark:text-red-400' : d.status === 'suggested' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                      {Math.round(d.confidence * 100)}%
                    </td>
                    <td className="px-3 py-2 text-[11px] text-slate-500">{d.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Dump Census screen */}
      {mode === 'dump' && dumpCensus && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <div>
              <span className="font-semibold text-slate-900 dark:text-slate-100">Dump Census: {dumpCensus.fileName}</span>
              <span className="text-slate-500 ml-2">type={dumpCensus.cmDataType} · {dumpCensus.totalObjects.toLocaleString()} MOs</span>
            </div>
            <button onClick={commitDump} className="h-7 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium">
              Load Selected Classes ({selectedClasses.size})
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left font-medium w-10">Load</th>
                  <th className="px-3 py-2 text-left font-medium">Class</th>
                  <th className="px-3 py-2 text-left font-medium">Category</th>
                  <th className="px-3 py-2 text-right font-medium">Count</th>
                  <th className="px-3 py-2 text-left font-medium">Versions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {dumpCensus.classes.map(c => (
                  <tr key={c.className}>
                    <td className="px-3 py-1.5">
                      <input
                        type="checkbox"
                        checked={selectedClasses.has(c.className)}
                        onChange={(e) => {
                          const next = new Set(selectedClasses);
                          if (e.target.checked) next.add(c.className); else next.delete(c.className);
                          setSelectedClasses(next);
                        }}
                      />
                    </td>
                    <td className="px-3 py-1.5 font-mono font-medium">{c.className}</td>
                    <td className="px-3 py-1.5 text-slate-500">{c.category}</td>
                    <td className="px-3 py-1.5 text-right">{c.count.toLocaleString()}</td>
                    <td className="px-3 py-1.5 text-slate-500 font-mono text-[11px]">{c.versions.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* KPI Commit bar */}
      {mode === 'kpi' && layout && (
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span>Rows detected: <strong className="tabular-nums">{layout.dataRows.length.toLocaleString()}</strong></span>
            <label className="flex items-center gap-1.5">
              Percent scale:
              <select value={kpiPctScale} onChange={e => setKpiPctScale(e.target.value as '0-100' | '0-1')} className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
                <option value="0-100">0–100</option><option value="0-1">0–1 (multiply ×100)</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              Time zone:
              <input value={kpiTimeZone} onChange={e => setKpiTimeZone(e.target.value)} className="h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 w-32" />
            </label>
          </div>
          <button onClick={commitKpi} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium">
            Import KPI Rows
          </button>
        </div>
      )}
    </div>
  );
};
