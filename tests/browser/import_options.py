"""Every option of the import wizard must change the imported data. Usage: python3 tests/browser/import_options.py [file.html]"""
import os,re,sys,tempfile
from playwright.sync_api import sync_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HTML=os.path.abspath(sys.argv[1]) if len(sys.argv)>1 else f'{ROOT}/dist/RNIS.html'
F=f'{ROOT}/tests/fixtures/'
TMP=tempfile.mkdtemp()
res=[]
def ck(n,ok,d=''): res.append(bool(ok)); print(('ok   ' if ok else 'FAIL ')+n+('' if ok else '  -> '+str(d)[:500]),flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    def fresh(): 
        pg=b.new_context(accept_downloads=True,viewport={'width':1500,'height':1000}).new_page(); pg.set_default_timeout(15000); pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('dialog',lambda d:d.accept()); pg.goto('file://'+HTML); pg.wait_for_selector('aside nav'); return pg
    def idle(pg): pg.wait_for_timeout(150); pg.wait_for_selector('[data-testid=busy]',state='detached',timeout=90000); pg.wait_for_timeout(150); 
    nav=lambda pg,t:(pg.locator('aside nav button').filter(has_text=t).first.click(),pg.wait_for_timeout(150))
    T=lambda pg,s='main':re.sub(r'\s+',' ',pg.inner_text(s))
    def up(pg,mode,f): nav(pg,'Import Wizard'); pg.locator('main button').filter(has_text=mode).first.click(); pg.set_input_files('[data-testid=file-input]',f if isinstance(f,list) else [f]); idle(pg)
    go=lambda pg,l:(pg.get_by_role('button',name=re.compile(l)).click(),idle(pg),idle(pg))
    def inv(pg): nav(pg,'Inventory'); return T(pg)
    # CSDB options
    def csdb(act=None,f='csdb_4g.csv'):
        pg=fresh(); up(pg,'CSDB',F+f); act and act(pg); idle(pg); go(pg,'^Import (File|\\d+ Files)'); nav(pg,'Site 360'); a=T(pg)+inv(pg); pg.context.close(); return a
    base=csdb(); m=lambda pg:pg.locator('main')
    ck('Import: Reverse tilt sign',csdb(lambda pg:m(pg).locator('label').filter(has_text='Reverse tilt').locator('input').check())!=base)
    ck('Import: Technology choice',csdb(lambda pg:m(pg).locator('label').filter(has_text='Technology').locator('select').select_option('5G'))!=base)
    ck('Import: mapping a column to nothing',csdb(lambda pg:pg.get_by_label('Map column PCI').select_option(''))!=base)
    ck('Import: swapping two fields',csdb(lambda pg:(pg.get_by_label('Map column E-Tilt').select_option(''),pg.get_by_label('Map column M-Tilt').select_option('elecTiltDeg'),pg.get_by_label('Map column E-Tilt').select_option('mechTiltDeg')))!=base)
    a=csdb(f='csdb_wide.csv'); ck('Import: One row per site switched off',csdb(lambda pg:m(pg).locator('label').filter(has_text='One row per site').locator('input').uncheck(),'csdb_wide.csv')!=a)
    # Dump classes
    pg=fresh(); up(pg,'Nokia RAML',F+'dumps_all.zip'); pg.get_by_label('Load LNREL').uncheck(); go(pg,'^Load'); nav(pg,'Dump Explorer'); pg.get_by_role('button',name=re.compile('^Object Classes')).click(); ck('Import: unticked class is not loaded','LNREL' not in T(pg),T(pg)[:400]); 
    nav(pg,'Inventory'); ck('Dump alone gives cells','LNCEL' in T(pg) or 'AUH001' in T(pg),T(pg)[:300]); pg.context.close()
    # KPI options
    def kpi(act=None,txt=None):
        pg=fresh(); up(pg,'CSDB',F+'csdb_4g.csv'); go(pg,'^Import (File|\\d+ Files)'); path=F+'kpi_counters.csv'
        if txt: path=f'{TMP}/k.csv'; open(path,'w').write(txt)
        up(pg,'OSS KPIs',path); act and act(pg); pg.wait_for_timeout(150); err=''
        bt=pg.get_by_role('button',name=re.compile('^Import KPIs'))
        if bt.is_enabled(): bt.click(); idle(pg); idle(pg)
        r=T(pg); nav(pg,'KPI Analytics'); r2=T(pg); nav(pg,'Problem Areas'); r2+=T(pg); pg.context.close(); return r,r2
    L=lambda t:lambda pg:m(pg).locator('label').filter(has_text=t).locator('select,input').first
    base=kpi()[1]; ck('KPI: time zone',kpi(lambda pg:L('Time zone')(pg).fill('America/New_York'))[1]!=base)
    r=kpi(lambda pg:L('Time zone')(pg).fill('Mars/Base')); ck('KPI: wrong time zone is refused',r[1]!=base and 'time zone' in r[0].lower(),r[0][-400:])
    txt='Cell Name,Time,LTE Handover SR\n'+''.join(f'AUH00{s}_L18_{k},0{d}/05/2026 10:00,{v}\n' for s in (1,2,3) for k in (1,2,3) for d in (1,2,3) for v in (0.95,))
    K=open(f'{ROOT}/src/config/defaults.ts').read(); name=re.search(r"id: 'LTE_HOSR', name: '([^']+)'",K)[1]; txt=txt.replace('LTE Handover SR',name)
    b0=kpi(txt=txt)[1]; ck('KPI: percent scale',kpi(lambda pg:L('Percent scale')(pg).select_option('0-1'),txt)[1]!=b0); ck('KPI: date order',kpi(lambda pg:L('Date order')(pg).select_option('MDY'),txt)[1]!=kpi(lambda pg:L('Date order')(pg).select_option('DMY'),txt)[1])
    ck('KPI: column use',kpi(lambda pg:pg.get_by_label(f'Use column {name}').select_option('ignore'),txt)[1]!=b0)
    # several files: remove, order
    pg=fresh(); up(pg,'CSDB',[F+'csdb_4g.csv',F+'csdb_5g.csv']); pg.get_by_label('Remove csdb_5g.csv').click(); go(pg,'^Import File'); ck('Import: removed file is not imported',' 36 ' in T(pg,'aside')+' ' or 'Inventory 36' in T(pg,'aside'),T(pg,'aside')); up(pg,'CSDB',F+'csdb_5g.csv'); go(pg,'^Import File'); ck('Import: second import adds','Inventory 72' in T(pg,'aside'),T(pg,'aside')); pg.context.close()
    ck('No page error',not errs,errs[:3]); b.close()
print(f'\n{sum(res)} passed, {len(res)-sum(res)} failed'); sys.exit(not all(res))
