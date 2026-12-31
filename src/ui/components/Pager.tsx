import React, { useEffect, useState } from 'react';

/** Page through a list. Goes back to page 1 when the list gets shorter than the current page. */
export function usePages<T>(rows: T[], size = 50, resetKey: unknown = null) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  useEffect(() => { setPage(0); }, [resetKey]);
  const current = Math.min(page, pages - 1);
  return { rows: rows.slice(current * size, (current + 1) * size), page: current, pages, total: rows.length, offset: current * size, setPage };
}

export const Pager: React.FC<{ page: number; pages: number; total: number; onPage: (p: number) => void }> = ({ page, pages, total, onPage }) => (
  <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
    <span className="tabular-nums">Page {page + 1} of {pages} ({total.toLocaleString()} rows)</span>
    <div className="flex gap-1.5">
      <button disabled={page === 0} onClick={() => onPage(page - 1)} className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">Prev</button>
      <button disabled={page + 1 >= pages} onClick={() => onPage(page + 1)} className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">Next</button>
    </div>
  </div>
);
