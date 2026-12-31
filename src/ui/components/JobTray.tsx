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
    <div className="shrink-0 border-t border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#121214]">
      <div className="h-7.5 px-4 flex items-center justify-between text-[11px]">
        <button
          onClick={onToggleOpen}
          className="flex items-center gap-2 text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] whitespace-nowrap cursor-pointer"
          aria-expanded={open}
        >
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span className="font-medium">Activity &amp; Audit Log</span>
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
            className="text-[#d70015] dark:text-[#ff453a] hover:underline flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <XCircle className="w-3 h-3" /> Cancel job
          </button>
        )}
      </div>

      {open && (
        <div className="h-36 overflow-y-auto border-t border-black/[0.06] dark:border-white/[0.08] px-4 py-2.5 text-xs space-y-1.5 bg-[#f5f5f7] dark:bg-black">
          {running.map((j) => (
            <div key={j.id} className="flex items-center gap-3 pb-1.5 border-b border-black/[0.06] dark:border-white/[0.08]">
              <span className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">{j.title}</span>
              <div className="flex-1 h-1.5 bg-black/[0.08] dark:bg-white/[0.12] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[var(--rnis-accent)] transition-all rounded-full"
                  style={{ width: `${j.total ? Math.min(100, (j.done / j.total) * 100) : 50}%` }}
                />
              </div>
              <span className="tabular-nums text-[11px] text-[#6e6e73] dark:text-[#86868b]">{j.note || `${j.done}/${j.total ?? '?'}`}</span>
              <button onClick={() => onCancelJob(j.id)} className="text-[#d70015] dark:text-[#ff453a] hover:underline cursor-pointer">Cancel</button>
            </div>
          ))}
          {auditLog.slice().reverse().slice(0, 40).map((a) => (
            <div key={a.id} className="flex items-start gap-2.5 text-[11px] text-[#515154] dark:text-[#a1a1a6]">
              <span className="font-mono tabular-nums text-[#86868b] shrink-0">{a.ts.slice(11, 19)}</span>
              <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0">{a.action}</span>
              <span className="truncate">{a.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
