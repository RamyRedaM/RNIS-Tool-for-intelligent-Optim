import React, { useMemo, useState } from 'react';
import { Play, ShieldCheck } from 'lucide-react';
import type { RnisConfig } from '../../config/defaults';
import { countFindings, MAX_STORED_PER_RULE, ruleScopeTech, RULE_CATALOG } from '../../rules/engine';
import { Pager, usePages } from '../components/Pager';
import { CheckpointsPanel } from '../components/CheckpointsPanel';
import { FilterNote, matchingKeys } from '../components/TopFilter';
import type { AppFilters } from '../types';
import type { CheckpointReview, ProjectState, RuleBasis } from '../../model/types';

interface RuleAuditViewProps {
  project: ProjectState;
  filters: AppFilters;
  onRunRules: () => void;
  onSelectViolation: (vioId: string) => void;
  onAddException: (vioId: string, reason: string, expiryDate: string) => void;
  onRemoveException: (vioId: string) => void;
  config: RnisConfig;
  onUpdateConfig: (next: RnisConfig) => void;
  onReviewCheckpoint: (id: string, review: CheckpointReview | null) => void;
  onSelectCell: (cellKey: string) => void;
  onOpenKpi: (kpiId: string) => void;
  onOpenSon: () => void;
}

export const RuleAuditView: React.FC<RuleAuditViewProps> = ({ project, filters, onRunRules, onSelectViolation, onAddException, onRemoveException, config, onUpdateConfig, onReviewCheckpoint, onSelectCell, onOpenKpi, onOpenSon }) => {
  const [tab, setTab] = useState<'checkpoints' | 'findings' | 'coverage' | 'kpi_link'>('checkpoints');
  const [basisFilter, setBasisFilter] = useState<RuleBasis | 'ALL'>('ALL');
  const [techFilter, setTechFilter] = useState<string>('ALL');
  const [sevFilter, setSevFilter] = useState<string>('ALL');
  const [ruleFilter, setRuleFilter] = useState<string>('ALL');
  const [accepting, setAccepting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [expiry, setExpiry] = useState('');

  const keys = useMemo(() => matchingKeys(project.cells, filters), [project.cells, filters]);
  const inTech = (id: string) => filters.tech === 'ALL' || ruleScopeTech(id, RULE_CATALOG.find(r => r.id === id)?.tech ?? '4G') === filters.tech;
  const coverage = project.ruleSummaries.filter(s => inTech(s.ruleId)), links = project.ruleKpiLinks.filter(l => inTech(l.ruleId));
  const findings = useMemo(() => project.violations.filter(v => {
    if (keys && !v.cells.some(c => keys.has(c))) return false;
    if (basisFilter !== 'ALL' && v.basis !== basisFilter) return false;
    if (techFilter !== 'ALL' && v.tech !== techFilter) return false;
    if (sevFilter !== 'ALL' && v.severity !== sevFilter) return false;
    if (ruleFilter !== 'ALL' && v.ruleId !== ruleFilter) return false;
    return true;
  }), [project.violations, keys, basisFilter, techFilter, sevFilter, ruleFilter]);
  const pg = usePages(findings, 100, `${filters.tech}${filters.search}${basisFilter}${techFilter}${sevFilter}${ruleFilter}`);
  const activeCount = countFindings(project.ruleSummaries);
  const notListed = project.ruleSummaries.filter(s => s.notListed);
  const ruleIds = useMemo(() => [...new Set(project.violations.map(v => v.ruleId))].sort(), [project.violations]);
  const toggleRule = (id: string, on: boolean) => onUpdateConfig({ ...config, analysis: { ...config.analysis, disabledRules: on ? config.analysis.disabledRules.filter(x => x !== id) : [...config.analysis.disabledRules, id] } });

  return (
    <div className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Rule Audit and Optimization Checkpoints</h1>
          {tab !== 'checkpoints' && <p className="text-xs text-slate-500">Basis: S = 3GPP limit, D = derived from 3GPP, E = engineering practice, O = operator policy. A rule without its inputs shows NOT_EVALUATED, never PASS.</p>}
        </div>
        <button onClick={onRunRules} className="h-8 px-3 text-xs font-medium bg-[var(--rnis-accent)] text-white rounded flex items-center gap-1.5">
          <Play className="w-3.5 h-3.5" /> Recalculate
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded text-xs">
          <button onClick={() => setTab('checkpoints')} className={`px-3 py-1 rounded ${tab === 'checkpoints' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Optimization Framework</button>
          <button onClick={() => setTab('findings')} className={`px-3 py-1 rounded ${tab === 'findings' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Findings ({activeCount})</button>
          <button onClick={() => setTab('coverage')} className={`px-3 py-1 rounded ${tab === 'coverage' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Rule Coverage ({project.ruleSummaries.length})</button>
          <button onClick={() => setTab('kpi_link')} className={`px-3 py-1 rounded ${tab === 'kpi_link' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>KPI Link / Lift ({project.ruleKpiLinks.length})</button>
        </div>
        {tab === 'findings' && (
          <div className="flex items-center gap-2 text-xs">
            <select aria-label="Rule" value={ruleFilter} onChange={e => setRuleFilter(e.target.value)} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Rules</option>{ruleIds.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <select aria-label="Severity" value={sevFilter} onChange={e => setSevFilter(e.target.value)} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Severities</option><option value="critical">Critical</option><option value="major">Major</option><option value="minor">Minor</option><option value="info">Info</option>
            </select>
            <select aria-label="Technology pack" value={techFilter} onChange={e => setTechFilter(e.target.value)} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Packs</option><option value="4G">4G LTE</option><option value="5G">5G NR</option><option value="ENDC">EN-DC</option><option value="3G">3G UMTS</option><option value="2G">2G GSM</option>
            </select>
            <select value={basisFilter} onChange={e => setBasisFilter(e.target.value as RuleBasis | 'ALL')} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Bases</option><option value="S">S (Standard)</option><option value="D">D (Derived)</option><option value="E">E (Practice)</option><option value="O">O (Policy)</option>
            </select>
          </div>
        )}
      </div>

      {tab === 'checkpoints' && project.resultsStale && <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">Data or settings changed. KPI limits already use the new values. Press Recalculate to refresh rule findings and new imports.</div>}
      {tab === 'checkpoints' && <CheckpointsPanel topTech={filters.tech} project={project} config={config} onUpdateConfig={onUpdateConfig} onReview={onReviewCheckpoint} onSelectCell={onSelectCell} onOpenKpi={onOpenKpi} onOpenSon={onOpenSon} />}
      {tab === 'findings' && <FilterNote filters={filters} shown={findings.length} total={project.violations.length} what="findings" />}
      {(tab === 'coverage' || tab === 'kpi_link') && filters.tech !== 'ALL' && <div className="text-xs text-slate-500">Top bar filter: rules for {filters.tech}.</div>}
      {tab === 'findings' && notListed.length > 0 && <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">All findings are counted, but only the first {MAX_STORED_PER_RULE.toLocaleString()} per rule are listed. This applies to {notListed.map(s => s.ruleId).join(', ')}.</div>}
      {tab === 'findings' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          {findings.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-emerald-500" />
              <span>Zero findings matching this filter.</span>
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Rule</th>
                  <th className="px-3 py-2 text-left font-medium">Basis / Sev</th>
                  <th className="px-3 py-2 text-left font-medium">Cells</th>
                  <th className="px-3 py-2 text-left font-medium">Evidence &amp; Message</th>
                  <th className="px-3 py-2 text-right font-medium">Exception</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pg.rows.map(v => (
                  <tr key={v.id} onClick={() => onSelectViolation(v.id)} className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 ${v.excepted ? 'opacity-50' : ''}`}>
                    <td className="px-3 py-2 font-mono font-medium whitespace-nowrap">{v.ruleId}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="font-semibold">{v.basis}</span>
                      <span aria-hidden="true" className="mx-1 text-slate-300">·</span>
                      <span className={v.severity === 'critical' ? 'text-red-600 dark:text-red-400' : v.severity === 'major' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}>{v.severity}</span>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">{v.cellNames.join(' ↔ ')}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{v.message}</td>
                    <td className="px-3 py-2 text-right">
                      {v.excepted ? (
                        <span className="text-[11px] text-slate-500 whitespace-nowrap" title={v.exceptionReason}>Until {v.exceptionExpiry} <button className="underline" onClick={(e) => { e.stopPropagation(); onRemoveException(v.id); }}>Remove</button></span>
                      ) : accepting === v.id ? (
                        <form className="flex flex-col gap-1 items-end" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); onAddException(v.id, reason.trim(), expiry); setAccepting(null); }}>
                          <input autoFocus required aria-label="Reason" placeholder="Reason" value={reason} onChange={e => setReason(e.target.value)} className="h-7 w-44 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900" />
                          <span className="flex gap-1.5"><input required type="date" aria-label="Expiry date" min={new Date().toISOString().slice(0, 10)} value={expiry} onChange={e => setExpiry(e.target.value)} className="h-7 px-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900" /><button type="submit" className="text-[var(--rnis-accent)] font-medium">Save</button><button type="button" onClick={() => setAccepting(null)}>Cancel</button></span>
                        </form>
                      ) : (
                        <button
                          onClick={(e) => { e.stopPropagation(); setReason(''); setExpiry(new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10)); setAccepting(v.id); }}
                          className="text-[11px] text-[var(--rnis-accent)] hover:underline whitespace-nowrap"
                        >
                          Accept
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {findings.length > 100 && <Pager page={pg.page} pages={pg.pages} total={pg.total} onPage={pg.setPage} />}
        </div>
      )}

      {tab === 'coverage' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">On</th>
                <th className="px-3 py-2 text-left font-medium">Rule</th>
                <th className="px-3 py-2 text-left font-medium">Title</th>
                <th className="px-3 py-2 text-left font-medium">Basis</th>
                <th className="px-3 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Evaluated</th>
                <th className="px-3 py-2 text-right font-medium">Findings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {coverage.map(s => (
                <tr key={s.ruleId}>
                  <td className="px-3 py-2"><input type="checkbox" aria-label={`Use rule ${s.ruleId}`} checked={!config.analysis.disabledRules.includes(s.ruleId)} onChange={e => toggleRule(s.ruleId, e.target.checked)} /></td>
                  <td className="px-3 py-2 font-mono font-medium">{s.ruleId}</td>
                  <td className="px-3 py-2">{s.title}</td>
                  <td className="px-3 py-2">{s.basis}</td>
                  <td className={`px-3 py-2 font-medium ${s.status === 'VIOLATION' ? 'text-red-600 dark:text-red-400' : s.status === 'PASS' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>{s.status}{s.notEvaluatedReason && s.status !== 'NOT_APPLICABLE' && <div className="font-normal text-[11px] text-slate-500 max-w-xs">{s.notEvaluatedReason}</div>}</td>
                  <td className="px-3 py-2 text-right">{s.evaluatedCount.toLocaleString()} / {s.totalScopeCount.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right font-semibold">{s.violationCount}{s.exceptedCount ? <span className="font-normal text-slate-500"> (+{s.exceptedCount} accepted)</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'kpi_link' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          {links.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Insufficient overlapping violation and degraded-KPI cells for lift statistics.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Rule</th>
                  <th className="px-3 py-2 text-left font-medium">KPI</th>
                  <th className="px-3 py-2 text-right font-medium">Lift (95% CI)</th>
                  <th className="px-3 py-2 text-right font-medium">Both / rule only / KPI only / neither</th>
                  <th className="px-3 py-2 text-right font-medium">p / q (BH)</th>
                  <th className="px-3 py-2 text-left font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {links.map((l, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 font-mono font-medium">{l.ruleId}</td>
                    <td className="px-3 py-2 font-mono">{l.kpiId}</td>
                    <td className="px-3 py-2 text-right font-semibold">{l.lift}× ({l.ciLow}–{l.ciHigh})</td>
                    <td className="px-3 py-2 text-right text-slate-500">{l.bothCount}/{l.violOnlyCount}/{l.degOnlyCount}/{l.neitherCount}</td>
                    <td className="px-3 py-2 text-right">{l.pValue} / {l.qValue}</td>
                    <td className="px-3 py-2 text-[11px] text-slate-500">{l.hint}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
