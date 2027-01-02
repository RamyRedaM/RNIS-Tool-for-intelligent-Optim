import React, { useEffect, useState } from 'react';
import { DEFAULT_CONFIG, validateConfigSection, type RnisConfig } from '../../config/defaults';
import { isValidTimeZone } from '../../core/pipeline';
import { evaluateExpression, exprFields } from '../../core/expr';

interface SettingsViewProps { config: RnisConfig; onUpdateConfig: (next: RnisConfig) => void }

type JsonSection = 'countryBounds' | 'kpiCatalog' | 'checkpoints' | 'bands' | 'paramDictionaryNokia' | 'synonyms' | 'diagnosticPatterns' | 'viewerLimits';
const JSON_SECTIONS: Record<JsonSection, string> = {
  kpiCatalog: 'KPI Catalog', checkpoints: 'Checkpoints', bands: 'Band Tables', countryBounds: 'Country Bounds', paramDictionaryNokia: 'Nokia Parameters', synonyms: 'Column Synonyms', diagnosticPatterns: 'Diagnostic Patterns', viewerLimits: 'Viewer Limits',
};
const LABELS: Record<keyof RnisConfig['ruleParams'], [string, string]> = {
  maxNeighborDistanceKm: ['Neighbour search limit', 'km'], indoorNeighborDistanceKm: ['Indoor neighbour distance', 'km'], siteGroupDistanceM: ['Group site codes of one place within', 'm'], isdMultiplier: ['Neighbour reach', 'x site distance'], overshootTaIsdRatio: ['Overshoot limit', 'x site distance'],
  farRelationKmUrban: ['Far relation, urban', 'km'], farRelationKmRural: ['Far relation, rural', 'km'], maxRelationsLte: ['Max LTE relations', 'per cell'], maxRelationsNr: ['Max NR relations', 'per cell'], maxRelationsUmts: ['Max UMTS neighbours', 'per list'],
  tiltToleranceDeg: ['Tilt tolerance', 'deg'], azimuthDeviationEndcDeg: ['EN-DC azimuth deviation', 'deg'], a3EffectiveMinDb: ['A3 margin, minimum', 'dB'], a3EffectiveMaxDb: ['A3 margin, maximum', 'dB'], b1MinDbm: ['B1-NR, minimum', 'dBm'], b1MaxDbm: ['B1-NR, maximum', 'dBm'],
  prachGuardSamples: ['PRACH guard', 'samples'], prachDelaySpreadUs: ['PRACH delay spread', 'us'], clusterMinSites: ['Area: minimum sites', 'sites'], clusterDegradedShare: ['Area: degraded share', '0 to 1'], layerWideShare: ['Layer-wide share', '0 to 1'], layerWideMinClusters: ['Layer-wide: separate groups', 'groups'],
  relativeDropPct: ['Relative drop', 'points'], robustZThreshold: ['Statistical threshold', 'robust z'], persistenceMinN: ['Chronic: bad days', 'days'], persistenceWindowM: ['Chronic: window', 'days'], mod3MaxDistanceKm: ['Mod 3 check distance', 'km'], missingNeighborMaxDistanceKm: ['Missing neighbour distance', 'km'], ruralIsdKm: ['Rural from site distance', 'km'], cioSymmetryMaxDb: ['Offset symmetry limit', 'dB'], powerToleranceDb: ['Sector power tolerance', 'dB'], bcchReuseKm: ['BCCH reuse distance', 'km'],
};
const box = 'h-8 px-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900';

