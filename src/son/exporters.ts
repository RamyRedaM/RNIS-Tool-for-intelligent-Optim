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

const removes = (c: SonChangeItem) => c.action === 'DELETE' || c.action === 'BLACKLIST';

/** Two queued changes contradict each other: same parameter twice, or a change to a relation that is also deleted or blocked. */
export function detectSonQueueConflicts(queue: SonChangeItem[]): SonQueueConflict[] {
  const map = new Map<string, SonChangeItem[]>();
  const byTarget = new Map<string, SonChangeItem[]>();
  const push = (m: Map<string, SonChangeItem[]>, k: string, v: SonChangeItem) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const item of queue) {
    if (item.approvalStatus === 'rejected') continue;
    push(map, `${item.targetKey}|${item.parameter}`, item);
    push(byTarget, item.targetKey, item);
  }
  const out = [...map.values()].filter((v) => v.length > 1).map((items) => ({ targetKey: items[0].targetKey, targetName: items[0].targetName, parameter: items[0].parameter, items }));
  for (const [targetKey, items] of byTarget) {
    if (items[0].targetType === 'relation' && items.some(removes) && new Set(items.map((i) => i.parameter)).size > 1) out.push({ targetKey, targetName: items[0].targetName, parameter: 'relation', items });
  }
  return out;
}

/** Add approved changes. The same change from two functions, or from a repeated run, is kept once. */
export function mergeIntoQueue(queue: SonChangeItem[], added: SonChangeItem[]): { queue: SonChangeItem[]; added: number; duplicates: number } {
  const sig = (c: SonChangeItem) => `${c.targetKey}|${c.moClass}|${c.parameter}|${c.action}|${c.proposedValue}`;
  const at = new Map(queue.map((c, i) => [sig(c), i]));
  const next = [...queue];
  let n = 0;
  for (const c of added) {
    const i = at.get(sig(c));
    if (i === undefined) { at.set(sig(c), next.length); next.push(c); n++; } else next[i] = c; // the newer run replaces the older one
  }
  return { queue: next, added: n, duplicates: added.length - n };
}

export interface SonPlanCheck {
  exportable: SonChangeItem[];
  excluded: { item: SonChangeItem; reason: string }[];
  /** Reasons that stop the export completely. */
  blockers: string[];
}

/** Decide what may go into a plan file. Everything left out keeps its reason. */
export function checkSonPlan(queue: SonChangeItem[], currentDataKey?: string): SonPlanCheck {
  const exportable: SonChangeItem[] = [], excluded: SonPlanCheck['excluded'] = [];
  for (const item of queue) {
    if (item.approvalStatus !== 'approved') excluded.push({ item, reason: 'Not approved.' });
    else if (!item.plan) excluded.push({ item, reason: item.planBlock ?? 'Created by an earlier version. Run the function again.' });
    else if (currentDataKey !== undefined && item.dataKey !== currentDataKey) excluded.push({ item, reason: 'The network data changed after this result. Run the function again.' });
    else exportable.push(item);
  }
  const conflicts = detectSonQueueConflicts(queue);
  return { exportable, excluded, blockers: conflicts.length ? [`${conflicts.length} conflicting change${conflicts.length === 1 ? '' : 's'} in the queue. Remove one of each pair.`] : [] };
}

/** "--" is not allowed inside an XML comment. */
const comment = (s: string) => escapeXml(s).replace(/-{2,}/g, '-').replace(/-$/, '- ');

/**
 * Nokia RAML 2.0 plan file. It contains only objects that exist in the loaded dump, with their real distName, class and raw value.
 * With "rollback" it writes the opposite plan: previous values, and deleted objects created again.
 */
