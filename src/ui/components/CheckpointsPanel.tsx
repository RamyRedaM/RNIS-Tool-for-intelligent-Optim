import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { DEFAULT_CONFIG, validateConfigSection, type KpiCatalogEntry, type RnisConfig } from '../../config/defaults';
import type { Checkpoint, CheckpointGroup, CheckpointTech } from '../../config/checkpoints';
import { CHECKPOINT_HEADERS, checkpointRows, evaluateCheckpoints, isManual, kpiValue, statusLabel, type CheckResult, type CheckStatus } from '../../checkpoints/evaluate';
import { downloadBlob, sanitizeSpreadsheetText } from '../../core/security';
import type { CheckpointReview, ProjectState } from '../../model/types';
import { RULE_CATALOG } from '../../rules/engine';
import { SON_FUNCTION_BY_ID } from '../../son/catalog';

interface Props {
  topTech: CheckpointTech | 'ALL';
  project: ProjectState;
  config: RnisConfig;
  onUpdateConfig: (next: RnisConfig) => void;
  onReview: (id: string, review: CheckpointReview | null) => void;
  onSelectCell: (cellKey: string) => void;
  onOpenKpi: (kpiId: string) => void;
  onOpenSon: () => void;
}

const TECHS: { id: CheckpointTech; label: string }[] = [{ id: '2G', label: '2G GSM/EDGE' }, { id: '3G', label: '3G UMTS/HSPA' }, { id: '4G', label: '4G LTE/LTE-A' }, { id: '5G', label: '5G NR NSA and SA' }];
const GROUPS: { id: CheckpointGroup; label: string }[] = [{ id: 'bottleneck', label: 'Primary bottlenecks' }, { id: 'kpi', label: 'Core KPIs' }, { id: 'lever', label: 'High-leverage levers' }];
const TONE: Record<CheckStatus, string> = {
  FAIL: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300', WARN: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300', PASS: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  NOT_EVALUATED: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', MANUAL: 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300', NOT_APPLICABLE: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400', OFF: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};
const box = 'h-7 px-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900';
const card = 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded';
type Limits = Record<'good' | 'bad' | 'critical', string>;
/** Edited copy. Numbers stay text until they are saved, so a half-typed value is not lost. */
interface Draft { checks: (Omit<Checkpoint, 'warnPct' | 'failPct'> & { warnPct: string; failPct: string })[]; limits: Record<string, Limits> }
const toDraft = (c: Pick<RnisConfig, 'checkpoints' | 'kpiCatalog'>): Draft => ({
  checks: c.checkpoints.map((x) => ({ ...x, warnPct: String(x.warnPct), failPct: String(x.failPct) })),
  limits: Object.fromEntries(c.kpiCatalog.map((k) => [k.id, { good: String(k.good), bad: String(k.bad), critical: String(k.critical) }])),
});
const num = (s: string) => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));
const fromDraft = (d: Draft, config: RnisConfig): RnisConfig => ({
  ...config,
  checkpoints: d.checks.map((x) => ({ ...x, warnPct: num(x.warnPct), failPct: num(x.failPct) })),
  // "warning" repeats the Bad limit in this catalog
  kpiCatalog: config.kpiCatalog.map((k) => { const l = d.limits[k.id]; return l ? { ...k, good: num(l.good), bad: num(l.bad), warning: num(l.bad), critical: num(l.critical) } : k; }),
});

