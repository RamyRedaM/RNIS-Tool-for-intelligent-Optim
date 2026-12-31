import React, { useState } from 'react';
import { DEFAULT_CONFIG, type RnisConfig } from '../../config/defaults';
import { evaluateExpression } from '../../core/expr';

interface SettingsViewProps {
  config: RnisConfig;
  onUpdateConfig: (next: RnisConfig) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ config, onUpdateConfig }) => {
  const [section, setSection] = useState<'ruleParams' | 'countryBounds' | 'kpiCatalog'>('ruleParams');
  const [text, setText] = useState(JSON.stringify(config.ruleParams, null, 2));
  const [msg, setMsg] = useState<string | null>(null);
  const [expr, setExpr] = useState('100 * DIV(succ, att)');
  const [exprOut, setExprOut] = useState<string>('');

  const switchSection = (s: typeof section) => {
    setSection(s);
    setText(JSON.stringify(config[s], null, 2));
    setMsg(null);
  };

  const applyConfig = () => {
    try {
      const parsed = JSON.parse(text);
      onUpdateConfig({ ...config, [section]: parsed });
      setMsg('Configuration updated. Results marked stale — re-run Rules/KPIs to refresh.');
    } catch (e) {
      setMsg(`Invalid JSON: ${(e as Error).message}`);
    }
  };

  const resetAll = () => {
    onUpdateConfig(DEFAULT_CONFIG);
    setText(JSON.stringify(DEFAULT_CONFIG[section], null, 2));
    setMsg('Restored default configuration tables.');
  };

  const testExpr = () => {
    try {
      const res = evaluateExpression(expr, { succ: 995, att: 1000, a: 10, b: 20 });
      setExprOut(`Result: ${String(res)}`);
    } catch (e) {
      setExprOut(`Error: ${(e as Error).message}`);
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Settings &amp; Configuration</h1>
          <p className="text-xs text-slate-500">All thresholds, bands, synonyms, and dictionaries are editable JSON config.</p>
        </div>
        <button onClick={resetAll} className="h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
          Reset Defaults
        </button>
      </div>

      <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded text-xs w-fit">
        <button onClick={() => switchSection('ruleParams')} className={`px-3 py-1 rounded ${section === 'ruleParams' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Rule Parameters</button>
        <button onClick={() => switchSection('countryBounds')} className={`px-3 py-1 rounded ${section === 'countryBounds' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>Country Bounds</button>
        <button onClick={() => switchSection('kpiCatalog')} className={`px-3 py-1 rounded ${section === 'kpiCatalog' ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>KPI Catalog</button>
      </div>

      <div className="space-y-2">
        <textarea
          aria-label="Configuration JSON editor"
          value={text}
          onChange={e => setText(e.target.value)}
          rows={14}
          className="w-full p-3 font-mono text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded"
        />
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500">{msg}</span>
          <button onClick={applyConfig} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium">Apply Changes</button>
        </div>
      </div>

      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-2 text-xs">
        <div className="font-semibold text-slate-900 dark:text-slate-100">Safe Expression Evaluator (No eval / new Function)</div>
        <div className="text-slate-500">Test context: succ=995, att=1000, a=10, b=20</div>
        <div className="flex gap-2">
          <input value={expr} onChange={e => setExpr(e.target.value)} className="flex-1 h-8 px-2 font-mono border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800" />
          <button onClick={testExpr} className="h-8 px-3 border border-slate-200 dark:border-slate-700 rounded">Evaluate</button>
        </div>
        {exprOut && <div className="font-mono text-slate-700 dark:text-slate-300">{exprOut}</div>}
      </div>
    </div>
  );
};
