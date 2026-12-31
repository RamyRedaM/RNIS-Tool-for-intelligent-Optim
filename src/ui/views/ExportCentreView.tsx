import React, { useState } from 'react';
import { Download, Lock, CheckCircle2 } from 'lucide-react';
import { buildKmlDocument, validateKmlStructure, type KmlExportOptions } from '../../export/kmlExporter';
import { writeXlsxBytes } from '../../export/xlsxWriter';
import { anonymiseInventory } from '../../export/anonymiser';
import { RNIS_APP_VERSION } from '../../core/project';
import { describePeriod } from '../../kpi/kpiEngine';
import { CHECKPOINT_HEADERS, checkpointRows, evaluateCheckpoints } from '../../checkpoints/evaluate';
import { countFindings, MAX_STORED_PER_RULE } from '../../rules/engine';
import type { RunJob } from './ImportWizardView';
import { downloadBlob, escapeCsvCell } from '../../core/security';
import type { RnisConfig } from '../../config/defaults';
import type { KpiCellSummary, ProblemArea, ProjectState, Tech } from '../../model/types';

interface ExportCentreViewProps {
  project: ProjectState;
  config: RnisConfig;
  selectedKpiId: string;
  onLog: (action: string, detail: string) => void;
  selectedArea: ProblemArea | null;
  run: RunJob;
  onSaved: (password: string) => void;
}

const CLASSES: [KpiCellSummary['status'], string][] = [['critical', 'Critical'], ['bad', 'Bad'], ['warning', 'Warning'], ['good', 'Good'], ['low_samples', 'Low samples'], ['no_data', 'No data']];
const field = 'w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800';

