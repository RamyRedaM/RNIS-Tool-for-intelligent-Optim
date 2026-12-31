import React from 'react';
import {
  Home, Upload, Table2, FileCode2, GitCompare, BarChart3,
  AlertTriangle, ShieldCheck, SlidersHorizontal, Map as MapIcon, Compass, Download, Settings, HelpCircle,
} from 'lucide-react';
import { RNIS_APP_VERSION } from '../../core/project';
import { countFindings } from '../../rules/engine';
import type { ProjectState } from '../../model/types';
import type { ViewId } from '../types';

interface SidebarProps {
  activeView: ViewId;
  onNavigate: (view: ViewId) => void;
  project: ProjectState;
}

const NAV_GROUPS: { label: string; items: { id: ViewId; label: string; icon: React.ComponentType<{ className?: string }> }[] }[] = [
  {
    label: 'Workspace',
    items: [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'import', label: 'Import Wizard', icon: Upload },
      { id: 'inventory', label: 'Inventory', icon: Table2 },
      { id: 'dump', label: 'Dump Explorer', icon: FileCode2 },
      { id: 'correlation', label: 'Correlation', icon: GitCompare },
    ],
  },
  {
    label: 'Analysis',
    items: [
      { id: 'kpi', label: 'KPI Analytics', icon: BarChart3 },
      { id: 'areas', label: 'Problem Areas', icon: AlertTriangle },
      { id: 'rules', label: 'Rule Audit', icon: ShieldCheck },
      { id: 'son', label: 'SON', icon: SlidersHorizontal },
      { id: 'map', label: 'Sites Map', icon: MapIcon },
      { id: 'site360', label: 'Site 360', icon: Compass },
    ],
  },
  {
    label: 'Output',
    items: [
      { id: 'export', label: 'Export Centre', icon: Download },
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'help', label: 'Help & Self-Test', icon: HelpCircle },
    ],
  },
];

export const Sidebar: React.FC<SidebarProps> = ({ activeView, onNavigate, project }) => {
  const countFor = (id: ViewId): string | null => {
    if (id === 'inventory' && project.cells.length) return String(project.cells.length);
    if (id === 'dump' && project.mos.length) return String(project.mos.length);
    if (id === 'correlation' && project.correlations.length) return String(project.correlations.length);
    if (id === 'areas' && project.problemAreas.length) return String(project.problemAreas.length);
    if (id === 'rules' && project.violations.length) return String(countFindings(project.ruleSummaries));
    if (id === 'son' && project.son?.changeQueue.length) return String(project.son.changeQueue.length);
    return null;
  };

  return (
    <aside className="w-56 shrink-0 border-r border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#121214] flex flex-col justify-between overflow-y-auto">
      <nav aria-label="Primary navigation" className="p-3 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold text-[#6e6e73] dark:text-[#86868b] tracking-[0.01em]">
              {group.label}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                const cnt = countFor(item.id);
                return (
                  <li key={item.id}>
                    <button
                      onClick={() => onNavigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full h-8.5 px-2.5 rounded-lg text-[12.5px] flex items-center justify-between gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-black/[0.065] dark:bg-white/[0.12] text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold'
                          : 'text-[#515154] dark:text-[#a1a1a6] hover:bg-black/[0.035] dark:hover:bg-white/[0.06] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] font-normal'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0 truncate">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--rnis-accent)]' : 'text-[#86868b]'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {cnt !== null && (
                        <span className="text-[11px] font-medium tabular-nums text-[#6e6e73] dark:text-[#86868b]">{cnt}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-black/[0.06] dark:border-white/[0.08] text-[11px] text-[#6e6e73] dark:text-[#86868b] space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Data Summary</span>
          <span className="tabular-nums text-[10px]">v{RNIS_APP_VERSION}</span>
        </div>
        <div className="tabular-nums flex justify-between"><span>Sites</span><span>{project.sites.length.toLocaleString()}</span></div>
        <div className="tabular-nums flex justify-between"><span>Cells</span><span>{project.cells.length.toLocaleString()}</span></div>
        <div className="tabular-nums flex justify-between"><span>Relations</span><span>{project.relations.length.toLocaleString()}</span></div>
      </div>
    </aside>
  );
};
