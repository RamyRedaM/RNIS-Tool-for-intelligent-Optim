import React, { useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, ArrowLeft, CheckCircle2, ChevronRight, Compass,
  Layers, ListChecks, Map as MapIcon, Play, Search, ShieldCheck,
  SlidersHorizontal, Upload, Zap,
} from 'lucide-react';
import type { RnisConfig } from '../../config/defaults';
import type { Commands } from '../../worker/commands';
import type {
  ProjectState,
  SonApprovalStatus,
  SonChangeItem,
  SonFunctionId,
  SonPackId,
  SonReadiness,
} from '../../model/types';
import {
  SON_FUNCTION_BY_ID,
  SON_FUNCTIONS,
  SON_PACKS,
  ensureSonState,
  evaluateSonReadiness,
} from '../../son/catalog';
import { captureBaselineSnapshot, resolvePolicy } from '../../son/solvers';
import { effectiveProject, sonDataKey, sonRunKey } from '../../son/context';
import { mergeIntoQueue } from '../../son/exporters';
import { importAlarmFile, importHourlyProfileFile, importNeighborHoFile } from '../../son/importers';
import { Pager, usePages } from '../components/Pager';
import type { ViewId } from '../types';
import { SonCharts } from './son/SonCharts';
import { SonQueueDrawer } from './son/SonQueueDrawer';

interface SonViewProps {
  project: ProjectState;
  config: RnisConfig;
  run: <K extends keyof Commands>(title: string, cmd: K, payload: Parameters<Commands[K]>[0]) => Promise<Awaited<ReturnType<Commands[K]>> | null>;
  onUpdateProject: React.Dispatch<React.SetStateAction<ProjectState>>;
  onNavigate: (view: ViewId) => void;
  onSelectSite: (siteKey: string) => void;
  onSelectCell: (cellKey: string) => void;
  onNotify: (msg: string, kind?: 'info' | 'error') => void;
}

const READINESS_META: Record<SonReadiness, { label: string; dot: string; text: string; bg: string }> = {
  ready: {
    label: 'Ready',
    dot: 'bg-[#248a3d] dark:bg-[#30d158]',
    text: 'text-[#1c7430] dark:text-[#30d158]',
    bg: 'bg-[#248a3d]/10 dark:bg-[#30d158]/15',
  },
  partial: {
    label: 'Partial',
    dot: 'bg-[#b25000] dark:bg-[#ff9f0a]',
    text: 'text-[#8f3f00] dark:text-[#ff9f0a]',
    bg: 'bg-[#ff9f0a]/12 dark:bg-[#ff9f0a]/15',
  },
  missing_inputs: {
    label: 'Missing Inputs',
    dot: 'bg-[#86868b]',
    text: 'text-[#6e6e73] dark:text-[#a1a1a6]',
    bg: 'bg-black/[0.05] dark:bg-white/[0.08]',
  },
};

const PACK_ICON: Record<SonPackId, React.ComponentType<{ className?: string }>> = {
  planning: Layers,
  anr: Compass,
  reuse: SlidersHorizontal,
  mobility: Activity,
  diagnostics: Zap,
};

