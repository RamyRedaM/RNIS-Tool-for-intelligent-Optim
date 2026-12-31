import React from 'react';
import { ChevronDown, ChevronUp, XCircle } from 'lucide-react';
import type { AuditEntry, JobRecord } from '../../model/types';

interface JobTrayProps {
  jobs: JobRecord[];
  auditLog: AuditEntry[];
  open: boolean;
  onToggleOpen: () => void;
  onCancelJob: (id: string) => void;
}

export const JobTray: React.FC<JobTrayProps> = ({ jobs, auditLog, open, onToggleOpen, onCancelJob }) => {
  const running = jobs.filter(j => j.status === 'running');
  const latest = jobs[0];

  return (
    <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      <div className="h-7 px-3 flex items-center justify-between text-[11px]">
        <button
          onClick={onToggleOpen}
          className="flex items-center gap-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
          aria-expanded={open}
        >
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>Activity &amp; Audit Log</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {running.length > 0
              ? `${running.length} running (${running[0].title}: ${running[0].total ? Math.round((running[0].done / running[0].total) * 100) : 0}%)`
              : latest ? `${latest.title} (${latest.status})` : `${auditLog.length} entries`}
          </span>
        </button>

        {running.length > 0 && (
          <button
            onClick={() => onCancelJob(running[0].id)}
            className="text-red-600 dark:text-red-400 hover:underline flex items-center gap-1 whitespace-nowrap"
          >
            <XCircle className="w-3 h-3" /> Cancel job
          </button>
        )}
      </div>

      {open && (
        <div className="h-36 overflow-y-auto border-t border-slate-200 dark:border-slate-800 px-3 py-2 text-xs space-y-1.5 bg-slate-50 dark:bg-slate-950">
          {running.map((j) => (
            <div key={j.id} className="flex items-center gap-3 pb-1.5 border-b border-slate-200 dark:border-slate-800">
              <span className="font-medium text-slate-800 dark:text-slate-200">{j.title}</span>
              <div className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-800 rounded overflow-hidden">
                <div
                  className="h-full bg-[var(--rnis-accent)] transition-all"
                  style={{ width: `${j.total ? Math.min(100, (j.done / j.total) * 100) : 50}%` }}
                />
              </div>
              <span className="tabular-nums text-[11px] text-slate-500">{j.note || `${j.done}/${j.total ?? '?'}`}</span>
              <button onClick={() => onCancelJob(j.id)} className="text-red-600 dark:text-red-400 hover:underline">Cancel</button>
            </div>
          ))}
          {auditLog.slice().reverse().slice(0, 40).map((a) => (
            <div key={a.id} className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <span className="font-mono tabular-nums text-slate-400 shrink-0">{a.ts.slice(11, 19)}</span>
              <span className="font-medium text-slate-700 dark:text-slate-300 shrink-0">{a.action}</span>
              <span className="truncate">{a.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