export const ExportCentreView: React.FC<ExportCentreViewProps> = ({ project, config, selectedKpiId, onLog, selectedArea, run, onSaved }) => {
  const [profile, setProfile] = useState<'pro' | 'web_safe'>('pro');
  const [radiusMode, setRadiusMode] = useState<'adaptive' | 'urban' | 'suburban' | 'rural'>(config.ui.defaultRadiusMode);
  const [palette, setPalette] = useState<'traffic' | 'colorblind'>(config.ui.defaultPalette === 'colorblind' ? 'colorblind' : 'traffic');
  const [topN, setTopN] = useState(15);
  const [projPassword, setProjPassword] = useState('');
  const [projMode, setProjMode] = useState<'full' | 'lite'>('full');
  const [status, setStatus] = useState<string | null>(null);

  const [kpiId, setKpiId] = useState(selectedKpiId);
  const [includeTechs, setTechs] = useState<Tech[]>(['2G', '3G', '4G', '5G']);
  const [regions, setRegions] = useState<string[]>([]);
  const [clusters, setClusters] = useState<string[]>([]);
  const [bands, setBands] = useState<string[]>([]);
  const [kpiClasses, setClasses] = useState<KpiCellSummary['status'][]>([]);
  const [worstBy, setWorstBy] = useState<'kpi' | 'wcs'>('kpi');
  const [areaOnly, setAreaOnly] = useState(Boolean(selectedArea));
  const [layers, setLayers] = useState({ includeSitePins: true, includeTopWorst: true, includeProblemAreas: true, includeViolations: true, includeNeighbors: false, includeLabels: true });
  const uniq = (v: string[]) => [...new Set(v.filter(Boolean))].sort();
  const all = { regions: uniq(project.cells.map(c => c.region)), clusters: uniq(project.cells.map(c => c.cluster)), bands: uniq(project.cells.map(c => c.band)) };
  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...list, v] : list.filter(x => x !== v));
  const period = describePeriod(project.kpiRawPoints, config.analysis.periodDays, config.defaultTimeZone);
  const kmlOpts: KmlExportOptions = {
    projectName: project.name, periodLabel: period, profile, radiusMode, palette, kpiId, topN, includeTechs, regions, clusters, bands, kpiClasses, worstBy, ...layers,
    cellKeys: areaOnly && selectedArea ? selectedArea.cellKeys : undefined, relations: project.relations,
    maxWebSafeFeatures: profile === 'pro' ? config.viewerLimits.proWarningFeatures : config.viewerLimits.webSafeMaxFeatures,
  };
  const fileBase = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'RNIS';

  const handleKmz = async () => {
    const res = await run('Google Earth export', 'kmz', { project, config, options: kmlOpts });
    if (!res) return;
    downloadBlob(new Blob([res.bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.google-earth.kmz' }), `${fileBase}_${kpiId}.kmz`);
    const msg = `Exported ${fileBase}_${kpiId}.kmz with ${res.featureCount.toLocaleString()} features. ${res.warnings.join(' ')}`.trim();
    setStatus(msg);
    onLog('EXPORT_KMZ', msg);
  };

  const handleKml = () => {
    const { kml, featureCount, warnings } = buildKmlDocument(
      project.sites, project.cells, project.kpiSummaries, project.worstCells, project.problemAreas, project.violations, { ...kmlOpts, profile: 'web_safe', maxWebSafeFeatures: config.viewerLimits.webSafeMaxFeatures }, config.kpiCatalog, false
    );
    const check = validateKmlStructure(kml);
    downloadBlob(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), `${fileBase}_${kpiId}.kml`);
    const msg = `Exported ${fileBase}_${kpiId}.kml with ${featureCount.toLocaleString()} features${check.valid ? '' : `, structure problems: ${check.errors.join(', ')}`}. ${warnings.join(' ')}`.trim();
    setStatus(msg);
    onLog('EXPORT_KML', msg);
  };

  const handleExcelReport = () => {
    const nameByKey = new Map(project.cells.map(c => [c.cellKey, c.cellName]));
    const bytes = writeXlsxBytes([
      {
        name: 'Cover',
        headers: ['Property', 'Value'],
        rows: [
          ['Project', project.name],
          ['Tool Version', `RNIS ${RNIS_APP_VERSION}`],
          ['Generated At', new Date().toISOString()],
          ['Sites / Cells', `${project.sites.length} / ${project.cells.length}`],
          ['Active Rule Findings', countFindings(project.ruleSummaries)],
          ['KPI Period', period],
          ['Time Zone', config.defaultTimeZone],
          ['Rule Audit Source', config.analysis.logicalSource === 'dump' ? 'Live dump values, CSDB fills gaps' : 'CSDB values, dump fills gaps'],
          ['Degradation Detectors', config.analysis.detectors.join(', ')],
          ['Results', project.resultsStale ? 'OUT OF DATE: data or settings changed after the last calculation' : 'Up to date'],
          ['Thresholds', 'Engineering defaults unless changed. Only rules with basis S are 3GPP limits.'],
        ],
      },
      {
        name: 'Worst Cells',
        headers: ['Rank', 'Cell', 'Site', 'Tech', 'WCS', 'Persistence', 'Dominant KPI'],
        rows: project.worstCells.filter(w => w.wcs > 0).map((w, i) => [i + 1, w.cellName, w.siteCode, w.tech, w.wcs, w.persistence, w.dominantKpiId]),
      },
      {
        name: 'Rule Violations',
        headers: ['Rule', 'Basis', 'Severity', 'Tech', 'Cells', 'Message', 'Recommendation', 'Reference', 'Accepted Until', 'Reason'],
        rows: project.violations.map(v => [v.ruleId, v.basis, v.severity, v.tech, v.cellNames.join(' / '), v.message, v.recommendation, v.reference, v.excepted ? v.exceptionExpiry ?? '' : '', v.exceptionReason ?? '']),
      },
      {
        name: 'Rule Coverage',
        headers: ['Rule', 'Title', 'Basis', 'Status', 'Evaluated', 'Scope', 'Findings', 'Accepted', 'Note'],
        rows: project.ruleSummaries.map(s => [s.ruleId, s.title, s.basis, s.status, s.evaluatedCount, s.totalScopeCount, s.violationCount, s.exceptedCount ?? 0, s.notListed ? `Only the first ${MAX_STORED_PER_RULE} findings are listed` : s.notEvaluatedReason ?? '']),
      },
      {
        name: 'Problem Areas',
        headers: ['Class', 'Title', 'KPI', 'Degraded Sites', 'Total In Hull', 'Share', 'Onset'],
        rows: project.problemAreas.map(p => [p.spatialClass, p.title, p.dominantKpiName, p.degradedSites, p.totalSitesInHull, p.degradedShare, p.onsetTime]),
      },
      {
        name: 'Correlation',
        headers: ['Bucket', 'Site', 'MRBTS', 'CSDB Cell', 'Dump Cell', 'Note'],
        rows: project.correlations.map(c => [c.bucket, c.siteCode, c.mrbtsId || '', c.csdbCellName || '', c.dumpCellName || '', c.note || c.diffs.map(d => `${d.field}: ${d.csdbValue} vs ${d.dumpValue}${d.resolution ? ` (${d.resolution})` : ''}`).join('; ')]),
      },
      {
        name: 'Optimization Checkpoints',
        headers: CHECKPOINT_HEADERS,
        rows: checkpointRows(evaluateCheckpoints(project, config), config),
      },
      {
        name: 'KPI Results',
        headers: ['Cell', 'KPI', 'Value', 'Samples', 'Failures', 'Status', 'Degraded', 'Detected By', 'Persistence', 'Baseline'],
        rows: project.kpiSummaries.map(k => [nameByKey.get(k.cellKey) ?? k.cellKey, k.kpiId, k.value, k.samples, k.failures, k.status, k.degraded ? 'Yes' : 'No', k.detectorHits.join(', '), k.persistence, k.baseline]),
      },
      {
        name: 'KPI Rows Not Used',
        headers: ['File', 'Row', 'Cell Key', 'Reason'],
        rows: project.unmatchedKpiRows.map(u => [u.file, u.row, u.cellKey, u.reason]),
      },
      {
        name: 'Settings Used',
        headers: ['Parameter', 'Value'],
        rows: [...Object.entries(config.ruleParams), ['disabledRules', config.analysis.disabledRules.join(', ') || 'none'] as [string, string]],
      },
    ]);
    const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${fileBase}_Report.xlsx`);
    setStatus(`Exported ${fileBase}_Report.xlsx with 10 sheets.`);
    onLog('EXPORT_XLSX', 'Exported multi-sheet Excel Audit Report.');
  };

  const handleAnonymise = () => {
    const res = anonymiseInventory(project.sites, project.cells);
    downloadBlob(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }), 'RNIS_Anonymised_CSDB.csv');
    setStatus(`Exported anonymised CSV (${res.siteMapCount} sites, ${res.cellMapCount} cells). ${res.notice}`);
    onLog('EXPORT_ANON', `Anonymised ${res.cellMapCount} cells.`);
  };

  const handleSaveRnisproj = async () => {
    const bytes = await run('Save project', 'saveProject', { project, config, mode: projMode, password: projPassword || undefined });
    if (!bytes) return;
    downloadBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), `${fileBase}.rnisproj`);
    setStatus(`Saved ${fileBase}.rnisproj${projPassword ? ', encrypted' : ''}.${projMode === 'lite' ? ' A lite file has no raw data, so its results cannot be recalculated later.' : ''}`);
    if (projMode === 'full') onSaved(projPassword);
    onLog('PROJECT_SAVED', `Saved .rnisproj (${projMode}${projPassword ? ', encrypted' : ''}).`);
  };

  const handleWorstCsv = () => {
    const lines = ['Rank,Cell,Site,Tech,WCS,Persistence,DominantKPI'];
    project.worstCells.filter(w => w.wcs > 0).forEach((w, i) => {
      lines.push([i + 1, w.cellName, w.siteCode, w.tech, w.wcs, w.persistence, w.dominantKpiId].map(escapeCsvCell).join(','));
    });
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), 'RNIS_WorstCells.csv');
    setStatus('Exported RNIS_WorstCells.csv.');
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Export Centre</h1>
        <p className="text-xs text-slate-500">Reports and project files. Draft parameter plans are exported from the SON change queue, only for changes you approved. The tool never connects to the live network.</p>
      </div>

      {project.resultsStale && <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">Data or settings changed after the last calculation. Press Recalculate in the top bar before you export.</div>}
      {status && (
        <div className="p-3 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {status}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Google Earth KML / KMZ</h2>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-slate-500">Viewer profile</span>
              <select value={profile} onChange={e => setProfile(e.target.value as 'pro' | 'web_safe')} className="w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
                <option value="pro">Earth Pro (ScreenOverlays)</option>
                <option value="web_safe">Web-safe (no overlays)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Radius mode</span>
              <select value={radiusMode} onChange={e => setRadiusMode(e.target.value as 'adaptive' | 'urban' | 'suburban' | 'rural')} className="w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
                <option value="adaptive">Adaptive</option><option value="urban">Urban (400m)</option><option value="suburban">Suburban (800m)</option><option value="rural">Rural (1500m)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Palette</span>
              <select value={palette} onChange={e => setPalette(e.target.value as 'traffic' | 'colorblind')} className="w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
                <option value="traffic">Traffic-light</option><option value="colorblind">Color-blind safe</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">Number of worst cells</span>
              <input type="number" min={1} max={500} value={topN} onChange={e => setTopN(Math.max(1, Math.min(500, Math.floor(Number(e.target.value)) || 1)))} className="w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 tabular-nums" />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1"><span className="text-slate-500">Colour cells by KPI</span><select aria-label="KPI" value={kpiId} onChange={e => setKpiId(e.target.value)} className={field}>{config.kpiCatalog.map(k => <option key={k.id} value={k.id}>{k.tech} {k.name}</option>)}</select></label>
            <label className="space-y-1"><span className="text-slate-500">Rank worst cells by</span><select aria-label="Rank by" value={worstBy} onChange={e => setWorstBy(e.target.value as 'kpi')} className={field}><option value="kpi">This KPI</option><option value="wcs">Overall worst cell score</option></select></label>
          </div>
          <div className="flex flex-wrap gap-3">{(['2G', '3G', '4G', '5G'] as Tech[]).map(x => <label key={x} className="flex gap-1.5"><input type="checkbox" checked={includeTechs.includes(x)} onChange={e => setTechs(toggle(includeTechs, x, e.target.checked))} />{x}</label>)}</div>
          <div className="flex flex-wrap gap-3">{([['includeSitePins', 'Site pins'], ['includeTopWorst', 'Worst cells'], ['includeProblemAreas', 'Problem areas'], ['includeViolations', 'Rule findings'], ['includeNeighbors', 'Neighbours'], ['includeLabels', 'PCI in labels']] as const).map(([k, l]) => <label key={k} className="flex gap-1.5"><input type="checkbox" checked={layers[k]} onChange={e => setLayers({ ...layers, [k]: e.target.checked })} />{l}</label>)}</div>
          <details>
            <summary className="cursor-pointer text-slate-500">Filter: {[regions.length && `${regions.length} region(s)`, clusters.length && `${clusters.length} cluster(s)`, bands.length && `${bands.length} band(s)`, kpiClasses.length && `${kpiClasses.length} KPI class(es)`].filter(Boolean).join(', ') || 'all cells'}</summary>
            <div className="mt-2 space-y-2 max-h-52 overflow-y-auto">
              {([['Region', all.regions, regions, setRegions], ['Cluster', all.clusters, clusters, setClusters], ['Band', all.bands, bands, setBands]] as const).map(([l, opts, val, set]) => opts.length > 0 && <div key={l}><div className="font-medium">{l}</div><div className="flex flex-wrap gap-x-3 gap-y-1">{opts.map(o => <label key={o} className="flex gap-1.5"><input type="checkbox" checked={val.includes(o)} onChange={e => set(toggle(val, o, e.target.checked))} />{o}</label>)}</div></div>)}
              <div><div className="font-medium">KPI class</div><div className="flex flex-wrap gap-x-3 gap-y-1">{CLASSES.map(([v, l]) => <label key={v} className="flex gap-1.5"><input type="checkbox" checked={kpiClasses.includes(v)} onChange={e => setClasses(toggle(kpiClasses, v, e.target.checked))} />{l}</label>)}</div></div>
            </div>
          </details>
          {selectedArea && <label className="flex gap-1.5"><input type="checkbox" checked={areaOnly} onChange={e => setAreaOnly(e.target.checked)} />Only the selected problem area ({selectedArea.cellKeys.length} cells)</label>}
          <div className="flex gap-2 pt-1">
            <button onClick={handleKmz} disabled={project.cells.length === 0} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium disabled:opacity-40 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Export KMZ
            </button>
            <button onClick={handleKml} disabled={project.cells.length === 0} className="h-8 px-3 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Export KML
            </button>
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Reports &amp; Anonymiser</h2>
          <p className="text-slate-500">Excel workbooks write imported text strictly as string cells to block formula injection.</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleExcelReport} disabled={project.cells.length === 0} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium disabled:opacity-40 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Excel Audit Report (.xlsx)
            </button>
            <button onClick={handleWorstCsv} disabled={project.worstCells.length === 0} className="h-8 px-3 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">
              Worst Cells CSV
            </button>
            <button onClick={handleAnonymise} disabled={project.cells.length === 0} className="h-8 px-3 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">
              Anonymised CSDB CSV
            </button>
          </div>
        </div>

        <div className="md:col-span-2 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Project Archive (.rnisproj)</h2>
          <p className="text-slate-500">Includes SHA-256 manifest verification. Optional AES-256-GCM encryption uses PBKDF2-SHA-256 (600,000 iterations). A lost password cannot be recovered.</p>
          <div className="flex flex-wrap items-center gap-3">
            <select value={projMode} onChange={e => setProjMode(e.target.value as 'full' | 'lite')} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800">
              <option value="full">Full save (incl. raw MOs &amp; KPI points)</option>
              <option value="lite">Lite save (canonical &amp; results only)</option>
            </select>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={projPassword}
                onChange={e => setProjPassword(e.target.value)}
                placeholder="Optional password"
                className="h-8 pl-8 pr-2.5 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 w-48"
              />
            </div>
            <button onClick={handleSaveRnisproj} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Save .rnisproj
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
