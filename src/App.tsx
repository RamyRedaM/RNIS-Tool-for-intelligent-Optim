import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_CONFIG, type RnisConfig } from './config/defaults';
import { generateDemoProject } from './demo/generator';
import { applyCoordinateSwap, applyExceptions, resolveDiff } from './core/pipeline';
import { mergeConfig } from './config/defaults';
import type { Commands } from './worker/commands';
import { isEncryptedProjectBytes, RNIS_APP_VERSION, RNIS_SCHEMA_VERSION, unpackProject } from './core/project';
import { reviveObjects } from './dump/moStore';
import { clearAutosave, loadAutosave, saveAutosave } from './core/storage';
import { JobCancelled, runCommand } from './core/workerClient';
import { saveBytesFile, uid } from './core/security';
import type { CheckpointReview, GeoJSONFeature, JobRecord, ProjectState } from './model/types';
import { TopBar } from './ui/components/TopBar';
import { Sidebar } from './ui/components/Sidebar';
import { RightPanel } from './ui/components/RightPanel';
import { JobTray } from './ui/components/JobTray';
import { HomeView } from './ui/views/HomeView';
import { ImportWizardView } from './ui/views/ImportWizardView';
import { InventoryView } from './ui/views/InventoryView';
import { DumpExplorerView } from './ui/views/DumpExplorerView';
import { CorrelationView, type DiffAction } from './ui/views/CorrelationView';
import { KpiAnalyticsView } from './ui/views/KpiAnalyticsView';
import { ProblemAreasView } from './ui/views/ProblemAreasView';
import { RuleAuditView } from './ui/views/RuleAuditView';
import { SonView } from './ui/views/SonView';
import { MapView } from './ui/views/MapView';
import { Site360View } from './ui/views/Site360View';
import { ExportCentreView } from './ui/views/ExportCentreView';
import { SettingsView } from './ui/views/SettingsView';
import { HelpView } from './ui/views/HelpView';
import type { AppFilters, SelectionState, ViewId } from './ui/types';
import { AlertCircle, Lock, RotateCcw, X } from 'lucide-react';

function createEmptyProject(): ProjectState {
  const now = new Date().toISOString();
  return {
    schemaVersion: RNIS_SCHEMA_VERSION,
    appVersion: RNIS_APP_VERSION,
    name: 'Untitled RF Project',
    author: 'RF Engineer',
    created: now,
    modified: now,
    isDirty: false,
    resultsStale: false,
    sites: [],
    nodes: [],
    sectors: [],
    cells: [],
    relations: [],
    sources: [],
    dumps: [],
    mos: [],
    paramResolver: [],
    correlations: [],
    kpiRawPoints: [],
    kpiSummaries: [],
    unmatchedKpiRows: [],
    worstCells: [],
    problemAreas: [],
    violations: [],
    ruleSummaries: [],
    ruleKpiLinks: [],
    ruleExceptions: [],
    geojsonOverlay: null,
    templates: [],
    userSynonyms: {},
    auditLog: [
      { id: uid('aud'), ts: now, action: 'SESSION_START', detail: 'Initialized offline RF Network Intelligence Studio workspace.' },
    ],
  };
}

const AUTOSAVE_KEY = 'current_workspace_v2';

