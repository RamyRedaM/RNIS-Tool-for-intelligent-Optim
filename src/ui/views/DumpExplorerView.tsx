import React, { useMemo, useState } from 'react';
import { Pager, usePages } from '../components/Pager';
import { PackedObject } from '../../dump/moStore';
import { classifyObjectClass } from '../../dump/nokiaRaml';
import type { AppFilters } from '../types';
import type { ProjectState } from '../../model/types';

interface DumpExplorerViewProps {
  project: ProjectState;
  onVerifyParam: (field: string) => void;
  filters: AppFilters;
}

export const DumpExplorerView: React.FC<DumpExplorerViewProps> = ({ project, onVerifyParam, filters }) => {
  const [tab, setTab] = useState<'objects' | 'resolver'>('resolver');
  const [query, setQuery] = useState('');
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const x of project.mos) m.set(x.class, (m.get(x.class) ?? 0) + 1); return m; }, [project.mos]);
  const classes = useMemo(() => [...counts.keys()].filter(c => filters.tech === 'ALL' || [filters.tech, 'common', 'other'].includes(classifyObjectClass(c))).sort(), [counts, filters.tech]);
  const own = filters.tech === '4G' ? 'lte.' : filters.tech === '5G' ? 'nr.' : filters.tech === '3G' ? 'umts.' : filters.tech === '2G' ? 'gsm.' : '';
  const params = project.paramResolver.filter(p => p.field.startsWith(own));
  const [selectedClass, setSelectedClass] = useState<string>(classes[0] || '');
  const activeClass = selectedClass && classes.includes(selectedClass) ? selectedClass : (classes[0] || '');

  const classMos = useMemo(
    () => {
      const q = query.trim().toLowerCase(), top = filters.search.trim().toLowerCase();
      const memo = new Map();
      return project.mos.filter(m => m.class === activeClass && (!top || m.dn.toLowerCase().includes(top) || Object.values(m.params).some(v => v.toLowerCase().includes(top))) && (!q || m.dn.toLowerCase().includes(q) || (m instanceof PackedObject ? m.matches(q, memo) : Object.entries(m.params).some(([k, v]) => `${k}=${v}`.toLowerCase().includes(q)))));
    },
    [project.mos, activeClass, query, filters.search]
  );
  const pg = usePages(classMos, 50, activeClass + query + filters.search);

  return (
    <div className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Dump Explorer &amp; Parameter Resolver</h1>
          <div className="text-xs text-slate-500 tabular-nums">{project.dumps.length} dump(s) · {project.mos.length.toLocaleString()} managed objects loaded</div>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded">
          <button onClick={() => setTab('resolver')} className={`px-3 py-1 text-xs rounded ${tab === 'resolver' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Parameter Resolver</button>
          <button onClick={() => setTab('objects')} className={`px-3 py-1 text-xs rounded ${tab === 'objects' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Object Classes ({classes.length})</button>
        </div>
      </div>

      {project.mos.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-sm text-slate-500">
          No RAML dump objects loaded. Import a Nokia RAML XML/GZ/ZIP dump or load a demo network.
        </div>
      ) : tab === 'resolver' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Canonical Field</th>
                <th className="px-3 py-2 text-left font-medium">Source Class.Param</th>
                <th className="px-3 py-2 text-right font-medium">Coverage</th>
                <th className="px-3 py-2 text-left font-medium">Sample Raw → Eng</th>
                <th className="px-3 py-2 text-left font-medium">Conf</th>
                <th className="px-3 py-2 text-left font-medium">Note</th>
                <th className="px-3 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {params.map(p => (
                <tr key={p.field}>
                  <td className="px-3 py-2 font-mono font-medium">{p.field}</td>
                  <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{p.selectedClass}.{p.selectedParam}</td>
                  <td className="px-3 py-2 text-right">{p.coverageCount} / {p.totalCells}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    {p.sampleRaw.length ? `${p.sampleRaw[0]} → ${p.sampleConverted[0]}` : '-'}
                  </td>
                  <td className={`px-3 py-2 font-semibold ${p.confidence === 'A' ? 'text-emerald-600' : p.confidence === 'B' ? 'text-blue-600' : 'text-amber-600'}`}>
                    {p.confidence}{p.confidence === 'C' ? ' (VERIFY)' : ''}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-slate-500 max-w-xs truncate" title={p.note}>{p.note}</td>
                  <td className="px-3 py-2 text-right">
                    {p.userVerified ? (
                      <span className="text-emerald-600 text-[11px]">Verified</span>
                    ) : (
                      <button onClick={() => onVerifyParam(p.field)} className="text-[11px] text-[var(--rnis-accent)] hover:underline">Mark verified</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-2 space-y-0.5 max-h-[520px] overflow-y-auto">
            {classes.map(cls => {
              const cnt = counts.get(cls) ?? 0;
              return (
                <button
                  key={cls}
                  onClick={() => setSelectedClass(cls)}
                  className={`w-full px-2.5 py-1.5 rounded text-xs flex justify-between ${activeClass === cls ? 'bg-slate-200 dark:bg-slate-800 font-semibold' : 'hover:bg-slate-100 dark:hover:bg-slate-800/50'}`}
                >
                  <span className="font-mono">{cls}</span>
                  <span className="tabular-nums text-slate-500">{cnt}</span>
                </button>
              );
            })}
          </div>
          <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-auto max-h-[520px]">
            <input aria-label="Filter objects" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter by DN or parameter, for example phyCellId=120" className="w-full h-9 px-3 text-xs bg-transparent border-b border-slate-200 dark:border-slate-800" />
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">DistName</th>
                  <th className="px-3 py-2 text-left font-medium">Parameters</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pg.rows.map(m => (
                  <tr key={m.dn}>
                    <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{m.dn}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {Object.entries(m.params).map(([k, v]) => `${k}=${v}`).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pg.total === 0 && <div className="p-8 text-center text-xs text-slate-500">No object matches this filter{filters.search.trim() ? ` and the search "${filters.search.trim()}" in the top bar` : ''}.</div>}
            <Pager page={pg.page} pages={pg.pages} total={pg.total} onPage={pg.setPage} />
          </div>
        </div>
      )}
    </div>
  );
};
