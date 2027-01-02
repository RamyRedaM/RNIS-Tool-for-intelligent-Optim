"""Browser audit of the built offline file, opened from file://. Usage: python tests/browser/audit.py [file.html]"""
import json, os, re, sys, time, zipfile, io, tempfile
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HTML = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else f'{ROOT}/dist/RNIS.html'
FIX = f'{ROOT}/tests/fixtures/'
SHOTS = os.environ.get('SHOTS')
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), str(detail)[:300])); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(detail)[:500]}'), flush=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    errors, requests = [], []
    def fresh(w=1500, h=950, **kw):
        ctx = b.new_context(accept_downloads=True, viewport={'width': w, 'height': h}, **kw)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.on('request', lambda r: requests.append(r.url) if not r.url.startswith(('file:', 'blob:', 'data:')) else None)
        pg.on('dialog', lambda d: d.accept())
        pg.goto('file://' + HTML); pg.wait_for_selector('aside nav'); return pg
    nav = lambda pg, t: (pg.locator('aside nav button').filter(has_text=t).first.click(), pg.wait_for_timeout(120))
    text = lambda pg: re.sub(r'\s+', ' ', pg.inner_text('main'))
    side = lambda pg: re.sub(r'\s+', ' ', pg.inner_text('aside'))
    def idle(pg): pg.wait_for_timeout(120); pg.wait_for_selector('[data-testid=busy]', state='detached', timeout=120000); pg.wait_for_timeout(80)
    def shot(pg, n):
        if SHOTS: pg.screenshot(path=f'{SHOTS}/{n}.png')
    def load(pg, mode, files, button):
        nav(pg, 'Import Wizard'); pg.locator('main button').filter(has_text={'CSDB': 'CSDB (Excel/CSV)', 'Nokia RAML': 'Nokia RAML Dump', 'OSS KPIs': 'OSS KPIs'}[mode]).first.click()
        pg.set_input_files('[data-testid=file-input]', [FIX + f if not os.path.isabs(f) else f for f in files]); idle(pg)
        if button: pg.get_by_role('button', name=re.compile(button)).click(); idle(pg); pg.wait_for_timeout(200); idle(pg)
        return text(pg)
    def download(pg, act):
        with pg.expect_download(timeout=60000) as d: act()
        path = os.path.join(tempfile.mkdtemp(), d.value.suggested_filename); d.value.save_as(path); return path
    count = lambda pg, label: int((re.search(label + r' (\d+)', side(pg)) or [0, 0])[1])

    # ---- Real data path
    pg = fresh()
    t = load(pg, 'CSDB', ['csdb_4g.xlsx', 'csdb_5g.csv'], '^Import 2 Files')
    check('Two site files, one of them from openpyxl, imported together', count(pg, 'Inventory') == 72, t[:300])
    t = load(pg, 'Nokia RAML', ['dumps_all.zip'], '^Load \\d+ Classes')
    check('Zip with two dumps: matched, dump-only and different cells', '72 cells matched, 1 with differences, 1 only in the dump' in t, t[-500:])
    nav(pg, 'Correlation'); pg.get_by_role('button', name=re.compile('Matched with discrepancies')).click()
    check('Correlation shows the PCI difference', 'CSDB=6 vs Dump=400' in text(pg), text(pg)[:400]); shot(pg, 'correlation')
    pg.get_by_role('button', name='Keep CSDB').click(); pg.wait_for_timeout(100)
    check('Decision is shown and results are marked for recalculation', 'CSDB value kept' in text(pg) and pg.get_by_role('button', name='Recalculate').count() >= 1)
    pg.locator('header').get_by_role('button', name='Recalculate').click(); idle(pg)
    check('Decision survives recalculation', 'CSDB value kept' in text(pg) and pg.locator('header').get_by_role('button', name='Recalculate').count() == 0)
    t = load(pg, 'OSS KPIs', ['kpi_counters.csv'], '^Import KPIs')
    check('Counter file imported with one unused row', '2,268 KPI values' in t and '1 rows not used' in t, t[-400:])
    nav(pg, 'KPI Analytics'); t = text(pg)
    check('KPI screen is filled right after the import', 'AUH003_L18_2' in t and '2026-12-24 to' in t, t[:300]); shot(pg, 'kpi')
    nav(pg, 'Problem Areas'); t = text(pg)
    check('Area with four sites and the real onset', 'Area' in t and '4/' in t and '2026-12-28 05:00 UTC' in t, t[:500]); shot(pg, 'areas')
    nav(pg, 'KPI Analytics'); before = text(pg); pg.get_by_label('KPI period').select_option('1'); idle(pg)
    check('KPI period changes the results', text(pg) != before); pg.get_by_label('KPI period').select_option('0'); idle(pg)
    nav(pg, 'Rule Audit'); pg.get_by_role('button', name=re.compile('Rule Coverage')).click(); t = text(pg)
    over = [m for m in re.findall(r'([\d,]+) / ([\d,]+)', t) if int(m[0].replace(',', '')) > int(m[1].replace(',', ''))]
    check('Rule coverage never exceeds 100%', not over and '74' in t, over); shot(pg, 'coverage')
    # save, reload, compare
    ref = side(pg)
    pg.evaluate('delete window.showSaveFilePicker')
    f = download(pg, lambda: pg.locator('header').get_by_role('button', name='Save project file').click())
    pg2 = fresh(); pg2.set_input_files('input[accept=".rnisproj,.zip"]', f); pg2.wait_for_timeout(700)
    check('Saved project opens with the same contents', side(pg2) == ref, (side(pg2), ref))
    pg2.context.close(); pg.context.close()

    # ---- Wizard variants
    pg = fresh()
    load(pg, 'CSDB', ['csdb_wide.csv'], '^Import File'); check('One row per site: 36 cells', count(pg, 'Inventory') == 36, side(pg))
    x = fresh(); t = load(x, 'CSDB', ['csdb_no_header.csv'], None); check('File without column names: recognised as 4G by its contents', 'Recognised as a 4G database' in t and 'no header row' in t, t[:500])
    x.get_by_role('button', name='Import File').click(); idle(x); check('File without column names: 36 cells', count(x, 'Inventory') == 36, side(x)); x.context.close()
    # Data check: an untidy copy of the same database gives the same network
    x = fresh(); t = load(x, 'CSDB', ['csdb_4g.csv'], None); check('Data check: a tidy file passes', bool(re.search(r'Data check: all \d+ checkpoints are clean', t)), t[:700])
    x.get_by_role('button', name='Show all checkpoints').click(); check('Data check: all checkpoints can be listed', x.locator('[data-check]').count() >= 20, x.locator('[data-check]').count()); x.context.close()
    x = fresh(); t = load(x, 'CSDB', ['csdb_untidy.csv'], None); summary = lambda: x.inner_text('[data-testid=data-check-summary]')
    check('Data check: corrections are counted', '2 row(s) left out' in summary() and '1 suggestion' in summary(), summary()); n0 = summary()
    check('Data check: a suggestion is not applied', not x.get_by_label('Apply: Azimuth with an extra zero').is_checked())
    x.get_by_label('Apply: Azimuth with an extra zero').check(); x.wait_for_timeout(150); check('Data check: a suggestion can be applied', '0 suggestion' in summary(), summary())
    x.get_by_label('Apply: Latitude and longitude exchanged').uncheck(); x.wait_for_timeout(150); off = x.inner_text('[data-check=swapped]'); x.get_by_label('Apply: Latitude and longitude exchanged').check(); x.wait_for_timeout(150)
    check('Data check: a correction can be switched off', 'not applied' in off and summary() != n0, off)
    rep = open(download(x, lambda: x.get_by_role('button', name='Correction list (CSV)').click()), encoding='utf-8-sig').read(); check('Data check: correction list names row, column and both values', re.search(r'Azimuth,1200,120,', rep) and 'Row left out' in rep, rep[:400])
    shot(x, 'data_check'); x.get_by_role('button', name='Import File').click(); idle(x); x.get_by_text('notes and row warnings').click(); t = text(x); check('Data check: 36 cells, corrections in the import notes', count(x, 'Inventory') == 36 and '2 rows left out' in t and '1 row(s) left out' in t, t[:900])
    t = load(x, 'Nokia RAML', ['dumps_all.zip'], '^Load \\d+ Classes'); check('Data check: the untidy file matches the dump like the tidy one', '36 cells matched, 1 with differences' in t, t[-500:]); x.context.close()
    x = fresh(); load(x, 'CSDB', ['csdb_other_names.csv'], '^Import File'); t = load(x, 'Nokia RAML', ['dumps_all.zip'], '^Load \\d+ Classes')
    check('Other column names in another order: the same match with the dump', '36 cells matched, 1 with differences' in t, t[-500:]); x.context.close()
    for st, n in dict(clean=3, abbreviated=2, multirow=2, wide=3, dms=1).items():
        x = fresh(); nav(x, 'Import Wizard'); x.get_by_role('button', name=st, exact=True).click(); x.get_by_role('button', name='Import File').click(); idle(x)
        check(f'Sample layout {st}: {n} cells', count(x, 'Inventory') == n, text(x)[:400]); x.context.close()
    bad = tempfile.mkdtemp(); open(f'{bad}/broken.xlsx', 'wb').write(b'PK\x03\x04junk'); open(f'{bad}/e.csv', 'w').close(); open(f'{bad}/x.xml', 'w').write('<raml><a>'); open(f'{bad}/g.geojson', 'w').write('nope')
    t = load(pg, 'CSDB', [f'{bad}/broken.xlsx', f'{bad}/e.csv'], None); check('Broken files show a message each', pg.locator('[role=alert]').count() == 2, t[:400])
    load(pg, 'CSDB', ['csdb_4g.csv'], None)
    pg.get_by_label('Map column PCI').select_option('tac'); check('Two columns on one field are blocked', pg.get_by_role('button', name='Import File').is_disabled() and 'both mapped to tac' in text(pg))
    pg.get_by_label('Map column PCI').select_option('pci'); pg.get_by_label('Template name').fill('T1'); pg.get_by_role('button', name='Save Template').click()
    load(pg, 'CSDB', ['csdb_4g.csv'], None); check('Template is applied to the next file', 'Template "T1" applied (exact)' in text(pg), text(pg)[:500])
    pg.context.close()

    # ---- Demo, all screens, both themes
    pg = fresh(); pg.get_by_role('button', name='Load Faulty Demo').click(); pg.wait_for_timeout(1500)
    home = text(pg); check('Demo loaded', '48 / 757' in home, home[:400]); shot(pg, 'home')
    for s in ['Home', 'Import Wizard', 'Inventory', 'Dump Explorer', 'Correlation', 'KPI Analytics', 'Problem Areas', 'Rule Audit', 'SON', 'Sites Map', 'Site 360', 'Export Centre', 'Settings', 'Help & Self-Test']:
        nav(pg, s); check(f'Screen opens: {s}', len(text(pg)) > 60)
    pg.get_by_role('button', name=re.compile('Self-Test \\(')).click(); pg.wait_for_timeout(300); check('Built-in self-test passes', '26 / 26 passed' in text(pg))
    # search and inventory
    pg.fill('#global-search', 'DXB007_L18_S1'); pg.press('#global-search', 'Enter'); pg.wait_for_timeout(200); check('Search by exact name opens the site', 'Site 360: DXB007' in text(pg), text(pg)[:200]); shot(pg, 'site360')
    pg.fill('#global-search', ''); nav(pg, 'Inventory'); pg.get_by_role('button', name='Next').click(); pg.fill('#global-search', 'DXB01'); pg.wait_for_timeout(200)
    check('Filtering from page 2 goes back to page 1', 'Page 1 of' in text(pg) and pg.locator('tbody tr').count() > 0)
    pg.fill('#global-search', ''); pg.get_by_label('Technology filter').select_option('5G'); check('Technology filter', '144 matching cells' in text(pg), text(pg)[:200])
    pg.get_by_label('Technology filter').select_option('2G'); check('Inventory shows BSIC, BCCH and LAC of 2G cells', re.search(r'DXB001_G09_S2 2G GSM900 120° \d\d \S* ?\d+ 2001', text(pg)), text(pg)[:500]); pg.get_by_label('Technology filter').select_option('5G')
    for h in ['Site', 'Cell Name', 'Tech', 'Band', 'Azimuth', 'PCI / PSC']:
        btn = pg.locator('thead button').filter(has_text=h).first; a = pg.inner_text('tbody'); btn.click(); c = pg.inner_text('tbody'); btn.click(); d = pg.inner_text('tbody')
        check(f'Sort by {h}', h in ('Tech', 'Band') or len({a, c, d}) > 1)
    f = download(pg, lambda: pg.get_by_role('button', name='CSV').click()); check('Inventory CSV follows the filter', len(open(f, encoding='utf-8').read().strip().split('\n')) == 145)
    f = download(pg, lambda: pg.get_by_role('button', name=re.compile('Excel')).click()); import openpyxl; check('Inventory Excel opens in another program', openpyxl.load_workbook(f).active.max_row == 145)
    pg.get_by_label('Technology filter').select_option('ALL')
    # rules
    nav(pg, 'Rule Audit'); body = text(pg); check('Optimization framework is the first tab', all(x in body for x in ['2G GSM/EDGE', '3G UMTS/HSPA', '4G LTE/LTE-A', '5G NR NSA and SA', 'Primary bottlenecks', 'Core KPIs', 'High-leverage levers']) and pg.locator('[data-testid^=cp-]').count() == 64, body[:400]); shot(pg, 'checkpoints')
    row = lambda i: pg.get_by_test_id(f'cp-{i}').inner_text()
    check('Injected 2G congestion is flagged', 'Act' in row('2G-K2') and 'Use now' in row('2G-L3'), row('2G-K2')); check('Missing data is not shown as good', 'No data' in row('5G-B4')); check('No broken text', not re.search(r'undefined|NaN|Infinity|null', body))
    pg.get_by_role('button', name='SDCCH congestion', exact=True).click(); pg.get_by_role('button', name='DXB003_G09_S1').first.click(); shot(pg, 'checkpoint_open')
    pg.get_by_role('button', name='Edit thresholds').click(); shot(pg, 'checkpoint_edit')
    f = pg.get_by_label('GSM SDCCH Congestion bad').first; f.fill('0.1'); pg.get_by_role('button', name='Save thresholds').click(); check('Wrong limit order is refused', 'GSM SDCCH Congestion' in pg.locator('main [role=alert]').inner_text())
    f.fill('2.95'); pg.get_by_label('SDCCH congestion Act share').fill('50'); pg.get_by_label('SDCCH congestion Watch share').fill('50'); pg.get_by_role('button', name='Save thresholds').click(); pg.wait_for_timeout(200)
    check('Edited threshold counts at once', 'Act' not in row('2G-K2').split('\n')[0] and '2.95%' in row('2G-K2'), row('2G-K2'))
    pg.get_by_role('button', name='Edit thresholds').click(); pg.get_by_role('button', name='Add checkpoint').click(); pg.get_by_label('New checkpoint name').fill('My availability check'); pg.get_by_label('New checkpoint data').select_option('kpi:LTE_AVAIL'); pg.get_by_role('button', name='Add', exact=True).click(); pg.get_by_role('button', name='Save thresholds').click(); pg.wait_for_timeout(200)
    check('Own checkpoint is added', 'My availability check' in row('4G-U1') and 'No data' in row('4G-U1'))
    pg.get_by_role('button', name='Edit thresholds').click(); pg.get_by_role('button', name='Restore defaults').click(); pg.get_by_label('Delete My availability check').click(); pg.get_by_role('button', name='Save thresholds').click(); pg.wait_for_timeout(200)
    check('Defaults can be restored', 'Act' in row('2G-K2').split('\n')[0] and pg.locator('[data-testid^=cp-]').count() == 64, row('2G-K2'))
    pg.get_by_role('button', name='Legacy footprint cost').click(); pg.get_by_label('Review of Legacy footprint cost').select_option('done'); pg.wait_for_timeout(100); check('Manual checkpoint can be closed', 'Done' in row('2G-B3'), row('2G-B3'))
    pg.get_by_role('button', name=re.compile('^3G UMTS')).click(); check('Technology tile filters the list', pg.locator('[data-testid^=cp-]').count() == 14); pg.get_by_role('button', name=re.compile('^3G UMTS')).click()
    f = download(pg, lambda: pg.get_by_role('button', name='Export CSV').click()); check('Checkpoint CSV', len(open(f, encoding='utf-8-sig').read().strip().split('\n')) == 65)
    pg.locator('header').get_by_role('button', name='Recalculate').click(); idle(pg)
    pg.get_by_role('button', name=re.compile(r'^Findings')).click(); n0 = count(pg, 'Rule Audit')
    for lab, val in [('Severity', 'critical'), ('Technology pack', '5G'), ('Rule', 'LTE-TAC-001')]:
        a = text(pg); pg.get_by_label(lab, exact=True).select_option(val); check(f'Rule filter: {lab}', text(pg) != a); pg.get_by_label(lab, exact=True).select_option('ALL')
    pg.get_by_role('button', name='Accept').first.click(); pg.get_by_label('Reason').fill('Test reason'); pg.get_by_role('button', name='Save', exact=True).last.click(); pg.wait_for_timeout(150)
    check('Accepting a finding lowers the count', count(pg, 'Rule Audit') == n0 - 1, side(pg))
    pg.locator('main').get_by_role('button', name='Recalculate').click(); idle(pg); check('Accepted finding stays accepted', count(pg, 'Rule Audit') == n0 - 1)
    pg.get_by_role('button', name='Remove').first.click(); pg.wait_for_timeout(100); check('Exception can be removed', count(pg, 'Rule Audit') == n0); shot(pg, 'rules')
    pg.get_by_role('button', name=re.compile('Rule Coverage')).click(); pg.get_by_label('Use rule LTE-PCI-002').uncheck(); pg.locator('main').get_by_role('button', name='Recalculate').click(); idle(pg)
    check('A rule can be switched off', count(pg, 'Rule Audit') == n0 - 1, side(pg)); pg.get_by_label('Use rule LTE-PCI-002').check(); pg.locator('main').get_by_role('button', name='Recalculate').click(); idle(pg)
    pg.get_by_role('button', name=re.compile('KPI Link')).click(); check('Rule and KPI links', 'LTE-' in text(pg) or 'Insufficient' in text(pg)); shot(pg, 'links')
    # dump explorer
    nav(pg, 'Dump Explorer'); pg.get_by_role('button', name='Mark verified').first.click(); check('Parameter can be verified', 'Verified' in text(pg))
    pg.get_by_role('button', name=re.compile('Object Classes')).click(); pg.get_by_label('Filter objects').fill('phyCellId=480'); pg.wait_for_timeout(150); check('Object filter', pg.locator('tbody tr').count() >= 3 or 'phyCellId=480' in text(pg), text(pg)[:300])
    # map
    nav(pg, 'Sites Map'); cv = pg.locator('[data-testid=rnis-map-canvas]'); pg.wait_for_timeout(300)
    pix = lambda: cv.evaluate("c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=0;for(let i=0;i<d.length;i+=37)h=(h*31+d[i])|0;return h}")
    pg.get_by_label('Reset view').click(); pg.wait_for_timeout(200); shot(pg, 'map'); base = pix()
    def changes(name, act, undo=None):
        a = pix(); act(); pg.wait_for_timeout(200); check(f'Map: {name}', pix() != a); undo and (undo(), pg.wait_for_timeout(150))
    changes('radius', lambda: pg.get_by_label('Radius mode').select_option('rural'), lambda: pg.get_by_label('Radius mode').select_option('adaptive'))
    changes('palette', lambda: pg.get_by_label('Color palette').select_option('colorblind'), lambda: pg.get_by_label('Color palette').select_option('traffic'))
    changes('areas', lambda: pg.get_by_label('Areas').uncheck(), lambda: pg.get_by_label('Areas').check())
    changes('violations', lambda: pg.get_by_label('Violations').check(), lambda: pg.get_by_label('Violations').uncheck())
    changes('technology filter', lambda: pg.get_by_label('Technology filter').select_option('5G'), lambda: pg.get_by_label('Technology filter').select_option('ALL'))
    changes('zoom button', lambda: pg.get_by_label('Zoom in').click()); pg.get_by_label('Reset view').click(); pg.wait_for_timeout(150); check('Map: reset returns to the first view', pix() == base)
    bb = cv.bounding_box(); cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    def drag(): pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + 120, cy + 60, steps=4); pg.mouse.up()
    changes('drag', drag, lambda: pg.get_by_label('Reset view').click())
    def wheel(): pg.mouse.move(cx, cy); pg.mouse.wheel(0, -300)
    changes('mouse wheel', wheel, lambda: pg.get_by_label('Reset view').click())
    pg.get_by_role('button', name='Ruler').click(); pg.mouse.click(cx - 100, cy); pg.wait_for_timeout(80); changes('ruler', lambda: pg.mouse.click(cx + 100, cy)); pg.get_by_role('button', name='Ruler ON').click()
    json.dump({'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'properties': {}, 'geometry': {'type': 'MultiPolygon', 'coordinates': [[[[55.25, 25.19], [55.29, 25.19], [55.29, 25.22], [55.25, 25.19]]]]}}]}, open(f'{bad}/ok.geojson', 'w'))
    changes('GeoJSON MultiPolygon', lambda: (pg.set_input_files('input[accept=".geojson,.json"]', f'{bad}/ok.geojson'), pg.wait_for_timeout(300)))
    pg.set_input_files('input[accept=".geojson,.json"]', f'{bad}/g.geojson'); pg.wait_for_timeout(200); check('Invalid GeoJSON shows a message', 'not a valid GeoJSON' in pg.inner_text('body'))
    hit = 0
    for dx in range(-200, 201, 25):
        pg.mouse.click(cx + dx, cy + 20); pg.wait_for_timeout(30); hit += pg.get_by_role('button', name='Open Site 360').count()
    check('Map: a click selects a cell', hit > 0)
    # swap correction
    nav(pg, 'Site 360'); pg.get_by_label('Select site').select_option('SITE:DXB048'); pg.get_by_role('button', name='Swap latitude and longitude').click(); pg.wait_for_timeout(100); check('Swapped coordinates can be corrected', 'Swap latitude' not in text(pg))
    pg.locator('header').get_by_role('button', name='Recalculate').click(); idle(pg)
    nav(pg, 'Problem Areas'); pg.get_by_role('button', name='Inspect on Map').first.click(); pg.wait_for_timeout(300); check('Inspect on Map centres on the area', pix() != base); shot(pg, 'map_area')
    # export
    nav(pg, 'Export Centre'); check('Selected area can be exported alone', 'Only the selected problem area' in text(pg)); shot(pg, 'export')
    f = download(pg, lambda: pg.get_by_role('button', name='Export KMZ').click()); z = zipfile.ZipFile(f); names = z.namelist(); kml = z.read('doc.kml').decode()
    check('KMZ from the worker has a legend image', {'doc.kml', 'files/legend.png', 'files/title.png'} <= set(names) and z.read('files/legend.png')[:4] == b'\x89PNG', names)
    check('KMZ holds only the selected area', len(set(re.findall(r'name="siteCode"><value>([^<]+)', kml))) == 6)
    if SHOTS: open(f'{SHOTS}/legend.png', 'wb').write(z.read('files/legend.png'))
    import xml.dom.minidom; xml.dom.minidom.parseString(kml); check('KML is well-formed', True)
    pg.get_by_label(re.compile('Only the selected problem area')).uncheck(); a = pg.get_by_label('KPI', exact=True); a.select_option('LTE_RRC_SR')
    f = download(pg, lambda: pg.get_by_role('button', name='Export KML').click()); check('KML follows the chosen KPI', 'worst cells (LTE RRC' in open(f, encoding='utf-8').read(), f)
    f = download(pg, lambda: pg.get_by_role('button', name=re.compile('Excel Audit')).click()); wb = openpyxl.load_workbook(f); check('Excel report opens with 10 sheets', len(wb.sheetnames) == 10 and wb['Optimization Checkpoints'].max_row == 65 and wb['Rule Violations'].max_row > 20, wb.sheetnames)
    f = download(pg, lambda: pg.get_by_role('button', name='Worst Cells CSV').click()); check('Worst cells CSV', 'DXB' in open(f).read())
    f = download(pg, lambda: pg.get_by_role('button', name='Anonymised CSDB CSV').click()); check('Anonymised file has no site code', 'DXB' not in open(f).read())
    pg.get_by_placeholder('Optional password').fill('secret'); f = download(pg, lambda: pg.get_by_role('button', name='Save .rnisproj').click()); idle(pg); check('Encrypted project', open(f, 'rb').read(8) == b'RNISENC1')
    pg.evaluate('delete window.showSaveFilePicker'); f = download(pg, lambda: pg.locator('header').get_by_role('button', name='Save project file').click()); check('Top bar Save keeps the encryption', open(f, 'rb').read(8) == b'RNISENC1')
    x = fresh(); x.set_input_files('input[accept=".rnisproj,.zip"]', f); x.wait_for_timeout(300); x.get_by_placeholder('Project password').fill('bad'); x.get_by_role('button', name='Unlock').click(); x.wait_for_timeout(1500); check('Wrong password is refused', 'Invalid password' in x.inner_text('body'))
    x.get_by_placeholder('Project password').fill('secret'); x.get_by_role('button', name='Unlock').click(); x.wait_for_timeout(2000); check('Right password opens the project', count(x, 'Inventory') == 757, side(x)); x.context.close()
    # ---- SON: every function, queue, plan file, feeds
    s = fresh(); s.get_by_role('button', name='Load Faulty Demo').click(); s.wait_for_timeout(1500); nav(s, 'SON'); s.evaluate('delete window.showSaveFilePicker'); shot(s, 'son_hub')
    cards = s.locator('[data-testid=son-function-grid] button'); names = [cards.nth(i).locator('h2').inner_text() for i in range(cards.count())]; check('SON hub shows 20 functions, all ready', len(names) == 20 and '20 / 20' in text(s), text(s)[:300])
    for n in names:
        s.locator('[data-testid=son-function-grid] button').filter(has=s.get_by_role('heading', name=n, exact=True)).click()
        s.get_by_role('button', name=re.compile('^Run ')).click(); idle(s); s.wait_for_timeout(120); body = text(s)
        check(f'SON runs: {n}', 'Proposed Changes' in body and 'Not Evaluated' not in body and not re.search(r'undefined|NaN|Infinity', body), body[-600:])
        s.get_by_role('button', name='Back to SON Hub').click()
    def son(name): s.locator('[data-testid=son-function-grid] button').filter(has=s.get_by_role('heading', name=name, exact=True)).click()
    son('PCI_Reuse LTE'); shot(s, 'son_pci'); s.get_by_role('button', name='Approve All').click(); s.get_by_role('button', name=re.compile('Queue Approved')).click(); s.wait_for_timeout(200)
    s.get_by_role('button', name=re.compile('Queue Approved')).click(); s.wait_for_timeout(200); check('Queueing twice adds nothing', 'already there' in s.inner_text('body'))
    s.get_by_label(re.compile('Target Reuse Distance')).fill('2'); check('Changed setting marks the result as old', 'settings changed after this run' in text(s)); s.get_by_label(re.compile('Target Reuse Distance')).fill('4'); check('Restored setting clears the mark', 'settings changed' not in text(s))
    s.get_by_role('button', name='Back to SON Hub').click(); son('ANR (Automatic Neighbor Relation)'); s.get_by_role('button', name='Approve All').click(); s.get_by_role('button', name=re.compile('Queue Approved')).click(); s.wait_for_timeout(200)
    s.get_by_role('button', name=re.compile('Change Queue')).click(); d = s.get_by_role('dialog'); check('Queue explains what is not in the XML', 'needs an ID from the operator' in d.inner_text(), d.inner_text()[:500]); shot(s, 'son_queue')
    f = download(s, lambda: d.get_by_role('button', name='Plan XML').click()); doc = xml.dom.minidom.parse(f); objs = doc.getElementsByTagName('managedObject')
    check('Plan XML is well-formed with real addresses', len(objs) > 0 and all(re.match(r'PLMN-PLMN/MRBTS-\d+/LNBTS-\d+/LNCEL-', o.getAttribute('distName')) for o in objs), [o.getAttribute('distName') for o in objs])
    check('Plan XML holds plain raw values', all(re.fullmatch(r'\d+', q.firstChild.data) for q in doc.getElementsByTagName('p')))
    f = download(s, lambda: d.get_by_role('button', name='Rollback').click()); check('Rollback XML', len(xml.dom.minidom.parse(f).getElementsByTagName('managedObject')) == len(objs))
    f = download(s, lambda: d.get_by_role('button', name='Excel').click()); check('SON Excel opens in another program', openpyxl.load_workbook(f).sheetnames == ['SON Summary', 'Change Plan', 'Rollback Plan'])
    f = download(s, lambda: d.get_by_role('button', name='CSV').click()); check('SON CSV', 'WhyNotInPlanXml' in open(f, encoding='utf-8').readline()); d.get_by_label('Close Change Queue').click()
    open(f'{bad}/ho.csv', 'w').write('Source Cell,Target Cell,HO Attempts\nnobody,noone,5\n'); s.locator('input[accept=".csv,.xlsx,.xlsm"]').first.set_input_files(f'{bad}/ho.csv'); s.wait_for_timeout(300); check('Feed without matching cells is refused', 'None of the 1 rows' in s.inner_text('body'))
    f = download(s, lambda: s.locator('header').get_by_role('button', name='Save project file').click()); x = fresh(); x.set_input_files('input[accept=".rnisproj,.zip"]', f); x.wait_for_timeout(900); nav(x, 'SON'); x.get_by_role('button', name=re.compile('Change Queue')).click(); x.wait_for_timeout(200)
    check('SON queue survives save and open, and stays exportable', x.get_by_role('dialog').get_by_role('button', name='Plan XML').is_enabled(), x.get_by_role('dialog').inner_text()[:400]); x.context.close(); s.context.close()
    # settings
    nav(pg, 'Settings'); pg.get_by_role('button', name='Rule Parameters').click(); pg.get_by_label('isdMultiplier').fill('abc'); pg.get_by_role('button', name='Apply Changes').click(); check('Invalid setting is refused', 'Neighbour reach' in text(pg) and 'must be a number' in text(pg)); shot(pg, 'settings')
    pg.get_by_label('isdMultiplier').fill('0.5'); pg.get_by_role('button', name='Apply Changes').click(); pg.wait_for_timeout(100); check('Changed setting asks for recalculation', pg.locator('header').get_by_role('button', name='Recalculate').count() == 1)
    for s in ['General', 'KPI Catalog', 'Checkpoints', 'Band Tables', 'Country Bounds', 'Nokia Parameters', 'Column Synonyms', 'Diagnostic Patterns', 'Viewer Limits']:
        pg.get_by_role('button', name=s, exact=True).click(); pg.get_by_role('button', name='Apply Changes').click(); pg.wait_for_timeout(60); check(f'Settings section {s} applies', 'Saved.' in text(pg), text(pg)[-400:])
    pg.get_by_label('Formula', exact=True).fill('100 * DIV(a, b)'); pg.get_by_label('Value of a').fill('1'); pg.get_by_label('Value of b').fill('4'); check('Formula tester', '25' in pg.inner_text('[data-testid=expr-out]'))
    pg.get_by_label(re.compile('Switch to dark')).click(); nav(pg, 'Home'); shot(pg, 'home_dark'); check('Dark theme', pg.evaluate("document.documentElement.classList.contains('dark')"))
    pg.get_by_label('Project name').fill('My Project'); check('Project can be renamed', pg.get_by_label('Project name').input_value() == 'My Project')
    # cancel
    pg.context.close(); pg = fresh(); big = f'{bad}/big.csv'
    with open(big, 'w') as o:
        o.write('Site ID,MRBTS ID,Cell Name,lcrId,Latitude,Longitude,Azimuth,PCI,EARFCN DL,Tech\n')
        for i in range(60000): o.write(f'S{i//3:05d},{100000+i//3},S{i//3:05d}_L18_{i%3+1},{i%3+1},{24+(i//3%150)*.01:.4f},{54+(i//450)*.01:.4f},{i%3*120},{i%504},1300,4G\n')
    nav(pg, 'Import Wizard'); pg.set_input_files('[data-testid=file-input]', big); idle(pg); pg.get_by_role('button', name='Import File').click(); pg.wait_for_selector('[data-testid=busy]'); pg.locator('[data-testid=busy]').get_by_role('button', name='Cancel').click(); pg.wait_for_timeout(300)
    check('Cancel leaves the project unchanged', count(pg, 'Inventory') == 0 and 'cancelled' in pg.inner_text('body'))
    pg.evaluate("window.__m=0;let l=performance.now();setInterval(()=>{const n=performance.now();window.__m=Math.max(window.__m,n-l);l=n},20)")
    t0 = time.time(); pg.get_by_role('button', name='Import File').click(); idle(pg); pg.wait_for_timeout(300); idle(pg); dt = time.time() - t0
    check('60,000 cells imported and analysed', count(pg, 'Inventory') == 60000, side(pg)); print(f'     time {dt:.1f} s, longest page pause {pg.evaluate("window.__m"):.0f} ms')
    nav(pg, 'Sites Map'); pg.wait_for_timeout(800); check('Map draws 60,000 cells', '60000 cells' in text(pg)); shot(pg, 'map_big')
    pg.context.close()
    # small window
    pg = fresh(1100, 700); pg.get_by_role('button', name='Load Clean Demo').click(); pg.wait_for_timeout(1200); check('Clean demo has no findings', count(pg, 'Rule Audit') == 0, side(pg)); shot(pg, 'small')
    check('No page error on any screen', not errors, errors[:5]); check('No external request at any time', not requests, requests[:5])
    b.close()
fails = [r for r in results if not r[1]]
print(f'\n{len(results) - len(fails)} passed, {len(fails)} failed'); sys.exit(bool(fails))
