import { escapeXml, sanitizeSpreadsheetText } from '../core/security';
import { writeXlsxBytes, type ExcelSheetSpec } from '../export/xlsxWriter';
import type { SonChangeItem, SonRunResult } from '../model/types';
import { SON_FUNCTION_BY_ID } from './catalog';

export interface SonQueueConflict {
  targetKey: string;
  targetName: string;
  parameter: string;
  items: SonChangeItem[];
}

/** Detect when multiple approved/queued changes target the same object and parameter. */
export function detectSonQueueConflicts(queue: SonChangeItem[]): SonQueueConflict[] {
  const map = new Map<string, SonChangeItem[]>();
  for (const item of queue) {
    if (item.approvalStatus === 'rejected') continue;
    const k = `${item.targetKey}|${item.parameter}`;
    const arr = map.get(k);
    if (arr) arr.push(item); else map.set(k, [item]);
  }
  const out: SonQueueConflict[] = [];
  for (const items of map.values()) {
    if (items.length > 1) {
      out.push({
        targetKey: items[0].targetKey,
        targetName: items[0].targetName,
        parameter: items[0].parameter,
        items,
      });
    }
  }
  return out;
}

/** Generate a Nokia RAML 2.0 plan XML (`cmData type="plan"`) with rollback comments and no embedded secrets. */
export function buildSonRamlPlanXml(changes: SonChangeItem[], projectName: string): string {
  const now = new Date().toISOString();
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<raml version="2.0" xmlns="raml20.xsd">`,
    `  <cmData type="plan" scope="all" name="${escapeXml(projectName)}_SON_Plan">`,
    `    <header>`,
    `      <log action="created" dateTime="${now}">RNIS SON Offline Plan Export (${changes.length} change(s))</log>`,
    `    </header>`,
  ];

  // Group parameter updates by target + MO class
  const grouped = new Map<string, SonChangeItem[]>();
  for (const ch of changes) {
    const k = `${ch.action}|${ch.moClass}|${ch.targetKey}`;
    const arr = grouped.get(k);
    if (arr) arr.push(ch); else grouped.set(k, [ch]);
  }

  for (const items of grouped.values()) {
    const head = items[0];
    const op = head.action === 'CREATE' || head.action === 'CONFIGURE_IPSEC' ? 'create'
      : head.action === 'DELETE' ? 'delete'
      : 'update';
    const distName = `PLMN-PLMN/${head.moClass}-${head.targetKey.replace(/[^A-Za-z0-9_:-]+/g, '_')}`;
    lines.push(`    <!-- ${escapeXml(SON_FUNCTION_BY_ID[head.functionId]?.shortName ?? head.functionId)}: ${escapeXml(head.reason)} -->`);
    lines.push(`    <managedObject class="${escapeXml(head.moClass)}" distName="${escapeXml(distName)}" operation="${op}">`);
    for (const it of items) {
      if (it.action === 'DELETE') {
        lines.push(`      <!-- Rollback: restore ${escapeXml(it.parameter)}=${escapeXml(it.rollbackValue)} -->`);
      } else {
        lines.push(`      <p name="${escapeXml(it.parameter)}">${escapeXml(it.proposedValue)}</p><!-- prev: ${escapeXml(it.previousValue)} | rollback: ${escapeXml(it.rollbackValue)} -->`);
      }
    }
    lines.push(`    </managedObject>`);
  }

  lines.push(`  </cmData>`);
  lines.push(`</raml>`);
  return lines.join('\n');
}

/** Generate formula-injection-safe multi-sheet OOXML (.xlsx) SON workbook. */
export function buildSonExcelBytes(
  changes: SonChangeItem[],
  runs: Partial<Record<string, SonRunResult>>,
  projectName: string,
): Uint8Array {
  const runList = Object.values(runs).filter((r): r is SonRunResult => Boolean(r));
  const summarySheet: ExcelSheetSpec = {
    name: 'SON Summary',
    headers: ['Function', 'Run At', 'Readiness', 'Changes Proposed', 'Missing Inputs', 'Notes'],
    rows: runList.map((r) => [
      SON_FUNCTION_BY_ID[r.functionId]?.name ?? r.functionId,
      r.runAt,
      r.readinessStatus,
      r.changes.length,
      r.missingInputs.join('; '),
      r.notes.join(' | '),
    ]),
  };

  const changeSheet: ExcelSheetSpec = {
    name: 'Change Plan',
    headers: [
      'Approval', 'Function', 'Tech', 'Action', 'Target', 'MO Class',
      'Parameter', 'Previous Value', 'Proposed Value', 'Confidence', 'Impact', 'Reason',
    ],
    rows: changes.map((c) => [
      c.approvalStatus,
      SON_FUNCTION_BY_ID[c.functionId]?.shortName ?? c.functionId,
      c.tech,
      c.action,
      c.targetName,
      c.moClass,
      c.parameter,
      c.previousValue,
      c.proposedValue,
      c.confidence,
      c.impactScore,
      c.reason,
    ]),
  };

  const rollbackSheet: ExcelSheetSpec = {
    name: 'Rollback Plan',
    headers: ['Project', 'Target', 'MO Class', 'Parameter', 'Revert To', 'Original Action'],
    rows: changes.map((c) => [
      projectName,
      c.targetName,
      c.moClass,
      c.parameter,
      c.rollbackValue,
      c.action,
    ]),
  };

  return writeXlsxBytes([summarySheet, changeSheet, rollbackSheet]);
}

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = sanitizeSpreadsheetText(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildSonCsv(changes: SonChangeItem[]): string {
  const headers = [
    'Approval', 'Function', 'Tech', 'Action', 'TargetKey', 'TargetName',
    'MOClass', 'Parameter', 'PreviousValue', 'ProposedValue', 'RollbackValue',
    'Confidence', 'ImpactScore', 'Reason',
  ];
  const lines = [headers.join(',')];
  for (const c of changes) {
    lines.push([
      c.approvalStatus,
      c.functionId,
      c.tech,
      c.action,
      c.targetKey,
      c.targetName,
      c.moClass,
      c.parameter,
      c.previousValue,
      c.proposedValue,
      c.rollbackValue,
      c.confidence,
      c.impactScore,
      c.reason,
    ].map(csvCell).join(','));
  }
  return lines.join('\n');
}
