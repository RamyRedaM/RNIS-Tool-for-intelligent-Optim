"""Checks the online map edition, opened from file://. Google itself is replaced by a small stand-in, so this does not prove
that live imagery loads. It proves: nothing is requested before the user asks, the key goes only to Google, other hosts stay
blocked, errors are explained, and large networks do not draw everything at once.
Usage: python3 tests/browser/online_map.py [file.html]"""
import os, re, sys, tempfile, zipfile
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HTML = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else f'{ROOT}/releases/RNIS-online-map.html'
KEY = 'AIza' + 'T' * 35  # not a real key
STUB = """(() => {
  const S = window.__g = { maps: 0, pins: 0, polys: 0, types: [], view: { south: 20, north: 30, west: 50, east: 60 } };
  class Ev { constructor() { this.l = {}; } addListener(n, f) { (this.l[n] ??= []).push(f); return { remove: () => { this.l[n] = this.l[n].filter(x => x !== f); } }; } fire(n, e) { (this.l[n] ?? []).forEach(f => f(e)); } }
  const m = window.google.maps;
  Object.assign(m, {
    Map: class extends Ev { constructor(div, o) { super(); S.maps++; S.map = this; this.div = div; div.style.background = '#5b6b4a'; setTimeout(() => this.fire('idle'), 50); }
      setMapTypeId(t) { S.types.push(t); } getMapTypeId() { return S.types.at(-1); } setOptions() {} getDiv() { return this.div; } getBounds() { return { toJSON: () => S.view }; } fitBounds() { S.fit = true; } panTo() {} setZoom() {} getZoom() { return 12; } setCenter() {} moveCamera() {} getCenter() { return { lat: () => 25, lng: () => 55, toJSON: () => ({ lat: 25, lng: 55 }) }; } getHeading() { return 0; } getTilt() { return 0; } getRenderingType() { return 'RASTER'; } },
    Settings: { getInstance: () => ({}) },
    LatLngBounds: class { extend() { return this; } },
    Polygon: class extends Ev { constructor(o) { super(); S.polys++; S.last = this; } setMap(x) { if (x === null) S.polys--; } },
    Polyline: class extends Ev { setMap() {} }, InfoWindow: class extends Ev { open() {} close() {} setOptions() {} setContent() {} },
    event: { addListener: (o, n, f) => (o.addListener instanceof Function ? o.addListener(n, f) : { remove() {} }), addDomListener: () => ({ remove() {} }), removeListener: l => l?.remove?.(), clearInstanceListeners() {}, trigger() {} }, ControlPosition: {}, RenderingType: { UNINITIALIZED: 'U', RASTER: 'RASTER', VECTOR: 'V' }, ColorScheme: { LIGHT: 'LIGHT', DARK: 'DARK' }, CollisionBehavior: {},
    marker: { AdvancedMarkerElement: class extends HTMLElement { constructor() { super(); this._n = 1; } set map(v) { if (v && !this._m) S.pins++; if (!v && this._m) S.pins--; this._m = v; } get map() { return this._m; } addListener() { return { remove() {} }; } }, PinElement: class { constructor() { this.element = document.createElement('i'); } } },
  });
  customElements.define('x-marker', m.marker.AdvancedMarkerElement);
  m.importLibrary = async n => (n === 'marker' ? m.marker : m);
  const cb = new URL(document.currentScript.src).searchParams.get('callback'); if (cb) cb.split('.').reduce((o, k) => o[k], window)();
})();"""
results = []
def check(n, ok, d=''): results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else f'  -> {str(d)[:600]}'), flush=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def fresh(mode='stub'):
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True); pg = ctx.new_page(); pg.reqs, pg.errs = [], []
        pg.on('request', lambda r: pg.reqs.append(r.url) if r.url.startswith('http') else None); pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.on('console', lambda m: pg.errs.append(m.text) if m.type == 'error' else None)
        ctx.route('**/*', lambda r: r.continue_() if not r.request.url.startswith('http') else r.fulfill(body=STUB, content_type='text/javascript') if mode == 'stub' and 'maps.googleapis.com/maps/api/js' in r.request.url else r.abort())
        pg.goto('file://' + HTML); pg.wait_for_selector('aside nav'); return pg
    nav = lambda pg, t: (pg.locator('aside nav button').filter(has_text=t).first.click(), pg.wait_for_timeout(300))
    sat = lambda pg: pg.get_by_role('button', name='Satellite (Google)')
    def key(pg, k, remember=False):
        pg.get_by_label('Google Maps API key').locator('input[type=password]').fill(k)
        if remember: pg.get_by_label('Remember on this computer').check()
        pg.get_by_role('button', name='Show satellite map').click(); pg.wait_for_timeout(900)

    pg = fresh(); pg.get_by_role('button', name='Load Faulty Demo').click(); pg.wait_for_timeout(1500); nav(pg, 'Sites Map')
    check('Starts with the offline map and contacts nobody', pg.locator('[data-testid=rnis-map-canvas]').count() == 1 and not pg.reqs, pg.reqs)
    sat(pg).click(); check('Asks for a key and says what Google sees', 'Google sees which area you view' in pg.inner_text('main')); check('Still no request', not pg.reqs)
    if os.environ.get('SHOTS'): pg.screenshot(path=os.environ['SHOTS'] + '/online_key.png')
    key(pg, 'my-project-123'); check('A wrong key is refused before Google is called', 'does not look like' in pg.inner_text('main') and not pg.reqs)
    key(pg, KEY); st = pg.evaluate('({...window.__g, map: 0, last: 0})') if pg.evaluate('!!window.__g') else {}
    check('Satellite map starts with the typed key', st.get('maps') and 'hybrid' in st['types'] and any(KEY in u for u in pg.reqs), (st, pg.reqs, pg.errs))
    check('All 48 sites and their sectors are drawn', st.get('pins', 0) >= 47 and st.get('polys', 0) >= 700, (st, pg.errs))
    check('Key goes only to Google', all(re.match(r'https://[\w.-]+\.(googleapis|gstatic|google)\.com/', u) for u in pg.reqs), pg.reqs)
    if os.environ.get('SHOTS'): pg.screenshot(path=os.environ['SHOTS'] + '/online_map.png')
    pg.evaluate("window.__g.last.fire('click')"); pg.wait_for_timeout(200); check('A click on a sector selects the cell', 'MRBTS / WBTS' in pg.inner_text('body'))
    if os.environ.get('SHOTS'): pg.screenshot(path=os.environ['SHOTS'] + '/online_click.png')
    pg.get_by_label('Google Maps style').select_option('satellite'); pg.wait_for_timeout(100); check('Map style can be changed', pg.evaluate("window.__g.types.at(-1)") == 'satellite')
    pg.evaluate("""async () => { window.__blocked = []; document.addEventListener('securitypolicyviolation', e => window.__blocked.push(e.blockedURI)); try { await fetch('https://example.com/x'); } catch {} const i = new Image(); i.src = 'https://example.com/y.png'; await new Promise(r => setTimeout(r, 300)); }""")
    check('Every other address stays blocked', len(pg.evaluate('window.__blocked')) == 2, pg.evaluate('window.__blocked'))
    nav(pg, 'Site 360'); pg.wait_for_timeout(500); check('Site 360 shows the map while satellite is on', pg.locator('[data-testid=rnis-google-map]').count() == 1)
    nav(pg, 'Sites Map'); pg.get_by_role('button', name='Offline Vector').click(); pg.wait_for_timeout(200); n = len(pg.reqs); nav(pg, 'Site 360'); check('Switching off stops Google everywhere', pg.locator('[data-testid=rnis-google-map]').count() == 0 and len(pg.reqs) == n)
    pg.evaluate('delete window.showSaveFilePicker')
    with pg.expect_download() as d: pg.locator('header').get_by_role('button', name='Save project file').click()
    path = os.path.join(tempfile.mkdtemp(), 'p.zip'); d.value.save_as(path); z = zipfile.ZipFile(path); check('The key is not in the project file', not any(KEY.encode() in z.read(f) for f in z.namelist()))
    check('Key is kept for this tab only', pg.evaluate("sessionStorage.length") == 1 and pg.evaluate("Object.keys(localStorage).filter(k => k.includes('Key')).length") == 0); check('No page error', not [e for e in pg.errs if 'example.com' not in e and 'ERR_FAILED' not in e], pg.errs[:4]); pg.context.close()

    pg = fresh(); pg.get_by_role('button', name='Load Clean Demo').click(); pg.wait_for_timeout(1200); nav(pg, 'Sites Map'); sat(pg).click(); key(pg, KEY, True)
    p2 = pg.context.new_page(); p2.goto('file://' + HTML); p2.wait_for_selector('aside nav'); p2.wait_for_timeout(400); check('Remembered key does not start Google by itself', not p2.evaluate('!!window.google')); 
    pg.evaluate('window.gm_authFailure()'); pg.wait_for_timeout(300); check('A key that Google rejects is explained', 'billing must be enabled' in pg.inner_text('main'), pg.inner_text('main')[:300])
    pg.get_by_role('button', name='API key').click(); pg.get_by_role('button', name='Delete stored key').click(); pg.wait_for_timeout(200); check('Stored key can be deleted', pg.evaluate("Object.keys(localStorage).filter(k => k.includes('Key')).length + sessionStorage.length") == 0 and pg.locator('[data-testid=rnis-map-canvas]').count() == 1); pg.context.close()

    pg = fresh('down'); pg.get_by_role('button', name='Load Clean Demo').click(); pg.wait_for_timeout(1200); nav(pg, 'Sites Map'); sat(pg).click(); key(pg, KEY); pg.wait_for_timeout(1500)
    check('Without a connection the reason and a way back are shown', 'could not load' in pg.inner_text('main'), pg.inner_text('main')[:400]); pg.get_by_role('button', name='Switch to Offline Vector Map').click(); pg.wait_for_timeout(200); check('Offline map works after a failure', pg.locator('[data-testid=rnis-map-canvas]').count() == 1); pg.context.close()

    pg = fresh(); big = os.path.join(tempfile.mkdtemp(), 'big.csv')
    with open(big, 'w') as o:
        o.write('Site ID,MRBTS ID,Cell Name,lcrId,Latitude,Longitude,Azimuth,PCI,EARFCN DL,Tech\n')
        for i in range(30000): o.write(f'S{i//3:05d},{100000+i//3},S{i//3:05d}_L18_{i%3+1},{i%3+1},{24+(i//3%100)*.01:.4f},{54+(i//300)*.01:.4f},{i%3*120},{i%504},1300,4G\n')
    nav(pg, 'Import Wizard'); pg.set_input_files('[data-testid=file-input]', big); pg.wait_for_timeout(1500); pg.get_by_role('button', name='Import File').click(); pg.wait_for_timeout(1500); pg.wait_for_selector('[data-testid=busy]', state='detached', timeout=120000); pg.wait_for_timeout(500); pg.wait_for_selector('[data-testid=busy]', state='detached', timeout=120000)
    nav(pg, 'Sites Map'); sat(pg).click(); key(pg, KEY); pg.wait_for_timeout(1500); s = pg.evaluate('({pins: window.__g.pins, polys: window.__g.polys})')
    check('10,000 sites: drawing is limited and says so', 0 < s['pins'] <= 400 and 0 < s['polys'] <= 3000 and 'Zoom in to see all' in pg.inner_text('main'), (s, pg.inner_text('main')[-300:]))
    pg.evaluate("window.__g.view = { south: 24.095, north: 24.155, west: 54.095, east: 54.155 }; window.__g.map.fire('idle')"); pg.wait_for_timeout(600); s = pg.evaluate('({pins: window.__g.pins, polys: window.__g.polys})')
    check('Zoomed in, every site in view is drawn', s == {'pins': 36, 'polys': 108} and 'Zoom in' not in pg.inner_text('main'), s); b.close()
print(f'\n{sum(results)} passed, {len(results) - sum(results)} failed'); sys.exit(not all(results))
