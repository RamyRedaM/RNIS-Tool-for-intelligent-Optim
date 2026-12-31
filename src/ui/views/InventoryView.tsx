import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { downloadBlob, escapeCsvCell } from '../../core/security';
import { writeXlsxBytes } from '../../export/xlsxWriter';
import type { Cell, ProjectState } from '../../model/types';
import type { AppFilters } from '../types';

interface InventoryViewProps {
  project: ProjectState;
  filters: AppFilters;
  selectedCellKey: string | null;
  onSelectCell: (cellKey: string) => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({ project, filters, selectedCellKey, onSelectCell }) => {
  const [sortField, setSortField] = useState<'cellName' | 'siteCode' | 'tech' | 'band' | 'pci' | 'azimuthDeg'>('cellName');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = project.cells.filter((c) => {
      if (filters.tech !== 'ALL' && c.tech !== filters.tech) return false;
      if (!q) return true;
      const pci = String(c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '');
      return c.cellName.toLowerCase().includes(q) || c.siteCode.toLowerCase().includes(q) || (c.mrbtsId || c.wbtsId || '').includes(q) || pci === q;
    });
    list.sort((a, b) => {
      const getV = (c: Cell) => sortField === 'pci' ? (c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? -1) : (c[sortField] ?? '');
      const va = getV(a), vb = getV(b);
      if ((va === '' || va === -1) !== (vb === '' || vb === -1)) return va === '' || va === -1 ? 1 : -1; // empty values last
      if (typeof va === 'number' && typeof vb === 'number') return sortAsc ? va - vb : vb - va;
      return sortAsc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });
    return list;
  }, [project.cells, filters, sortField, sortAsc]);

  const pageRows = filtered.slice(page * pageSize, (page + 1) * pageSize);
  React.useEffect(() => { setPage(0); }, [filters.search, filters.tech, project.cells.length]);

  const toggleSort = (f: typeof sortField) => {
    if (sortField === f) setSortAsc(!sortAsc);
    else { setSortField(f); setSortAsc(true); }
  };

  const exportCsv = () => {
    const headers = ['Site', 'MRBTS/WBTS', 'Cell Name', 'Tech', 'Band', 'LCR', 'Azimuth', 'E-Tilt', 'M-Tilt', 'PCI/PSC', 'Carrier', 'TAC/LAC', 'State'];
    const lines = [headers.join(',')];
    for (const c of filtered) {
      lines.push([
        c.siteCode, c.mrbtsId || c.wbtsId || '', c.cellName, c.tech, c.band, c.localCellId,
        c.isOmni ? 'OMNI' : (c.azimuthDeg ?? ''), c.elecTiltDeg ?? '', c.mechTiltDeg ?? '',
        c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '',
        c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '',
        c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '',
        c.adminState,
      ].map(escapeCsvCell).join(','));
    }
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), 'RNIS_Inventory.csv');
  };

  const exportExcel = () => {
    const bytes = writeXlsxBytes([{
      name: 'Inventory',
      headers: ['Site', 'MRBTS/WBTS', 'Cell Name', 'Tech', 'Band', 'LCR', 'Azimuth', 'E-Tilt', 'M-Tilt', 'PCI/PSC', 'Carrier', 'TAC/LAC', 'Lat', 'Lon', 'State'],
      rows: filtered.map(c => [
        c.siteCode, c.mrbtsId || c.wbtsId || '', c.cellName, c.tech, c.band, c.localCellId,
        c.isOmni ? 'OMNI' : c.azimuthDeg, c.elecTiltDeg, c.mechTiltDeg,
        c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? null,
        c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? null,
        c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '',
        c.lat, c.lon, c.adminState,
      ]),
    }]);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    downloadBlob(new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'RNIS_Inventory.xlsx');
  };

  return (
    <div className="p-5 flex flex-col h-full gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Cell Inventory</h1>
          <div className="text-xs text-slate-500 tabular-nums">{filtered.length.toLocaleString()} matching cells of {project.cells.length.toLocaleString()}</div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={exportCsv} disabled={filtered.length === 0} className="h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button onClick={exportExcel} disabled={filtered.length === 0} className="h-8 px-3 text-xs bg-[var(--rnis-accent)] text-white rounded hover:bg-[var(--rnis-accent-hover)] disabled:opacity-40 flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
          </button>
        </div>
      </div>

      {project.cells.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-sm text-slate-500">
          No cells loaded. Import a CSDB file or load a demo network from Home.
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded overflow-hidden">
          <div className="flex-1 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 sticky top-0 z-10">
                <tr>
                  {[
                    ['siteCode', 'Site'], ['cellName', 'Cell Name'], ['tech', 'Tech'], ['band', 'Band'],
                    ['azimuthDeg', 'Azimuth'], ['pci', 'PCI / PSC'],
                  ].map(([k, lbl]) => (
                    <th key={k} className="px-3 py-2 text-left font-medium">
                      <button onClick={() => toggleSort(k as typeof sortField)} className="hover:text-slate-900 dark:hover:text-slate-100">
                        {lbl} {sortField === k ? (sortAsc ? '↑' : '↓') : ''}
                      </button>
                    </th>
                  ))}
                  <th className="px-3 py-2 text-left font-medium">MRBTS / WBTS</th>
                  <th className="px-3 py-2 text-right font-medium">Carrier</th>
                  <th className="px-3 py-2 text-right font-medium">TAC / LAC</th>
                  <th className="px-3 py-2 text-right font-medium">E/M Tilt</th>
                  <th className="px-3 py-2 text-left font-medium">State</th>
                  <th className="px-3 py-2 text-left font-medium">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {pageRows.map((c) => {
                  const sel = c.cellKey === selectedCellKey;
                  const azMissing = c.azimuthDeg === null && !c.isOmni;
                  return (
                    <tr
                      key={c.cellKey}
                      onClick={() => onSelectCell(c.cellKey)}
                      className={`cursor-pointer transition-colors ${sel ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}
                    >
                      <td className="px-3 py-2 font-mono font-medium">{c.siteCode}</td>
                      <td className="px-3 py-2 font-mono">{c.cellName}</td>
                      <td className="px-3 py-2">{c.tech}</td>
                      <td className="px-3 py-2">{c.band}</td>
                      <td className={`px-3 py-2 ${azMissing ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}`}>
                        {c.isOmni ? 'OMNI' : (azMissing ? 'MISSING' : `${c.azimuthDeg}°`)}
                      </td>
                      <td className="px-3 py-2 font-mono">{c.lte?.pci ?? c.nr?.pci ?? c.umts?.psc ?? '-'}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{c.mrbtsId || c.wbtsId || '-'}</td>
                      <td className="px-3 py-2 text-right font-mono">{c.lte?.earfcnDl ?? c.nr?.arfcnDl ?? c.umts?.uarfcnDl ?? '-'}</td>
                      <td className="px-3 py-2 text-right font-mono">{c.lte?.tac ?? c.nr?.tac ?? c.umts?.lac ?? '-'}</td>
                      <td className="px-3 py-2 text-right">{c.elecTiltDeg ?? '-'}° / {c.mechTiltDeg ?? '-'}°</td>
                      <td className="px-3 py-2 text-slate-500">{c.adminState}</td>
                      <td className="px-3 py-2 text-slate-500">{c.source === 'both' ? 'CSDB + dump' : c.source === 'dump' ? 'Dump only' : 'CSDB'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <span className="tabular-nums">Page {page + 1} of {Math.max(1, Math.ceil(filtered.length / pageSize))}</span>
            <div className="flex gap-1.5">
              <button disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))} className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">Prev</button>
              <button disabled={(page + 1) * pageSize >= filtered.length} onClick={() => setPage(p => p + 1)} className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
