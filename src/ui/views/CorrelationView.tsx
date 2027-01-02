import React, { useMemo, useState } from 'react';
import { Pager, usePages } from '../components/Pager';
import { FilterNote, filterIsOn, matchingKeys } from '../components/TopFilter';
import type { AppFilters } from '../types';
import type { CorrelationBucket, ProjectState } from '../../model/types';

interface CorrelationViewProps {
  project: ProjectState;
  filters: AppFilters;
  onResolveDiff: (corId: string, field: string, action: DiffAction) => void;
}

export type DiffAction = 'accepted_dump' | 'kept_csdb' | 'flagged' | 'reopened';

const BUCKET_LABELS: Record<CorrelationBucket, string> = {
  matched_consistent: 'Matched & consistent',
  matched_discrepancy: 'Matched with discrepancies',
  csdb_only: 'CSDB only',
  dump_only: 'Dump only',
  key_conflict: 'Key conflict',
  node_not_in_dump_scope: 'Node not in dump scope',
};

export const CorrelationView: React.FC<CorrelationViewProps> = ({ project, filters, onResolveDiff }) => {
  const [bucketFilter, setBucketFilter] = useState<CorrelationBucket | 'ALL'>('ALL');

  const records = useMemo(() => {
    if (!filterIsOn(filters)) return project.correlations;
    const keys = matchingKeys(project.cells, filters)!, q = filters.search.trim().toLowerCase();
    return project.correlations.filter(r => (r.cellKey && keys.has(r.cellKey)) || (r.dumpCellKey && keys.has(r.dumpCellKey))
      || ((filters.tech === 'ALL' || (r.cellKey ?? r.dumpCellKey ?? '').startsWith(filters.tech)) && q !== '' && [r.siteCode, r.csdbCellName, r.dumpCellName, r.mrbtsId].some(x => x?.toLowerCase().includes(q))));
  }, [project.correlations, project.cells, filters]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of records) map[c.bucket] = (map[c.bucket] || 0) + 1;
    return map;
  }, [records]);

  const rows = useMemo(() => records.filter(c => bucketFilter === 'ALL' || c.bucket === bucketFilter), [records, bucketFilter]);
  const pg = usePages(rows, 100, `${bucketFilter}${filters.tech}${filters.search}`);

  return (
    <div className="p-5 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">CSDB ↔ Dump Correlation</h1>
        <p className="text-xs text-slate-500">One-to-one matching using MRBTS ID + Local Cell ID, CGI, eNB/gNB ID, and cell name.</p>
      </div>

      {project.dumpNotes?.map(n => (
        <div key={n} data-testid="dump-note" className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">{n}</div>
      ))}

      <FilterNote filters={filters} shown={records.length} total={project.correlations.length} what="records" />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          onClick={() => setBucketFilter('ALL')}
          className={`p-3 rounded border text-left transition-colors ${bucketFilter === 'ALL' ? 'border-[var(--rnis-accent)] bg-white dark:bg-slate-900' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'}`}
        >
          <div className="text-[11px] text-slate-500">All</div>
          <div className="text-lg font-semibold tabular-nums">{records.length}</div>
        </button>
        {(Object.keys(BUCKET_LABELS) as CorrelationBucket[]).map((b) => (
          <button
            key={b}
            onClick={() => setBucketFilter(b)}
            className={`p-3 rounded border text-left transition-colors ${bucketFilter === b ? 'border-[var(--rnis-accent)] bg-white dark:bg-slate-900' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'}`}
          >
            <div className="text-[11px] text-slate-500 truncate">{BUCKET_LABELS[b]}</div>
            <div className={`text-lg font-semibold tabular-nums ${b === 'key_conflict' || b === 'matched_discrepancy' ? 'text-amber-600 dark:text-amber-400' : ''}`}>
              {counts[b] || 0}
            </div>
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
        {rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">No correlation records in this bucket.</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Bucket</th>
                <th className="px-3 py-2 text-left font-medium">Site / MRBTS</th>
                <th className="px-3 py-2 text-left font-medium">CSDB Cell</th>
                <th className="px-3 py-2 text-left font-medium">Dump Cell</th>
                <th className="px-3 py-2 text-left font-medium">Match / Conf</th>
                <th className="px-3 py-2 text-left font-medium">Differences / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {pg.rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{BUCKET_LABELS[r.bucket]}</td>
                  <td className="px-3 py-2 font-mono">{r.siteCode} / {r.mrbtsId || '-'}</td>
                  <td className="px-3 py-2 font-mono">{r.csdbCellName || '-'}</td>
                  <td className="px-3 py-2 font-mono">{r.dumpCellName || '-'}</td>
                  <td className="px-3 py-2 text-slate-500">{r.matchMethod || '-'} {r.confidence ? `(${Math.round(r.confidence * 100)}%)` : ''}</td>
                  <td className="px-3 py-2 space-y-1">
                    {r.diffs.map(d => (
                      <div key={d.field} className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-medium">{d.field}:</span>
                        <span>CSDB={String(d.csdbValue)} vs Dump={String(d.dumpValue)}</span>
                        {d.resolution ? (
                          <span className="flex gap-1.5"><span className="text-emerald-600">{d.resolution === 'accepted_dump' ? 'Dump value accepted' : d.resolution === 'kept_csdb' ? 'CSDB value kept' : 'Flagged'}</span><button onClick={() => onResolveDiff(r.id, d.field, 'reopened')} className="underline text-slate-500">Undo</button></span>
                        ) : (
                          <span className="flex gap-1.5">
                            <button onClick={() => onResolveDiff(r.id, d.field, 'accepted_dump')} className="underline text-[var(--rnis-accent)]">Accept dump</button>
                            <button onClick={() => onResolveDiff(r.id, d.field, 'kept_csdb')} className="underline text-slate-500">Keep CSDB</button>
                            <button onClick={() => onResolveDiff(r.id, d.field, 'flagged')} className="underline text-amber-600">Flag</button>
                          </span>
                        )}
                      </div>
                    ))}
                    {r.note && <div className="text-[11px] text-slate-500">{r.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length > 100 && <Pager page={pg.page} pages={pg.pages} total={pg.total} onPage={pg.setPage} />}
      </div>
    </div>
  );
};
