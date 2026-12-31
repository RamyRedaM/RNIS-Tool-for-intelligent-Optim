import React, { useMemo, useState } from 'react';
import { Play, ShieldCheck } from 'lucide-react';
import type { ProjectState, RuleBasis } from '../../model/types';

interface RuleAuditViewProps {
  project: ProjectState;
  onRunRules: () => void;
  onSelectViolation: (vioId: string) => void;
  onAddException: (vioId: string, reason: string) => void;
}

export const RuleAuditView: React.FC<RuleAuditViewProps> = ({ project, onRunRules, onSelectViolation, onAddException }) => {
  const [tab, setTab] = useState<'findings' | 'coverage' | 'kpi_link'>('findings');
  const [basisFilter, setBasisFilter] = useState<RuleBasis | 'ALL'>('ALL');
  const [techFilter, setTechFilter] = useState<string>('ALL');

  const findings = useMemo(() => project.violations.filter(v => {
    if (basisFilter !== 'ALL' && v.basis !== basisFilter) return false;
    if (techFilter !== 'ALL' && v.tech !== techFilter) return false;
    return true;
  }), [project.violations, basisFilter, techFilter]);

  return (
    <div className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">3GPP Planning Rule Audit</h1>
          <p className="text-xs text-slate-500">Basis: S = Standard limit · D = Derived physics · E = Engineering practice · O = Operator policy. Missing inputs report NOT_EVALUATED.</p>
        </div>
        <button onClick={onRunRules} className="h-8 px-3 text-xs font-medium bg-[var(--rnis-accent)] text-white rounded flex items-center gap-1.5">
          <Play className="w-3.5 h-3.5" /> Re-run Rules
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded text-xs">
          <button onClick={() => setTab('findings')} className={`px-3 py-1 rounded ${tab === 'findings' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Findings ({project.violations.length})</button>
          <button onClick={() => setTab('coverage')} className={`px-3 py-1 rounded ${tab === 'coverage' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Rule Coverage ({project.ruleSummaries.length})</button>
          <button onClick={() => setTab('kpi_link')} className={`px-3 py-1 rounded ${tab === 'kpi_link' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>KPI Link / Lift ({project.ruleKpiLinks.length})</button>
        </div>
        {tab === 'findings' && (
          <div className="flex items-center gap-2 text-xs">
            <select value={techFilter} onChange={e => setTechFilter(e.target.value)} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Packs</option><option value="4G">4G LTE</option><option value="5G">5G NR</option><option value="ENDC">EN-DC</option><option value="3G">3G UMTS</option>
            </select>
            <select value={basisFilter} onChange={e => setBasisFilter(e.target.value as RuleBasis | 'ALL')} className="h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
              <option value="ALL">All Bases</option><option value="S">S (Standard)</option><option value="D">D (Derived)</option><option value="E">E (Practice)</option><option value="O">O (Policy)</option>
            </select>
          </div>
        )}
      </div>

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
                {findings.slice(0, 150).map(v => (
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
                        <span className="text-[11px] text-slate-400">Excepted</span>
                      ) : (
                        <button
                          onClick={(e) => { e.stopPropagation(); onAddException(v.id, 'Accepted design exception'); }}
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
        </div>
      )}

      {tab === 'coverage' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Rule</th>
                <th className="px-3 py-2 text-left font-medium">Title</th>
                <th className="px-3 py-2 text-left font-medium">Basis</th>
                <th className="px-3 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Evaluated</th>
                <th className="px-3 py-2 text-right font-medium">Findings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {project.ruleSummaries.map(s => (
                <tr key={s.ruleId}>
                  <td className="px-3 py-2 font-mono font-medium">{s.ruleId}</td>
                  <td className="px-3 py-2">{s.title}</td>
                  <td className="px-3 py-2">{s.basis}</td>
                  <td className={`px-3 py-2 font-medium ${s.status === 'VIOLATION' ? 'text-red-600 dark:text-red-400' : s.status === 'PASS' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>{s.status}</td>
                  <td className="px-3 py-2 text-right">{s.evaluatedCount.toLocaleString()} / {s.totalScopeCount.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right font-semibold">{s.violationCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'kpi_link' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
          {project.ruleKpiLinks.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Insufficient overlapping violation and degraded-KPI cells for lift statistics.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Rule</th>
                  <th className="px-3 py-2 text-left font-medium">KPI</th>
                  <th className="px-3 py-2 text-right font-medium">Lift (95% CI)</th>
                  <th className="px-3 py-2 text-right font-medium">2×2 Counts</th>
                  <th className="px-3 py-2 text-right font-medium">p / q (BH)</th>
                  <th className="px-3 py-2 text-left font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {project.ruleKpiLinks.map((l, idx) => (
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