export function buildSonRamlPlanXml(changes: SonChangeItem[], projectName: string, rollback = false): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>', '<raml version="2.0" xmlns="raml20.xsd">',
    `  <cmData type="plan" scope="all" name="${escapeXml(projectName)}_SON_${rollback ? 'Rollback' : 'Plan'}">`, '    <header>',
    `      <log action="created" dateTime="${new Date().toISOString()}">RNIS SON ${rollback ? 'rollback' : 'plan'} draft. Validate in the network manager before activation.</log>`, '    </header>',
  ];
  const grouped = new Map<string, SonChangeItem[]>();
  for (const c of changes) if (c.plan) { const a = grouped.get(c.plan.dn); if (a) a.push(c); else grouped.set(c.plan.dn, [c]); }
  for (const [dn, items] of grouped) {
    const del = items.find((i) => i.plan!.operation === 'delete');
    const plan = (del ?? items[0]).plan!;
    const op = del ? (rollback ? 'create' : 'delete') : 'update';
    for (const i of del ? [del] : items) lines.push(`    <!-- ${comment(`${SON_FUNCTION_BY_ID[i.functionId]?.shortName ?? i.functionId}, ${i.targetName}: ${i.reason}`)} -->`);
    lines.push(`    <managedObject class="${escapeXml(plan.moClass)}" version="${escapeXml(plan.version)}" distName="${escapeXml(dn)}" operation="${op}">`);
    if (del) { if (rollback) for (const [k, v] of Object.entries(plan.deletedParams ?? {})) lines.push(`      <p name="${escapeXml(k)}">${escapeXml(v)}</p>`); }
    else for (const i of items) lines.push(`      <p name="${escapeXml(i.plan!.param!.name)}">${escapeXml(rollback ? i.plan!.param!.rollbackRaw : i.plan!.param!.raw)}</p>`);
    lines.push('    </managedObject>');
  }
  lines.push('  </cmData>', '</raml>');
  return lines.join('\n');
}

const planInfo = (c: SonChangeItem) => (c.plan ? { dn: c.plan.dn, raw: c.plan.param?.raw ?? '', why: '' } : { dn: '', raw: '', why: c.planBlock ?? '' });

/** Excel workbook with summary, change plan and rollback plan. */
export function buildSonExcelBytes(changes: SonChangeItem[], runs: Partial<Record<string, SonRunResult>>, projectName: string): Uint8Array {
  const runList = Object.values(runs).filter((r): r is SonRunResult => Boolean(r));
  const summary: ExcelSheetSpec = {
    name: 'SON Summary', headers: ['Function', 'Run At', 'Readiness', 'Changes Proposed', 'Missing Inputs', 'Settings', 'Notes'],
    rows: runList.map((r) => [SON_FUNCTION_BY_ID[r.functionId]?.name ?? r.functionId, r.runAt, r.readinessStatus, r.changes.length, r.missingInputs.join('; '), Object.entries(r.paramsUsed).map(([k, v]) => `${k}=${v}`).join('; '), r.notes.join(' | ')]),
  };
  const plan: ExcelSheetSpec = {
    name: 'Change Plan', headers: ['Approval', 'Function', 'Tech', 'Action', 'Target', 'MO Class', 'Parameter', 'Previous Value', 'Proposed Value', 'Confidence', 'Impact', 'Reason', 'distName', 'Raw Value', 'Why Not In Plan XML'],
    rows: changes.map((c) => { const i = planInfo(c); return [c.approvalStatus, SON_FUNCTION_BY_ID[c.functionId]?.shortName ?? c.functionId, c.tech, c.action, c.targetName, c.moClass, c.parameter, c.previousValue, c.proposedValue, c.confidence, c.impactScore, c.reason, i.dn, i.raw, i.why]; }),
  };
  const rollback: ExcelSheetSpec = {
    name: 'Rollback Plan', headers: ['Project', 'Target', 'MO Class', 'Parameter', 'Revert To', 'Original Action', 'distName', 'Raw Value'],
    rows: changes.map((c) => [projectName, c.targetName, c.moClass, c.parameter, c.rollbackValue, c.action, c.plan?.dn ?? '', c.plan?.param?.rollbackRaw ?? '']),
  };
  return writeXlsxBytes([summary, plan, rollback]);
}

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = sanitizeSpreadsheetText(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildSonCsv(changes: SonChangeItem[]): string {
  const headers = ['Approval', 'Function', 'Tech', 'Action', 'TargetKey', 'TargetName', 'MOClass', 'Parameter', 'PreviousValue', 'ProposedValue', 'RollbackValue', 'Confidence', 'ImpactScore', 'Reason', 'DistName', 'RawValue', 'WhyNotInPlanXml'];
  return [headers.join(','), ...changes.map((c) => { const i = planInfo(c); return [c.approvalStatus, c.functionId, c.tech, c.action, c.targetKey, c.targetName, c.moClass, c.parameter, c.previousValue, c.proposedValue, c.rollbackValue, c.confidence, c.impactScore, c.reason, i.dn, i.raw, i.why].map(csvCell).join(','); })].join('\n');
}