export const SonView: React.FC<SonViewProps> = ({
  project,
  config,
  run,
  onUpdateProject,
  onNavigate,
  onSelectSite,
  onSelectCell,
  onNotify,
}) => {
  const son = ensureSonState(project);
  const [packFilter, setPackFilter] = useState<SonPackId | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [activeFnId, setActiveFnId] = useState<SonFunctionId | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [changeFilter, setChangeFilter] = useState<SonApprovalStatus | 'ALL'>('ALL');
  const [changeQuery, setChangeQuery] = useState('');
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, Record<string, string | number | boolean>>>({});
  const [feedMenuOpen, setFeedMenuOpen] = useState(false);

  const hoInputRef = useRef<HTMLInputElement | null>(null);
  const hourlyInputRef = useRef<HTMLInputElement | null>(null);
  const alarmInputRef = useRef<HTMLInputElement | null>(null);

  // Same values as the audit: live dump values first
  const effCells = useMemo(() => effectiveProject(project, config).cells, [project.cells, config]);
  // Readiness for all functions
  const readinessMap = useMemo(() => {
    const m = {} as Record<SonFunctionId, ReturnType<typeof evaluateSonReadiness>>;
    for (const f of SON_FUNCTIONS) m[f.id] = evaluateSonReadiness({ ...project, cells: effCells }, f.id);
    return m;
  }, [project, effCells]);
  const runKey = useMemo(() => sonRunKey(project, config), [project, config]);

  const counts = useMemo(() => {
    let ready = 0, partial = 0, missing = 0;
    for (const f of SON_FUNCTIONS) {
      const s = readinessMap[f.id].status;
      if (s === 'ready') ready++;
      else if (s === 'partial') partial++;
      else missing++;
    }
    return { ready, partial, missing };
  }, [readinessMap]);

  const filteredFunctions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return SON_FUNCTIONS.filter((f) => {
      if (packFilter !== 'ALL' && f.pack !== packFilter) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || f.techLabel.toLowerCase().includes(q) || f.description.toLowerCase().includes(q);
    });
  }, [packFilter, search]);

  const activeFn = activeFnId ? SON_FUNCTION_BY_ID[activeFnId] : null;
  const activeRun = activeFnId ? son.runs[activeFnId] : undefined;
  const activeReadiness = activeFnId ? readinessMap[activeFnId] : undefined;

  const currentPolicy = useMemo(() => {
    if (!activeFn) return {};
    const defaults: Record<string, string | number | boolean> = {};
    for (const p of activeFn.params) defaults[p.key] = p.defaultValue;
    return { ...defaults, ...(policyDrafts[activeFn.id] ?? {}) };
  }, [activeFn, policyDrafts]);

  // A result stays visible after a change, but says that it no longer matches
  const staleReason = useMemo(() => {
    if (!activeFn || !activeRun) return '';
    if (activeRun.dataKey !== runKey) return 'The network data changed after this run.';
    const now = resolvePolicy(activeFn.id, currentPolicy).policy;
    return activeRun.readinessStatus !== 'missing_inputs' && JSON.stringify(now) !== JSON.stringify(activeRun.paramsUsed) ? 'The settings changed after this run.' : '';
  }, [activeFn, activeRun, runKey, currentPolicy]);

  const setPolicyValue = (fnId: SonFunctionId, key: string, val: string | number | boolean) => {
    setPolicyDrafts((prev) => ({ ...prev, [fnId]: { ...(prev[fnId] ?? {}), [key]: val } }));
  };

  const handleRunFunction = async (fnId: SonFunctionId) => {
    const meta = SON_FUNCTION_BY_ID[fnId];
    const defaults: Record<string, string | number | boolean> = {};
    for (const p of meta.params) defaults[p.key] = p.defaultValue;
    const policy = { ...defaults, ...(policyDrafts[fnId] ?? {}) };

    const result = await run(`SON: ${meta.shortName}`, 'runSon', { project, functionId: fnId, policy, config });
    if (!result) return;
    onUpdateProject((prev) => {
      const curSon = ensureSonState(prev);
      return {
        ...prev,
        isDirty: true,
        son: { ...curSon, runs: { ...curSon.runs, [fnId]: result } },
      };
    });
    if (result.readinessStatus === 'missing_inputs') {
      onNotify(`${meta.shortName}: missing required inputs.`, 'error');
    } else {
      onNotify(`${meta.shortName} finished: ${result.changes.length} recommendation${result.changes.length === 1 ? '' : 's'}.`);
    }
  };

  const setChangeStatus = (fnId: SonFunctionId, changeId: string, status: SonApprovalStatus) => {
    onUpdateProject((prev) => {
      const curSon = ensureSonState(prev);
      const r = curSon.runs[fnId];
      if (!r) return prev;
      return {
        ...prev,
        isDirty: true,
        son: {
          ...curSon,
          runs: {
            ...curSon.runs,
            [fnId]: {
              ...r,
              changes: r.changes.map((c) => (c.id === changeId ? { ...c, approvalStatus: status } : c)),
            },
          },
        },
      };
    });
  };

  const bulkSetStatus = (fnId: SonFunctionId, status: SonApprovalStatus, ids: string[]) => {
    const pick = new Set(ids);
    onUpdateProject((prev) => {
      const curSon = ensureSonState(prev);
      const r = curSon.runs[fnId];
      if (!r) return prev;
      return {
        ...prev,
        isDirty: true,
        son: {
          ...curSon,
          runs: { ...curSon.runs, [fnId]: { ...r, changes: r.changes.map((c) => (pick.has(c.id) ? { ...c, approvalStatus: status } : c)) } },
        },
      };
    });
  };

  const queueApproved = (fnId: SonFunctionId) => {
    const r = son.runs[fnId];
    if (!r) return;
    const approved = r.changes.filter((c) => c.approvalStatus === 'approved');
    if (!approved.length) {
      onNotify('Approve at least one change row before queuing.', 'error');
      return;
    }
    if (staleReason) {
      onNotify(`${staleReason} Run the function again before you queue its changes.`, 'error');
      return;
    }
    const { added, duplicates } = mergeIntoQueue(son.changeQueue, approved);
    onUpdateProject((prev) => {
      const curSon = ensureSonState(prev);
      return { ...prev, isDirty: true, son: { ...curSon, changeQueue: mergeIntoQueue(curSon.changeQueue, approved).queue } };
    });
    onNotify(`Added ${added} approved change${added === 1 ? '' : 's'} to Change Queue.${duplicates ? ` ${duplicates} were already there.` : ''}`);
  };

  const handleCaptureBaseline = () => {
    if (!project.cells.length) {
      onNotify('Load a CSDB or dump before capturing a baseline snapshot.', 'error');
      return;
    }
    const snap = captureBaselineSnapshot(project, undefined, config);
    onUpdateProject((prev) => ({
      ...prev,
      isDirty: true,
      son: { ...ensureSonState(prev), baselineSnapshot: snap },
    }));
    onNotify(`Captured baseline snapshot (${snap.cells.length} cells) for NCDO.`);
  };

  const handleAuxFile = async (kind: 'ho' | 'hourly' | 'alarm', ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      if (kind === 'ho') {
        const res = await importNeighborHoFile(file, project);
        onUpdateProject((prev) => ({ ...prev, isDirty: true, son: { ...ensureSonState(prev), neighborHoStats: res.stats } }));
        onNotify(`Loaded ${res.matched} neighbor HO records (${res.skipped} skipped).`);
      } else if (kind === 'hourly') {
        const res = await importHourlyProfileFile(file, project);
        onUpdateProject((prev) => ({ ...prev, isDirty: true, son: { ...ensureSonState(prev), hourlyProfiles: res.profiles } }));
        onNotify(`Loaded ${res.matched} hourly profile rows (${res.skipped} skipped).`);
      } else {
        const res = await importAlarmFile(file, project);
        onUpdateProject((prev) => ({ ...prev, isDirty: true, son: { ...ensureSonState(prev), alarms: res.alarms } }));
        onNotify(`Loaded ${res.matched} alarm records (${res.skipped} skipped).`);
      }
      setFeedMenuOpen(false);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    }
  };

  const filteredChanges = useMemo(() => {
    const list = activeRun?.changes ?? [];
    const q = changeQuery.trim().toLowerCase();
    return list.filter((c) => {
      if (changeFilter !== 'ALL' && c.approvalStatus !== changeFilter) return false;
      if (!q) return true;
      return (
        c.targetName.toLowerCase().includes(q) ||
        c.parameter.toLowerCase().includes(q) ||
        c.reason.toLowerCase().includes(q) ||
        c.moClass.toLowerCase().includes(q)
      );
    });
  }, [activeRun, changeFilter, changeQuery]);

  const pager = usePages<SonChangeItem>(filteredChanges, 25, `${activeFnId}|${changeFilter}|${changeQuery}|${activeRun?.id ?? ''}`);
  const approvedCount = (activeRun?.changes ?? []).filter((c) => c.approvalStatus === 'approved').length;

  return (
    <div className="min-h-full flex flex-col">
      {/* Hidden file inputs for optional auxiliary SON feeds */}
      <input ref={hoInputRef} type="file" accept=".csv,.xlsx,.xlsm" className="hidden" onChange={(e) => handleAuxFile('ho', e)} />
      <input ref={hourlyInputRef} type="file" accept=".csv,.xlsx,.xlsm" className="hidden" onChange={(e) => handleAuxFile('hourly', e)} />
      <input ref={alarmInputRef} type="file" accept=".csv,.xlsx,.xlsm" className="hidden" onChange={(e) => handleAuxFile('alarm', e)} />

      {/* Frosted Sub-header */}
      <header className="sticky top-0 z-20 apple-glass border-b border-black/[0.08] dark:border-white/[0.1] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {activeFn ? (
            <button
              type="button"
              onClick={() => setActiveFnId(null)}
              aria-label="Back to SON Hub"
              className="h-8 px-3 rounded-full bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.09] dark:hover:bg-white/[0.14] text-[12px] font-medium flex items-center gap-1.5 text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All SON
            </button>
          ) : null}
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {activeFn ? activeFn.name : 'SON'}
            </h1>
            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              {activeFn
                ? `${activeFn.techLabel} · ${activeFn.actionKind} · Offline dry-run plan generator`
                : 'Self-Organizing Networks — 20 planning, neighbour, mobility, energy and fault functions'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 relative">
          <div className="relative">
            <button
              type="button"
              onClick={() => setFeedMenuOpen((v) => !v)}
              aria-expanded={feedMenuOpen}
              className="h-9 px-3.5 rounded-full bg-black/[0.055] hover:bg-black/[0.095] dark:bg-white/[0.09] dark:hover:bg-white/[0.15] text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              SON Feeds
            </button>
            {feedMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#2c2c2e] border border-black/[0.1] dark:border-white/[0.14] shadow-xl p-1.5 z-30 text-[12.5px]">
                <button type="button" onClick={() => hoInputRef.current?.click()} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer">
                  <div className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">Neighbor HO Matrix (CSV/XLSX)</div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">For MRO, CAD & ANR Cleanup ({son.neighborHoStats.length} loaded)</div>
                </button>
                <button type="button" onClick={() => hourlyInputRef.current?.click()} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer">
                  <div className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">Hourly Profiles (CSV/XLSX)</div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">For Energy Saving, MLB & 5G Sleep ({son.hourlyProfiles.length} rows)</div>
                </button>
                <button type="button" onClick={() => alarmInputRef.current?.click()} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer">
                  <div className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">Alarms / Maintenance (CSV/XLSX)</div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">Excludes outages from Sleeping Cell ({son.alarms.length} loaded)</div>
                </button>
                <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                <button type="button" onClick={() => { handleCaptureBaseline(); setFeedMenuOpen(false); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer">
                  <div className="font-medium text-[#0071e3] dark:text-[#2997ff]">Capture Baseline Snapshot</div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">Save current inventory for NCDO diff</div>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setQueueOpen(true)}
            className="h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12.5px] font-medium flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <ListChecks className="w-3.5 h-3.5" />
            Change Queue
            <span className="px-1.5 py-0.5 text-[10.5px] font-semibold rounded-full bg-white/20 tabular-nums">
              {son.changeQueue.length}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {!activeFn ? (
        <div className="p-6 max-w-7xl w-full mx-auto space-y-6">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="apple-card p-4">
              <div className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">Functions Ready</div>
              <div className="text-[28px] font-semibold tabular-nums text-[#248a3d] dark:text-[#30d158] mt-1">{counts.ready}<span className="text-[14px] text-[#86868b] font-normal"> / {SON_FUNCTIONS.length}</span></div>
            </div>
            <div className="apple-card p-4">
              <div className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">Partial Inputs</div>
              <div className="text-[28px] font-semibold tabular-nums text-[#b25000] dark:text-[#ff9f0a] mt-1">{counts.partial}</div>
            </div>
            <div className="apple-card p-4">
              <div className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">Missing Inputs</div>
              <div className="text-[28px] font-semibold tabular-nums text-[#6e6e73] dark:text-[#a1a1a6] mt-1">{counts.missing}</div>
            </div>
            <div className="apple-card p-4">
              <div className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">Queued Changes</div>
              <div className="text-[28px] font-semibold tabular-nums text-[#0071e3] dark:text-[#2997ff] mt-1">{son.changeQueue.length}</div>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="SON Packs">
              <button
                type="button"
                role="tab"
                aria-selected={packFilter === 'ALL'}
                onClick={() => setPackFilter('ALL')}
                className={`h-8 px-3.5 rounded-full text-[12px] font-medium cursor-pointer transition-colors ${
                  packFilter === 'ALL'
                    ? 'bg-[#1d1d1f] text-white dark:bg-[#f5f5f7] dark:text-[#1d1d1f]'
                    : 'bg-black/[0.05] text-[#515154] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#a1a1a6] dark:hover:bg-white/[0.14]'
                }`}
              >
                All ({SON_FUNCTIONS.length})
              </button>
              {SON_PACKS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={packFilter === p.id}
                  onClick={() => setPackFilter(p.id)}
                  className={`h-8 px-3.5 rounded-full text-[12px] font-medium cursor-pointer transition-colors ${
                    packFilter === p.id
                      ? 'bg-[#1d1d1f] text-white dark:bg-[#f5f5f7] dark:text-[#1d1d1f]'
                      : 'bg-black/[0.05] text-[#515154] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#a1a1a6] dark:hover:bg-white/[0.14]'
                  }`}
                >
                  {p.shortLabel}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#86868b] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter SON functions..."
                aria-label="Filter SON functions"
                className="w-full h-8.5 pl-8.5 pr-3 rounded-full bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.12] text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7]"
              />
            </div>
          </div>

          {/* 20-Function Card Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="son-function-grid">
            {filteredFunctions.map((fn) => {
              const rdy = readinessMap[fn.id];
              const rm = READINESS_META[rdy.status];
              const lastRun = son.runs[fn.id];
              const PackIcon = PACK_ICON[fn.pack];
              return (
                <button
                  key={fn.id}
                  type="button"
                  onClick={() => setActiveFnId(fn.id)}
                  className="apple-card p-5 text-left flex flex-col justify-between gap-4 hover:border-[#0071e3]/45 dark:hover:border-[#2997ff]/50 transition-all cursor-pointer group"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                        <PackIcon className="w-3.5 h-3.5 text-[#0071e3] dark:text-[#2997ff]" />
                        {fn.techLabel}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${rm.bg} ${rm.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${rm.dot}`} />
                        {rm.label}
                      </span>
                    </div>
                    <h2 className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] group-hover:text-[#0071e3] dark:group-hover:text-[#2997ff] transition-colors leading-snug">
                      {fn.name}
                    </h2>
                    <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2 leading-relaxed">
                      {fn.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-black/[0.06] dark:border-white/[0.08] text-[11.5px]">
                    <span className="text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                      {lastRun ? `${lastRun.changes.length} proposal${lastRun.changes.length === 1 ? '' : 's'}` : fn.actionKind}
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-[#0071e3] dark:text-[#2997ff]">
                      Open <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        /* Individual Function Workbench */
        <div className="flex-1 min-h-0 flex">
          {/* Compact 20-function side switcher */}
          <aside className="hidden lg:block w-60 shrink-0 lg:sticky lg:top-[73px] lg:self-start lg:max-h-[calc(100vh-140px)] border-r border-black/[0.07] dark:border-white/[0.09] bg-[#fbfbfd] dark:bg-[#121214] overflow-y-auto p-3 space-y-4">
            {SON_PACKS.map((pack) => (
              <div key={pack.id}>
                <div className="px-2 pb-1 text-[10.5px] font-semibold text-[#6e6e73] dark:text-[#86868b] tracking-wide uppercase">
                  {pack.shortLabel}
                </div>
                <div className="space-y-0.5">
                  {SON_FUNCTIONS.filter((f) => f.pack === pack.id).map((fn) => {
                    const active = fn.id === activeFn.id;
                    const dot = READINESS_META[readinessMap[fn.id].status].dot;
                    return (
                      <button
                        key={fn.id}
                        type="button"
                        onClick={() => { setActiveFnId(fn.id); setChangeFilter('ALL'); setChangeQuery(''); }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between gap-2 text-left cursor-pointer ${
                          active
                            ? 'bg-black/[0.07] dark:bg-white/[0.12] text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold'
                            : 'text-[#515154] dark:text-[#a1a1a6] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="truncate">{fn.shortName}</span>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </aside>

          <div className="flex-1 min-w-0 p-6 max-w-6xl mx-auto space-y-5">
            {/* Data Readiness Gate */}
            {activeReadiness && (
              <div className={`rounded-2xl p-4 border flex flex-wrap items-start justify-between gap-4 ${
                activeReadiness.status === 'ready'
                  ? 'bg-[#248a3d]/[0.06] border-[#248a3d]/20 dark:bg-[#30d158]/[0.08] dark:border-[#30d158]/25'
                  : activeReadiness.status === 'partial'
                    ? 'bg-[#ff9f0a]/[0.08] border-[#ff9f0a]/25'
                    : 'bg-black/[0.03] border-black/[0.08] dark:bg-white/[0.05] dark:border-white/[0.1]'
              }`}>
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px] font-semibold">
                    {activeReadiness.status === 'ready' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#248a3d] dark:text-[#30d158]" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#b25000] dark:text-[#ff9f0a]" />
                    )}
                    <span className="text-[#1d1d1f] dark:text-[#f5f5f7]">
                      Data Readiness: {READINESS_META[activeReadiness.status].label}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#515154] dark:text-[#a1a1a6]">{activeFn.description}</p>
                  <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                    {activeReadiness.available.map((a) => (
                      <span key={a} className="px-2 py-0.5 rounded-full bg-[#248a3d]/10 text-[#1c7430] dark:text-[#30d158] font-medium">✓ {a}</span>
                    ))}
                    {activeReadiness.missing.map((m) => (
                      <span key={m} className="px-2 py-0.5 rounded-full bg-amber-500/15 text-[#8f3f00] dark:text-[#ff9f0a] font-medium">Missing: {m}</span>
                    ))}
                  </div>
                </div>
                {activeReadiness.status !== 'ready' && (
                  <button
                    type="button"
                    onClick={() => onNavigate('import')}
                    className="h-8.5 px-3.5 rounded-full bg-white dark:bg-[#2c2c2e] border border-black/[0.12] dark:border-white/[0.16] text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] cursor-pointer shrink-0"
                  >
                    Open Import Wizard
                  </button>
                )}
              </div>
            )}

            {/* Policy Parameters & Run CTA */}
            <div className="apple-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Policy & Parameters</h2>
                <button
                  type="button"
                  onClick={() => handleRunFunction(activeFn.id)}
                  className="h-9 px-5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Run {activeFn.shortName}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {activeFn.params.map((p) => {
                  const val = currentPolicy[p.key];
                  return (
                    <label key={p.key} className="block space-y-1 text-[11.5px]">
                      <span className="font-medium text-[#515154] dark:text-[#a1a1a6]">
                        {p.label}{p.unit ? ` (${p.unit})` : ''}
                      </span>
                      {p.type === 'boolean' ? (
                        <div className="h-9 flex items-center">
                          <input
                            type="checkbox"
                            checked={Boolean(val)}
                            onChange={(e) => setPolicyValue(activeFn.id, p.key, e.target.checked)}
                            className="w-4 h-4 accent-[#0071e3] cursor-pointer"
                          />
                          <span className="ml-2 text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7]">{Boolean(val) ? 'Enabled' : 'Disabled'}</span>
                        </div>
                      ) : p.type === 'number' ? (
                        <input
                          type="number"
                          value={typeof val === 'number' && !Number.isFinite(val) ? '' : String(val)}
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          onChange={(e) => setPolicyValue(activeFn.id, p.key, e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-[#f5f5f7] dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.12] text-[12.5px] tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]"
                        />
                      ) : (
                        <input
                          type="text"
                          value={String(val ?? '')}
                          placeholder={p.hint}
                          onChange={(e) => setPolicyValue(activeFn.id, p.key, e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-[#f5f5f7] dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.12] text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7]"
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Results Section */}
            {!activeRun ? (
              <div className="apple-card p-10 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 mx-auto text-[#86868b] opacity-50" />
                <p className="text-[14px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">Ready to analyze</p>
                <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] max-w-md mx-auto">
                  Adjust any policy parameters above and click <strong>Run {activeFn.shortName}</strong> to generate a rollback-aware dry-run change plan.
                </p>
              </div>
            ) : activeRun.readinessStatus === 'missing_inputs' ? (
              <div className="apple-card p-8 text-center space-y-3">
                <AlertCircle className="w-8 h-8 mx-auto text-[#b25000] dark:text-[#ff9f0a]" />
                <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Not Evaluated — Missing Required Data</h3>
                <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] max-w-lg mx-auto">
                  {activeRun.notes.join(' ')} Load the missing file(s) from Import Wizard or SON Feeds, or load a Demo Network from Home to preview this module.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button type="button" onClick={() => onNavigate('import')} className="h-8.5 px-4 rounded-full bg-[#0071e3] text-white text-[12px] font-medium cursor-pointer">
                    Import Data
                  </button>
                  <button type="button" onClick={() => onNavigate('home')} className="h-8.5 px-4 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium cursor-pointer">
                    Go to Home
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {staleReason && (
                  <div role="status" className="rounded-2xl p-3.5 border bg-[#ff9f0a]/[0.08] border-[#ff9f0a]/25 text-[12.5px] text-[#8f3f00] dark:text-[#ff9f0a]">
                    {staleReason} Run the function again.
                  </div>
                )}
                {/* Metrics */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {activeRun.metrics.map((m) => (
                    <div key={m.label} className="apple-card p-4">
                      <div className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">{m.label}</div>
                      <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                        <span className="text-[22px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{m.after}</span>
                        {m.before !== m.after && (
                          <span className="text-[11.5px] text-[#86868b]">{m.delta ? `was ${m.before}` : ''}</span>
                        )}
                      </div>
                      {m.delta && (
                        <div className={`text-[11px] font-semibold tabular-nums mt-0.5 ${m.good ? 'text-[#248a3d] dark:text-[#30d158]' : 'text-[#6e6e73]'}`}>
                          {Number(m.delta) > 0 ? `+${m.delta}` : m.delta} change
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Notes */}
                {activeRun.notes.length > 0 && (
                  <div className="text-[12px] text-[#515154] dark:text-[#a1a1a6] px-1">
                    {activeRun.notes.join(' ')}
                  </div>
                )}

                {/* Chart */}
                {activeRun.chartData && <SonCharts chart={activeRun.chartData} />}

                {/* Change Table */}
                <div className="apple-card overflow-hidden">
                  <div className="px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                        Proposed Changes ({filteredChanges.length})
                      </span>
                      {(['ALL', 'pending', 'approved', 'held', 'rejected'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setChangeFilter(st)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium capitalize cursor-pointer ${
                            changeFilter === st
                              ? 'bg-[#1d1d1f] text-white dark:bg-[#f5f5f7] dark:text-[#1d1d1f]'
                              : 'bg-black/[0.045] text-[#515154] dark:bg-white/[0.08] dark:text-[#a1a1a6]'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="text"
                        value={changeQuery}
                        onChange={(e) => setChangeQuery(e.target.value)}
                        placeholder="Search cell / reason..."
                        aria-label="Search proposed changes"
                        className="h-7.5 px-3 rounded-full bg-[#f5f5f7] dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.12] text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={!filteredChanges.length}
                        onClick={() => bulkSetStatus(activeFn.id, 'approved', filteredChanges.map((c) => c.id))}
                        className="h-7.5 px-3 rounded-full bg-black/[0.06] hover:bg-black/[0.1] dark:bg-white/[0.1] text-[11.5px] font-medium disabled:opacity-40 cursor-pointer"
                      >
                        {filteredChanges.length === activeRun.changes.length ? 'Approve All' : `Approve Shown (${filteredChanges.length})`}
                      </button>
                      <button
                        type="button"
                        disabled={approvedCount === 0}
                        onClick={() => queueApproved(activeFn.id)}
                        className="h-7.5 px-3.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[11.5px] font-medium disabled:opacity-40 cursor-pointer"
                      >
                        Queue Approved ({approvedCount})
                      </button>
                    </div>
                  </div>

                  {pager.rows.length === 0 ? (
                    <div className="p-8 text-center text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
                      {activeRun.changes.length === 0
                        ? 'No problem found in the evaluated data. Read the notes above for what was not evaluated.'
                        : 'No change rows match the current filter.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[12px] text-left">
                        <thead className="bg-[#fbfbfd] dark:bg-[#141416] border-b border-black/[0.06] dark:border-white/[0.08] text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                          <tr>
                            <th className="py-2.5 px-3 font-medium">Target</th>
                            <th className="py-2.5 px-3 font-medium">MO / Param</th>
                            <th className="py-2.5 px-3 font-medium">Change</th>
                            <th className="py-2.5 px-3 font-medium">Reason</th>
                            <th className="py-2.5 px-3 font-medium">Conf</th>
                            <th className="py-2.5 px-3 font-medium text-right">Approval</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.07]">
                          {pager.rows.map((c) => (
                            <tr key={c.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">{c.targetName}</div>
                                <div className="flex items-center gap-2 mt-0.5 text-[10.5px] text-[#6e6e73]">
                                  <span>{c.tech} · {c.action}</span>
                                  {c.siteKey && (
                                    <button
                                      type="button"
                                      onClick={() => { onSelectSite(c.siteKey!); if (c.targetType === 'cell') onSelectCell(c.targetKey); onNavigate('map'); }}
                                      className="inline-flex items-center gap-0.5 text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
                                    >
                                      <MapIcon className="w-2.5 h-2.5" /> Map
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top font-mono text-[11px] text-[#515154] dark:text-[#a1a1a6]">
                                {c.moClass}.{c.parameter}
                                <div title={c.planBlock ?? c.plan?.dn} className="mt-0.5 font-sans text-[10.5px] text-[#6e6e73]">{c.plan ? 'In plan XML' : 'Excel and CSV only'}</div>
                              </td>
                              <td className="py-2.5 px-3 align-top tabular-nums max-w-[260px]">
                                <span className="text-[#86868b]">{c.previousValue}</span>
                                <span className="mx-1 text-[#86868b]">→</span>
                                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff] break-words">{c.proposedValue}</span>
                              </td>
                              <td className="py-2.5 px-3 align-top text-[#515154] dark:text-[#a1a1a6] max-w-[260px]">{c.reason}</td>
                              <td className="py-2.5 px-3 align-top font-semibold tabular-nums">{c.confidence}</td>
                              <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                                <div className="inline-flex rounded-full bg-black/[0.045] dark:bg-white/[0.08] p-0.5 gap-0.5">
                                  {(['approved', 'held', 'rejected'] as const).map((st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      aria-pressed={c.approvalStatus === st}
                                      onClick={() => setChangeStatus(activeFn.id, c.id, st)}
                                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium capitalize cursor-pointer ${
                                        c.approvalStatus === st
                                          ? st === 'approved'
                                            ? 'bg-[#248a3d] text-white'
                                            : st === 'held'
                                              ? 'bg-[#b25000] text-white'
                                              : 'bg-[#d70015] text-white'
                                          : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
                                      }`}
                                    >
                                      {st === 'approved' ? 'OK' : st === 'held' ? 'Hold' : 'No'}
                                    </button>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {filteredChanges.length > 25 && (
                    <Pager page={pager.page} pages={pager.pages} total={pager.total} onPage={pager.setPage} />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <SonQueueDrawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        projectName={project.name}
        dataKey={queueOpen ? sonDataKey(project, config) : ''}
        queue={son.changeQueue}
        runs={son.runs}
        onRemoveItem={(id) => onUpdateProject((prev) => ({
          ...prev, isDirty: true, son: { ...ensureSonState(prev), changeQueue: ensureSonState(prev).changeQueue.filter((c) => c.id !== id) },
        }))}
        onClearQueue={() => onUpdateProject((prev) => ({
          ...prev, isDirty: true, son: { ...ensureSonState(prev), changeQueue: [] },
        }))}
        onNotify={onNotify}
      />
    </div>
  );
};