export default function App() {
  const [project, setProject] = useState<ProjectState>(() => createEmptyProject());
  const [config, setConfig] = useState<RnisConfig>(() => DEFAULT_CONFIG);
  const [activeView, setActiveView] = useState<ViewId>('home');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('rnis_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [filters, setFilters] = useState<AppFilters>({
    search: '',
    tech: 'ALL',
    kpiId: DEFAULT_CONFIG.kpiCatalog[0]?.id || '',
  });
  const [selection, setSelection] = useState<SelectionState>({
    siteKey: null,
    cellKey: null,
    violationId: null,
    problemAreaId: null,
  });

  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [trayOpen, setTrayOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [recoveryOffer, setRecoveryOffer] = useState<{ savedAt: string; state: ProjectState; config: RnisConfig } | null>(null);
  const [pendingEncryptedBytes, setPendingEncryptedBytes] = useState<{ bytes: Uint8Array; fileName: string } | null>(null);
  const [decryptPassword, setDecryptPassword] = useState('');
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const openFileRef = useRef<HTMLInputElement | null>(null);
  const workerCancelsRef = useRef<Map<string, () => void>>(new Map());
  /** Kept in memory only, so that Save writes an encrypted project back as encrypted. */
  const passwordRef = useRef<string>('');
  const projectRef = useRef(project);
  projectRef.current = project;
  const configRef = useRef(config);
  configRef.current = config;
  const busy = jobs.find((j) => j.status === 'running') ?? null;

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ text, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Sync Tailwind v4 class-based dark mode
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('rnis_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  // Ctrl+K / Cmd+K global search focus
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Listen for Google Maps Platform quota/auth failure signals
  useEffect(() => {
    const handleQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  // Check IndexedDB autosave on mount for crash recovery
  useEffect(() => {
    let alive = true;
    loadAutosave<{ project: ProjectState; config: RnisConfig }>(AUTOSAVE_KEY).then((rec) => {
      if (!alive || !rec?.payload?.project) return;
      if ((rec.payload.project.cells?.length ?? 0) > 0 && rec.payload.project.isDirty) {
        setRecoveryOffer({ savedAt: rec.savedAt, state: { ...rec.payload.project, mos: reviveObjects(rec.payload.project.mos) }, config: rec.payload.config || DEFAULT_CONFIG });
      }
    });
    return () => { alive = false; };
  }, []);

  // Debounced autosave to IndexedDB working cache
  useEffect(() => {
    const accent = config.ui.accentColor;
    const custom = /^#[0-9a-f]{6}$/i.test(accent) && accent !== DEFAULT_CONFIG.ui.accentColor;
    for (const v of ['--rnis-accent', '--rnis-accent-hover']) {
      if (custom) document.documentElement.style.setProperty(v, accent); else document.documentElement.style.removeProperty(v);
    }
  }, [config.ui.accentColor]);

  // Warn before the tab closes with unsaved work
  useEffect(() => {
    if (!project.isDirty || !project.cells.length) return;
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [project.isDirty, project.cells.length]);

  useEffect(() => {
    if (project.cells.length === 0 && project.mos.length === 0) return;
    // An encrypted project must not leave a readable copy in the browser cache
    if (passwordRef.current || !project.isDirty) return;
    const timer = setTimeout(() => {
      saveAutosave(AUTOSAVE_KEY, { project, config });
    }, 1500);
    return () => clearTimeout(timer);
  }, [project, config]);

  const appendLog = useCallback((action: string, detail: string) => {
    setProject((prev) => ({
      ...prev,
      modified: new Date().toISOString(),
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action, detail }],
    }));
  }, []);

  /** Run one background job. Returns null when it was cancelled or failed; the project is then unchanged. */
  const run = useCallback(async <K extends keyof Commands>(title: string, cmd: K, payload: Parameters<Commands[K]>[0]): Promise<Awaited<ReturnType<Commands[K]>> | null> => {
    const id = uid('job');
    setJobs((prev) => [{ id, title, status: 'running' as const, done: 0, total: 100, unit: '', startedAt: new Date().toISOString(), note: 'Starting' }, ...prev].slice(0, 30));
    const finish = (status: JobRecord['status'], note: string) => {
      workerCancelsRef.current.delete(id);
      setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status, note, done: status === 'completed' ? j.total ?? 0 : j.done, finishedAt: new Date().toISOString() } : j)));
    };
    const handle = runCommand(cmd, payload, (done, total, note) => setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, done, total, note } : j))));
    workerCancelsRef.current.set(id, handle.cancel);
    try {
      const out = await handle.promise;
      finish('completed', 'Completed');
      return out;
    } catch (e) {
      const cancelled = e instanceof JobCancelled;
      finish(cancelled ? 'cancelled' : 'error', (e as Error).message);
      showToast(cancelled ? `${title} was cancelled. Nothing was changed.` : `${title} failed: ${(e as Error).message}`, cancelled ? 'info' : 'error');
      return null;
    }
  }, [showToast]);

  const analyse = useCallback(async (p: ProjectState, cfg: RnisConfig): Promise<boolean> => {
    const next = await run('Analysis', 'analyse', { project: p, config: cfg });
    if (next) setProject(next);
    return Boolean(next);
  }, [run]);

  const handleRecalculate = useCallback(async () => {
    if (await analyse(projectRef.current, configRef.current)) { const p = projectRef.current; showToast(!p.kpiRawPoints.length && p.kpiSummaries.length ? 'Rules were recalculated. This project was saved without raw data, so its KPI results and problem areas stay as they were.' : 'KPIs, problem areas and rules were recalculated with the current settings.'); }
  }, [analyse, showToast]);

  /** Store an import, then calculate everything that depends on it. */
  const handleCommitImport = useCallback(async (p: ProjectState, action: string, detail: string) => {
    const now = new Date().toISOString();
    const next = { ...p, auditLog: [...p.auditLog, { id: uid('aud'), ts: now, action, detail }] };
    setProject(next);
    await analyse(next, configRef.current);
  }, [analyse]);

  const okToReplace = useCallback(() => !projectRef.current.isDirty || !projectRef.current.cells.length
    || window.confirm('The current project has unsaved changes. Replace it anyway?'), []);

  const handleLoadDemo = useCallback((kind: 'clean' | 'faulty') => {
    if (!okToReplace()) return;
    passwordRef.current = '';
    const demo = generateDemoProject(kind, 48, config);
    setProject(demo);
    setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId: null });
    showToast(`Loaded the ${kind} demo network (${demo.sites.length} sites, ${demo.cells.length} cells).`);
  }, [config, okToReplace, showToast]);

  const handleResolveDiff = useCallback((corId: string, field: string, action: DiffAction) => {
    setProject((prev) => resolveDiff(prev, corId, field, action, config));
  }, [config]);

  const handleApplySwap = useCallback((siteKey: string) => {
    setProject((prev) => {
      const next = applyCoordinateSwap(prev, siteKey, config);
      return { ...next, auditLog: [...next.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'COORD_SWAPPED', detail: `Swapped latitude and longitude of ${siteKey.replace('SITE:', '')}.` }] };
    });
    showToast('Latitude and longitude swapped. Recalculate to refresh the results.');
  }, [config, showToast]);

  const handleVerifyParam = useCallback((field: string) => {
    // Stored in the settings, so the confirmation survives the next import and analysis
    setConfig((prev) => ({ ...prev, paramDictionaryNokia: prev.paramDictionaryNokia.map((e) => (e.field === field ? { ...e, userVerified: true } : e)) }));
    setProject((prev) => ({
      ...prev,
      paramResolver: prev.paramResolver.map((p) => p.field === field ? { ...p, userVerified: true, confidence: 'A' as const } : p),
      isDirty: true,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'PARAM_VERIFIED', detail: `User verified parameter mapping for ${field}.` }],
    }));
  }, []);

  const handleAddException = useCallback((vioId: string, reason: string, expiryDate: string) => {
    setProject((prev) => {
      const target = prev.violations.find((v) => v.id === vioId);
      if (!target) return prev;
      const now = new Date().toISOString();
      return applyExceptions({
        ...prev,
        ruleExceptions: [...prev.ruleExceptions, { id: uid('exc'), violationId: target.id, ruleId: target.ruleId, cells: target.cells, reason, expiryDate, createdAt: now }],
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: now, action: 'RULE_EXCEPTION', detail: `Accepted ${target.ruleId} (${target.cellNames.join(', ')}) until ${expiryDate}: ${reason}` }],
      });
    });
    showToast('Exception saved.');
  }, [showToast]);

  const handleRemoveException = useCallback((vioId: string) => {
    setProject((prev) => {
      const v = prev.violations.find((x) => x.id === vioId);
      if (!v) return prev;
      return applyExceptions({
        ...prev,
        ruleExceptions: prev.ruleExceptions.filter((e) => !(e.ruleId === v.ruleId && e.cells.length === v.cells.length && e.cells.every((c) => v.cells.includes(c)))),
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'EXCEPTION_REMOVED', detail: `${v.ruleId} (${v.cellNames.join(', ')})` }],
      });
    });
  }, []);

  const handleLoadGeoJson = useCallback((name: string, features: GeoJSONFeature[]) => {
    setProject((prev) => ({
      ...prev,
      geojsonOverlay: { name, features },
      isDirty: true,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'GEOJSON_OVERLAY', detail: `Loaded ${features.length} feature(s) from ${name}.` }],
    }));
    showToast(`Loaded GeoJSON overlay: ${name} (${features.length} features).`);
  }, [showToast]);

  const handleReviewCheckpoint = useCallback((id: string, review: CheckpointReview | null) => {
    setProject((prev) => {
      const next = { ...prev.checkpointReviews };
      if (review) next[id] = review; else delete next[id];
      return { ...prev, checkpointReviews: next, isDirty: true };
    });
  }, []);

  const handleUpdateConfig = useCallback((next: RnisConfig) => {
    setConfig(next);
    setProject((prev) => ({
      ...prev,
      isDirty: true,
      resultsStale: prev.cells.length > 0 ? true : prev.resultsStale,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'CONFIG_UPDATED', detail: 'Settings changed. Results are out of date until recalculated.' }],
    }));
    showToast('Settings saved. Press Recalculate to refresh the results.');
  }, [showToast]);

  const handleSaveProject = useCallback(async () => {
    try {
      const bytes = await run('Save project', 'saveProject', { project, config, mode: 'full', password: passwordRef.current || undefined });
      if (!bytes) return;
      const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'rnis_project';
      await saveBytesFile(bytes, `${safeName}.rnisproj`, 'application/zip', 'RNIS Project Archive', '.rnisproj');
      setProject((prev) => ({
        ...prev,
        isDirty: false,
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'PROJECT_SAVED', detail: `Saved ${safeName}.rnisproj (${bytes.byteLength} bytes).` }],
      }));
      clearAutosave(AUTOSAVE_KEY);
      showToast(`Saved ${safeName}.rnisproj${passwordRef.current ? ' (encrypted)' : ''}.`);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // the save dialog was closed
      showToast((e as Error).message, 'error');
    }
  }, [project, config, run, showToast]);

  const finishOpenProject = useCallback(async (bytes: Uint8Array, fileName: string, password?: string) => {
    try {
      const { state, config: loadedCfg, warnings, integrityOk } = await unpackProject(bytes, password);
      setProject({ ...state, auditLog: [...state.auditLog, ...warnings.map((w) => ({ id: uid('aud'), ts: new Date().toISOString(), action: w.code, detail: w.message }))] });
      passwordRef.current = password ?? '';
      if (password) clearAutosave(AUTOSAVE_KEY);
      if (loadedCfg) setConfig(loadedCfg);
      setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId: null });
      setPendingEncryptedBytes(null);
      setDecryptPassword('');
      setDecryptError(null);
      if (!integrityOk) {
        showToast(`Opened ${fileName} with ${warnings.length} integrity warning(s). Check Audit Log.`, 'error');
      } else {
        showToast(`Opened ${fileName} (${state.cells.length} cells, SHA-256 verified).`);
      }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === 'PASSWORD_REQUIRED') {
        setPendingEncryptedBytes({ bytes, fileName });
        setDecryptError(null);
      } else if (password !== undefined) {
        setDecryptError(msg);
      } else {
        showToast(msg, 'error');
      }
    }
  }, [showToast]);

  const handleOpenProjectFile = useCallback(async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !okToReplace()) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isEncryptedProjectBytes(bytes)) {
      setPendingEncryptedBytes({ bytes, fileName: file.name });
      setDecryptError(null);
      return;
    }
    await finishOpenProject(bytes, file.name);
  }, [finishOpenProject, okToReplace]);

  const handleCancelJob = useCallback((id: string) => {
    const cancelFn = workerCancelsRef.current.get(id);
    if (cancelFn) cancelFn();
  }, []);

  const handleSelectCell = useCallback((cellKey: string) => {
    const cell = project.cells.find((c) => c.cellKey === cellKey);
    setSelection((prev) => ({ ...prev, cellKey, siteKey: cell?.siteKey ?? prev.siteKey, violationId: null, problemAreaId: null }));
  }, [project.cells]);

  /** Enter in the search box: open the exact match, otherwise list all matches. */
  const handleSearch = useCallback(() => {
    const q = filters.search.trim().toUpperCase();
    if (!q) return;
    const cell = project.cells.find((c) => c.cellName.toUpperCase() === q);
    const site = cell ? undefined : project.sites.find((s) => [s.siteCode, ...(s.aliases ?? [])].some((k) => k.toUpperCase() === q) || s.nodes.some((n) => n.mrbtsId === q || n.wbtsId === q));
    if (cell) handleSelectCell(cell.cellKey);
    if (site) setSelection({ siteKey: site.siteKey, cellKey: null, violationId: null, problemAreaId: null });
    setActiveView(cell || site ? 'site360' : 'inventory');
  }, [filters.search, project.cells, project.sites, handleSelectCell]);

  const handlePeriod = useCallback((periodDays: number) => {
    const next = { ...configRef.current, analysis: { ...configRef.current.analysis, periodDays } };
    setConfig(next);
    if (projectRef.current.kpiRawPoints.length) void analyse(projectRef.current, next);
  }, [analyse]);

  const handleSelectSite = useCallback((siteKey: string) => {
    setSelection({ siteKey, cellKey: null, violationId: null, problemAreaId: null });
  }, []);

  const handleSelectViolation = useCallback((violationId: string) => {
    setSelection({ siteKey: null, cellKey: null, violationId, problemAreaId: null });
  }, []);

  const handleSelectArea = useCallback((problemAreaId: string) => {
    setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId });
    // Colour the map by the KPI that defines the area
    const kpi = projectRef.current.problemAreas.find((a) => a.id === problemAreaId)?.dominantKpiId;
    if (kpi) setFilters((f) => ({ ...f, kpiId: kpi }));
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#f5f5f7] dark:bg-black text-[#1d1d1f] dark:text-[#f5f5f7]">
      <input
        ref={openFileRef}
        type="file"
        accept=".rnisproj,.zip"
        className="hidden"
        onChange={handleOpenProjectFile}
      />

      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <TopBar
        projectName={project.name}
        isDirty={project.isDirty}
        resultsStale={project.resultsStale}
        filters={filters}
        onFiltersChange={setFilters}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onRename={(name) => setProject((prev) => ({ ...prev, name, isDirty: true }))}
        periodDays={config.analysis.periodDays}
        onPeriodChange={handlePeriod}
        onRecalculate={handleRecalculate}
        onSearchSubmit={handleSearch}
        onSaveProject={handleSaveProject}
        onOpenProject={() => openFileRef.current?.click()}
        onNavigate={setActiveView}
        searchRef={searchRef}
      />

      {recoveryOffer && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 text-xs flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            Unsaved session found in local cache from {recoveryOffer.savedAt.slice(0, 19).replace('T', ' ')}. Restore?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setProject(recoveryOffer.state);
                setConfig(mergeConfig(recoveryOffer.config));
                setRecoveryOffer(null);
                showToast('Recovered autosaved project from IndexedDB cache.');
              }}
              className="px-2.5 py-1 bg-amber-600 text-white rounded font-medium"
            >
              Restore
            </button>
            <button
              onClick={() => {
                clearAutosave(AUTOSAVE_KEY);
                setRecoveryOffer(null);
              }}
              className="px-2.5 py-1 border border-amber-300 dark:border-amber-700 rounded text-amber-900 dark:text-amber-200"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar activeView={activeView} onNavigate={setActiveView} project={project} />

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto relative" inert={Boolean(busy)}>
          {activeView === 'home' && (
            <HomeView
              project={project}
              onNavigate={setActiveView}
              onLoadDemo={handleLoadDemo}
              onSelectArea={(id) => { handleSelectArea(id); setActiveView('areas'); }}
            />
          )}
          {activeView === 'import' && (
            <ImportWizardView
              project={project}
              config={config}
              run={run}
              onCommit={handleCommitImport}
              onUpdateProject={setProject}
              onNavigate={setActiveView}
            />
          )}
          {activeView === 'inventory' && (
            <InventoryView
              project={project}
              filters={filters}
              selectedCellKey={selection.cellKey}
              onSelectCell={handleSelectCell}
            />
          )}
          {activeView === 'dump' && (
            <DumpExplorerView filters={filters} project={project} onVerifyParam={handleVerifyParam} />
          )}
          {activeView === 'correlation' && (
            <CorrelationView filters={filters} project={project} onResolveDiff={handleResolveDiff} />
          )}
          {activeView === 'kpi' && (
            <KpiAnalyticsView
              project={project}
              config={config}
              selectedKpiId={filters.kpiId}
              filters={filters}
              onOpenCheckpoints={() => setActiveView('rules')}
              onSelectKpiId={(id) => setFilters((f) => ({ ...f, kpiId: id }))}
              onSelectCell={handleSelectCell}
            />
          )}
          {activeView === 'areas' && (
            <ProblemAreasView
              filters={filters}
              config={config}
              project={project}
              onSelectArea={handleSelectArea}
              onNavigate={setActiveView}
            />
          )}
          {activeView === 'rules' && (
            <RuleAuditView
              filters={filters}
              project={project}
              config={config}
              onUpdateConfig={handleUpdateConfig}
              onRunRules={handleRecalculate}
              onSelectViolation={handleSelectViolation}
              onAddException={handleAddException}
              onRemoveException={handleRemoveException}
              onReviewCheckpoint={handleReviewCheckpoint}
              onSelectCell={handleSelectCell}
              onOpenKpi={(id) => { setFilters((f) => ({ ...f, kpiId: id })); setActiveView('kpi'); }}
              onOpenSon={() => setActiveView('son')}
            />
          )}
          {activeView === 'son' && (
            <SonView
              project={project}
              config={config}
              run={run}
              onUpdateProject={setProject}
              onNavigate={setActiveView}
              onSelectSite={handleSelectSite}
              onSelectCell={handleSelectCell}
              onNotify={showToast}
            />
          )}
          {activeView === 'map' && (
            <MapView
              project={project}
              config={config}
              filters={filters}
              selection={selection}
              onSelectSite={handleSelectSite}
              onSelectCell={handleSelectCell}
              onSelectArea={handleSelectArea}
              onOpenSite360={(sk) => { handleSelectSite(sk); setActiveView('site360'); }}
              onLoadGeoJson={handleLoadGeoJson}
              onError={(m) => showToast(m, 'error')}
            />
          )}
          {activeView === 'site360' && (
            <Site360View
              project={project}
              selection={selection}
              kpiId={filters.kpiId}
              onApplySwap={handleApplySwap}
              onSelectSite={handleSelectSite}
              onSelectCell={handleSelectCell}
              onOpenSitesMap={(sk) => { handleSelectSite(sk); setActiveView('map'); }}
            />
          )}
          {activeView === 'export' && (
            <ExportCentreView
              project={project}
              config={config}
              selectedKpiId={filters.kpiId}
              selectedArea={project.problemAreas.find((a) => a.id === selection.problemAreaId) ?? null}
              run={run}
              onLog={appendLog}
              onSaved={(password) => { passwordRef.current = password; if (password) clearAutosave(AUTOSAVE_KEY); setProject((prev) => ({ ...prev, isDirty: false })); }}
            />
          )}
          {activeView === 'settings' && (
            <SettingsView config={config} onUpdateConfig={handleUpdateConfig} />
          )}
          {activeView === 'help' && <HelpView />}
        </main>

        <RightPanel
          project={project}
          selection={selection}
          onClearSelection={() => setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId: null })}
          onNavigate={setActiveView}
          onSelectCell={handleSelectCell}
        />
      </div>

      {busy && (
        <div role="status" data-testid="busy" className="fixed inset-0 z-40 bg-black/20 flex items-center justify-center">
          <div className="w-96 p-5 rounded-xl bg-white dark:bg-[#1d1d1f] border border-black/[0.1] dark:border-white/[0.14] shadow-xl space-y-3 text-[12.5px]">
            <div className="flex justify-between gap-3"><span className="font-semibold">{busy.title}</span><span className="tabular-nums text-[#6e6e73]">{busy.total ? Math.min(100, Math.round((busy.done / busy.total) * 100)) : 0}%</span></div>
            <div className="h-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.12] overflow-hidden"><div className="h-full bg-[var(--rnis-accent)]" style={{ width: `${busy.total ? Math.min(100, (busy.done / busy.total) * 100) : 10}%` }} /></div>
            <div className="flex justify-between gap-3"><span className="truncate text-[#6e6e73] dark:text-[#a1a1a6]">{busy.note}</span><button onClick={() => handleCancelJob(busy.id)} className="shrink-0 font-medium text-[#d70015] dark:text-[#ff453a] cursor-pointer">Cancel</button></div>
          </div>
        </div>
      )}

      <JobTray
        jobs={jobs}
        auditLog={project.auditLog}
        open={trayOpen}
        onToggleOpen={() => setTrayOpen((o) => !o)}
        onCancelJob={handleCancelJob}
      />

      {/* Inline toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-11 right-5 z-50 px-4 py-2.5 rounded-2xl shadow-lg border text-[12px] font-medium flex items-center gap-2 max-w-md apple-glass ${
            toast.kind === 'error'
              ? 'border-[#d70015]/30 text-[#d70015] dark:text-[#ff453a]'
              : 'border-black/[0.1] dark:border-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7]'
          }`}
        >
          {toast.kind === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} aria-label="Dismiss notification" className="text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Password prompt modal for encrypted .rnisproj files */}
      {pendingEncryptedBytes && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              finishOpenProject(pendingEncryptedBytes.bytes, pendingEncryptedBytes.fileName, decryptPassword);
            }}
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Lock className="w-4 h-4 text-[var(--rnis-accent)]" />
              <span>Unlock Encrypted Project</span>
            </div>
            <p className="text-xs text-slate-500">
              {pendingEncryptedBytes.fileName} is encrypted with AES-256-GCM. Enter the project password to open it locally.
            </p>
            <input
              type="password"
              autoFocus
              value={decryptPassword}
              onChange={(e) => setDecryptPassword(e.target.value)}
              placeholder="Project password"
              className="w-full h-9 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800"
            />
            {decryptError && <div className="text-xs text-red-600 dark:text-red-400">{decryptError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setPendingEncryptedBytes(null); setDecryptPassword(''); setDecryptError(null); }}
                className="h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded"
              >
                Cancel
              </button>
              <button type="submit" className="h-8 px-3 text-xs font-medium bg-[var(--rnis-accent)] text-white rounded">
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