export const SettingsView: React.FC<SettingsViewProps> = ({ config, onUpdateConfig }) => {
  const [section, setSection] = useState<'general' | 'ruleParams' | JsonSection>('general');
  const [text, setText] = useState('');
  const [params, setParams] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(config.ruleParams).map(([k, v]) => [k, String(v)])));
  const [general, setGeneral] = useState(() => ({ ...config.analysis, ...config.ui, defaultTimeZone: config.defaultTimeZone, azimuthDeclinationDeg: String(config.azimuthDeclinationDeg) }));
  const [msg, setMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [expr, setExpr] = useState('100 * DIV(succ, att)');
  const [vars, setVars] = useState<Record<string, string>>({ succ: '995', att: '1000' });

  const load = (s: typeof section, c: RnisConfig) => {
    if (s === 'general') setGeneral({ ...c.analysis, ...c.ui, defaultTimeZone: c.defaultTimeZone, azimuthDeclinationDeg: String(c.azimuthDeclinationDeg) });
    else if (s === 'ruleParams') setParams(Object.fromEntries(Object.entries(c.ruleParams).map(([k, v]) => [k, String(v)])));
    else setText(JSON.stringify(c[s], null, 2));
  };
  const open = (s: typeof section) => { setSection(s); setMsg(null); load(s, config); };
  const save = (next: RnisConfig) => { onUpdateConfig(next); setMsg({ ok: true, lines: ['Saved. Press Recalculate in the top bar to refresh the results.'] }); };

  const changed = section === 'general' ? JSON.stringify(general) !== JSON.stringify({ ...config.analysis, ...config.ui, defaultTimeZone: config.defaultTimeZone, azimuthDeclinationDeg: String(config.azimuthDeclinationDeg) })
    : section === 'ruleParams' ? Object.entries(config.ruleParams).some(([k, v]) => params[k]?.trim() === '' || Number(params[k]) !== v) : text !== JSON.stringify(config[section], null, 2);
  useEffect(() => { if (changed) setMsg(null); }, [general, params, text]);

  const apply = () => {
    if (section === 'general') {
      const errs: string[] = [];
      const decl = Number(general.azimuthDeclinationDeg);
      if (!isValidTimeZone(general.defaultTimeZone)) errs.push(`"${general.defaultTimeZone}" is not a known time zone. Example: Asia/Dubai.`);
      if (general.azimuthDeclinationDeg.trim() === '' || !Number.isFinite(decl) || Math.abs(decl) > 90) errs.push('Declination must be a number between -90 and 90.');
      if (!/^#[0-9a-f]{6}$/i.test(general.accentColor)) errs.push('Accent colour must look like #0071e3.');
      const analysis = { logicalSource: general.logicalSource, periodDays: general.periodDays, detectors: general.detectors, disabledRules: config.analysis.disabledRules };
      errs.push(...validateConfigSection('analysis', analysis));
      if (errs.length) { setMsg({ ok: false, lines: errs }); return; }
      save({ ...config, analysis, defaultTimeZone: general.defaultTimeZone, azimuthDeclinationDeg: decl, ui: { accentColor: general.accentColor, defaultPalette: general.defaultPalette, defaultRadiusMode: general.defaultRadiusMode } });
      return;
    }
    let value: unknown;
    if (section === 'ruleParams') value = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.trim() === '' ? NaN : Number(v)]));
    else try { value = JSON.parse(text); } catch (e) { setMsg({ ok: false, lines: [`This is not valid JSON: ${(e as Error).message}`] }); return; }
    const errs = validateConfigSection(section, value).map(e => (section === 'ruleParams' ? (Object.keys(LABELS) as (keyof typeof LABELS)[]).reduce((m, k) => m.replaceAll(k, LABELS[k][0]), e) : e));
    if (errs.length) { setMsg({ ok: false, lines: errs }); return; }
    save({ ...config, [section]: value });
  };

  const reset = () => {
    const next = section === 'general' ? { ...config, analysis: { ...DEFAULT_CONFIG.analysis }, ui: DEFAULT_CONFIG.ui, defaultTimeZone: DEFAULT_CONFIG.defaultTimeZone, azimuthDeclinationDeg: DEFAULT_CONFIG.azimuthDeclinationDeg } : { ...config, [section]: DEFAULT_CONFIG[section] };
    onUpdateConfig(next); load(section, next);
    setMsg({ ok: true, lines: ['Defaults restored for this section.'] });
  };

  let fields: string[] = [], out = '';
  try { fields = exprFields(expr); out = `Result: ${String(evaluateExpression(expr, Object.fromEntries(fields.map(f => [f, vars[f] === undefined || vars[f] === '' ? null : Number(vars[f])]))) ?? 'no value')}`; } catch (e) { out = `Error: ${(e as Error).message}`; }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5 text-xs">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Settings</h1>
        <p className="text-slate-500">Saved with the project. Thresholds are engineering defaults, so replace them with your operator policy.</p>
      </div>
      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded w-fit">
        {([['general', 'General'], ['ruleParams', 'Rule Parameters'], ...Object.entries(JSON_SECTIONS)] as [typeof section, string][]).map(([s, l]) => (
          <button key={s} onClick={() => open(s)} className={`px-3 py-1 rounded ${section === s ? 'bg-white dark:bg-slate-900 font-medium shadow-sm' : 'text-slate-500'}`}>{l}</button>
        ))}
      </div>

      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-3">
        {section === 'general' && (
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="space-y-1 flex flex-col">Rule audit uses<select aria-label="Rule audit source" className={box} value={general.logicalSource} onChange={e => setGeneral({ ...general, logicalSource: e.target.value as 'dump' | 'csdb' })}><option value="dump">Live dump values, CSDB fills gaps</option><option value="csdb">CSDB values, dump fills gaps</option></select></label>
            <label className="space-y-1 flex flex-col">Time zone for daily KPIs and new imports<input className={box} value={general.defaultTimeZone} onChange={e => setGeneral({ ...general, defaultTimeZone: e.target.value })} /></label>
            <label className="space-y-1 flex flex-col">Magnetic declination added to imported azimuths (deg)<input className={box} value={general.azimuthDeclinationDeg} onChange={e => setGeneral({ ...general, azimuthDeclinationDeg: e.target.value })} /></label>
            <label className="space-y-1 flex flex-col">KPI period in days (0 = all data)<input type="number" min={0} className={box} value={general.periodDays} onChange={e => setGeneral({ ...general, periodDays: Math.floor(Number(e.target.value)) })} /></label>
            <fieldset className="space-y-1"><legend>A cell counts as degraded when</legend>
              {([['absolute', 'its KPI is past the Bad threshold'], ['relative', 'it dropped against its own baseline'], ['statistical', 'the drop is statistically unusual']] as const).map(([d, l]) => <label key={d} className="flex gap-1.5"><input type="checkbox" checked={general.detectors.includes(d)} onChange={e => setGeneral({ ...general, detectors: e.target.checked ? [...general.detectors, d] : general.detectors.filter(x => x !== d) })} />{l}</label>)}
            </fieldset>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 flex flex-col">Palette<select className={box} value={general.defaultPalette} onChange={e => setGeneral({ ...general, defaultPalette: e.target.value as 'traffic' })}><option value="traffic">Traffic light</option><option value="colorblind">Colour-blind safe</option></select></label>
              <label className="space-y-1 flex flex-col">Sector size<select className={box} value={general.defaultRadiusMode} onChange={e => setGeneral({ ...general, defaultRadiusMode: e.target.value as 'adaptive' })}><option value="adaptive">Adaptive</option><option value="urban">Urban</option><option value="suburban">Suburban</option><option value="rural">Rural</option></select></label>
              <label className="space-y-1 flex flex-col">Accent<input type="color" className={box} value={general.accentColor} onChange={e => setGeneral({ ...general, accentColor: e.target.value })} /></label>
            </div>
          </div>
        )}
        {section === 'ruleParams' && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2">
            {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map(k => (
              <label key={k} className="flex items-center justify-between gap-2" title={k}><span>{LABELS[k][0]} <span className="text-slate-400">({LABELS[k][1]})</span></span>
                <input aria-label={k} inputMode="decimal" className={`${box} w-20 text-right tabular-nums ${Number(params[k]) !== DEFAULT_CONFIG.ruleParams[k] ? 'border-[var(--rnis-accent)]' : ''}`} value={params[k] ?? ''} onChange={e => setParams({ ...params, [k]: e.target.value })} /></label>
            ))}
          </div>
        )}
        {section !== 'general' && section !== 'ruleParams' && <textarea aria-label="Configuration JSON editor" spellCheck={false} value={text} onChange={e => setText(e.target.value)} rows={20} className="w-full p-3 font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded" />}
        {section === 'kpiCatalog' && <p className="text-slate-500">To use vendor counters, set vendorBinding, for example <code>num=COUNTER_A; den=COUNTER_A+COUNTER_B</code>, or <code>value=COLUMN</code> for a ready-made KPI.</p>}
        <div className="flex items-start justify-between gap-3">
          <div role="status" className={msg?.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>{msg?.lines.slice(0, 8).map((l, i) => <div key={i}>{l}</div>)}</div>
          {!msg && changed && <div data-testid="not-applied" className="text-amber-700 dark:text-amber-400">Not applied yet. Press Apply Changes.</div>}<div className="flex gap-2 shrink-0"><button onClick={reset} className="h-8 px-3 border border-slate-200 dark:border-slate-700 rounded">Reset Section</button><button onClick={apply} className="h-8 px-3 bg-[var(--rnis-accent)] text-white rounded font-medium">Apply Changes</button></div>
        </div>
      </div>

      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded space-y-2">
        <div className="font-semibold">Formula tester</div>
        <input aria-label="Formula" value={expr} onChange={e => setExpr(e.target.value)} className={`${box} w-full font-mono`} />
        <div className="flex flex-wrap gap-3">{fields.map(f => <label key={f} className="flex items-center gap-1.5 font-mono">{f} <input aria-label={`Value of ${f}`} value={vars[f] ?? ''} onChange={e => setVars({ ...vars, [f]: e.target.value })} className={`${box} w-24`} /></label>)}</div>
        <div className="font-mono" data-testid="expr-out">{out}</div>
      </div>
    </div>
  );
};
