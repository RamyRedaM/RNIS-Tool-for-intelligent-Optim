import React, { useMemo, useState, useRef } from 'react';
import { AlertCircle, CheckCircle2, Save, Upload, X } from 'lucide-react';
import { parseCsvBytes, type ParsedTable } from '../../ingest/csv';
import { detectHeaderAndLayout } from '../../ingest/headerDetector';
import { headerFingerprint, normalizeHeader, type ColumnMappingDecision } from '../../learn/learner';
import { recogniseSheet, usefulSheets } from '../../learn/recognise';
import { checkData, describeChecks, type CheckedSheet } from '../../learn/dataCheck';
import { DataCheckPanel } from '../components/DataCheckPanel';
import { checkMapping, isValidTimeZone, suggestKpiRoles, unpivotWideRows, type CsdbStage, type KpiReport, type KpiRole, type KpiStage } from '../../core/pipeline';
import { generateSampleCsdbCsv } from '../../demo/generator';
import { uid } from '../../core/security';
import type { RnisConfig } from '../../config/defaults';
import type { Commands } from '../../worker/commands';
import type { DumpMetadata, ImportTemplate, Issue, ProjectState, Tech } from '../../model/types';
import type { ViewId } from '../types';

export type RunJob = <K extends keyof Commands>(title: string, cmd: K, payload: Parameters<Commands[K]>[0]) => Promise<Awaited<ReturnType<Commands[K]>> | null>;

interface ImportWizardViewProps {
  project: ProjectState;
  config: RnisConfig;
  run: RunJob;
  onCommit: (p: ProjectState, action: string, detail: string) => Promise<void>;
  onUpdateProject: (updater: (prev: ProjectState) => ProjectState) => void;
  onNavigate: (v: ViewId) => void;
}

const CANONICAL_FIELDS = [
  'siteCode', 'siteName', 'mrbtsId', 'wbtsId', 'enbId', 'gnbId', 'rncId', 'cellName', 'localCellId', 'eci', 'sectorId',
  'tech', 'band', 'carrierLabel', 'lat', 'lon', 'azimuthDeg', 'mechTiltDeg', 'elecTiltDeg', 'totalTiltDeg', 'heightAglM',
  'antennaModel', 'beamwidthDeg', 'pci', 'earfcnDl', 'ssbArfcn', 'dlBwMHz', 'tac', 'rsi', 'zczc', 'bsic', 'pMaxDbm', 'cpichDbm', 'plannedRadiusKm', 'taP95Km', 'region', 'cluster', 'city', 'siteType', 'adminState',
];

interface CsdbFile {
  id: string; fileName: string; tables: ParsedTable[]; sheet: number; wide: boolean; canWide: boolean;
  headers: string[]; rows: string[][]; rowIndex?: number[]; firstDataRow: number; decisions: ColumnMappingDecision[]; tech: Tech | 'Mixed'; flipTilt: boolean; notes: string[]; checkChoice?: Record<string, boolean>;
}
interface KpiFile extends KpiStage { id: string }

const btn = 'h-7 px-2.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800';
const sel = 'h-7 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-xs';
const primary = 'h-7 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium disabled:opacity-40';

