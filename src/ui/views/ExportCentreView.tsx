import React, { useState } from 'react';
import { Download, Lock, CheckCircle2 } from 'lucide-react';
import { buildKmlDocument, exportKmzBytes, validateKmlStructure } from '../../export/kmlExporter';
import { writeXlsxBytes } from '../../export/xlsxWriter';
import { anonymiseInventory } from '../../export/anonymiser';
import { packProject, RNIS_APP_VERSION } from '../../core/project';
import { downloadBlob, escapeCsvCell } from '../../core/security';
import type { RnisConfig } from '../../config/defaults';
import type { ProjectState, Tech } from '../../model/types';

interface ExportCentreViewProps {
  project: ProjectState;
  config: RnisConfig;
  selectedKpiId: string;
  onLog: (action: string, detail: string) => void;
}

export const ExportCentreView: React.FC<ExportCentreViewProps> = ({ project, config, selectedKpiId, onLog }) => {
  const [profile, setProfile] = useState<'pro' | 'web_safe'>('pro');
  const [radiusMode, setRadiusMode] = useState<'adaptive' | 'urban' | 'suburban' | 'rural'>('adaptive');
  const [palette, setPalette] = useState<'traffic' | 'colorblind'>('traffic');
  const [topN, setTopN] = useState(15);
  const [projPassword, setProjPassword] = useState('');
  const [projMode, setProjMode] = useState<'full' | 'lite'>('full');
  const [status, setStatus] = useState<string | null>(null);

  const includeTechs: Tech[] = ['2G', '3G', '4G', '5G'];
  const kmlOpts = {
    projectName: project.name,
    periodLabel: 'Latest 7 days',
    profile,
    radiusMode,
    palette,
    kpiId: selectedKpiId,
    topN,
    includeTechs,
    includeProblemAreas: true,
    includeViolations: true,
    includeNeighbors: false,
    includeLabels: true,
    maxWebSafeFeatures: config.viewerLimits.webSafeMaxFeatures,
  };

  const handleKmz = async () => {
    const { bytes, featureCount, warnings } = await exportKmzBytes(
      project.sites, project.cells, project.kpiSummaries, project.worstCells, project.problemAreas, project.violations, kmlOpts, config.kpiCatalog
    );
    const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/vnd.google-earth.kmz' }), `RNIS_${profile}.kmz`);
    const msg = `Exported RNIS_${profile}.kmz (${featureCount} features${warnings.length ? `, warning: ${warnings[0]}` : ''}).`;
    setStatus(msg);
    onLog('EXPORT_KMZ', msg);
  };

  const handleKml = () => {
    const { kml, featureCount } = buildKmlDocument(
      project.sites, project.cells, project.kpiSummaries, project.worstCells, project.problemAreas, project.violations, { ...kmlOpts, profile: 'web_safe' }, config.kpiCatalog, false
    );
    const check = validateKmlStructure(kml);
    downloadBlob(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), 'RNIS_Export.kml');
    const msg = `Exported RNIS_Export.kml (${featureCount} features, structure ${check.valid ? 'valid' : 'errors: ' + check.errors.join(', ')}).`;
    setStatus(msg);
    onLog('EXPORT_KML', msg);
  };

  const handleExcelReport = () => {
    const bytes = writeXlsxBytes([
      {
        name: 'Cover',
        headers: ['Property', 'Value'],
        rows: [
          ['Project', project.name],
          ['Tool Version', `RNIS ${RNIS_APP_VERSION}`],
          ['Generated At', new Date().toISOString()],
          ['Sites / Cells', `${project.sites.length} / ${project.cells.length}`],
          ['Active Rule Findings', project.violations.filter(v => !v.excepted).length],
          ['Threshold Label', 'Engineering defaults (not 3GPP unless Basis=S)'],
        ],
      },
      {
        name: 'Worst Cells',
        headers: ['Rank', 'Cell', 'Site', 'Tech', 'WCS', 'Persistence', 'Dominant KPI'],
        rows: project.worstCells.slice(0, 200).map((w, i) => [i + 1, w.cellName, w.siteCode, w.tech, w.wcs, w.persistence, w.dominantKpiId]),
      },
      {
        name: 'Rule Violations',
        headers: ['Rule', 'Basis', 'Severity', 'Tech', 'Cells', 'Message', 'Recommendation'],
        rows: project.violations.map(v => [v.ruleId, v.basis, v.severity, v.tech, v.cellNames.join(' <-> '), v.message, v.recommendation]),
      },
      {
        name: 'Rule Coverage',
        headers: ['Rule', 'Title', 'Basis', 'Status', 'Evaluated', 'Scope', 'Findings'],
        rows: project.ruleSummaries.map(s => [s.ruleId, s.title, s.basis, s.status, s.evaluatedCount, s.totalScopeCount, s.violationCount]),
      },
      {
        name: 'Problem Areas',
        headers: ['Class', 'Title', 'KPI', 'Degraded Sites', 'Total In Hull', 'Share', 'Onset'],
        rows: project.problemAreas.map(p => [p.spatialClass, p.title, p.dominantKpiName, p.degradedSites, p.totalSitesInHull, p.degradedShare, p.onsetTime]),
      },
      {
        name: 'Correlation',
        headers: ['Bucket', 'Site', 'MRBTS', 'CSDB Cell', 'Dump Cell', 'Note'],
        rows: project.correlations.map(c => [c.bucket, c.siteCode, c.mrbtsId || '', c.csdbCellName || '', c.dumpCellName || '', c.note || c.diffs.map(d => `${d.field}: ${d.csdbValue} vs ${d.dumpValue}`).join('; ')]),
      },
    ]);
    const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'RNIS_Audit_Report.xlsx');
    setStatus('Exported RNIS_Audit_Report.xlsx (6 sheets, formula-injection safe).');
    onLog('EXPORT_XLSX', 'Exported multi-sheet Excel Audit Report.');
  };

  const handleAnonymise = () => {
    const res = anonymiseInventory(project.sites, project.cells);
    downloadBlob(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }), 'RNIS_Anonymised_CSDB.csv');
    setStatus(`Exported anonymised CSV (${res.siteMapCount} sites, ${res.cellMapCount} cells shifted). ${res.notice}`);
    onLog('EXPORT_ANON', `Anonymised ${res.cellMapCount} cells.`);
  };

  const handleSaveRnisproj = async () => {
    const bytes = await packProject(project, config, { mode: projMode, password: projPassword || undefined });
    const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/octet-stream' }), `${project.name.replace(/\s+/g, '_')}.rnisproj`);
    setStatus(`Saved ${projMode} project archive${projPassword ? ' (AES-256-GCM encrypted)' : ''} with SHA-256 manifest.`);
    onLog('PROJECT_SAVED', `Saved .rnisproj (${projMode}${projPassword ? ', encrypted' : ''}).`);
  };

  const handleWorstCsv = () => {
    const lines = ['Rank,Cell,Site,Tech,WCS,Persistence,DominantKPI'];
    project.worstCells.slice(0, 200).forEach((w, i) => {
      lines.push([i + 1, w.cellName, w.siteCode, w.tech, w.wcs, w.persistence, w.dominantKpiId].map(escapeCsvCell).join(','));
    });
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), 'RNIS_WorstCells.csv');
    setStatus('Exported RNIS_WorstCells.csv.');
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Export Centre</h1>
        <p className="text-xs text-slate-500">Exports generate proposals and reports only — never live-network configuration scripts.</p>
      </div>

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
              <span className="text-slate-500">Top-N worst in legend</span>
              <input type="number" min={5} max={50} value={topN} onChange={e => setTopN(Number(e.target.value) || 15)} className="w-full h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 tabular-nums" />
            </label>
          </div>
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