export const CheckpointsPanel: React.FC<Props> = ({ topTech, project, config, onUpdateConfig, onReview, onSelectCell, onOpenKpi, onOpenSon }) => {
  const [tech, setTech] = useState<CheckpointTech | 'ALL'>(topTech);
  useEffect(() => setTech(topTech), [topTech]); // the top bar filter selects the same technology here
  const [status, setStatus] = useState<'ALL' | 'open' | CheckStatus>('ALL');
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', tech: '4G' as CheckpointTech, group: 'kpi' as CheckpointGroup, source: '', action: '' });

  const results = useMemo(() => evaluateCheckpoints(project, config), [project.cells, project.kpiSummaries, project.ruleSummaries, project.violations, project.checkpointReviews, config]);
  const names = useMemo(() => new Map(project.cells.map((c) => [c.cellKey, c.cellName])), [project.cells]);
  const kpis = useMemo(() => new Map(config.kpiCatalog.map((k) => [k.id, k])), [config.kpiCatalog]);
  const defaults = useMemo(() => new Map(DEFAULT_CONFIG.checkpoints.map((c) => [c.id, c])), []);
  const byId = useMemo(() => new Map(results.map((r) => [r.checkpoint.id, r])), [results]);

  const shown = (r: CheckResult) => (tech === 'ALL' || r.checkpoint.tech === tech) && (status === 'ALL' || r.status === status || (status === 'open' && (r.status === 'FAIL' || r.status === 'WARN')));
  const count = (t: CheckpointTech | null, s: CheckStatus) => results.filter((r) => (!t || r.checkpoint.tech === t) && r.status === s).length;

  const save = () => {
    if (!draft) return;
    const next = fromDraft(draft, config);
    const errs = [...validateConfigSection('kpiCatalog', next.kpiCatalog), ...validateConfigSection('checkpoints', next.checkpoints)]
      .map((e) => { const id = e.slice(0, e.indexOf(':')); return kpis.has(id) ? `${kpis.get(id)!.name}${e.slice(e.indexOf(':'))}` : e; });
    setErrors(errs);
    if (errs.length) return;
    onUpdateConfig(next); setDraft(null); setAdding(false);
  };
  const reset = () => {
    const ids = new Set(DEFAULT_CONFIG.checkpoints.flatMap((c) => c.kpis));
    // Defaults come back, your own checkpoints stay
    setDraft(toDraft({
      checkpoints: [...DEFAULT_CONFIG.checkpoints, ...config.checkpoints.filter((c) => !defaults.has(c.id))],
      kpiCatalog: [...config.kpiCatalog.map((k) => (ids.has(k.id) ? DEFAULT_CONFIG.kpiCatalog.find((d) => d.id === k.id) ?? k : k))],
    }));
    setErrors([]);
  };
  const patch = (id: string, x: Partial<Draft['checks'][number]>) => setDraft((d) => d && { ...d, checks: d.checks.map((c) => (c.id === id ? { ...c, ...x } : c)) });
  const add = () => {
    if (!draft || !form.name.trim()) return;
    let i = 1; while (draft.checks.some((c) => c.id === `${form.tech}-U${i}`)) i++;
    const [kind, id] = form.source.split(':');
    setDraft({ ...draft, checks: [...draft.checks, { id: `${form.tech}-U${i}`, tech: form.tech, group: form.group, name: form.name.trim(), enabled: true, kpis: kind === 'kpi' ? [id] : [], rules: kind === 'rule' ? [id] : [], links: [], son: [], warnPct: kind === 'rule' ? '0' : '2', failPct: '5', action: form.action.trim() }] });
    setForm({ ...form, name: '', action: '', source: '' }); setAdding(false);
  };
  const exportCsv = () => {
    const cell = (v: string | number) => { const s = typeof v === 'number' ? String(v) : sanitizeSpreadsheetText(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    downloadBlob(new Blob(['\ufeff', [CHECKPOINT_HEADERS, ...checkpointRows(results, config)].map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }), 'RNIS_Optimization_Checkpoints.csv');
  };

  const limitText = (k: KpiCatalogEntry) => { const up = k.direction === 'higher_better'; return `Good ${up ? '≥' : '≤'} ${kpiValue(k.good, k)}, bad ${up ? '<' : '>'} ${kpiValue(k.bad, k)}, critical ${up ? '≤' : '≥'} ${kpiValue(k.critical, k)}`; };
  const limitInputs = (id: string) => {
    const k = kpis.get(id), l = draft?.limits[id], d = DEFAULT_CONFIG.kpiCatalog.find((x) => x.id === id);
    if (!k || !l) return null;
    return (
      <div key={id} className="flex flex-wrap items-center gap-1.5">
        <span className="w-full text-[11px] text-slate-500">{k.name}{k.unit !== 'count' && k.unit !== 'ratio' ? ` (${k.unit})` : ''}</span>
        {(['good', 'bad', 'critical'] as const).map((f) => (
          <label key={f} className="flex items-center gap-1 capitalize">{f}
            <input aria-label={`${k.name} ${f}`} inputMode="decimal" value={l[f]} onChange={(e) => setDraft((x) => x && { ...x, limits: { ...x.limits, [id]: { ...x.limits[id], [f]: e.target.value } } })} className={`${box} w-16 text-right tabular-nums ${d && num(l[f]) !== d[f] ? 'border-[var(--rnis-accent)]' : ''}`} />
          </label>
        ))}
      </div>
    );
  };

  const viewRow = (r: CheckResult) => {
    const c = r.checkpoint, expanded = open === c.id, manual = isManual(c);
    const cells = [...new Set(r.evidence.flatMap((e) => e.cells))].slice(0, 20);
    return (
      <React.Fragment key={c.id}>
        <tr data-testid={`cp-${c.id}`}>
          <td className="px-3 py-2 align-top whitespace-nowrap"><span className={`inline-block px-2 py-0.5 rounded font-medium ${TONE[r.status]}`}>{statusLabel(r)}</span>{r.missing > 0 && r.status !== 'NOT_EVALUATED' && <div className="mt-0.5 text-[11px] text-slate-500">{r.evidence.length - r.missing} of {r.evidence.length} inputs</div>}</td>
          <td className="px-3 py-2 align-top min-w-44">
            <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : c.id)} className="flex items-start gap-1 text-left font-medium text-slate-900 dark:text-slate-100">{expanded ? <ChevronDown className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 mt-0.5 shrink-0" />}{c.name}</button>
            <div className="pl-4.5 text-[11px] text-slate-500 font-mono">{c.id}</div>
          </td>
          <td className="px-3 py-2 align-top text-slate-600 dark:text-slate-400 space-y-0.5">
            {manual ? <span>{r.review?.note || 'No data source. Review it and record the result.'}</span> : r.evidence.map((e) => <div key={e.kind + e.id}><span className={e.status === 'FAIL' ? 'text-red-600 dark:text-red-400' : e.status === 'WARN' ? 'text-amber-700 dark:text-amber-400' : ''}>{e.label}:</span> {e.text}</div>)}
          </td>
          <td className="px-3 py-2 align-top text-[11px] text-slate-500 min-w-52 space-y-0.5">
            {c.kpis.map((id) => kpis.get(id)).filter((k): k is KpiCatalogEntry => Boolean(k)).map((k) => <div key={k.id}>{limitText(k)}</div>)}
            {(c.kpis.length > 0 || c.rules.length > 0) && <div>Watch above {c.warnPct}% of cells, act above {c.failPct}%</div>}
          </td>
          <td className="px-3 py-2 align-top text-slate-600 dark:text-slate-400">{c.action}{c.son.length > 0 && <div><button type="button" onClick={onOpenSon} className="text-[var(--rnis-accent)] hover:underline text-left">SON: {c.son.map((s) => (SON_FUNCTION_BY_ID as Record<string, { shortName: string } | undefined>)[s]?.shortName ?? s).join(', ')}</button></div>}</td>
        </tr>
        {expanded && (
          <tr className="bg-slate-50 dark:bg-slate-950/40"><td colSpan={5} className="px-4 py-3 space-y-3">
            {c.kpis.length > 0 && <div className="flex flex-wrap gap-3">{c.kpis.filter((id) => kpis.has(id)).map((id) => <button key={id} type="button" onClick={() => onOpenKpi(id)} className="text-[var(--rnis-accent)] hover:underline">Open {kpis.get(id)!.name} trend</button>)}</div>}
            {cells.length > 0 && <div><div className="text-slate-500 mb-1">Affected cells, worst first{r.evidence.reduce((a, e) => a + e.affected, 0) > cells.length ? ` (first ${cells.length})` : ''}</div><div className="flex flex-wrap gap-1.5">{cells.map((k) => <button key={k} type="button" onClick={() => onSelectCell(k)} className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[11px] hover:border-[var(--rnis-accent)]">{names.get(k) ?? k}</button>)}</div></div>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5">Review<select aria-label={`Review of ${c.name}`} value={r.review?.state ?? ''} onChange={(e) => onReview(c.id, e.target.value ? { state: e.target.value as CheckpointReview['state'], note: r.review?.note ?? '', updated: new Date().toISOString() } : null)} className={box}><option value="">Not reviewed</option><option value="open">Open</option><option value="done">Done</option><option value="na">Not applicable</option></select></label>
              <input key={`${c.id}${r.review?.note ?? ''}`} aria-label={`Note for ${c.name}`} placeholder="Note" defaultValue={r.review?.note ?? ''} onBlur={(e) => { const note = e.target.value.trim(); if (note !== (r.review?.note ?? '')) onReview(c.id, { state: r.review?.state ?? 'open', note, updated: new Date().toISOString() }); }} className={`${box} flex-1 min-w-48`} />
              {r.review && <span className="text-[11px] text-slate-500">{r.review.updated.slice(0, 10)}</span>}
            </div>
          </td></tr>
        )}
      </React.Fragment>
    );
  };

  const editRow = (c: Draft['checks'][number]) => {
    const d = defaults.get(c.id);
    const data = c.kpis.length > 0 || c.rules.length > 0;
    return (
      <tr key={c.id} className={c.enabled ? '' : 'opacity-50'}>
        <td className="px-3 py-2 align-top"><input type="checkbox" aria-label={`Use ${c.name}`} checked={c.enabled} onChange={(e) => patch(c.id, { enabled: e.target.checked })} /></td>
        <td className="px-3 py-2 align-top"><input aria-label={`Name of ${c.id}`} value={c.name} onChange={(e) => patch(c.id, { name: e.target.value })} className={`${box} w-full min-w-44`} /><div className="mt-0.5 text-[11px] text-slate-500 font-mono">{c.id}</div></td>
        <td className="px-3 py-2 align-top space-y-1.5">{c.kpis.map(limitInputs)}{c.rules.length > 0 && <div className="text-[11px] text-slate-500">Rules: {c.rules.join(', ')}</div>}{!data && <span className="text-slate-500">{c.links.length ? `Follows ${c.links.map((l) => byId.get(l)?.checkpoint.name ?? l).join(', ')}` : 'Manual check'}</span>}</td>
        <td className="px-3 py-2 align-top">{data && <div className="flex flex-wrap gap-2">{([['warnPct', 'Watch'], ['failPct', 'Act']] as const).map(([f, l]) => <label key={f} className="flex items-center gap-1">{l} &gt;<input aria-label={`${c.name} ${l} share`} inputMode="decimal" value={c[f]} onChange={(e) => patch(c.id, { [f]: e.target.value })} className={`${box} w-12 text-right tabular-nums ${d && num(c[f]) !== d[f] ? 'border-[var(--rnis-accent)]' : ''}`} />%</label>)}</div>}</td>
        <td className="px-3 py-2 align-top"><div className="flex gap-1.5"><input aria-label={`Next step of ${c.name}`} value={c.action} onChange={(e) => patch(c.id, { action: e.target.value })} className={`${box} w-full min-w-40`} />{!d && <button type="button" aria-label={`Delete ${c.name}`} onClick={() => setDraft((x) => x && { ...x, checks: x.checks.filter((y) => y.id !== c.id) })} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>}</div></td>
      </tr>
    );
  };

  const button = 'h-8 px-3 text-xs border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1.5 bg-white dark:bg-slate-900';
  const heads = draft ? ['On', 'Checkpoint', 'KPI limits', 'Share of cells', 'Next step'] : ['Status', 'Checkpoint', 'Result', 'Limits', 'Next step'];
  return (
    <div className="space-y-4 text-xs" data-testid="checkpoints">
      <div className={`flex flex-wrap items-center justify-between gap-3 ${draft ? 'sticky top-0 z-10 py-2 bg-[#f5f5f7] dark:bg-black' : ''}`}>
        <p className="text-slate-500 max-w-3xl">Status comes from the imported KPIs and the rule audit. All limits are engineering defaults, not 3GPP limits, so replace them with your targets.</p>
        <div className="flex gap-2">
          {draft ? (
            <>
              <button type="button" onClick={() => setAdding((v) => !v)} className={button}><Plus className="w-3.5 h-3.5" /> Add checkpoint</button>
              <button type="button" onClick={reset} className={button}>Restore defaults</button>
              <button type="button" onClick={() => { setDraft(null); setErrors([]); setAdding(false); }} className={button}>Cancel</button>
              <button type="button" onClick={save} className="h-8 px-3 text-xs font-medium bg-[var(--rnis-accent)] text-white rounded">Save thresholds</button>
            </>
          ) : (
            <>
              <button type="button" onClick={exportCsv} className={button}><Download className="w-3.5 h-3.5" /> Export CSV</button>
              <button type="button" onClick={() => setDraft(toDraft(config))} className={button}><Pencil className="w-3.5 h-3.5" /> Edit thresholds</button>
            </>
          )}
        </div>
      </div>

      {draft && <div className="text-slate-500">A KPI has one set of limits. Changing it here also changes KPI Analytics, worst cells and problem areas. Values that differ from the default have a coloured border.</div>}
      {errors.length > 0 && <div role="alert" className="p-3 rounded bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">{errors.slice(0, 8).map((e, i) => <div key={i}>{e}</div>)}</div>}
      {draft && adding && (
        <form className={`${card} p-3 flex flex-wrap items-end gap-3`} onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label className="flex flex-col gap-1">Name<input required aria-label="New checkpoint name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${box} w-52`} /></label>
          <label className="flex flex-col gap-1">Technology<select aria-label="New checkpoint technology" value={form.tech} onChange={(e) => setForm({ ...form, tech: e.target.value as CheckpointTech, source: '' })} className={box}>{TECHS.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}</select></label>
          <label className="flex flex-col gap-1">Group<select aria-label="New checkpoint group" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value as CheckpointGroup })} className={box}>{GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
          <label className="flex flex-col gap-1">Data<select aria-label="New checkpoint data" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} className={`${box} max-w-64`}><option value="">Manual check</option><optgroup label="KPI">{config.kpiCatalog.filter((k) => k.tech === form.tech).map((k) => <option key={k.id} value={`kpi:${k.id}`}>{k.name}</option>)}</optgroup><optgroup label="Rule">{RULE_CATALOG.filter((r) => r.tech === form.tech || (r.tech === 'ENDC' && form.tech === '5G')).map((r) => <option key={r.id} value={`rule:${r.id}`}>{r.title}</option>)}</optgroup></select></label>
          <label className="flex flex-col gap-1 flex-1 min-w-48">Next step<input aria-label="New checkpoint next step" value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })} className={box} /></label>
          <button type="submit" className={button}>Add</button>
        </form>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {TECHS.map((t) => {
          const none = project.cells.length > 0 && !project.cells.some((c) => c.tech === t.id);
          return (
            <button key={t.id} type="button" aria-pressed={tech === t.id} onClick={() => setTech(tech === t.id ? 'ALL' : t.id)} className={`${card} p-3 text-left ${tech === t.id ? 'border-[var(--rnis-accent)] dark:border-[var(--rnis-accent)]' : ''}`}>
              <div className="font-semibold text-slate-900 dark:text-slate-100">{t.label}</div>
              {none ? <div className="mt-1 text-slate-500">No {t.id} cells loaded</div> : (
                <div className="mt-1 flex flex-wrap gap-x-3 tabular-nums"><span className="text-red-600 dark:text-red-400">{count(t.id, 'FAIL')} act</span><span className="text-amber-700 dark:text-amber-400">{count(t.id, 'WARN')} watch</span><span className="text-emerald-700 dark:text-emerald-400">{count(t.id, 'PASS')} good</span><span className="text-slate-500">{count(t.id, 'NOT_EVALUATED')} no data, {count(t.id, 'MANUAL')} manual</span></div>
              )}
            </button>
          );
        })}
      </div>

      {!draft && (
        <label className="flex items-center gap-1.5 w-fit">Show<select aria-label="Checkpoint status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={box}><option value="ALL">All checkpoints</option><option value="open">Act and watch</option><option value="FAIL">Act</option><option value="WARN">Watch</option><option value="PASS">Good</option><option value="NOT_EVALUATED">No data</option><option value="MANUAL">Manual checks</option></select></label>
      )}

      {TECHS.filter((t) => tech === 'ALL' || tech === t.id).map((t) => {
        const groups = GROUPS.map((g) => ({ g, rows: draft ? draft.checks.filter((c) => c.tech === t.id && c.group === g.id).map(editRow) : results.filter((r) => r.checkpoint.tech === t.id && r.checkpoint.group === g.id && shown(r)).map(viewRow) })).filter((x) => x.rows.length);
        if (!groups.length) return null;
        return (
          <section key={t.id} aria-label={t.label} className={`${card} overflow-x-auto`}>
            <h2 className="px-3 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100">{t.label}</h2>
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500"><tr>{heads.map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              {groups.map(({ g, rows }) => (
                <tbody key={g.id} className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                  <tr><th colSpan={5} scope="rowgroup" className="px-3 pt-3 pb-1.5 text-left font-semibold text-slate-700 dark:text-slate-300">{g.label}</th></tr>
                  {rows}
                </tbody>
              ))}
            </table>
          </section>
        );
      })}
      {!draft && !results.some(shown) && <div className={`${card} p-8 text-center text-slate-500`}>No checkpoint matches this filter.</div>}
    </div>
  );
};
