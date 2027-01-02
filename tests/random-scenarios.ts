/** Random networks, settings and damage: no crash, no broken text, the same result twice, and totals that agree.
 * Usage: node --import tsx tests/random-scenarios.ts [seed] [seconds] */
(async()=>{const B=new URL('..',import.meta.url).pathname;const I=(p:string)=>import(B+p);const {generateDemoProject}=await I('src/demo/generator');const D=await I('src/config/defaults');const C=D.DEFAULT_CONFIG;const {commands}=await I('src/worker/commands');const {evaluateCheckpoints,checkpointRows}=await I('src/checkpoints/evaluate');const {SON_FUNCTIONS}=await I('src/son/catalog');const {runSonFunction}=await I('src/son/solvers');const {exportKmzBytes,validateKmlStructure,buildKmlDocument}=await I('src/export/kmlExporter');const {countFindings}=await I('src/rules/engine');const {packProject,unpackProject}=await I('src/core/project');const {analyzeKpis}=await I('src/kpi/kpiEngine');const {kpiOptions}=await I('src/core/pipeline');
const q=()=>{};let s=Number(process.argv[2]||1);const r=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/2**32};const pick=(a:any[])=>a[Math.floor(r()*a.length)];
const bad=new Map<string,number>();const f=(m:string)=>bad.set(m,(bad.get(m)??0)+1);let n=0;const t0=Date.now();
const ess=(p:any)=>JSON.stringify([p.violations.map((v:any)=>[v.ruleId,[...v.cells].sort(),v.message]).sort(),p.kpiSummaries.map((k:any)=>[k.cellKey,k.kpiId,k.value,k.status,k.persistence]).sort(),p.worstCells,p.problemAreas.map((a:any)=>[a.title,a.cellKeys]),p.ruleSummaries]);
while(Date.now()-t0<Number(process.argv[3]||200)*1000){n++;
 const cfg=structuredClone(C);for(const k of Object.keys(cfg.ruleParams)){if(r()<.5)(cfg.ruleParams as any)[k]=Number(((cfg.ruleParams as any)[k]*(0.2+r()*3)).toFixed(2));}
 cfg.analysis={logicalSource:pick(['dump','csdb']),periodDays:pick([0,1,2,3,7]),detectors:['absolute','relative','statistical'].filter(()=>r()<.6),disabledRules:r()<.3?['LTE-PCI-002','NR-PCI-002']:[]};cfg.defaultTimeZone=pick(['Asia/Dubai','UTC','America/New_York','Asia/Kathmandu']);
 for(const k of cfg.kpiCatalog){if(r()<.3){k.weight=Math.floor(r()*6);k.minSamples=Math.floor(r()*500)}}
 for(const c of cfg.checkpoints)if(r()<.2)c.enabled=r()<.5;
 const errs=[...D.validateConfigSection('ruleParams',cfg.ruleParams),...D.validateConfigSection('kpiCatalog',cfg.kpiCatalog),...D.validateConfigSection('analysis',cfg.analysis)];if(errs.length)for(const [k,v] of Object.entries(C.ruleParams))if(/cluster|persist|Share|a3|b1|layer/.test(k))(cfg.ruleParams as any)[k]=v;
 if(D.validateConfigSection('ruleParams',cfg.ruleParams).length){f('config not repaired');continue}
 let p=generateDemoProject(pick(['clean','faulty']),pick([4,9,20,48]),C);
 // damage: remove or blank random things
 const mode=pick(['none','nocoord','nodump','norel','nokpi','dup','strange']);
 if(mode==='nocoord')p={...p,cells:p.cells.map((c:any)=>r()<.3?{...c,lat:null,lon:null}:c),sites:p.sites.map((c:any)=>r()<.3?{...c,lat:null,lon:null}:c)};
 if(mode==='nodump')p={...p,mos:[],correlations:[]};if(mode==='norel')p={...p,relations:[]};if(mode==='nokpi')p={...p,kpiRawPoints:[],kpiSummaries:[],worstCells:[]};
 if(mode==='strange')p={...p,cells:p.cells.map((c:any)=>r()<.1?{...c,azimuthDeg:null,band:'',lte:c.lte?{...c.lte,pci:null,earfcnDl:null}:c.lte,nr:c.nr?{...c.nr,pci:null,arfcnDl:null}:c.nr}:c)};
 if(mode==='dup')p={...p,kpiRawPoints:p.kpiRawPoints.map((x:any)=>r()<.05?{...x,value:null,num:undefined,den:undefined}:r()<.05?{...x,den:0,num:0}:x)};
 try{
  const before=JSON.stringify(p).length;const a=await commands.analyse({project:p,config:cfg},q);if(JSON.stringify(p).length!==before)f(mode+': input was modified');
  const b=await commands.analyse({project:a,config:cfg},q);if(ess(a)!==ess(b))f(mode+': second run differs');
  const txt=JSON.stringify([a.violations,a.problemAreas,checkpointRows(evaluateCheckpoints(a,cfg),cfg)]);if(/NaN|undefined|Infinity/.test(txt))f(mode+': NaN or undefined in text '+/.{30}(NaN|undefined|Infinity).{20}/.exec(txt)?.[0]);
  const keys=new Set(a.cells.map((c:any)=>c.cellKey));if(a.violations.some((v:any)=>v.cells.some((c:string)=>!keys.has(c))))f(mode+': finding with unknown cell');
  if(a.problemAreas.some((x:any)=>x.degradedSites>x.totalSitesInHull||x.degradedShare>1||x.cellKeys.some((c:string)=>!keys.has(c))))f(mode+': area inconsistent');
  if(a.worstCells.some((w:any)=>!(w.wcs>=0&&w.wcs<=100)))f(mode+': score out of range');
  if(a.ruleSummaries.some((x:any)=>x.evaluatedCount>x.totalScopeCount||(x.status==='PASS'&&x.evaluatedCount===0)))f(mode+': coverage inconsistent');
  if(countFindings(a.ruleSummaries)!==a.violations.filter((v:any)=>!v.excepted).length+a.ruleSummaries.reduce((z:number,x:any)=>z+(x.notListed??0),0))f(mode+': count of findings');
  if(a.violations.some((v:any)=>cfg.analysis.disabledRules.includes(v.ruleId)))f('disabled rule reported');
  // independent ratio check
  const k=cfg.kpiCatalog.find((x:any)=>x.id==='LTE_HOSR');if(cfg.analysis.periodDays===0){const m=new Map<string,[number,number]>();for(const x of a.kpiRawPoints)if(x.kpiId==='LTE_HOSR'&&x.den!=null&&x.num!=null){const e=m.get(x.cellKey)??[0,0];e[0]+=x.num;e[1]+=x.den;m.set(x.cellKey,e)}for(const y of a.kpiSummaries)if(y.kpiId==='LTE_HOSR'&&y.value!==null){const e=m.get(y.cellKey);if(e&&Math.abs(100*e[0]/e[1]-y.value)>.001)f('KPI ratio differs from direct sum')}}
  const o:any={projectName:'a<b>&"',periodLabel:'x',profile:pick(['pro','web_safe']),radiusMode:pick(['adaptive','urban','suburban','rural']),palette:pick(['traffic','colorblind']),kpiId:pick(cfg.kpiCatalog).id,topN:pick([1,15,500]),includeTechs:['2G','3G','4G','5G'].filter(()=>r()<.7),includeProblemAreas:r()<.5,includeViolations:r()<.5,includeNeighbors:r()<.5,includeLabels:r()<.5,worstBy:pick(['kpi','wcs']),kpiClasses:r()<.3?['bad','critical']:[],relations:a.relations,includeSitePins:r()<.5,includeTopWorst:r()<.5};
  const km=buildKmlDocument(a.sites,a.cells,a.kpiSummaries,a.worstCells,a.problemAreas,a.violations,o,cfg.kpiCatalog);const v=validateKmlStructure(km.kml);if(!v.valid)f('KML invalid '+v.errors[0]);if(/NaN|undefined/.test(km.kml))f(mode+': NaN in KML');
  for(const fn of SON_FUNCTIONS){const pol:any={};for(const x of fn.params)if(r()<.5)pol[x.key]=x.type==='boolean'?r()<.5:x.type==='number'?x.min+(x.max-x.min)*r():x.defaultValue;const res=runSonFunction(a,fn.id,pol,cfg);if(/NaN|undefined|Infinity/.test(JSON.stringify([res.metrics,res.changes.map((c:any)=>[c.currentValue,c.proposedValue,c.reason])])))f(`${mode}: SON ${fn.id} NaN`);}
  const u=await unpackProject(await packProject(a,cfg,{mode:'full'}));if(ess(u.state)!==ess(a)||!u.integrityOk)f('save and open differs');
 }catch(e){f(`${mode}: CRASH ${(e as Error).stack?.split('\n').slice(0,2).join(' ').slice(0,220)}`)}
}
process.exitCode=bad.size?1:0;console.log('seed',process.argv[2],'scenarios',n);for(const [k,v] of bad)console.log('  ',v,k);})()
