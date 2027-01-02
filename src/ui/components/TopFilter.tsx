import React from 'react';
import type { Cell } from '../../model/types';
import { cellCode } from '../../model/cellFields';
import type { AppFilters } from '../types';

/** The same test on every screen: technology and search text of the top bar. */
export function cellMatches(c: Cell, f: Pick<AppFilters, 'search' | 'tech'>): boolean {
  if (f.tech !== 'ALL' && c.tech !== f.tech) return false;
  const q = f.search.trim().toLowerCase();
  return !q || c.cellName.toLowerCase().includes(q) || c.siteCode.toLowerCase().includes(q) || (c.mrbtsId || c.wbtsId || '').includes(q) || String(cellCode(c) ?? '') === q;
}
export const filterIsOn = (f: AppFilters): boolean => f.tech !== 'ALL' || f.search.trim() !== '';
/** Keys of the cells that pass the top bar, or null when nothing is filtered. */
export const matchingKeys = (cells: Cell[], f: AppFilters): Set<string> | null => (filterIsOn(f) ? new Set(cells.filter(c => cellMatches(c, f)).map(c => c.cellKey)) : null);

/** Says that a list is shortened by the top bar, so that missing rows are not taken for missing data. */
export const FilterNote: React.FC<{ filters: AppFilters; shown: number; total: number; what: string }> = ({ filters, shown, total, what }) => (!filterIsOn(filters) ? null : (
  <div data-testid="filter-note" className="text-xs text-slate-500">
    Top bar filter: {[filters.tech !== 'ALL' && filters.tech, filters.search.trim() && `"${filters.search.trim()}"`].filter(Boolean).join(', ')}. {shown.toLocaleString()} of {total.toLocaleString()} {what} shown.
  </div>
));
