import React from 'react';
import {
  Home, Upload, Table2, FileCode2, GitCompare, BarChart3,
  AlertTriangle, ShieldCheck, Map as MapIcon, Compass, Download, Settings, HelpCircle,
} from 'lucide-react';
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
    if (id === 'rules' && project.violations.length) return String(project.violations.filter(v => !v.excepted).length);
    return null;
  };

  return (
    <aside className="w-52 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between overflow-y-auto">
      <nav aria-label="Primary navigation" className="p-2.5 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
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
                      className={`w-full h-8 px-2.5 rounded text-xs flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0 truncate">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--rnis-accent)]' : ''}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {cnt !== null && (
                        <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">{cnt}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
        <div className="font-medium text-slate-700 dark:text-slate-300">Data Summary</div>
        <div className="tabular-nums flex justify-between"><span>Sites</span><span>{project.sites.length.toLocaleString()}</span></div>
        <div className="tabular-nums flex justify-between"><span>Cells</span><span>{project.cells.length.toLocaleString()}</span></div>
        <div className="tabular-nums flex justify-between"><span>Relations</span><span>{project.relations.length.toLocaleString()}</span></div>
      </div>
    </aside>
  );
};
