import React, { useState } from 'react';
import { Play, CheckCircle2, XCircle } from 'lucide-react';
import { runGoldenSelfTests, type GoldenTestResult } from '../../tests/golden';
import { RULE_CATALOG } from '../../rules/engine';

export const HelpView: React.FC = () => {
  const [results, setResults] = useState<GoldenTestResult[] | null>(null);
  const passed = results?.filter(r => r.pass).length ?? 0;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Help, Self-Test &amp; Rule Reference</h1>
          <p className="text-xs text-slate-500">All data stays strictly on this machine. Project files are unencrypted unless a password is set in Export Centre.</p>
        </div>
        <button
          onClick={() => setResults(runGoldenSelfTests())}
          className="h-8 px-3 text-xs font-medium bg-[var(--rnis-accent)] text-white rounded flex items-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" /> Run Golden Self-Test (26 checks)
        </button>
      </div>

      {results && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
            <span>Golden Self-Test Results</span>
            <span className={passed === results.length ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}>
              {passed} / {results.length} passed
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 sticky top-0">
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Test</th>
                  <th className="px-3 py-1.5 text-left font-medium">Input</th>
                  <th className="px-3 py-1.5 text-left font-medium">Expected</th>
                  <th className="px-3 py-1.5 text-left font-medium">Actual</th>
                  <th className="px-3 py-1.5 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono text-[11px] tabular-nums">
                {results.map(r => (
                  <tr key={r.name}>
                    <td className="px-3 py-1.5 font-sans font-medium">{r.name}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.input}</td>
                    <td className="px-3 py-1.5">{r.expected}</td>
                    <td className="px-3 py-1.5">{r.actual}</td>
                    <td className="px-3 py-1.5 text-right">
                      {r.pass ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 inline" /> : <XCircle className="w-3.5 h-3.5 text-red-600 inline" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
          Implemented 3GPP Rule Reference ({RULE_CATALOG.length} rules)
        </div>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left font-medium">ID</th>
              <th className="px-3 py-2 text-left font-medium">Tech</th>
              <th className="px-3 py-2 text-left font-medium">Basis</th>
              <th className="px-3 py-2 text-left font-medium">Title</th>
              <th className="px-3 py-2 text-left font-medium">Reference</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {RULE_CATALOG.map(r => (
              <tr key={r.id}>
                <td className="px-3 py-1.5 font-mono font-medium">{r.id}</td>
                <td className="px-3 py-1.5">{r.tech}</td>
                <td className="px-3 py-1.5 font-semibold">{r.basis}</td>
                <td className="px-3 py-1.5">{r.title}</td>
                <td className="px-3 py-1.5 text-slate-500">{r.reference}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
