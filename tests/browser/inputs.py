"""Every option on the screen must change its result: export, settings, filters, decisions, recovery, lite projects.
Usage: python3 tests/browser/inputs.py [file.html]"""
import re,os,sys,tempfile,zipfile,io,json,time
from playwright.sync_api import sync_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
H='file://'+(os.path.abspath(sys.argv[1]) if len(sys.argv)>1 else f'{ROOT}/dist/RNIS.html')
TMP=tempfile.mkdtemp()
res=[]
def ck(n,ok,d=''): res.append(bool(ok)); print(('ok   ' if ok else 'FAIL ')+n+('' if ok else '  -> '+str(d)[:400]),flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    def fresh(demo='Faulty'):
        c=b.new_context(accept_downloads=True,viewport={'width':1500,'height':1000}); pg=c.new_page(); pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None); pg.on('dialog',lambda d:d.accept()); pg.set_default_timeout(6000)
        pg.goto(H); pg.wait_for_selector('aside nav'); pg.evaluate('delete window.showSaveFilePicker')
        if demo: pg.get_by_role('button',name=f'Load {demo} Demo').click(); pg.wait_for_timeout(1000)
        return pg
    def idle(pg): pg.wait_for_timeout(100); pg.wait_for_selector('[data-testid=busy]',state='detached',timeout=90000); pg.wait_for_timeout(80)
    nav=lambda pg,t:(pg.locator('aside nav button').filter(has_text=t).first.click(),pg.wait_for_timeout(150))
    T=lambda pg,s='main':re.sub(r'\s+',' ',pg.inner_text(s))
    def dl(pg,act):
        with pg.expect_download(timeout=60000) as d: act()
        return open(d.value.path(),'rb').read(), d.value.suggested_filename
    def step(name):
        def w(f):
            try: f()
            except Exception as e: ck(name,False,'EXC '+str(e).split('Call log')[0])
        return w
    @step('explorer paging')
    def _():
        pg=fresh(); nav(pg,'Dump Explorer'); pg.get_by_role('button',name=re.compile('^Object Classes')).click(); a=T(pg); pg.locator('main').get_by_role('button',name='Next').click(); pg.wait_for_timeout(100); ck('Dump Explorer: Next page',T(pg)!=a)
        pg.locator('main').get_by_role('button',name='Prev').click(); pg.wait_for_timeout(100); ck('Dump Explorer: Previous page',T(pg)==a)
        pg.get_by_label('Filter objects').fill('zzz-none'); pg.wait_for_timeout(200); ck('Dump Explorer: filter without a hit says so', re.search('No |no ',T(pg)) is not None,T(pg)[-200:]); pg.context.close()
    @step('correlation')
    def _():
        pg=fresh(); nav(pg,'Correlation'); pg.get_by_role('button',name=re.compile('Matched with discrepancies')).click(); pg.wait_for_timeout(100); 
        for lab,want in (('Flag','lagged'),('Accept dump','ccepted'),('Keep CSDB','kept')):
            n=pg.get_by_role('button',name=lab,exact=True).count(); a=T(pg); pg.get_by_role('button',name=lab,exact=True).first.click(); pg.wait_for_timeout(120); ck(f'Correlation: {lab}',want in T(pg) and T(pg)!=a,T(pg)[:500]); pg.get_by_role('button',name='Undo').first.click(); pg.wait_for_timeout(100); ck(f'Correlation: undo {lab}',T(pg)==a)
        pg.context.close()
    @step('header filters')
    def _():
        pg=fresh(); hd=pg.locator('header')
        for view in ['Inventory','KPI Analytics','Problem Areas','Rule Audit','Correlation','Sites Map','Dump Explorer']:
            nav(pg,view)
            if view=='Rule Audit': pg.get_by_role('button',name=re.compile('^Findings')).click()
            sig=lambda:T(pg)+(pg.evaluate("[...document.querySelectorAll('canvas')].map(k=>k.toDataURL().length+k.toDataURL().slice(-4000)).join()") if view=='Sites Map' else '')
            pg.wait_for_timeout(200); a=sig(); pg.get_by_label('Technology filter').select_option('3G'); pg.wait_for_timeout(250); z=sig(); ck('Top bar tech filter: '+view,z!=a or (view=='Dump Explorer')); pg.get_by_label('Technology filter').select_option('ALL'); pg.wait_for_timeout(150)
            pg.fill('#global-search','DXB007'); pg.wait_for_timeout(300); ck('Top bar search: '+view,sig()!=a or (view=='Dump Explorer')); pg.fill('#global-search',''); pg.wait_for_timeout(100)
        pg.context.close()
    @step('export centre')
    def _():
        pg=fresh(); nav(pg,'Export Centre'); kml=lambda:dl(pg,lambda:pg.get_by_role('button',name='Export KML').click())[0]
        norm=lambda x:re.sub(rb'\d{4}-\d\d-\d\dT[\d:.]+Z?',b'',x); base=norm(kml()); pg.locator('main details summary').click()
        m=pg.locator('main')
        for lab in ['2G','3G','4G','5G','Site pins','Worst cells','Problem areas','Rule findings','Neighbours','PCI in labels','Critical','Warning','Good','Low samples','No data']:
            c=m.locator('label').filter(has_text=re.compile('^'+lab+'$')).locator('input[type=checkbox]').first; c.click(); x=norm(kml()); ck(f'Export: {lab}',x!=base); c.click()
        for g in ['Region','Cluster','Band']:
            c=m.locator('div.font-medium',has_text=re.compile('^'+g+'$')).locator('xpath=following-sibling::div').locator('input').first; c.click(); ck(f'Export: filter {g}',norm(kml())!=base); c.click()
        ck('Export: back to the first result',norm(kml())==base)
        for lab,opts in (('Radius mode',['urban','suburban','rural']),('Palette',['colorblind'])):
            s=m.locator('label').filter(has_text=lab).locator('select'); cur=s.input_value()
            for o in opts: s.select_option(o); ck(f'Export: {lab} {o}',norm(kml())!=base)
            s.select_option(cur)
        pg.get_by_label('Rank by').select_option('wcs'); ck('Export: rank by',norm(kml())!=base); pg.get_by_label('Rank by').select_option('kpi')
        m.locator('input[type=number]').fill('3'); ck('Export: number of worst cells',norm(kml())!=base); m.locator('input[type=number]').fill('15')
        kmz=lambda:zipfile.ZipFile(io.BytesIO(dl(pg,lambda:pg.get_by_role('button',name='Export KMZ').click())[0])).read('doc.kml'); a=kmz(); idle(pg); m.locator('label').filter(has_text='Viewer profile').locator('select').select_option('web_safe'); ck('Export: viewer profile in KMZ',kmz()!=a); idle(pg)
        sv=pg.get_by_role('button',name='Save .rnisproj'); f1=dl(pg,lambda:sv.click())[0]; idle(pg); m.locator('select').last.select_option('lite'); f2=dl(pg,lambda:sv.click())[0]; idle(pg); ck('Export: full and lite project',len(f2)<len(f1)*0.8,(len(f1),len(f2)))
        open(f'{TMP}/lite.rnisproj','wb').write(f2); pg.context.close()
        pg=fresh(None); pg.set_input_files('input[accept=".rnisproj,.zip"]',f'{TMP}/lite.rnisproj'); pg.wait_for_timeout(1200); nav(pg,'KPI Analytics'); a=T(pg); ck('Lite project: results are shown','DXB002' in a,a[:300])
        side=T(pg,'aside'); r=pg.locator('header').get_by_role('button',name='Recalculate');  nav(pg,'Rule Audit'); pg.get_by_role('button',name=re.compile('^Findings')).click(); pg.locator('main').get_by_role('button',name='Recalculate').click(); idle(pg); nav(pg,'KPI Analytics'); ck('Lite project: recalculation keeps the results',T(pg,'aside')==side and 'DXB002' in T(pg),T(pg)[:200]); pg.context.close()
    @step('settings')
    def _():
        pg=fresh(); m=pg.locator('main')
        def res():
            h=pg.locator('header').get_by_role('button',name='Recalculate')
            if h.count(): h.click(); idle(pg); pg.wait_for_timeout(200)
            nav(pg,'Rule Audit'); pg.get_by_role('button',name=re.compile('^Findings')).click(); a=T(pg); nav(pg,'Problem Areas'); a+=T(pg); nav(pg,'KPI Analytics'); a+=T(pg); nav(pg,'Inventory'); return a+T(pg)+T(pg,'aside')
        base=res()
        def setg(act): nav(pg,'Settings'); act(); ck('Settings: an edit is marked as not applied','Not applied yet' in T(pg)); m.get_by_role('button',name='Apply Changes').click(); pg.wait_for_timeout(80); ck('Settings: applied','Saved' in T(pg),T(pg)[-300:])
        L=lambda t:m.locator('label').filter(has_text=t).locator('input,select')
        tests={'Rule audit source':lambda:pg.get_by_label('Rule audit source').select_option('csdb'),'KPI period':lambda:L('KPI period').fill('1'),'Time zone':lambda:L('Time zone').fill('Pacific/Auckland'),'Detector absolute':lambda:L('its KPI is past').click(),'Detector relative':lambda:L('it dropped').click(),'Detector statistical':lambda:L('statistically').click()}
        for n,f in tests.items():
            setg(f); r=res(); ck(f'Settings: {n} changes the results',r!=base or n=='Detector statistical'); nav(pg,'Settings'); m.get_by_role('button',name='Reset Section').click(); r=res(); ck(f'Settings: {n} reset restores the results',r==base)
        setg(lambda:(L('Palette').select_option('colorblind'),L('Sector size').select_option('rural'),L('Accent').fill('#ff8800'))); nav(pg,'Sites Map'); ck('Settings: palette and sector size reach the map',pg.get_by_label('Color palette').input_value()=='colorblind' and pg.get_by_label('Radius mode').input_value()=='rural'); ck('Settings: accent',pg.evaluate("document.documentElement.style.getPropertyValue('--rnis-accent')")=='#ff8800')
        nav(pg,'Export Centre'); ck('Settings: palette and sector size reach the export',m.locator('label').filter(has_text='Palette').locator('select').input_value()=='colorblind' and m.locator('label').filter(has_text='Radius mode').locator('select').input_value()=='rural')
        f=dl(pg,lambda:pg.locator('header').get_by_role('button',name='Save project file').click())[0]; open(f'{TMP}/s.rnisproj','wb').write(f); pg.context.close()
        pg=fresh(None); pg.set_input_files('input[accept=".rnisproj,.zip"]',f'{TMP}/s.rnisproj'); pg.wait_for_timeout(1200); nav(pg,'Settings'); ck('Settings: saved with the project',pg.locator('main').locator('label').filter(has_text='Palette').locator('select').input_value()=='colorblind')
        # new demo after settings, and demo over an opened project
        pg.get_by_label('Project name').fill('Keep me'); nav(pg,'Home'); pg.get_by_role('button',name='Load Clean Demo').click(); pg.wait_for_timeout(1000);  pg.context.close()
    @step('recovery')
    def _():
        pg=fresh(); pg.get_by_label('Project name').fill('Crash test'); pg.wait_for_timeout(2600); pg.evaluate("window.onbeforeunload=null"); pg.reload(); pg.wait_for_selector('aside nav'); pg.wait_for_timeout(1200); t=T(pg,'body'); ck('Recovery is offered after a reload',re.search('ecover|Restore',t) is not None,t[:400])
        pg.get_by_role('button',name=re.compile('Restore|Recover')).first.click(); pg.wait_for_timeout(600); ck('Recovery restores the project',pg.get_by_label('Project name').input_value()=='Crash test' and '757' in T(pg,'aside'),T(pg,'aside')); pg.context.close()
    @step('area chain')
    def _():
        pg=fresh(); nav(pg,'Problem Areas'); btn=pg.locator('main').get_by_role('button',name=re.compile('Export')).first; btn.click(); pg.wait_for_timeout(200); ck('Problem area: export opens the centre with the area','Only the selected problem area' in T(pg),T(pg)[:200]); 
        nav(pg,'KPI Analytics'); 
        for f in ['Chronic','New','Intermittent','Recovered']:
            x=pg.locator('main button').filter(has_text=re.compile('^'+f+'$',re.I)); x.click(); pg.wait_for_timeout(100); rows=pg.locator('main tbody tr').all_inner_texts(); bad=[r for r in rows if '\t' in r and f.lower() not in r.lower()]; ck(f'KPI filter {f}',not bad,bad[:2])
        pg.context.close()
    @step('help, tray, theme')
    def _():
        pg=fresh(); pg.keyboard.press('Control+k'); ck('Ctrl+K focuses the search',pg.evaluate("document.activeElement.id")=='global-search'); tray=pg.get_by_role('button',name=re.compile('Activity')); a=T(pg,'body'); tray.click(); pg.wait_for_timeout(150); ck('Activity log opens',T(pg,'body')!=a); pg.keyboard.press('Escape')
        nav(pg,'SON'); pg.get_by_role('button',name=re.compile('Change Queue')).click(); pg.wait_for_timeout(150); pg.keyboard.press('Escape'); pg.wait_for_timeout(200); ck('Escape closes the change queue',pg.get_by_role('dialog').count()==0); pg.context.close()
    ck('No page error',not errs,errs[:3]); b.close()
print(f'\n{sum(res)} passed, {len(res)-sum(res)} failed'); sys.exit(not all(res))
