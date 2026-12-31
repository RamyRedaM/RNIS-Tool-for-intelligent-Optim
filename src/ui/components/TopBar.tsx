import React from 'react';
import { Moon, Search, Sun, Save, FolderOpen, Settings } from 'lucide-react';
import { RNIS_APP_VERSION } from '../../core/project';
import type { Tech } from '../../model/types';
import type { AppFilters, ViewId } from '../types';

interface TopBarProps {
  projectName: string;
  isDirty: boolean;
  resultsStale: boolean;
  filters: AppFilters;
  onFiltersChange: (next: AppFilters) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onRename: (name: string) => void;
  periodDays: number;
  onPeriodChange: (days: number) => void;
  onRecalculate: () => void;
  onSearchSubmit: () => void;
  onSaveProject: () => void;
  onOpenProject: () => void;
  onNavigate: (view: ViewId) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}

export const TopBar: React.FC<TopBarProps> = ({
  projectName, isDirty, resultsStale, filters, onFiltersChange,
  onRename, periodDays, onPeriodChange, onRecalculate, onSearchSubmit,
  theme, onToggleTheme, onSaveProject, onOpenProject, onNavigate, searchRef,
}) => {
  return (
    <header className="apple-glass h-13 shrink-0 border-b border-black/[0.08] dark:border-white/[0.12] px-5 flex items-center justify-between gap-6 z-20">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          onClick={() => onNavigate('home')}
          className="text-[15px] font-semibold tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap shrink-0 hover:text-[var(--rnis-accent)] transition-colors"
        >
          RNIS
        </button>
        <span className="text-[11px] font-medium text-[#6e6e73] dark:text-[#86868b] tabular-nums whitespace-nowrap shrink-0">
          v{RNIS_APP_VERSION}
        </span>
        <span className="text-black/15 dark:text-white/20" aria-hidden="true">/</span>
        <input
          aria-label="Project name"
          title="Project name (click to edit)"
          value={projectName}
          onChange={(e) => onRename(e.target.value)}
          className="w-[190px] min-w-[70px] text-[13px] bg-transparent text-[#515154] dark:text-[#a1a1a6] truncate rounded px-1 border border-transparent hover:border-black/[0.1] focus:border-[var(--rnis-accent)]"
        />
        {isDirty && <span className="text-[11px] font-medium text-[#b25000] dark:text-[#ff9f0a] whitespace-nowrap shrink-0">Unsaved</span>}
        {resultsStale && (
          <button onClick={onRecalculate} title="Data or settings changed after the last calculation" className="h-7 px-3 text-[11px] font-medium rounded-full bg-[#b25000] text-white whitespace-nowrap shrink-0 cursor-pointer">Recalculate</button>
        )}
      </div>

      <div className="flex items-center gap-2 min-w-0 flex-1 max-w-xl">
        <div className="relative flex-1 min-w-[150px]">
          <Search className="w-3.5 h-3.5 text-[#86868b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="global-search" className="sr-only">Global search</label>
          <input
            ref={searchRef}
            id="global-search"
            type="search"
            value={filters.search}
            onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') onSearchSubmit(); }}
            placeholder="Search site, cell, MRBTS, PCI (Ctrl+K)"
            className="w-full h-8 pl-8.5 pr-3 text-[12px] bg-black/[0.045] dark:bg-white/[0.08] border border-transparent focus:border-[var(--rnis-accent)] focus:bg-white dark:focus:bg-[#1d1d1f] rounded-full text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] transition-colors"
          />
        </div>
        <label htmlFor="tech-filter" className="sr-only">Technology filter</label>
        <select
          id="tech-filter"
          value={filters.tech}
          onChange={(e) => onFiltersChange({ ...filters, tech: e.target.value as Tech | 'ALL' })}
          className="h-8 px-3 text-[12px] font-medium bg-black/[0.045] dark:bg-white/[0.08] border border-transparent rounded-full text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0 cursor-pointer hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-colors"
        >
          <option value="ALL">All Tech</option>
          <option value="2G">2G</option>
          <option value="3G">3G</option>
          <option value="4G">4G LTE</option>
          <option value="5G">5G NR</option>
        </select>
        <select
          aria-label="KPI period"
          value={periodDays}
          onChange={(e) => onPeriodChange(Number(e.target.value))}
          className="h-8 px-3 text-[12px] font-medium bg-black/[0.045] dark:bg-white/[0.08] border border-transparent rounded-full shrink-0 cursor-pointer"
        >
          {[...new Set([0, 1, 3, 7, 14, 30, periodDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 0 ? 'All days' : d === 1 ? 'Last day' : `Last ${d} days`}</option>)}
        </select>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onOpenProject}
          aria-label="Open project file"
          className="h-8 px-3.5 text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] border border-black/[0.1] dark:border-white/[0.14] rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Open</span>
        </button>
        <button
          onClick={onSaveProject}
          aria-label="Save project file"
          className="h-8 px-4 text-[12px] font-medium text-white bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer shadow-sm"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Save</span>
        </button>
        <button
          onClick={() => onNavigate('settings')}
          aria-label="Open settings"
          className="h-8 w-8 flex items-center justify-center text-[#515154] dark:text-[#a1a1a6] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] rounded-full shrink-0 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>
        <button
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="h-8 w-8 flex items-center justify-center text-[#515154] dark:text-[#a1a1a6] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] rounded-full shrink-0 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
