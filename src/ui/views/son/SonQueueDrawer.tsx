import React from 'react';
import { AlertTriangle, Download, FileCode2, FileSpreadsheet, Trash2, X } from 'lucide-react';
import type { SonChangeItem, SonRunResult } from '../../../model/types';
import { SON_FUNCTION_BY_ID } from '../../../son/catalog';
import { buildSonCsv, buildSonExcelBytes, buildSonRamlPlanXml, detectSonQueueConflicts } from '../../../son/exporters';
import { saveBytesFile } from '../../../core/security';

interface SonQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  queue: SonChangeItem[];
  runs: Partial<Record<string, SonRunResult>>;
  onRemoveItem: (id: string) => void;
  onClearQueue: () => void;
  onNotify: (msg: string, kind?: 'info' | 'error') => void;
}

export const SonQueueDrawer: React.FC<SonQueueDrawerProps> = ({
  open,
  onClose,
  projectName,
  queue,
  runs,
  onRemoveItem,
  onClearQueue,
  onNotify,
}) => {
  if (!open) return null;

  const conflicts = detectSonQueueConflicts(queue);
  const safeName = (projectName || 'rnis_project').replace(/[^A-Za-z0-9_-]+/g, '_');

  const exportXml = async () => {
    try {
      const xml = buildSonRamlPlanXml(queue, projectName);
      await saveBytesFile(new TextEncoder().encode(xml), `${safeName}_SON_Plan.xml`, 'application/xml', 'Nokia RAML Plan XML', '.xml');
      onNotify(`Exported ${queue.length} change(s) to Nokia RAML Plan XML.`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') onNotify((e as Error).message, 'error');
    }
  };

  const exportXlsx = async () => {
    try {
      const bytes = buildSonExcelBytes(queue, runs, projectName);
      await saveBytesFile(bytes, `${safeName}_SON_Plan.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel Workbook', '.xlsx');
      onNotify(`Exported ${queue.length} change(s) to Excel (.xlsx).`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') onNotify((e as Error).message, 'error');
    }
  };

  const exportCsv = async () => {
    try {
      const csv = buildSonCsv(queue);
      await saveBytesFile(new TextEncoder().encode(csv), `${safeName}_SON_Plan.csv`, 'text/csv', 'CSV Plan', '.csv');
      onNotify(`Exported ${queue.length} change(s) to CSV.`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') onNotify((e as Error).message, 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[2px]" role="dialog" aria-label="SON Change Queue">
      <div className="w-full max-w-xl h-full bg-white dark:bg-[#1c1c1e] border-l border-black/[0.1] dark:border-white/[0.12] shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-black/[0.08] dark:border-white/[0.1] flex items-center justify-between">
          <div>
            <h2 className="text-[16px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">SON Change Queue</h2>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
              {queue.length} approved change{queue.length === 1 ? '' : 's'} ready for offline script export
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Change Queue"
            className="w-8 h-8 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] flex items-center justify-center text-[#6e6e73] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {conflicts.length > 0 && (
          <div className="mx-5 mt-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[12px] text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="font-semibold">{conflicts.length} overlapping edit conflict{conflicts.length === 1 ? '' : 's'} detected</div>
              <div className="text-[11px] opacity-90 mt-0.5">
                {conflicts.map((c) => `${c.targetName} (${c.parameter})`).slice(0, 4).join(', ')} — remove duplicates before applying on live nodes.
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {queue.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[#6e6e73] dark:text-[#a1a1a6] px-6">
              <Download className="w-8 h-8 mb-3 opacity-40" />
              <p className="text-[13.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">Queue is empty</p>
              <p className="text-[12px] mt-1 max-w-xs">Run any SON function, approve the changes you want to keep, and click “Queue Approved” to bundle them into one rollback-aware export.</p>
            </div>
          ) : (
            queue.map((item) => (
              <div key={item.id} className="p-3.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#141416] flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">{item.targetName}</span>
                    <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-[#515154] dark:text-[#d2d2d7]">
                      {SON_FUNCTION_BY_ID[item.functionId]?.shortName ?? item.functionId}
                    </span>
                    <span className="text-[10.5px] font-mono text-[#6e6e73] dark:text-[#a1a1a6]">{item.moClass}.{item.parameter}</span>
                  </div>
                  <div className="text-[12px] tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                    <span className="text-[#86868b]">{item.previousValue}</span>
                    <span className="mx-1.5 text-[#86868b]">→</span>
                    <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">{item.proposedValue}</span>
                  </div>
                  <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">Rollback: {item.rollbackValue}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveItem(item.id)}
                  aria-label={`Remove ${item.targetName} from queue`}
                  className="p-1.5 rounded-lg text-[#86868b] hover:text-[#d70015] hover:bg-red-500/10 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="px-5 py-4 border-t border-black/[0.08] dark:border-white/[0.1] bg-[#fbfbfd] dark:bg-[#141416] space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={queue.length === 0}
              onClick={exportXml}
              className="h-9 rounded-full bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              RAML XML
            </button>
            <button
              type="button"
              disabled={queue.length === 0}
              onClick={exportXlsx}
              className="h-9 rounded-full bg-black/[0.07] hover:bg-black/[0.11] dark:bg-white/[0.12] dark:hover:bg-white/[0.18] disabled:opacity-40 text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              disabled={queue.length === 0}
              onClick={exportCsv}
              className="h-9 rounded-full bg-black/[0.07] hover:bg-black/[0.11] dark:bg-white/[0.12] dark:hover:bg-white/[0.18] disabled:opacity-40 text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
          {queue.length > 0 && (
            <button
              type="button"
              onClick={onClearQueue}
              className="w-full h-8 text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a] hover:underline cursor-pointer"
            >
              Clear queue
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
