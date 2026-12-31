import React from 'react';
import { Moon, Search, Sun, Save, FolderOpen, Settings } from 'lucide-react';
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
  onSaveProject: () => void;
  onOpenProject: () => void;
  onNavigate: (view: ViewId) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}

export const TopBar: React.FC<TopBarProps> = ({
  projectName, isDirty, resultsStale, filters, onFiltersChange,
  theme, onToggleTheme, onSaveProject, onOpenProject, onNavigate, searchRef,
}) => {
  return (
    <header className="h-12 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={() => onNavigate('home')}
          className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 hover:text-[var(--rnis-accent)] transition-colors"
        >
          RNIS
        </button>
        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
        <span className="text-sm text-slate-700 dark:text-slate-300 truncate max-w-[220px]" title={projectName}>
          {projectName}
        </span>
        {isDirty && <span className="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">Unsaved</span>}
        {resultsStale && <span className="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">· Stale</span>}
      </div>

      <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md">
        <div className="relative flex-1 min-w-[140px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="global-search" className="sr-only">Global search</label>
          <input
            ref={searchRef}
            id="global-search"
            type="search"
            value={filters.search}
            onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            placeholder="Search site, cell, MRBTS, PCI (Ctrl+K)"
            className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[var(--rnis-accent)] focus:bg-white dark:focus:bg-slate-900 transition-colors"
          />
        </div>
        <label htmlFor="tech-filter" className="sr-only">Technology filter</label>
        <select
          id="tech-filter"
          value={filters.tech}
          onChange={(e) => onFiltersChange({ ...filters, tech: e.target.value as Tech | 'ALL' })}
          className="h-8 px-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 shrink-0"
        >
          <option value="ALL">All Tech</option>
          <option value="2G">2G</option>
          <option value="3G">3G</option>
          <option value="4G">4G LTE</option>
          <option value="5G">5G NR</option>
        </select>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenProject}
          aria-label="Open project file"
          className="h-8 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Open</span>
        </button>
        <button
          onClick={onSaveProject}
          aria-label="Save project file"
          className="h-8 px-3 text-xs font-medium text-white bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Save</span>
        </button>
        <button
          onClick={() => onNavigate('settings')}
          aria-label="Open settings"
          className="h-8 w-8 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded shrink-0 transition-colors"
        >
          <Settings className="w-4 h-4" />
        </button>
        <button
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="h-8 w-8 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded shrink-0 transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
