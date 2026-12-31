import React from 'react';
import { Upload, Map as MapIcon, ShieldCheck, AlertTriangle, Download, Play } from 'lucide-react';
import type { ProjectState } from '../../model/types';
import type { ViewId } from '../types';

interface HomeViewProps {
  project: ProjectState;
  onNavigate: (view: ViewId) => void;
  onLoadDemo: (kind: 'clean' | 'faulty') => void;
  onSelectArea: (areaId: string) => void;
  onRunDummyWorker: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ project, onNavigate, onLoadDemo, onSelectArea, onRunDummyWorker }) => {
  const hasData = project.cells.length > 0;
  const activeVios = project.violations.filter(v => !v.excepted);
  const critVios = activeVios.filter(v => v.severity === 'critical').length;
  const degradedCells = new Set(project.kpiSummaries.filter(k => k.status === 'bad' || k.status === 'critical').map(k => k.cellKey)).size;

  const steps = [
    { num: '01', title: 'Import Cell Site Database', desc: 'Excel (.xlsx/.xlsm) or CSV with automatic Schema Learner mapping.', done: project.cells.length > 0, view: 'import' as ViewId },
    { num: '02', title: 'Load Nokia RAML Dump', desc: 'Two-pass streaming XML/GZ/ZIP parser and Parameter Resolver.', done: project.mos.length > 0, view: 'dump' as ViewId },
    { num: '03', title: 'Correlate & Verify', desc: 'Match CSDB and live dump via MRBTS ID, CGI, and site proximity.', done: project.correlations.length > 0, view: 'correlation' as ViewId },
    { num: '04', title: 'Analyse OSS KPIs', desc: 'Recompute ratios from counters, detect degradation, classify areas.', done: project.kpiSummaries.length > 0, view: 'kpi' as ViewId },
    { num: '05', title: 'Audit 3GPP Rules & Export', desc: 'Run LTE/NR/EN-DC/UMTS packs and export KML/KMZ or Excel.', done: project.ruleSummaries.length > 0, view: 'rules' as ViewId },
  ];

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1 max-w-2xl">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            RF Network Intelligence Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Offline single-file workbench for cell site database decoding, Nokia RAML dump correlation, OSS KPI analysis, 3GPP rule auditing, and Google Earth KML/KMZ mapping.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onLoadDemo('faulty')}
            className="h-9 px-3.5 text-xs font-medium text-white bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] rounded flex items-center gap-1.5 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" /> Load Faulty Demo
          </button>
          <button
            onClick={() => onLoadDemo('clean')}
            className="h-9 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded whitespace-nowrap"
          >
            Load Clean Demo
          </button>
          <button
            onClick={() => onNavigate('import')}
            className="h-9 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" /> Import Files
          </button>
        </div>
      </div>

      {/* Headline Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
          <div className="text-xs text-slate-500 dark:text-slate-400">Physical Sites / Cells</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {project.sites.length.toLocaleString()} <span className="text-sm font-normal text-slate-400">/ {project.cells.length.toLocaleString()}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">{project.nodes.length} nodes · {project.relations.length} relations</div>
        </div>
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
          <div className="text-xs text-slate-500 dark:text-slate-400">Degraded Cells (KPI)</div>
          <div className={`mt-1 text-2xl font-semibold tabular-nums ${degradedCells > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {degradedCells.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">{project.problemAreas.length} classified spatial group(s)</div>
        </div>
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
          <div className="text-xs text-slate-500 dark:text-slate-400">Rule Findings</div>
          <div className={`mt-1 text-2xl font-semibold tabular-nums ${critVios > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {activeVios.length.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">{critVios} critical · {project.ruleExceptions.length} excepted</div>
        </div>
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
          <div className="text-xs text-slate-500 dark:text-slate-400">Data Sources Loaded</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {project.sources.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {project.sources.length ? `Avg quality ${Math.round(project.sources.reduce((a, s) => a + (s.quality?.overall ?? 100), 0) / project.sources.length)}/100` : 'No files imported yet'}
          </div>
        </div>
      </div>

      {/* Guided workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Workflow Guide</h2>
            <button onClick={onRunDummyWorker} className="text-xs text-[var(--rnis-accent)] hover:underline">
              Test cancellable worker (10s)
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {steps.map((s) => (
              <div key={s.num} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                <div className="flex items-start gap-3 min-w-0">
                  <span className="font-mono text-xs text-slate-400 pt-0.5">{s.num}.</span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {s.title}
                      {s.done && <span className="ml-2 font-normal text-emerald-600 dark:text-emerald-400">Ready</span>}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{s.desc}</div>
                  </div>
                </div>
                <button
                  onClick={() => onNavigate(s.view)}
                  className="px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  Open
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Top problem areas or empty state */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Top Problem Areas</h2>
            {hasData && (
              <button onClick={() => onNavigate('areas')} className="text-xs text-[var(--rnis-accent)] hover:underline">
                View all
              </button>
            )}
          </div>
          <div className="p-4 flex-1 space-y-3 text-xs">
            {project.problemAreas.length === 0 ? (
              <div className="text-slate-500 dark:text-slate-400 py-8 text-center space-y-2">
                <p>{hasData ? 'No spatial degradation groups detected.' : 'Load a demo network or import CSDB and KPI files to identify problem areas.'}</p>
              </div>
            ) : (
              project.problemAreas.slice(0, 5).map((pa) => (
                <button
                  key={pa.id}
                  onClick={() => { onSelectArea(pa.id); onNavigate('map'); }}
                  className="w-full text-left pb-3 border-b border-slate-100 dark:border-slate-800 last:border-0 hover:opacity-80 transition-opacity"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={pa.spatialClass === 'Area' || pa.spatialClass === 'Layer-wide' ? 'font-semibold text-red-600 dark:text-red-400' : 'font-semibold text-amber-600 dark:text-amber-400'}>
                      {pa.spatialClass}
                    </span>
                    <span className="tabular-nums text-slate-500">{pa.degradedSites}/{pa.totalSitesInHull} sites</span>
                  </div>
                  <div className="mt-0.5 text-slate-800 dark:text-slate-200 font-medium">{pa.dominantKpiName}</div>
                  <div className="text-[11px] text-slate-500">{pa.cellKeys.length} cell(s) · {pa.onsetTime}</div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Quick actions */}
      {hasData && (
        <div className="flex flex-wrap gap-2 pt-2">
          <button onClick={() => onNavigate('map')} className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:border-[var(--rnis-accent)] flex items-center gap-1.5">
            <MapIcon className="w-3.5 h-3.5" /> Open Thematic Map
          </button>
          <button onClick={() => onNavigate('rules')} className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:border-[var(--rnis-accent)] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" /> Inspect 3GPP Rule Audit
          </button>
          <button onClick={() => onNavigate('areas')} className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:border-[var(--rnis-accent)] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> Investigate Problem Areas
          </button>
          <button onClick={() => onNavigate('export')} className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:border-[var(--rnis-accent)] flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> Export KMZ / Excel
          </button>
        </div>
      )}

      {/* Data Quality Breakdown */}
      {project.sources.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
            Data Quality Scores
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Source</th>
                  <th className="px-4 py-2 text-left font-medium">File</th>
                  <th className="px-4 py-2 text-right font-medium">Rows / MOs</th>
                  <th className="px-4 py-2 text-right font-medium">Overall</th>
                  <th className="px-4 py-2 text-left font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {project.sources.map((src) => (
                  <tr key={src.id}>
                    <td className="px-4 py-2 font-medium uppercase text-[11px]">{src.type}</td>
                    <td className="px-4 py-2 font-mono text-[11px]">{src.fileName}</td>
                    <td className="px-4 py-2 text-right">{src.rowsOrObjects.toLocaleString()}</td>
                    <td className="px-4 py-2 text-right font-semibold">{src.quality?.overall ?? '-'}/100</td>
                    <td className="px-4 py-2 text-slate-500">{src.quality?.reasons.join(' · ') || 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
