import React from 'react';
import { Moon, Search, Sun, Save, FolderOpen, Settings } from 'lucide-react';
import { RNIS_APP_VERSION } from '../../core/project';
import type { Tech } from '../../model/types';
import type { AppFilters, ViewId } from '../types';
import rnisCatLogo from '../../assets/images/rnis_cat_logo_badge.jpg';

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
    <header className="rnis-topbar-crimson text-white h-13 shrink-0 border-b border-black/25 dark:border-white/[0.1] px-5 flex items-center justify-between gap-6 z-20">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.025em] text-white whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
        >
          <img
            src={rnisCatLogo}
            alt="RNIS mascot logo"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-full object-cover ring-1.5 ring-white/40 shadow-sm shrink-0"
          />
          <span>RNIS</span>
        </button>
        <span className="text-[11px] font-medium text-white/70 tabular-nums whitespace-nowrap shrink-0">
          v{RNIS_APP_VERSION}
        </span>
        <span className="text-white/30" aria-hidden="true">/</span>
        <input
          aria-label="Project name"
          title="Project name (click to edit)"
          value={projectName}
          onChange={(e) => onRename(e.target.value)}
          className="w-[190px] min-w-[70px] text-[13px] bg-transparent text-white/90 truncate rounded px-1 border border-transparent hover:border-white/25 focus:border-white/60 focus:bg-white/10"
        />
        {isDirty && <span className="text-[11px] font-medium text-[#ffd426] whitespace-nowrap shrink-0">Unsaved</span>}
        {resultsStale && (
          <button onClick={onRecalculate} title="Data or settings changed after the last calculation" className="h-7 px-3 text-[11px] font-semibold rounded-full bg-[#ff9f0a] hover:bg-[#ffb340] text-[#1d1d1f] whitespace-nowrap shrink-0 cursor-pointer">Recalculate</button>
        )}
      </div>

      <div className="flex items-center gap-2 min-w-0 flex-1 max-w-xl">
        <div className="relative flex-1 min-w-[150px]">
          <Search className="w-3.5 h-3.5 text-white/65 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="global-search" className="sr-only">Global search</label>
          <input
            ref={searchRef}
            id="global-search"
            type="search"
            value={filters.search}
            onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') onSearchSubmit(); }}
            placeholder="Search site, cell, MRBTS, PCI (Ctrl+K)"
            className="w-full h-8 pl-8.5 pr-3 text-[12px] bg-white/[0.12] hover:bg-white/[0.16] border border-white/[0.16] focus:border-white/60 focus:bg-white/[0.2] rounded-full text-white placeholder:text-white/65 transition-colors"
          />
        </div>
        <label htmlFor="tech-filter" className="sr-only">Technology filter</label>
        <select
          id="tech-filter"
          value={filters.tech}
          onChange={(e) => onFiltersChange({ ...filters, tech: e.target.value as Tech | 'ALL' })}
          className="h-8 px-3 text-[12px] font-medium bg-white/[0.12] border border-white/[0.16] rounded-full text-white shrink-0 cursor-pointer hover:bg-white/[0.2] transition-colors"
        >
          <option value="ALL" className="bg-white text-[#1d1d1f]">All Tech</option>
          <option value="2G" className="bg-white text-[#1d1d1f]">2G</option>
          <option value="3G" className="bg-white text-[#1d1d1f]">3G</option>
          <option value="4G" className="bg-white text-[#1d1d1f]">4G LTE</option>
          <option value="5G" className="bg-white text-[#1d1d1f]">5G NR</option>
        </select>
        <select
          aria-label="KPI period"
          value={periodDays}
          onChange={(e) => onPeriodChange(Number(e.target.value))}
          className="h-8 px-3 text-[12px] font-medium bg-white/[0.12] border border-white/[0.16] rounded-full text-white shrink-0 cursor-pointer hover:bg-white/[0.2] transition-colors"
        >
          {[...new Set([0, 1, 3, 7, 14, 30, periodDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d} className="bg-white text-[#1d1d1f]">{d === 0 ? 'All days' : d === 1 ? 'Last day' : `Last ${d} days`}</option>)}
        </select>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onOpenProject}
          aria-label="Open project file"
          className="h-8 px-3.5 text-[12px] font-medium text-white hover:bg-white/[0.15] border border-white/[0.28] rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Open</span>
        </button>
        <button
          onClick={onSaveProject}
          aria-label="Save project file"
          className="h-8 px-4 text-[12px] font-semibold text-[#990f24] bg-white hover:bg-white/92 rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer shadow-sm"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Save</span>
        </button>
        <button
          onClick={() => onNavigate('settings')}
          aria-label="Open settings"
          className="h-8 w-8 flex items-center justify-center text-white/80 hover:bg-white/[0.15] hover:text-white rounded-full shrink-0 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>
        <button
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="h-8 w-8 flex items-center justify-center text-white/80 hover:bg-white/[0.15] hover:text-white rounded-full shrink-0 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
