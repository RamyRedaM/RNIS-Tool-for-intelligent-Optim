"""Loads a very large synthetic dump in the built file. All names and values are generated here.
Usage: python3 tests/browser/large_dump.py [file.html] [cells] [parameters per cell]"""
import os, re, sys, tempfile, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HTML = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else f'{ROOT}/releases/RNIS-offline.html'
CELLS = int(sys.argv[2]) if len(sys.argv) > 2 else 50000
PARAMS = int(sys.argv[3]) if len(sys.argv) > 3 else 700
failed = []
def check(name, ok, note=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' ({note})' if note else ''), flush=True)
    if not ok: failed.append(name)

with tempfile.TemporaryDirectory() as tmp:
    path = f'{tmp}/synthetic.xml'
    filler = ''.join(f'<p name="syntheticParameter{i}">{i * 7 % 100}</p>\n' for i in range(PARAMS - 6))
    with open(path, 'w') as f:
        f.write('<?xml version="1.0"?>\n<raml version="2.0"><cmData type="actual"><header><log dateTime="2020-01-01T00:00:00"/></header>\n')
        for n in range(CELLS):
            node, cell = 1 + n // 6, 1 + n % 6
            f.write(f'<managedObject class="LNCEL" version="TEST1" distName="PLMN-PLMN/MRBTS-{node}/LNBTS-{node}/LNCEL-{cell}"><p name="cellName">SYN{node}_{cell}</p><p name="lcrId">{cell}</p><p name="phyCellId">{n % 504}</p><p name="tac">1</p><p name="administrativeState">1</p><p name="operationalState">1</p>\n{filler}</managedObject>\n')
        f.write('</cmData></raml>')
    print(f'{CELLS:,} cells with {PARAMS} parameters, {os.path.getsize(path) / 1e6:,.0f} MB')
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(accept_downloads=True); errs = []
        pg.add_init_script('delete window.showSaveFilePicker')
        pg.on('crash', lambda *_: errs.append('the tab crashed')); pg.on('pageerror', lambda e: errs.append(str(e)))
        def idle(): pg.wait_for_timeout(700); pg.wait_for_selector('[data-testid=busy]', state='detached', timeout=400000); pg.wait_for_timeout(500)
        cells = lambda: f'{CELLS:,}' in pg.locator('aside').first.inner_text()
        try:
            pg.goto('file://' + HTML); pg.locator('aside nav button').filter(has_text='Import Wizard').first.click(); pg.locator('main button').filter(has_text='Nokia RAML Dump').click()
            t = time.time(); pg.set_input_files('[data-testid=file-input]', path); idle()
            pg.get_by_role('button', name=re.compile(r'^Load \d+ Class')).click(); idle()
            check('Large dump loads and every cell is listed', cells(), f'{time.time() - t:.0f} s')
            with pg.expect_download(timeout=300000) as d: pg.get_by_label('Save project file').click()
            d.value.save_as(f'{tmp}/large.rnisproj'); idle()
            check('Large project is saved', os.path.getsize(f'{tmp}/large.rnisproj') > 1000, f'{os.path.getsize(f"{tmp}/large.rnisproj") / 1e6:.0f} MB')
            pg.reload(); pg.set_input_files('input[type=file][accept*=rnisproj]', f'{tmp}/large.rnisproj')
            for _ in range(60):
                if cells(): break
                pg.wait_for_timeout(1000)
            check('Large project opens again', cells())
        except Exception as e: check('Run to the end', False, str(e).split('\n')[0])
        check('No page error', not errs, '; '.join(errs)); b.close()
print(f'{len(failed)} failed'); sys.exit(bool(failed))
