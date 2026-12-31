import React, { useMemo, useState } from 'react';
import type { RnisConfig } from '../../config/defaults';
import { describePeriod, filterPeriod, localDay } from '../../kpi/kpiEngine';
import { Pager, usePages } from '../components/Pager';
import type { AppFilters } from '../types';
import type { ProjectState } from '../../model/types';
import { SimpleBarChart, TrendLineChart } from '../components/Charts';

interface KpiAnalyticsViewProps {
  project: ProjectState;
  config: RnisConfig;
  selectedKpiId: string;
  onSelectKpiId: (id: string) => void;
  onSelectCell: (cellKey: string) => void;
  onOpenCheckpoints: () => void;
  filters: AppFilters;
}

export const KpiAnalyticsView: React.FC<KpiAnalyticsViewProps> = ({ project, config, selectedKpiId, onSelectKpiId, onSelectCell, onOpenCheckpoints, filters }) => {
  const [persistFilter, setPersistFilter] = useState<'ALL' | 'chronic' | 'new' | 'intermittent' | 'recovered'>('ALL');
  const activeKpi = config.kpiCatalog.find(k => k.id === selectedKpiId) || config.kpiCatalog[0];

  const trendSeries = useMemo(() => {
    const byDay = new Map<string, { num: number; den: number; vals: number[] }>();
    for (const p of filterPeriod(project.kpiRawPoints, config.analysis.periodDays, config.defaultTimeZone)) {
      if (p.kpiId !== activeKpi.id) continue;
      const day = localDay(p.ts, config.defaultTimeZone);
      let d = byDay.get(day);
      if (!d) { d = { num: 0, den: 0, vals: [] }; byDay.set(day, d); }
      if (p.num !== undefined && p.num !== null && p.den !== undefined && p.den !== null && p.den > 0) {
        d.num += p.num;
        d.den += p.den;
      } else if (p.value !== null) {
        d.vals.push(p.value);
      }
    }
    const pts = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([x, d]) => ({
      x,
      y: d.den > 0 ? Number(((100 * d.num) / d.den).toFixed(2)) : (d.vals.length ? Number((d.vals.reduce((a, b) => a + b, 0) / d.vals.length).toFixed(2)) : null),
    }));
    return [{ label: activeKpi.name, color: '#0f52ba', points: pts }];
  }, [project.kpiRawPoints, activeKpi, config.analysis.periodDays, config.defaultTimeZone]);
  const unitText = activeKpi.unit === '%' ? '%' : ` ${activeKpi.unit}`;

  const statusDist = useMemo(() => {
    const counts = { good: 0, warning: 0, bad: 0, critical: 0, low_samples: 0, no_data: 0 };
    for (const s of project.kpiSummaries) {
      if (s.kpiId === activeKpi.id) counts[s.status]++;
    }
    // Cells of this technology without any row for this KPI
    counts.no_data += project.cells.filter(c => c.tech === activeKpi.tech).length - Object.values(counts).reduce((a, b) => a + b, 0);
    return [
      { label: 'Good', value: counts.good, color: '#16a34a' },
      { label: 'Warning', value: counts.warning, color: '#d97706' },
      { label: 'Bad', value: counts.bad, color: '#dc2626' },
      { label: 'Critical', value: counts.critical, color: '#991b1b' },
      { label: 'Low samples', value: counts.low_samples, color: '#cbd5e1' },
      { label: 'No data', value: counts.no_data, color: '#94a3b8' },
    ];
  }, [project.kpiSummaries, project.cells, activeKpi]);

  const worst = useMemo(() => {
    const q = filters.search.trim().toUpperCase();
    return project.worstCells.filter(w => w.wcs > 0 && (persistFilter === 'ALL' || w.persistence === persistFilter) && (filters.tech === 'ALL' || w.tech === filters.tech) && (!q || w.cellName.toUpperCase().includes(q) || w.siteCode.toUpperCase().includes(q)));
  }, [project.worstCells, persistFilter, filters.tech, filters.search]);
  const pg = usePages(worst, 25, `${persistFilter}${filters.tech}${filters.search}`);

  return (
    <div className="p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">KPI Analytics &amp; Worst Cell Score</h1>
          <p className="text-xs text-slate-500">Period: {describePeriod(project.kpiRawPoints, config.analysis.periodDays, config.defaultTimeZone)}. Ratios come from summed counters where counters are loaded. Thresholds are engineering defaults, not 3GPP limits.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onOpenCheckpoints} className="h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">Optimization checkpoints</button>
          <label htmlFor="kpi-select" className="text-xs text-slate-500">KPI:</label>
          <select
            id="kpi-select"
            value={activeKpi.id}
            onChange={e => onSelectKpiId(e.target.value)}
            className="h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
          >
            {config.kpiCatalog.map(k => <option key={k.id} value={k.id}>{k.tech} · {k.name}</option>)}
          </select>
        </div>
      </div>

      {project.kpiSummaries.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-sm text-slate-500">
          No KPI data loaded. Import a KPI CSV/XLSX export or load a demo network.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                Network trend: {activeKpi.name}
              </div>
              <TrendLineChart series={trendSeries} unit={unitText} />
              <div className="mt-2 text-[11px] text-slate-500">
                Good: {activeKpi.direction === 'higher_better' ? '≥' : '≤'} {activeKpi.good}{unitText} · Bad: {activeKpi.direction === 'higher_better' ? '<' : '>'} {activeKpi.bad}{unitText} · Critical: {activeKpi.direction === 'higher_better' ? '≤' : '≥'} {activeKpi.critical}{unitText} · Min samples: {activeKpi.minSamples}
              </div>
            </div>
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-3">Cell Status Distribution</div>
              <SimpleBarChart items={statusDist} height={140} />
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Top Worst Cells (Ranked by WCS)</div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded text-xs">
                {(['ALL', 'chronic', 'new', 'intermittent', 'recovered'] as const).map(f => (
                  <button key={f} onClick={() => setPersistFilter(f)} className={`px-2.5 py-1 rounded ${persistFilter === f ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>
                    {f === 'ALL' ? 'All' : f}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-right font-medium">#</th>
                    <th className="px-3 py-2 text-left font-medium">Cell</th>
                    <th className="px-3 py-2 text-left font-medium">Tech</th>
                    <th className="px-3 py-2 text-right font-medium">WCS</th>
                    <th className="px-3 py-2 text-left font-medium">Persistence</th>
                    <th className="px-3 py-2 text-left font-medium">Dominant KPI</th>
                    <th className="px-3 py-2 text-left font-medium">Contribution Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                  {pg.rows.map((w, idx) => (
                    <tr key={w.cellKey} onClick={() => onSelectCell(w.cellKey)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-3 py-2 text-right text-slate-400">{pg.offset + idx + 1}</td>
                      <td className="px-3 py-2 font-mono font-medium">{w.cellName}</td>
                      <td className="px-3 py-2">{w.tech}</td>
                      <td className={`px-3 py-2 text-right font-semibold ${w.wcs >= 40 ? 'text-red-600 dark:text-red-400' : w.wcs >= 15 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                        {w.wcs.toFixed(2)}{w.partialData ? '*' : ''}
                      </td>
                      <td className="px-3 py-2">{w.persistence}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{w.dominantKpiId}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-500">
                        {w.contributions.slice(0, 2).map(c => `${c.kpiId}: ${c.value} (sev ${c.severity}, imp ${c.impact})`).join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {worst.length === 0 && <div className="p-8 text-center text-xs text-slate-500">No degraded cell matches these filters.</div>}
            </div>
            {worst.length > 25 && <Pager page={pg.page} pages={pg.pages} total={pg.total} onPage={pg.setPage} />}
          </div>

          {project.unmatchedKpiRows.length > 0 && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded text-xs text-amber-800 dark:text-amber-300">
              <strong>{project.unmatchedKpiRows.length.toLocaleString()} KPI row(s) were not used.</strong> Example: row {project.unmatchedKpiRows[0].row}, "{project.unmatchedKpiRows[0].cellKey}": {project.unmatchedKpiRows[0].reason}. The Excel report lists all of them.
            </div>
          )}
        </>
      )}
    </div>
  );
};
