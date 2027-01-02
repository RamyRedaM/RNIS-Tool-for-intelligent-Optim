import React, { useState } from 'react';
import { CheckCircle2, Download, Eye, Lightbulb, Wrench } from 'lucide-react';
import { downloadBlob, escapeCsvCell } from '../../core/security';
import type { CheckedSheet, DataCheck } from '../../learn/dataCheck';

interface Props {
  result: CheckedSheet;
  headers: string[];
  fileName: string;
  /** Row number in the original file. */
  rowNumber: (row: number) => number;
  onToggle: (id: string, on: boolean) => void;
}

const n = (x: number) => x.toLocaleString('en-US');
const show = (v: string) => (v === '' ? '(blank)' : `"${v.length > 44 ? `${v.slice(0, 42)}…` : v}"`);

/** Checkpoints for the contents of a site database: what was corrected, what is suggested, and what to look at. */
export const DataCheckPanel: React.FC<Props> = ({ result, headers, fileName, rowNumber, onToggle }) => {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const hits = result.checks.filter(c => c.found > 0);
  const fixed = hits.filter(c => c.active), waiting = hits.filter(c => c.kind === 'suggest' && !c.active), look = hits.filter(c => c.kind === 'look');
  const order = (c: DataCheck) => (c.kind === 'fix' ? 0 : c.kind === 'suggest' ? 1 : 2);
  const list = (all ? [...result.checks] : hits).sort((a, b) => Number(b.found > 0) - Number(a.found > 0) || order(a) - order(b));

  const save = () => {
    const lines = ['Checkpoint,Result,Row in file,Column,Value in file,Value after the check,Remark'];
    const line = (...v: (string | number)[]) => lines.push(v.map(escapeCsvCell).join(','));
    for (const c of hits) {
      const state = c.kind === 'look' ? 'To review' : c.active ? 'Corrected' : 'Not applied';
      for (const x of c.corrections) line(c.title, state, rowNumber(x.row), headers[x.col].trim(), x.from, x.to, '');
      for (const r of c.removed) line(c.title, c.active ? 'Row left out' : 'Not applied', rowNumber(r), '', '', '', '');
      for (const x of c.remarks) line(c.title, state, rowNumber(x.row), headers[x.col].trim(), x.value, '', x.why);
    }
    downloadBlob(new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }), `${fileName.replace(/\.[^.]+$/, '')}_data_check.csv`);
  };

  const examples = (c: DataCheck) => {
    const m = new Map<string, { n: number; row: number }>();
    const add = (t: string, row: number) => { const e = m.get(t); if (e) e.n++; else if (m.size < 400) m.set(t, { n: 1, row }); };
    for (const x of c.corrections) add(`${headers[x.col].trim()}: ${show(x.from)} → ${show(x.to)}`, x.row);
    for (const x of c.remarks) add(`${headers[x.col].trim()}: ${show(x.value)}, ${x.why}`, x.row);
    for (const r of c.removed.slice(0, 400)) add(`Row ${rowNumber(r)} is left out`, r);
    return [...m].sort((a, b) => b[1].n - a[1].n);
  };

  return (
    <section data-testid="data-check" aria-label="Data check" className="border-b border-slate-200 dark:border-slate-800 text-xs">
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div data-testid="data-check-summary">
          <span className="font-semibold text-slate-900 dark:text-slate-100">Data check: </span>
          {hits.length === 0 ? `all ${result.checks.length} checkpoints are clean.`
            : `${result.checks.length - hits.length} of ${result.checks.length} checkpoints are clean. ${n(result.corrected)} value(s) corrected and ${n(result.removedRows)} row(s) left out by ${fixed.length} checkpoint(s), ${waiting.length} suggestion(s), ${look.length} to review.`}
          <span className="text-slate-500"> Your file is not changed.</span>
        </div>
        <div className="flex gap-2">
          <button className="h-7 px-2.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setAll(!all)}>{all ? 'Show findings only' : 'Show all checkpoints'}</button>
          <button className="h-7 px-2.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 disabled:opacity-40" disabled={!hits.length} onClick={save}><Download className="w-3 h-3" /> Correction list (CSV)</button>
        </div>
      </div>
      {list.length > 0 && (
        <ul className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
          {list.map(c => {
            const ex = c.found ? examples(c) : [];
            const Icon = !c.found ? CheckCircle2 : c.kind === 'fix' ? Wrench : c.kind === 'suggest' ? Lightbulb : Eye;
            return (
              <li key={c.id} data-check={c.id} className="px-4 py-2">
                <div className="flex items-start gap-3">
                  <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${!c.found || c.active ? 'text-emerald-600' : 'text-amber-600'}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{c.title}</span>
                      <span className="text-slate-500 tabular-nums">{!c.found ? 'clean' : `${n(c.found)} found${c.kind === 'look' ? ', please review' : c.active ? ', corrected' : ', not applied'}`}</span>
                    </div>
                    {ex.length > 0 && (
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 space-y-0.5">
                        {ex.slice(0, open === c.id ? 40 : 2).map(([t, e]) => <div key={t} className="truncate" title={t}>{t}{e.n > 1 ? ` (${n(e.n)} times)` : t.startsWith('Row ') ? '' : ` (row ${rowNumber(e.row)})`}</div>)}
                        {ex.length > 2 && <button className="underline font-sans" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Show less' : 'Show more examples'}</button>}
                      </div>
                    )}
                  </div>
                  {c.found > 0 && c.kind !== 'look' && (
                    <label className="flex items-center gap-1.5 whitespace-nowrap"><input type="checkbox" aria-label={`Apply: ${c.title}`} checked={c.active} onChange={e => onToggle(c.id, e.target.checked)} /> Apply</label>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
