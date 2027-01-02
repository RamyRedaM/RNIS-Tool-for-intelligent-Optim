import React from 'react';
import { Upload, Map as MapIcon, ShieldCheck, AlertTriangle, Download, Play } from 'lucide-react';
import { RNIS_APP_VERSION, RNIS_SCHEMA_VERSION } from '../../core/project';
import { countFindings } from '../../rules/engine';
import type { ProjectState } from '../../model/types';
import type { ViewId } from '../types';
import rnisCatLogo from '../../assets/images/rnis_cat_logo_badge.jpg';

interface HomeViewProps {
  project: ProjectState;
  onNavigate: (view: ViewId) => void;
  onLoadDemo: (kind: 'clean' | 'faulty') => void;
  onSelectArea: (areaId: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ project, onNavigate, onLoadDemo, onSelectArea }) => {
  const hasData = project.cells.length > 0;
  const activeVios = project.violations.filter(v => !v.excepted);
  const critVios = activeVios.filter(v => v.severity === 'critical').length;
  const degradedCells = new Set(project.kpiSummaries.filter(k => k.degraded).map(k => k.cellKey)).size;

  const steps = [
    { num: '01', title: 'Import Cell Site Database', desc: 'Excel (.xlsx/.xlsm) or CSV with automatic Schema Learner mapping.', done: project.cells.length > 0, view: 'import' as ViewId },
    { num: '02', title: 'Load Nokia RAML Dump', desc: 'Two-pass streaming XML/GZ/ZIP parser and Parameter Resolver.', done: project.mos.length > 0, view: 'dump' as ViewId },
    { num: '03', title: 'Correlate & Verify', desc: 'Match CSDB and live dump via MRBTS ID, CGI, and site proximity.', done: project.correlations.length > 0, view: 'correlation' as ViewId },
    { num: '04', title: 'Analyse OSS KPIs', desc: 'Recompute ratios from counters, detect degradation, classify areas.', done: project.kpiSummaries.length > 0, view: 'kpi' as ViewId },
    { num: '05', title: 'Audit 3GPP Rules & Export', desc: 'Check the 2G to 5G framework and rule packs, and export KML/KMZ or Excel.', done: project.ruleSummaries.length > 0, view: 'rules' as ViewId },
  ];

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-7">
      {/* Apple.com-inspired Hero */}
      <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-6 pb-6 border-b border-black/[0.08] dark:border-white/[0.1]">
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <img
            src={rnisCatLogo}
            alt="RNIS red attacking cat logo"
            referrerPolicy="no-referrer"
            className="w-16 h-16 sm:w-18 sm:h-18 rounded-2xl object-cover ring-2 ring-[#c1122c]/25 dark:ring-white/20 shadow-[0_8px_24px_rgba(193,18,44,0.28)] shrink-0"
          />
          <div className="space-y-1 min-w-0">
            <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b] tabular-nums">
              Version {RNIS_APP_VERSION} · Project Schema v{RNIS_SCHEMA_VERSION} · Local-First Workbench
            </div>
            <h1 className="text-[30px] leading-[1.12] font-semibold tracking-[-0.03em] text-[#1d1d1f] dark:text-[#f5f5f7]">
              RF Network Intelligence Studio
            </h1>
            <p className="text-[14.5px] leading-[1.45] text-[#515154] dark:text-[#a1a1a6] max-w-xl">
              Decode cell site databases and Nokia RAML dumps, visualize KPI problems on the map, audit 3GPP rules, run SON planning, and export KML/XML/Excel.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() => onLoadDemo('faulty')}
            className="h-9.5 px-5 text-[13px] font-medium text-white bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] rounded-full flex items-center gap-2 whitespace-nowrap cursor-pointer shadow-sm"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Load Faulty Demo
          </button>
          <button
            onClick={() => onLoadDemo('clean')}
            className="h-9.5 px-4 text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-white dark:bg-[#1d1d1f] border border-black/[0.12] dark:border-white/[0.16] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] rounded-full whitespace-nowrap cursor-pointer"
          >
            Load Clean Demo
          </button>
          <button
            onClick={() => onNavigate('import')}
            className="h-9.5 px-4 text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-white dark:bg-[#1d1d1f] border border-black/[0.12] dark:border-white/[0.16] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] rounded-full flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import Files
          </button>
        </div>
      </div>

      {/* Headline Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="apple-card p-5">
          <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b]">Physical Sites / Cells</div>
          <div className="mt-1.5 text-[28px] leading-none font-semibold tracking-[-0.025em] tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
            {project.sites.length.toLocaleString()} <span className="text-[15px] font-normal text-[#86868b]">/ {project.cells.length.toLocaleString()}</span>
          </div>
          <div className="mt-2 text-[11.5px] text-[#6e6e73] dark:text-[#86868b] tabular-nums">{project.nodes.length} nodes · {project.relations.length} relations</div>
        </div>
        <div className="apple-card p-5">
          <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b]">Degraded Cells (KPI)</div>
          <div className={`mt-1.5 text-[28px] leading-none font-semibold tracking-[-0.025em] tabular-nums ${degradedCells > 0 ? 'text-[#d70015] dark:text-[#ff453a]' : 'text-[#1d1d1f] dark:text-[#f5f5f7]'}`}>
            {degradedCells.toLocaleString()}
          </div>
          <div className="mt-2 text-[11.5px] text-[#6e6e73] dark:text-[#86868b] tabular-nums">{project.problemAreas.length} classified spatial group(s)</div>
        </div>
        <div className="apple-card p-5">
          <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b]">Rule Findings</div>
          <div className={`mt-1.5 text-[28px] leading-none font-semibold tracking-[-0.025em] tabular-nums ${critVios > 0 ? 'text-[#b25000] dark:text-[#ff9f0a]' : 'text-[#1d1d1f] dark:text-[#f5f5f7]'}`}>
            {countFindings(project.ruleSummaries).toLocaleString()}
          </div>
          <div className="mt-2 text-[11.5px] text-[#6e6e73] dark:text-[#86868b] tabular-nums">{critVios} critical · {project.ruleExceptions.length} excepted</div>
        </div>
        <div className="apple-card p-5">
          <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b]">Data Sources Loaded</div>
          <div className="mt-1.5 text-[28px] leading-none font-semibold tracking-[-0.025em] tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
            {project.sources.length}
          </div>
          <div className="mt-2 text-[11.5px] text-[#6e6e73] dark:text-[#86868b]">
            {project.sources.length ? (() => { const q = project.sources.filter(s => s.quality).map(s => s.quality!.overall); return q.length ? `Average quality ${Math.round(q.reduce((a, b) => a + b, 0) / q.length)}/100` : 'No quality score'; })() : 'No files imported yet'}
          </div>
        </div>
      </div>

      {/* Guided workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 apple-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Workflow Guide</h2>
          </div>
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {steps.map((s) => (
              <div key={s.num} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors">
                <div className="flex items-start gap-3.5 min-w-0">
                  <span className="font-mono text-[12px] text-[#86868b] pt-0.5 tabular-nums">{s.num}.</span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                      {s.title}
                      {s.done && <span className="ml-2 text-[11.5px] font-medium text-[#248a3d] dark:text-[#30d158]">Ready</span>}
                    </div>
                    <div className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6]">{s.desc}</div>
                  </div>
                </div>
                <button
                  onClick={() => onNavigate(s.view)}
                  className="h-7.5 px-3.5 text-[12px] font-medium border border-black/[0.1] dark:border-white/[0.14] rounded-full hover:bg-black/[0.04] dark:hover:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Top problem areas or empty state */}
        <div className="apple-card flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Top Problem Areas</h2>
            {hasData && (
              <button onClick={() => onNavigate('areas')} className="text-[12px] font-medium text-[var(--rnis-accent)] hover:underline cursor-pointer">
                View all
              </button>
            )}
          </div>
          <div className="p-5 flex-1 space-y-3 text-[12.5px]">
            {project.problemAreas.length === 0 ? (
              <div className="text-[#6e6e73] dark:text-[#a1a1a6] py-10 text-center space-y-2 leading-relaxed">
                <p>{hasData ? 'No spatial degradation groups detected.' : 'Load a demo network or import CSDB and KPI files to identify problem areas.'}</p>
              </div>
            ) : (
              project.problemAreas.slice(0, 5).map((pa) => (
                <button
                  key={pa.id}
                  onClick={() => { onSelectArea(pa.id); onNavigate('map'); }}
                  className="w-full text-left pb-3 border-b border-black/[0.06] dark:border-white/[0.08] last:border-0 hover:opacity-75 transition-opacity cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={pa.spatialClass === 'Area' || pa.spatialClass === 'Layer-wide' ? 'font-semibold text-[#d70015] dark:text-[#ff453a]' : 'font-semibold text-[#b25000] dark:text-[#ff9f0a]'}>
                      {pa.spatialClass}
                    </span>
                    <span className="tabular-nums text-[#6e6e73] dark:text-[#86868b]">{pa.degradedSites}/{pa.totalSitesInHull} sites</span>
                  </div>
                  <div className="mt-0.5 text-[#1d1d1f] dark:text-[#f5f5f7] font-medium">{pa.dominantKpiName}</div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#86868b]">{pa.cellKeys.length} cell(s) · {pa.onsetTime}</div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Quick actions */}
      {hasData && (
        <div className="flex flex-wrap gap-2.5 pt-1">
          <button onClick={() => onNavigate('map')} className="h-9 px-4 text-[12.5px] font-medium bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] rounded-full hover:border-[var(--rnis-accent)] flex items-center gap-1.5 cursor-pointer">
            <MapIcon className="w-3.5 h-3.5 text-[var(--rnis-accent)]" /> Open Sites Map
          </button>
          <button onClick={() => onNavigate('rules')} className="h-9 px-4 text-[12.5px] font-medium bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] rounded-full hover:border-[var(--rnis-accent)] flex items-center gap-1.5 cursor-pointer">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--rnis-accent)]" /> Inspect 3GPP Rule Audit
          </button>
          <button onClick={() => onNavigate('areas')} className="h-9 px-4 text-[12.5px] font-medium bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] rounded-full hover:border-[var(--rnis-accent)] flex items-center gap-1.5 cursor-pointer">
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--rnis-accent)]" /> Investigate Problem Areas
          </button>
          <button onClick={() => onNavigate('export')} className="h-9 px-4 text-[12.5px] font-medium bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] rounded-full hover:border-[var(--rnis-accent)] flex items-center gap-1.5 cursor-pointer">
            <Download className="w-3.5 h-3.5 text-[var(--rnis-accent)]" /> Export KMZ / Excel
          </button>
        </div>
      )}

      {/* Data Quality Breakdown */}
      {project.sources.length > 0 && (
        <div className="apple-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
            Data Quality Scores
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-black/[0.025] dark:bg-white/[0.04] text-[#6e6e73] dark:text-[#86868b]">
                <tr>
                  <th className="px-5 py-2.5 text-left font-medium">Source</th>
                  <th className="px-5 py-2.5 text-left font-medium">File</th>
                  <th className="px-5 py-2.5 text-right font-medium">Rows / MOs</th>
                  <th className="px-5 py-2.5 text-right font-medium">Overall</th>
                  <th className="px-5 py-2.5 text-left font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.08] tabular-nums">
                {project.sources.map((src) => (
                  <tr key={src.id}>
                    <td className="px-5 py-2.5 font-semibold text-[11px]">{src.type.toUpperCase()}</td>
                    <td className="px-5 py-2.5 font-mono text-[11px]">{src.fileName}</td>
                    <td className="px-5 py-2.5 text-right">{src.rowsOrObjects.toLocaleString()}</td>
                    <td className="px-5 py-2.5 text-right font-semibold">{src.quality ? `${src.quality.overall}/100` : '-'}</td>
                    <td className="px-5 py-2.5 text-[#6e6e73] dark:text-[#a1a1a6]">{src.quality?.reasons.join(' ') || (src.warnings.length ? `${src.warnings.length} warning(s): ${src.warnings[0].message}` : '-')}</td>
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
