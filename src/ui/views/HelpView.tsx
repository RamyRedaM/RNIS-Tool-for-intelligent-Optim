import React, { useState } from 'react';
import { Play, CheckCircle2, XCircle } from 'lucide-react';
import { RNIS_APP_VERSION, RNIS_SCHEMA_VERSION } from '../../core/project';
import { runGoldenSelfTests, type GoldenTestResult } from '../../tests/golden';
import { RULE_CATALOG } from '../../rules/engine';

export const HelpView: React.FC = () => {
  const [results, setResults] = useState<GoldenTestResult[] | null>(null);
  const passed = results?.filter(r => r.pass).length ?? 0;

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[12px] font-medium text-[#6e6e73] dark:text-[#86868b] tabular-nums">
            RNIS v{RNIS_APP_VERSION} · Schema v{RNIS_SCHEMA_VERSION}
          </div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[#1d1d1f] dark:text-[#f5f5f7]">
            Help, Self-Test &amp; Rule Reference
          </h1>
          <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6]">
            All data stays strictly on this machine. Project files are not encrypted unless you set a password in the Export Centre. LTE-IDL-002 and NR-TDD-002 from the specification are not built yet.
          </p>
        </div>
        <button
          onClick={() => setResults(runGoldenSelfTests())}
          className="h-9 px-4 text-[12.5px] font-medium bg-[var(--rnis-accent)] hover:bg-[var(--rnis-accent-hover)] text-white rounded-full flex items-center gap-1.5 cursor-pointer shadow-sm"
        >
          <Play className="w-3.5 h-3.5 fill-current" /> Run Golden Self-Test (26 checks)
        </button>
      </div>

      {results && (
        <div className="apple-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] text-[13px] font-semibold flex items-center justify-between">
            <span>Golden Self-Test Results</span>
            <span className={passed === results.length ? 'text-[#248a3d] dark:text-[#30d158] tabular-nums' : 'text-[#d70015] dark:text-[#ff453a] tabular-nums'}>
              {passed} / {results.length} passed
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-black/[0.025] dark:bg-white/[0.04] text-[#6e6e73] dark:text-[#86868b] sticky top-0">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Test</th>
                  <th className="px-4 py-2 text-left font-medium">Input</th>
                  <th className="px-4 py-2 text-left font-medium">Expected</th>
                  <th className="px-4 py-2 text-left font-medium">Actual</th>
                  <th className="px-4 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.08] font-mono text-[11px] tabular-nums">
                {results.map(r => (
                  <tr key={r.name}>
                    <td className="px-4 py-2 font-sans font-medium">{r.name}</td>
                    <td className="px-4 py-2 text-[#6e6e73] dark:text-[#86868b]">{r.input}</td>
                    <td className="px-4 py-2">{r.expected}</td>
                    <td className="px-4 py-2">{r.actual}</td>
                    <td className="px-4 py-2 text-right">
                      {r.pass ? <CheckCircle2 className="w-3.5 h-3.5 text-[#248a3d] dark:text-[#30d158] inline" /> : <XCircle className="w-3.5 h-3.5 text-[#d70015] dark:text-[#ff453a] inline" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="apple-card overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] text-[13px] font-semibold">
          Implemented 3GPP Rule Reference ({RULE_CATALOG.length} rules)
        </div>
        <table className="w-full text-[12px]">
          <thead className="bg-black/[0.025] dark:bg-white/[0.04] text-[#6e6e73] dark:text-[#86868b]">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">ID</th>
              <th className="px-4 py-2.5 text-left font-medium">Tech</th>
              <th className="px-4 py-2.5 text-left font-medium">Basis</th>
              <th className="px-4 py-2.5 text-left font-medium">Title</th>
              <th className="px-4 py-2.5 text-left font-medium">Reference</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {RULE_CATALOG.map(r => (
              <tr key={r.id}>
                <td className="px-4 py-2 font-mono font-medium">{r.id}</td>
                <td className="px-4 py-2">{r.tech}</td>
                <td className="px-4 py-2 font-semibold">{r.basis}</td>
                <td className="px-4 py-2">{r.title}</td>
                <td className="px-4 py-2 text-[#6e6e73] dark:text-[#a1a1a6]">{r.reference}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