export const ImportWizardView: React.FC<ImportWizardViewProps> = ({ project, config, run, onCommit, onUpdateProject, onNavigate }) => {
  const [mode, setMode] = useState<'csdb' | 'dump' | 'kpi'>('csdb');
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);

  const [csdb, setCsdb] = useState<CsdbFile[]>([]);
  const [active, setActive] = useState(0);
  const [templateName, setTemplateName] = useState('');

  const [dumpFiles, setDumpFiles] = useState<File[]>([]);
  const [metas, setMetas] = useState<DumpMetadata[]>([]);
  const [classes, setClasses] = useState<Set<string>>(new Set());

  const [kpi, setKpi] = useState<KpiFile[]>([]);
  const [kpiReports, setKpiReports] = useState<(KpiReport & { fileName: string })[]>([]);

  const reset = () => { setErrors([]); setStatus(null); setIssues([]); setKpiReports([]); };

  const learn = (base: Pick<CsdbFile, 'id' | 'fileName' | 'tables' | 'sheet' | 'flipTilt'>, choice: { wide?: boolean | null; tech?: Tech | 'Mixed' } = {}): CsdbFile =>
    ({ ...base, ...recogniseSheet(base.tables[base.sheet], base.fileName, config, project, choice) });

  const openFiles = async (files: File[]) => {
    if (!files.length) return;
    reset();
    if (mode === 'dump') {
      const res = await run('Scan dump', 'dumpCensus', { files });
      if (!res) return;
      setErrors(res.errors);
      setMetas(res.metas); setDumpFiles(files);
      const all = res.metas.flatMap(m => m.classes);
      const key = new Set(all.filter(c => c.category !== 'other').map(c => c.className));
      setClasses(key.size ? key : new Set(all.map(c => c.className)));
      if (!res.metas.length && !res.errors.length) setErrors(['No XML file was found.']);
      return;
    }
    const res = await run('Read files', 'readTables', { files });
    if (!res) return;
    const bad = res.filter(r => r.error).map(r => `${r.fileName}: ${r.error}`);
    const good = res.filter(r => r.tables.length);
    try {
      if (mode === 'csdb') {
        setCsdb(good.flatMap(g => usefulSheets(g.tables, i => recogniseSheet(g.tables[i], g.fileName, config, project)).map(u => ({ id: uid('f'), fileName: g.fileName, tables: g.tables, sheet: u.sheet, flipTilt: false, ...u.data }))));
        setActive(0);
      } else {
        setKpi(good.flatMap(g => g.tables.map(t => {
          const det = detectHeaderAndLayout(t.rows, g.fileName, t.sheetName);
          return {
            id: uid('f'), fileName: g.tables.length > 1 ? `${g.fileName} [${t.sheetName}]` : g.fileName, headers: det.headers, dataRows: det.dataRows, firstDataRow: det.headerRowIndex + det.multiRowCount + 1,
            roles: suggestKpiRoles(det.headers, det.dataRows, config.kpiCatalog), percentScale: '0-100' as const, timeZone: config.defaultTimeZone, dateOrder: 'auto' as const, tech: det.suggestedTech,
          };
        })));
      }
    } catch (e) { bad.push((e as Error).message); }
    setErrors(bad);
  };

  const patchCsdb = (i: number, p: Partial<CsdbFile>) => setCsdb(prev => prev.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const patchKpi = (i: number, p: Partial<KpiFile>) => setKpi(prev => prev.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const mappingOf = (f: CsdbFile): Record<number, string> => Object.fromEntries(f.decisions.filter(d => d.mappedField).map(d => [d.columnIndex, d.mappedField!]));
  const checks = useMemo(() => csdb.map(f => checkMapping(mappingOf(f), f.headers)), [csdb]);
  const cur = csdb[active];
  /** The data check of a file, calculated once per file, mapping and choice. */
  const checked = useRef(new WeakMap<CsdbFile, CheckedSheet>());
  const checkOf = (f: CsdbFile): CheckedSheet => { let x = checked.current.get(f); if (!x) { x = checkData(f, config, f.checkChoice); checked.current.set(f, x); } return x; };

  const updateMapping = (col: number, field: string) => patchCsdb(active, {
    decisions: cur.decisions.map(d => (d.columnIndex === col ? { ...d, mappedField: field || null, confidence: field ? 1 : 0, status: field ? 'accepted' : 'unmapped', reason: field ? 'Set by you. This header is remembered for the next import.' : 'Not imported.' } : d)),
  });

  const saveTemplate = () => {
    const name = templateName.trim() || cur.fileName;
    const tmpl: ImportTemplate = {
      id: uid('tmpl'), name, headers: cur.headers, fingerprint: headerFingerprint(cur.headers), tech: cur.tech, createdAt: new Date().toISOString(),
      mapping: Object.fromEntries(cur.decisions.filter(d => d.mappedField).map(d => [d.header, d.mappedField!])),
    };
    onUpdateProject(prev => ({ ...prev, templates: [...prev.templates.filter(t => t.name !== name), tmpl], isDirty: true }));
    setStatus(`Template "${name}" saved in this project.`);
    setTemplateName('');
  };

  const commitCsdb = async () => {
    const stages: CsdbStage[] = csdb.map(f => { const x = checkOf(f); return { fileName: f.fileName, sheetName: f.tables[f.sheet].sheetName, headers: f.headers, dataRows: x.rows, firstDataRow: f.firstDataRow, rowIndex: x.rowIndex, mapping: mappingOf(f), tech: f.tech, flipTilt: f.flipTilt, cleaned: describeChecks(x) }; });
    const cleaned = csdb.map(checkOf), corrected = cleaned.reduce((a, x) => a + x.corrected, 0), left = cleaned.reduce((a, x) => a + x.removedRows, 0);
    // Headers mapped by hand become synonyms for the next file
    const syn: Record<string, string[]> = { ...project.userSynonyms };
    for (const f of csdb) for (const d of f.decisions) if (d.mappedField && d.reason.startsWith('Set by you')) syn[d.mappedField] = [...new Set([...(syn[d.mappedField] ?? []), normalizeHeader(d.header)])];
    const res = await run('Import site database', 'csdbImport', { stages, project: { ...project, userSynonyms: syn }, config });
    if (!res) return;
    const sum = res.reports.map(r => `${r.fileName}: ${r.added} cells added, ${r.updated} updated${r.skipped ? `, ${r.skipped} rows skipped` : ''}${r.moved ? `, ${r.moved} sites moved` : ''}`).join('. ') + (corrected || left ? `. Data check: ${corrected.toLocaleString('en-US')} values corrected, ${left.toLocaleString('en-US')} rows left out` : '');
    setIssues(res.reports.flatMap(r => r.issues));
    setCsdb([]);
    setStatus(`${sum}.`);
    await onCommit(res.project, 'CSDB_IMPORTED', sum);
  };

  const commitDump = async () => {
    const res = await run('Load dump', 'dumpImport', { files: dumpFiles, metas, classes: [...classes], project, config });
    if (!res) return;
    const by = (b: string) => res.project.correlations.filter(c => c.bucket === b).length;
    const sum = `${res.loaded.toLocaleString()} objects loaded from ${metas.length} file(s). ${by('matched_consistent') + by('matched_discrepancy')} cells matched, ${by('matched_discrepancy')} with differences, ${by('dump_only')} only in the dump, ${by('csdb_only')} only in the CSDB`;
    setMetas([]); setDumpFiles([]);
    setStatus(`${sum}.`);
    await onCommit(res.project, 'DUMP_IMPORTED', sum);
  };

  const commitKpi = async () => {
    const res = await run('Import KPIs', 'kpiImport', { stages: kpi, project, config });
    if (!res) return;
    setKpiReports(res.reports);
    const sum = res.reports.map(r => `${r.fileName}: ${r.points.toLocaleString()} KPI values from ${r.matchedRows.toLocaleString()} rows, ${r.unmatchedRows.toLocaleString()} rows not used`).join('. ');
    setKpi([]);
    setStatus(`${sum}.`);
    await onCommit(res.project, 'KPI_IMPORTED', sum);
  };

  const mergedClasses = useMemo(() => {
    const m = new Map<string, { className: string; category: string; count: number; versions: Set<string> }>();
    for (const d of metas) for (const c of d.classes) {
      const e = m.get(c.className) ?? { className: c.className, category: c.category, count: 0, versions: new Set<string>() };
      e.count += c.count; c.versions.forEach(v => e.versions.add(v)); m.set(c.className, e);
    }
    return [...m.values()].sort((a, b) => Number(a.category === 'other') - Number(b.category === 'other') || b.count - a.count);
  }, [metas]);

  const kpiProblem = (f: KpiFile): string | null => !f.roles.includes('key') ? 'Choose the cell column.' : !f.roles.includes('time') ? 'Choose the date or time column.'
    : !f.roles.some(x => x === 'counter' || x.startsWith('value:')) && !(f.roles.includes('kpiName') && f.roles.includes('kpiValue')) ? 'Assign at least one KPI value or counter column.' : !isValidTimeZone(f.timeZone) ? `"${f.timeZone}" is not a known time zone.` : null;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Import Wizard</h1>
          <p className="text-xs text-slate-500">Files are read on this computer only. Nothing is uploaded.</p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded">
          {(['csdb', 'dump', 'kpi'] as const).map(m => (
            <button key={m} onClick={() => { setMode(m); reset(); }} className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${mode === m ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}>
              {m === 'csdb' ? 'CSDB (Excel/CSV)' : m === 'dump' ? 'Nokia RAML Dump' : 'OSS KPIs'}
            </button>
          ))}
        </div>
      </div>

      <div
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); void openFiles([...e.dataTransfer.files]); }}
        className="p-6 bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded flex flex-col sm:flex-row items-center justify-between gap-4"
      >
        <div className="space-y-1 text-center sm:text-left">
          <div className="text-sm font-medium">{mode === 'csdb' ? 'Site database files (.xlsx, .xlsm, .csv)' : mode === 'dump' ? 'Nokia RAML dumps (.xml, .gz, .zip)' : 'OSS KPI exports (.csv, .xlsx)'}</div>
          <div className="text-xs text-slate-500">Choose one or several files, or drop them here.{mode === 'kpi' && ' Load the site database or a dump first, so the rows can be matched to cells.'}</div>
        </div>
        <label className="h-9 px-4 bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white text-xs font-medium rounded flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0">
          <Upload className="w-3.5 h-3.5" /><span>Choose Files</span>
          <input type="file" multiple data-testid="file-input" className="hidden" accept={mode === 'dump' ? '.xml,.gz,.zip' : '.csv,.txt,.tsv,.xlsx,.xlsm,.xls,.xlsb'} onChange={e => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void openFiles(fs); }} />
        </label>
      </div>

      {mode === 'csdb' && !csdb.length && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Try a sample layout:</span>
          {(['clean', 'abbreviated', 'multirow', 'wide', 'dms'] as const).map(st => (
            <button key={st} className={btn} onClick={() => { reset(); setCsdb([learn({ id: uid('f'), fileName: `sample_${st}.csv`, tables: [parseCsvBytes(new TextEncoder().encode(generateSampleCsdbCsv(st)), 'CSV')], sheet: 0, flipTilt: false })]); setActive(0); }}>{st}</button>
          ))}
        </div>
      )}

      {errors.map((e, i) => (
        <div key={i} role="alert" className="p-3 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" /> {e}</div>
      ))}
      {status && (
        <div data-testid="import-status" className="p-3 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span className="flex-1">{status}</span>
          <button className="underline whitespace-nowrap" onClick={() => onNavigate(mode === 'csdb' ? 'inventory' : mode === 'dump' ? 'correlation' : 'kpi')}>View result</button>
        </div>
      )}
      {mode === 'dump' && status && project.dumpNotes?.map(n => (
        <div key={n} data-testid="dump-note" className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">{n}</div>
      ))}
      {issues.length > 0 && (
        <details className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
          <summary className="cursor-pointer font-medium">{issues.length}{issues.length >= 500 ? '+' : ''} notes and row warnings</summary>
          <ul className="mt-2 max-h-52 overflow-y-auto space-y-0.5">{issues.map((x, i) => <li key={i}>{x.source?.row ? `Row ${x.source.row}: ` : ''}{x.message}{x.value ? ` (${x.value})` : ''}</li>)}</ul>
        </details>
      )}
      {kpiReports.map(r => (r.missing.length > 0 || r.unusedCounters.length > 0 || r.duplicates > 0 || r.badTimes > 0) && (
        <div key={r.fileName} className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 space-y-1">
          {r.badTimes > 0 && <div>{r.badTimes} row(s) have an unreadable time.</div>}
          {r.duplicates > 0 && <div>{r.duplicates} value(s) replaced an earlier value for the same cell, KPI and time.</div>}
          {r.missing.map(m => <div key={m.kpi}>{m.kpi} was not calculated. Missing: {m.needs.join(', ')}.</div>)}
          {r.unusedCounters.length > 0 && <div>No KPI formula uses these counters: {r.unusedCounters.join(', ')}. Bind them in Settings, KPI Catalog.</div>}
        </div>
      ))}

      {mode === 'csdb' && cur && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="px-4 pt-3 flex flex-wrap gap-1.5 text-xs">
            {csdb.map((f, i) => (
              <span key={f.id} className={`px-2.5 py-1 rounded border flex items-center gap-1.5 ${i === active ? 'border-[var(--rnis-accent)] font-medium' : 'border-slate-200 dark:border-slate-700'}`}>
                <button onClick={() => setActive(i)}>{f.fileName}{checks[i].blocking.length ? ' (needs attention)' : ''}</button>
                <button aria-label={`Remove ${f.fileName}`} onClick={() => { setCsdb(p => p.filter((_, j) => j !== i)); setActive(0); }}><X className="w-3 h-3" /></button>
              </span>
            ))}
          </div>
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {cur.tables.length > 1 && (
                <select aria-label="Sheet" value={cur.sheet} onChange={e => patchCsdb(active, learn({ ...cur, sheet: Number(e.target.value) }))} className={sel}>
                  {cur.tables.map((t, i) => <option key={i} value={i}>{t.sheetName}</option>)}
                </select>
              )}
              <label className="flex items-center gap-1.5">Technology
                <select value={cur.tech} onChange={e => patchCsdb(active, learn(cur, { wide: cur.wide, tech: e.target.value as Tech | 'Mixed' }))} className={sel}>
                  <option value="Mixed">Mixed (detect per row)</option><option value="2G">2G</option><option value="3G">3G</option><option value="4G">4G</option><option value="5G">5G</option>
                </select>
              </label>
              {cur.canWide && <label className="flex items-center gap-1.5"><input type="checkbox" checked={cur.wide} onChange={e => patchCsdb(active, learn(cur, { wide: e.target.checked }))} /> One row per site: split into sectors</label>}
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={cur.flipTilt} onChange={e => patchCsdb(active, { flipTilt: e.target.checked })} /> Reverse tilt sign</label>
            </div>
            <div className="flex items-center gap-2">
              <input value={templateName} onChange={e => setTemplateName(e.target.value)} placeholder="Template name" aria-label="Template name" className={`${sel} w-32`} />
              <button onClick={saveTemplate} className={`${btn} flex items-center gap-1`}><Save className="w-3 h-3" /> Save Template</button>
              <button onClick={commitCsdb} disabled={checks.some(c => c.blocking.length)} className={primary}>Import {csdb.length > 1 ? `${csdb.length} Files` : 'File'}</button>
            </div>
          </div>
          <div className="px-4 py-2 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800 space-y-0.5">
            <div data-testid="recognised" className="text-slate-700 dark:text-slate-200 font-medium">
              Recognised as {cur.tech === 'Mixed' ? 'a database with several technologies' : `a ${cur.tech} database`}: {cur.decisions.filter(d => d.mappedField).length} of {cur.headers.length} columns are used{cur.decisions.some(d => d.status === 'ambiguous') ? `. Please check: ${cur.decisions.filter(d => d.status === 'ambiguous').map(d => d.header).join(', ')}` : ''}.
            </div>
            <div>{cur.notes.join(' ')}</div>
            {checks[active].blocking.map(m => <div key={m} className="text-red-600 dark:text-red-400 font-medium">{m}</div>)}
            {checks[active].warnings.map(m => <div key={m} className="text-amber-600 dark:text-amber-400">{m}</div>)}
          </div>
          <DataCheckPanel result={checkOf(cur)} headers={cur.headers} fileName={cur.fileName} rowNumber={r => cur.firstDataRow + (cur.rowIndex?.[r] ?? r)} onToggle={(id, on) => patchCsdb(active, { checkChoice: { ...cur.checkChoice, [id]: on } })} />
          <div className="overflow-auto max-h-[480px]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 sticky top-0"><tr>{['Column', 'Sample values', 'Field', 'Confidence', 'Reason'].map(h => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {cur.decisions.map(d => (
                  <tr key={d.columnIndex}>
                    <td className="px-3 py-2 font-mono font-medium">{d.header}</td>
                    <td className="px-3 py-2 text-slate-500 font-mono text-[11px] truncate max-w-[200px]">{d.profile.sampleValues.slice(0, 3).join(', ')}</td>
                    <td className="px-3 py-2">
                      <select aria-label={`Map column ${d.header}`} value={d.mappedField || ''} onChange={e => updateMapping(d.columnIndex, e.target.value)} className={sel}>
                        <option value="">Do not import</option>{CANONICAL_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </td>
                    <td className={`px-3 py-2 tabular-nums font-medium ${d.status === 'accepted' ? 'text-emerald-600' : d.status === 'ambiguous' ? 'text-red-600' : d.status === 'suggested' ? 'text-amber-600' : 'text-slate-400'}`}>{d.mappedField ? `${Math.round(d.confidence * 100)}%` : '-'}</td>
                    <td className="px-3 py-2 text-[11px] text-slate-500">{d.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'dump' && metas.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 text-xs">
            <div className="space-y-0.5">
              {metas.map(m => <div key={m.dumpId}><span className="font-semibold">{m.fileName}</span> <span className="text-slate-500">{m.cmDataType}, {m.dateTime || 'no date'}, {m.totalObjects.toLocaleString()} objects{m.warnings.length ? `, ${m.warnings.length} warning(s)` : ''}</span></div>)}
              {metas.some(m => m.cmDataType && m.cmDataType !== 'actual') && <div className="text-amber-600">A plan file is included. It describes planned values, not the live network.</div>}
            </div>
            <button onClick={commitDump} disabled={!classes.size} className={primary}>Load {classes.size} Classes</button>
          </div>
          <div className="px-4 py-2 flex gap-3 text-xs border-b border-slate-200 dark:border-slate-800">
            <button className="underline" onClick={() => setClasses(new Set(mergedClasses.map(c => c.className)))}>Select all</button>
            <button className="underline" onClick={() => setClasses(new Set(mergedClasses.filter(c => c.category !== 'other').map(c => c.className)))}>Only classes used by the tool</button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 sticky top-0"><tr>{['Load', 'Class', 'Category', 'Objects', 'Versions'].map(h => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {mergedClasses.map(c => (
                  <tr key={c.className}>
                    <td className="px-3 py-1.5"><input type="checkbox" aria-label={`Load ${c.className}`} checked={classes.has(c.className)} onChange={e => setClasses(prev => { const n = new Set(prev); if (e.target.checked) n.add(c.className); else n.delete(c.className); return n; })} /></td>
                    <td className="px-3 py-1.5 font-mono font-medium">{c.className}</td><td className="px-3 py-1.5 text-slate-500">{c.category}</td><td className="px-3 py-1.5">{c.count.toLocaleString()}</td><td className="px-3 py-1.5 text-slate-500 font-mono text-[11px]">{[...c.versions].slice(0, 6).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'kpi' && kpi.length > 0 && (
        <>
          {!project.cells.length && <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 text-xs text-amber-800 dark:text-amber-300">No cells are loaded yet, so no KPI row can be matched. Import the site database or a dump first.</div>}
          {kpi.map((f, i) => (
            <div key={f.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden text-xs">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4">
                <span className="font-semibold">{f.fileName}</span><span className="text-slate-500 tabular-nums">{f.dataRows.length.toLocaleString()} rows</span>
                <label className="flex items-center gap-1.5">Percent scale <select value={f.percentScale} onChange={e => patchKpi(i, { percentScale: e.target.value as '0-100' | '0-1' })} className={sel}><option value="0-100">0 to 100</option><option value="0-1">0 to 1</option></select></label>
                <label className="flex items-center gap-1.5">Date order <select value={f.dateOrder} onChange={e => patchKpi(i, { dateOrder: e.target.value as KpiStage['dateOrder'] })} className={sel}><option value="auto">Detect</option><option value="DMY">Day first</option><option value="MDY">Month first</option></select></label>
                <label className="flex items-center gap-1.5">Time zone <input aria-label="Time zone" value={f.timeZone} onChange={e => patchKpi(i, { timeZone: e.target.value })} className={`${sel} w-32`} /></label>
                {kpiProblem(f) && <span className="text-red-600 dark:text-red-400 font-medium">{kpiProblem(f)}</span>}
                <button aria-label={`Remove ${f.fileName}`} className="ml-auto" onClick={() => setKpi(p => p.filter((_, j) => j !== i))}><X className="w-3.5 h-3.5" /></button>
              </div>
              <div className="overflow-auto max-h-80">
                <table className="w-full">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 sticky top-0"><tr>{['Column', 'Sample values', 'Use as'].map(h => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {f.headers.map((h, c) => (
                      <tr key={c}>
                        <td className="px-3 py-1.5 font-mono font-medium">{h}</td>
                        <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500 truncate max-w-[260px]">{f.dataRows.slice(0, 3).map(r => r[c]).join(', ')}</td>
                        <td className="px-3 py-1.5">
                          <select
                            aria-label={`Use column ${h}`} value={f.roles[c]} className={sel}
                            onChange={e => {
                              const role = e.target.value as KpiRole;
                              const single = role !== 'ignore' && role !== 'counter';
                              patchKpi(i, { roles: f.roles.map((x, j) => (j === c ? role : single && x === role ? 'ignore' : x)) });
                            }}
                          >
                            <option value="ignore">Ignore</option><option value="key">Cell (name, DN, ECI or NCI)</option><option value="time">Date / time</option><option value="hour">Hour of day</option><option value="samples">Number of samples</option><option value="counter">Counter (used by KPI formulas)</option><option value="kpiName">KPI name (long format)</option><option value="kpiValue">KPI value (long format)</option>
                            <optgroup label="KPI value">{config.kpiCatalog.map(k => <option key={k.id} value={`value:${k.id}`}>{k.tech} {k.name}</option>)}</optgroup>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <div className="flex justify-end"><button onClick={commitKpi} disabled={!project.cells.length || kpi.some(f => kpiProblem(f))} className="h-8 px-4 text-xs bg-[var(--rnis-accent)] text-white rounded font-medium disabled:opacity-40">Import KPIs</button></div>
        </>
      )}
    </div>
  );
};
