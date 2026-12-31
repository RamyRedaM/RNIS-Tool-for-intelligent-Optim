import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_CONFIG, type RnisConfig } from './config/defaults';
import { generateDemoProject } from './demo/generator';
import { evaluateRules, computeRuleKpiLinks } from './rules/engine';
import { analyzeKpis } from './kpi/kpiEngine';
import { classifyProblemAreas } from './kpi/spatialCluster';
import { isEncryptedProjectBytes, packProject, RNIS_APP_VERSION, RNIS_SCHEMA_VERSION, unpackProject } from './core/project';
import { clearAutosave, loadAutosave, saveAutosave } from './core/storage';
import { runCancellableInlineJob } from './core/workerClient';
import { saveBytesFile, uid } from './core/security';
import { normalizeState } from './model/identifiers';
import type { GeoJSONFeature, JobRecord, ProjectState } from './model/types';
import { TopBar } from './ui/components/TopBar';
import { Sidebar } from './ui/components/Sidebar';
import { RightPanel } from './ui/components/RightPanel';
import { JobTray } from './ui/components/JobTray';
import { HomeView } from './ui/views/HomeView';
import { ImportWizardView } from './ui/views/ImportWizardView';
import { InventoryView } from './ui/views/InventoryView';
import { DumpExplorerView } from './ui/views/DumpExplorerView';
import { CorrelationView } from './ui/views/CorrelationView';
import { KpiAnalyticsView } from './ui/views/KpiAnalyticsView';
import { ProblemAreasView } from './ui/views/ProblemAreasView';
import { RuleAuditView } from './ui/views/RuleAuditView';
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
    kpiId: DEFAULT_CONFIG.kpiCatalog[0]?.id || 'LTE_CSSR',
    period: 'ALL',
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
        setRecoveryOffer({ savedAt: rec.savedAt, state: rec.payload.project, config: rec.payload.config || DEFAULT_CONFIG });
      }
    });
    return () => { alive = false; };
  }, []);

  // Debounced autosave to IndexedDB working cache
  useEffect(() => {
    if (project.cells.length === 0 && project.mos.length === 0) return;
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

  const handleLoadDemo = useCallback((kind: 'clean' | 'faulty') => {
    const demo = generateDemoProject(kind, 48, config);
    setProject(demo);
    setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId: null });
    showToast(`Loaded synthetic ${kind} demo network (${demo.sites.length} sites, ${demo.cells.length} cells).`);
  }, [config, showToast]);

  const handleRunRulesAndKpis = useCallback(() => {
    setProject((prev) => {
      const kpiRes = analyzeKpis(prev.cells, prev.kpiRawPoints, config.kpiCatalog);
      const areaRes = classifyProblemAreas(prev.sites, prev.cells, kpiRes.summaries, config.kpiCatalog);
      const ruleRes = evaluateRules(prev.sites, prev.cells, prev.relations, config, prev.ruleExceptions);
      const links = computeRuleKpiLinks(ruleRes.violations, kpiRes.summaries, config.kpiCatalog);
      const now = new Date().toISOString();
      return {
        ...prev,
        kpiSummaries: kpiRes.summaries,
        worstCells: kpiRes.worstCells,
        problemAreas: areaRes,
        violations: ruleRes.violations,
        ruleSummaries: ruleRes.summaries,
        ruleKpiLinks: links,
        resultsStale: false,
        modified: now,
        auditLog: [
          ...prev.auditLog,
          { id: uid('aud'), ts: now, action: 'ANALYSIS_RERUN', detail: `Evaluated ${ruleRes.violations.length} violations, ${areaRes.length} problem area(s), ${links.length} rule-KPI links.` },
        ],
      };
    });
    showToast('Rule audit, KPI analysis, and spatial classification re-computed.');
  }, [config, showToast]);

  const handleResolveDiff = useCallback((corId: string, field: string, action: 'accepted_dump' | 'kept_csdb' | 'flagged') => {
    setProject((prev) => {
      let updatedDumpVal: string | number | null | undefined;
      let targetCellKey: string | undefined;
      const correlations = prev.correlations.map((c) => {
        if (c.id !== corId) return c;
        targetCellKey = c.cellKey;
        const diffs = c.diffs.map((d) => {
          if (d.field !== field) return d;
          updatedDumpVal = d.dumpValue;
          return { ...d, resolution: action };
        });
        return { ...c, diffs };
      });
      const cells = action === 'accepted_dump' && targetCellKey && updatedDumpVal !== undefined
        ? prev.cells.map((cell) => {
            if (cell.cellKey !== targetCellKey) return cell;
            const fk = field.toLowerCase();
            if (fk === 'pci' && cell.lte) return { ...cell, lte: { ...cell.lte, pci: Number(updatedDumpVal) } };
            if (fk === 'pci' && cell.nr) return { ...cell, nr: { ...cell.nr, pci: Number(updatedDumpVal) } };
            if (fk === 'tac' && cell.lte) return { ...cell, lte: { ...cell.lte, tac: String(updatedDumpVal) } };
            if (fk === 'tac' && cell.nr) return { ...cell, nr: { ...cell.nr, tac: String(updatedDumpVal) } };
            if ((fk === 'earfcn dl' || fk === 'earfcndl') && cell.lte) return { ...cell, lte: { ...cell.lte, earfcnDl: Number(updatedDumpVal) } };
            if (fk === 'nr-arfcn' && cell.nr) return { ...cell, nr: { ...cell.nr, arfcnDl: Number(updatedDumpVal) } };
            if (fk === 'psc' && cell.umts) return { ...cell, umts: { ...cell.umts, psc: Number(updatedDumpVal) } };
            if (fk === 'lac' && cell.umts) return { ...cell, umts: { ...cell.umts, lac: String(updatedDumpVal) } };
            if (fk === 'rsi' && cell.lte) return { ...cell, lte: { ...cell.lte, rsi: Number(updatedDumpVal) } };
            if (fk === 'electrical tilt (deg)' || fk === 'electiltdeg') return { ...cell, elecTiltDeg: Number(updatedDumpVal) };
            if (fk === 'azimuthdeg') return { ...cell, azimuthDeg: Number(updatedDumpVal) };
            if (fk === 'admin state' || fk === 'adminstate') return { ...cell, adminState: normalizeState(String(updatedDumpVal)) };
            if (fk === 'cell name') return { ...cell, cellName: String(updatedDumpVal) };
            return cell;
          })
        : prev.cells;
      const now = new Date().toISOString();
      return {
        ...prev,
        correlations,
        cells,
        isDirty: true,
        resultsStale: action === 'accepted_dump' ? true : prev.resultsStale,
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: now, action: 'CORR_RESOLVED', detail: `${corId} ${field} -> ${action}` }],
      };
    });
  }, []);

  const handleVerifyParam = useCallback((field: string) => {
    setProject((prev) => ({
      ...prev,
      paramResolver: prev.paramResolver.map((p) => p.field === field ? { ...p, userVerified: true } : p),
      isDirty: true,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'PARAM_VERIFIED', detail: `User verified parameter mapping for ${field}.` }],
    }));
  }, []);

  const handleAddException = useCallback((vioId: string, reason: string) => {
    setProject((prev) => {
      const target = prev.violations.find((v) => v.id === vioId);
      if (!target) return prev;
      const now = new Date().toISOString();
      return {
        ...prev,
        ruleExceptions: [...prev.ruleExceptions, {
          id: uid('exc'),
          violationId: target.id,
          ruleId: target.ruleId,
          cells: target.cells,
          reason,
          expiryDate: new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10),
          createdAt: now,
        }],
        violations: prev.violations.map((v) => v.id === vioId ? { ...v, excepted: true, exceptionReason: reason } : v),
        isDirty: true,
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: now, action: 'RULE_EXCEPTION', detail: `Excepted ${target.ruleId} (${target.cells.join(', ')}): ${reason}` }],
      };
    });
    showToast('Rule exception recorded in audit log.');
  }, [showToast]);

  const handleLoadGeoJson = useCallback((name: string, features: GeoJSONFeature[]) => {
    setProject((prev) => ({
      ...prev,
      geojsonOverlay: { name, features },
      isDirty: true,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'GEOJSON_OVERLAY', detail: `Loaded ${features.length} feature(s) from ${name}.` }],
    }));
    showToast(`Loaded GeoJSON overlay: ${name} (${features.length} features).`);
  }, [showToast]);

  const handleUpdateConfig = useCallback((next: RnisConfig) => {
    setConfig(next);
    setProject((prev) => ({
      ...prev,
      isDirty: true,
      resultsStale: prev.cells.length > 0 ? true : prev.resultsStale,
      auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'CONFIG_UPDATED', detail: 'Updated settings JSON. Analysis marked stale.' }],
    }));
    showToast('Settings saved. Re-run Rules/KPIs to refresh results.');
  }, [showToast]);

  const handleSaveProject = useCallback(async () => {
    try {
      const bytes = await packProject(project, config, { mode: 'full' });
      const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'rnis_project';
      await saveBytesFile(bytes, `${safeName}.rnisproj`, 'application/zip', 'RNIS Project Archive', '.rnisproj');
      setProject((prev) => ({
        ...prev,
        isDirty: false,
        auditLog: [...prev.auditLog, { id: uid('aud'), ts: new Date().toISOString(), action: 'PROJECT_SAVED', detail: `Saved ${safeName}.rnisproj (${bytes.byteLength} bytes).` }],
      }));
      clearAutosave(AUTOSAVE_KEY);
      showToast(`Saved ${safeName}.rnisproj.`);
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  }, [project, config, showToast]);

  const finishOpenProject = useCallback(async (bytes: Uint8Array, fileName: string, password?: string) => {
    try {
      const { state, config: loadedCfg, warnings, integrityOk } = await unpackProject(bytes, password);
      setProject(state);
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
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isEncryptedProjectBytes(bytes)) {
      setPendingEncryptedBytes({ bytes, fileName: file.name });
      setDecryptError(null);
      return;
    }
    await finishOpenProject(bytes, file.name);
  }, [finishOpenProject]);

  const handleRunDummyWorker = useCallback(() => {
    const id = uid('job');
    setTrayOpen(true);
    const job: JobRecord = {
      id,
      title: '10s Worker Check',
      status: 'running',
      done: 0,
      total: 10000,
      unit: 'ms',
      startedAt: new Date().toISOString(),
      note: 'Starting inline worker...',
    };
    setJobs((prev) => [job, ...prev]);

    const handle = runCancellableInlineJob(10000, (done, total, note) => {
      setJobs((prev) => prev.map((j) => j.id === id ? { ...j, done, total, note } : j));
    });
    workerCancelsRef.current.set(id, handle.cancel);

    handle.promise.then(() => {
      workerCancelsRef.current.delete(id);
      setJobs((prev) => prev.map((j) => j.id === id ? { ...j, status: 'completed', done: j.total ?? 10000, finishedAt: new Date().toISOString(), note: 'Completed' } : j));
      appendLog('WORKER_DONE', '10s inline worker check completed without blocking UI.');
    }).catch((err: Error) => {
      workerCancelsRef.current.delete(id);
      const isCancel = /cancel/i.test(err.message);
      setJobs((prev) => prev.map((j) => j.id === id ? { ...j, status: isCancel ? 'cancelled' : 'error', finishedAt: new Date().toISOString(), note: err.message } : j));
      appendLog(isCancel ? 'WORKER_CANCELLED' : 'WORKER_ERROR', err.message);
    });
  }, [appendLog]);

  const handleCancelJob = useCallback((id: string) => {
    const cancelFn = workerCancelsRef.current.get(id);
    if (cancelFn) cancelFn();
  }, []);

  const handleSelectCell = useCallback((cellKey: string) => {
    const cell = project.cells.find((c) => c.cellKey === cellKey);
    setSelection((prev) => ({ ...prev, cellKey, siteKey: cell?.siteKey ?? prev.siteKey, violationId: null, problemAreaId: null }));
  }, [project.cells]);

  const handleSelectSite = useCallback((siteKey: string) => {
    setSelection({ siteKey, cellKey: null, violationId: null, problemAreaId: null });
  }, []);

  const handleSelectViolation = useCallback((violationId: string) => {
    setSelection({ siteKey: null, cellKey: null, violationId, problemAreaId: null });
  }, []);

  const handleSelectArea = useCallback((problemAreaId: string) => {
    setSelection({ siteKey: null, cellKey: null, violationId: null, problemAreaId });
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
                setConfig(recoveryOffer.config);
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

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto relative">
          {activeView === 'home' && (
            <HomeView
              project={project}
              onNavigate={setActiveView}
              onLoadDemo={handleLoadDemo}
              onSelectArea={(id) => { handleSelectArea(id); setActiveView('areas'); }}
              onRunDummyWorker={handleRunDummyWorker}
            />
          )}
          {activeView === 'import' && (
            <ImportWizardView
              project={project}
              config={config}
              onUpdateProject={setProject}
              onLog={appendLog}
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
            <DumpExplorerView project={project} onVerifyParam={handleVerifyParam} />
          )}
          {activeView === 'correlation' && (
            <CorrelationView project={project} onResolveDiff={handleResolveDiff} />
          )}
          {activeView === 'kpi' && (
            <KpiAnalyticsView
              project={project}
              config={config}
              selectedKpiId={filters.kpiId}
              onSelectKpiId={(id) => setFilters((f) => ({ ...f, kpiId: id }))}
              onSelectCell={handleSelectCell}
            />
          )}
          {activeView === 'areas' && (
            <ProblemAreasView
              project={project}
              onSelectArea={handleSelectArea}
              onNavigate={setActiveView}
            />
          )}
          {activeView === 'rules' && (
            <RuleAuditView
              project={project}
              onRunRules={handleRunRulesAndKpis}
              onSelectViolation={handleSelectViolation}
              onAddException={handleAddException}
            />
          )}
          {activeView === 'map' && (
            <MapView
              project={project}
              filters={filters}
              selection={selection}
              onSelectSite={handleSelectSite}
              onSelectCell={handleSelectCell}
              onSelectArea={handleSelectArea}
              onOpenSite360={(sk) => { handleSelectSite(sk); setActiveView('site360'); }}
              onLoadGeoJson={handleLoadGeoJson}
            />
          )}
          {activeView === 'site360' && (
            <Site360View
              project={project}
              selection={selection}
              kpiId={filters.kpiId}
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
              onLog={appendLog}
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
          className={`fixed bottom-11 right-5 z-50 px-4 py-2.5 rounded-full shadow-lg border text-[12px] font-medium flex items-center gap-2 max-w-md apple-glass ${
            toast.kind === 'error'
              ? 'border-[#d70015]/30 text-[#d70015] dark:text-[#ff453a]'
              : 'border-black/[0.1] dark:border-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7]'
          }`}
        >
          {toast.kind === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span className="truncate">{toast.text}</span>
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
