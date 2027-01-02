"""Takes the README screenshots from the built offline file. Usage: python3 tests/browser/screenshots.py [file.html]
Only the demo network and the synthetic files in tests/fixtures are shown."""
import io, os, re, sys
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HTML = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else f'{ROOT}/releases/RNIS-offline.html'
FIX, OUT = f'{ROOT}/tests/fixtures/', f'{ROOT}/docs/screenshots/'
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def fresh():
        pg = b.new_page(viewport={'width': 1440, 'height': 900}); pg.goto('file://' + HTML); pg.wait_for_selector('aside nav'); return pg
    def nav(pg, t): pg.locator('aside nav button').filter(has_text=t).first.click(); pg.wait_for_timeout(300)
    def idle(pg): pg.wait_for_timeout(150); pg.wait_for_selector('[data-testid=busy]', state='detached', timeout=120000); pg.wait_for_timeout(150)
    def shot(pg, name):
        for x in pg.get_by_label('Dismiss notification').all(): x.click()
        pg.mouse.move(2, 2); pg.wait_for_timeout(300)
        img = Image.open(io.BytesIO(pg.screenshot())).convert('RGB').quantize(256, dither=Image.Dither.NONE); img.save(f'{OUT}{name}.png', optimize=True); print(name, os.path.getsize(f'{OUT}{name}.png') // 1024, 'KB')
    def pick(pg, kind, files):
        nav(pg, 'Import Wizard'); pg.locator('main button').filter(has_text=kind).first.click(); pg.set_input_files('[data-testid=file-input]', [FIX + f for f in files]); idle(pg)
    def go(pg, label): pg.get_by_role('button', name=re.compile(label)).click(); idle(pg)

    # Your own files
    pg = fresh(); shot(pg, '01-home')
    pick(pg, 'CSDB (Excel/CSV)', ['csdb_4g.xlsx', 'csdb_5g.csv']); shot(pg, '02-import-site-database'); go(pg, '^Import 2 Files')
    pick(pg, 'Nokia RAML Dump', ['dumps_all.zip']); shot(pg, '03-import-dump'); go(pg, r'^Load \d+ Classes')
    pick(pg, 'OSS KPIs', ['kpi_counters.csv']); shot(pg, '04-import-kpis'); go(pg, '^Import KPIs')
    nav(pg, 'Correlation'); pg.get_by_role('button', name=re.compile('Matched with discrepancies')).click(); shot(pg, '06-correlation'); pg.close()

    # Data check of an untidy file (invented data)
    pg = fresh(); pick(pg, 'CSDB (Excel/CSV)', ['csdb_untidy.csv']); pg.locator('[data-testid=data-check]').scroll_into_view_if_needed(); shot(pg, '20-data-check'); pg.close()

    # Demo network
    pg = fresh(); pg.get_by_role('button', name='Load Faulty Demo').click(); idle(pg); pg.wait_for_timeout(1500)
    nav(pg, 'Inventory'); shot(pg, '05-inventory')
    nav(pg, 'KPI Analytics'); shot(pg, '07-kpi-analytics')
    nav(pg, 'Problem Areas'); shot(pg, '08-problem-areas')
    nav(pg, 'Rule Audit'); shot(pg, '09-optimization-framework')
    pg.get_by_role('button', name='Edit thresholds').click(); shot(pg, '10-edit-thresholds'); pg.get_by_role('button', name='Cancel', exact=True).click()
    pg.get_by_role('button', name=re.compile('^Findings')).click(); shot(pg, '11-rule-findings')
    nav(pg, 'SON'); shot(pg, '12-son-functions')
    pg.get_by_role('heading', name='PCI_Reuse LTE', exact=True).click(); pg.get_by_role('button', name=re.compile('^Run ')).click(); idle(pg); pg.get_by_role('button', name='Approve All').click(); pg.locator('main').evaluate('e => { e.scrollTop = 170 }'); shot(pg, '13-son-proposal')
    pg.get_by_role('button', name=re.compile('Queue Approved')).click(); pg.wait_for_timeout(200); pg.get_by_role('button', name=re.compile('Change Queue')).click(); shot(pg, '14-change-queue'); pg.get_by_label('Close Change Queue').click()
    nav(pg, 'Sites Map'); pg.wait_for_timeout(900); shot(pg, '15-sites-map')
    pg.fill('#global-search', 'DXB007_L18_S1'); pg.press('#global-search', 'Enter'); pg.wait_for_timeout(400); pg.fill('#global-search', ''); shot(pg, '16-site-360')
    pg.keyboard.press('Tab'); pg.locator('aside button:has(svg.lucide-x)').last.click()
    nav(pg, 'Export Centre'); shot(pg, '17-export-centre')
    nav(pg, 'Settings'); pg.get_by_role('button', name='Rule Parameters').click(); shot(pg, '18-settings')
    # Online map edition. The key window only: live Google imagery is not stored in this repository.
    pg = b.new_page(viewport={'width': 1440, 'height': 900}); pg.goto(f'file://{ROOT}/releases/RNIS-online-map.html'); pg.wait_for_selector('aside nav')
    pg.get_by_role('button', name='Load Faulty Demo').click(); idle(pg); pg.wait_for_timeout(1500); nav(pg, 'Sites Map'); pg.wait_for_timeout(700)
    pg.get_by_role('button', name='Satellite (Google)').click(); shot(pg, '19-satellite-key')
    b.close()
