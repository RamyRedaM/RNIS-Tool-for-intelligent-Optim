import React from 'react';
import { MapPin, Download } from 'lucide-react';
import type { RnisConfig } from '../../config/defaults';
import { Pager, usePages } from '../components/Pager';
import { FilterNote, matchingKeys } from '../components/TopFilter';
import type { ProjectState } from '../../model/types';
import type { AppFilters, ViewId } from '../types';

interface ProblemAreasViewProps {
  project: ProjectState;
  filters: AppFilters;
  onSelectArea: (areaId: string) => void;
  onNavigate: (view: ViewId) => void;
  config: RnisConfig;
}

export const ProblemAreasView: React.FC<ProblemAreasViewProps> = ({ project, filters, onSelectArea, onNavigate, config }) => {
  const areas = React.useMemo(() => { const keys = matchingKeys(project.cells, filters); return keys ? project.problemAreas.filter(a => a.cellKeys.some(k => keys.has(k))) : project.problemAreas; }, [project.problemAreas, project.cells, filters]);
  const pg = usePages(areas, 25, `${filters.tech}${filters.search}`);
  const rulesByCell = React.useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const v of project.violations) if (!v.excepted) for (const c of v.cells) { const s = m.get(c) ?? new Set<string>(); s.add(v.ruleId); m.set(c, s); }
    return m;
  }, [project.violations]);
  return (
    <div className="p-5 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Spatial Degradation Classification</h1>
        <p className="text-xs text-slate-500">Groups degraded sites by distance, then checks how many sites inside the group are really degraded.</p>
      </div>

      <FilterNote filters={filters} shown={areas.length} total={project.problemAreas.length} what="problem areas" />
      {project.problemAreas.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-sm text-slate-500">
          No spatial problem areas detected. Load a faulty demo or import KPIs to run classification.
        </div>
      ) : (
        <div className="space-y-3">
          {pg.rows.map(pa => (
            <div key={pa.id} className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`font-semibold ${pa.spatialClass === 'Area' || pa.spatialClass === 'Layer-wide' ? 'text-red-600 dark:text-red-400' : pa.spatialClass === 'Small group' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
                      {pa.spatialClass}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500">{pa.tech}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-slate-500">{pa.degradedSites}/{pa.totalSitesInHull} sites ({Math.round(pa.degradedShare * 100)}%)</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{pa.title}</div>
                  <div className="text-xs text-slate-500">Onset: {pa.onsetTime} · {pa.cellKeys.length} affected cell(s)</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => { onSelectArea(pa.id); onNavigate('map'); }}
                    className="h-8 px-3 text-xs bg-[var(--rnis-accent)] text-white rounded flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <MapPin className="w-3.5 h-3.5" /> Inspect on Map
                  </button>
                  <button
                    onClick={() => { onSelectArea(pa.id); onNavigate('export'); }}
                    className="h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" /> Export
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Common Factors (Inside vs Outside)</div>
                  <div className="space-y-1 text-slate-600 dark:text-slate-400 tabular-nums">
                    {pa.commonFactors.map((f, idx) => (
                      <div key={idx}>{f.factor}: <strong>{f.value}</strong>, {Math.round(f.insideShare * 100)}% inside vs {Math.round(f.outsideShare * 100)}% outside</div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Recommended First Checks</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
                    {pa.checklist.map((item, idx) => <li key={idx}>{item}</li>)}
                  </ul>
                </div>
                {(() => {
                  const hits = new Set(pa.cellKeys.flatMap(k => [...(rulesByCell.get(k) ?? [])]));
                  const patterns = config.diagnosticPatterns.filter(p => p.relatedRules.some(r => hits.has(r)));
                  return hits.size > 0 && (
                    <div className="md:col-span-2 text-slate-600 dark:text-slate-400"><span className="font-medium text-slate-700 dark:text-slate-300">Rule findings on these cells:</span> {[...hits].sort().join(', ')}{patterns.length > 0 && <>. Known patterns with these rules: {patterns.map(p => `${p.kpiPattern} (check ${p.lookFor.join(', ').toLowerCase()})`).join('; ')}</>}. This is a hint, not a confirmed cause.</div>
                  );
                })()}
              </div>
            </div>
          ))}
          {project.problemAreas.length > 25 && <Pager page={pg.page} pages={pg.pages} total={pg.total} onPage={pg.setPage} />}
        </div>
      )}
    </div>
  );
};
