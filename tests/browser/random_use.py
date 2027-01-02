"""Uses random controls for a while and watches for errors, broken text and requests.
Usage: python3 tests/browser/random_use.py [seed] [seconds] [file.html]"""
import os,re,sys,random,time
from playwright.sync_api import sync_playwright
seed=int(sys.argv[1]) if len(sys.argv)>1 else 1; secs=int(sys.argv[2]) if len(sys.argv)>2 else 150; HTML=os.path.abspath(sys.argv[3] if len(sys.argv)>3 else 'dist/RNIS.html'); rnd=random.Random(seed); n=0; errs=[]; bad=[]; log=[]
with sync_playwright() as p:
    b=p.chromium.launch(); c=b.new_context(accept_downloads=True,viewport=rnd.choice([{'width':1500,'height':950},{'width':1100,'height':700},{'width':1920,'height':1080}])); pg=c.new_page(); pg.set_default_timeout(1500)
    pg.on('pageerror',lambda e:errs.append((str(e)[:300],list(log[-6:])))); pg.on('console',lambda m:errs.append((m.text[:300],list(log[-6:]))) if m.type=='error' else None); pg.on('dialog',lambda d:d.accept()); pg.on('download',lambda d:None); pg.on('request',lambda r:bad.append(r.url) if not r.url.startswith(('file:','blob:','data:')) else None)
    pg.goto('file://'+HTML); pg.wait_for_selector('aside nav'); pg.evaluate('delete window.showSaveFilePicker'); pg.get_by_role('button',name='Load Faulty Demo').click(timeout=30000); pg.wait_for_timeout(2500)
    Q='button:visible:enabled, select:visible, input:visible:enabled:not([type=file]), tr.cursor-pointer:visible, summary:visible'; t=time.time()
    while time.time()-t<secs:
        try:
            if pg.locator('[data-testid=busy]').count(): pg.wait_for_selector('[data-testid=busy]',state='detached',timeout=60000)
            if rnd.random()<.12: e=pg.locator('aside nav button').nth(rnd.randrange(14))
            else: L=pg.locator(Q); e=L.nth(rnd.randrange(max(1,L.count())))
            tag,typ,lab=e.evaluate("x=>[x.tagName,x.type||'',(x.getAttribute('aria-label')||x.innerText||x.placeholder||'').slice(0,40)]")
            log.append((tag,lab)); n+=1
            if tag=='SELECT': o=e.evaluate('x=>[...x.options].map(o=>o.value)'); e.select_option(rnd.choice(o))
            elif tag=='INPUT' and typ not in('checkbox','radio'): e.fill({'number':rnd.choice(['0','5','-3','99999','']),'date':'2027-09-01','color':'#11aa33'}.get(typ,rnd.choice(['','DXB0','<b>x','3','abc','12.5','%','Asia/Dubai'])))
            else: e.click(timeout=1200)
            if n%15==0:
                m=re.search(r'.{0,50}(\bNaN\b|\bundefined\b|\[object|Infinity).{0,30}',pg.inner_text('body')); 
                if m: bad.append((m[0],list(log[-3:])))
            if not pg.locator('aside nav').count(): bad.append(('BLANK SCREEN',list(log[-6:]))); break
        except Exception as x:
            if 'Timeout' not in str(x) and 'not attached' not in str(x) and 'not visible' not in str(x): log.append(('EXC',str(x)[:60]))
    print('seed',seed,'actions',n,'errors',errs[:4],'bad',bad[:4]); b.close()
sys.exit(bool(errs or bad))
