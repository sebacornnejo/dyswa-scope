"""Recorrido de punta a punta de la interfaz.

    python recorrido.py URL [--capturas CARPETA] [--partes panel-movil,recorrido,...]

Las partes no dependen entre sí: se pueden correr en procesos separados para terminar antes.

Sirve contra el servidor local o la web publicada. Los avisos, las fallas y la falta de
WebGL2 se simulan en el navegador, sin tocar el servidor. Sale con código 1 si algo falla.
Necesita Playwright con Chromium.
"""
import argparse
import copy
import sys
import traceback

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('url')
parser.add_argument('--capturas', help='carpeta donde guardar capturas')
parser.add_argument('--partes', help='solo estas partes, separadas por coma')
args = parser.parse_args()
URL = args.url.split('#')[0].rstrip('/') + '/'

SIZES = {'escritorio': (1366, 800, False), 'notebook': (1024, 600, False), 'movil': (390, 844, True), 'chico': (360, 640, True)}
SEA = ('-45.3,-56', '-47,-58', '-42,-55')
GPS = dict(latitude=-45.3, longitude=-60.5)
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']

failed = []


def check(name, condition, detail=''):
    print(('ok    ' if condition else 'FALLA ') + name + ('' if condition else f'  -> {str(detail)[:300]}'))
    if not condition:
        failed.append(name)


class Session:
    def __init__(self, browser, size='escritorio', lang='es-AR', gps=True, setup=None, routes=(), expected=()):
        w, h, mobile = SIZES[size]
        options = dict(viewport=dict(width=w, height=h), locale=lang, accept_downloads=True)
        if mobile:
            options.update(device_scale_factor=2, is_mobile=True, has_touch=True)
        if gps:
            options.update(geolocation=GPS, permissions=['geolocation'])
        self.size, self.mobile = size, mobile
        self.context = browser.new_context(**options)
        if setup:
            self.context.add_init_script(setup)
        self.page = self.context.new_page()
        self.errors = []
        # los errores provocados a propósito (404, red cortada, WebGL2) no cuentan
        self.expected = expected
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.page.on('console', lambda m: self.errors.append(m.text) if m.type == 'error' else None)
        for pattern, handler in routes:
            self.page.route(pattern, handler)

    def open(self, fragment=''):
        self.page.goto(URL + fragment)
        self.page.wait_for_selector('#days [data-day], #floating .notice.error', timeout=45000)
        self.wait(1500)

    def wait(self, ms=700):
        self.page.wait_for_timeout(ms)

    def click(self, selector):
        self.page.click(selector, timeout=15000)
        self.wait(350)

    def text(self, selector):
        return ' '.join(self.page.inner_text(selector).split())

    def has(self, selector, needle, timeout=15000):
        """Espera a que el texto aparezca."""
        try:
            self.page.wait_for_function(
                '([s, n]) => document.querySelector(s)?.innerText.includes(n)', arg=[selector, needle], timeout=timeout)
            return True
        except Exception:
            return False

    def panel(self, name):
        if name in ('units', 'about'):
            if self.mobile:
                self.click('#tools .mobonly')
                if name == 'about':
                    self.click('[data-k=to-about]')
            else:
                self.click(f'#tools [data-k=tool-{name}]')
        elif name == 'notices' and not self.mobile:
            self.click('#tools [data-k=tool-notices]')
        else:
            self.click(f'#tabs [data-k=tab-{name}]')

    def close_panels(self):
        for selector in ('#dock', '#card'):
            if self.page.is_visible(selector):
                self.click(f'{selector} .pclose')

    def welcome(self):
        if self.page.is_visible('[data-k=welcome]'):
            self.click('[data-k=welcome]')

    def shot(self, name):
        if args.capturas:
            self.page.screenshot(path=f'{args.capturas}/{self.size}-{name}.png', timeout=60000)

    def fits(self, name):
        wide = self.page.evaluate('''() => ['bridge', 'tools', 'foot', 'timebar', 'dock', 'card']
            .map(id => [id, document.getElementById(id)])
            .concat([['pbody', document.querySelector('#dock .pbody')], ['pbody-card', document.querySelector('#card .pbody')]])
            .filter(([, e]) => e && e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(([id]) => id)''')
        page = self.page.evaluate('[document.documentElement.scrollWidth, innerWidth]')
        check(f'{self.size} {name}: sin desborde horizontal', page[0] <= page[1] and not wide, (page, wide))

    def close(self, name):
        unexpected = [e for e in self.errors if not any(x in e for x in self.expected)]
        check(f'{name}: sin errores en consola', not unexpected, unexpected[:3])
        self.context.close()


def panels(browser, size, lang):
    s = Session(browser, size, lang)
    tag = f'{size} {lang[:2]}'
    s.open()
    s.shot(f'{lang[:2]}-inicio')
    s.welcome()
    for name in ('layers', 'route', 'boat', 'units', 'about', 'notices'):
        s.panel(name)
        check(f'{tag} abre {name}', s.page.is_visible('#dock'))
        if name == 'boat':
            s.click('[data-k=locate]')
            check(f'{tag} posición del GPS', s.has('#bridge', '45°18'), s.text('#bridge'))
        s.shot(f'{lang[:2]}-{name}')
        s.fits(f'{lang[:2]} {name}')
        s.close_panels()
    w, h, _ = SIZES[size]
    s.page.mouse.click(w * 0.55, h * 0.4)
    s.wait(1500)
    check(f'{tag} ficha al tocar el mapa', s.page.is_visible('#card'))
    s.shot(f'{lang[:2]}-punto')
    s.fits(f'{lang[:2]} ficha')
    s.close(tag)


def journey(browser):
    s = Session(browser, gps=False)
    s.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    s.open()
    s.welcome()
    page = s.page
    days = page.eval_on_selector_all('#days [data-day]', 'e => e.map(x => x.dataset.day)')
    check('hay días navegables', len(days) >= 2, days)

    s.panel('layers')
    s.click('[data-k=layer-sst]')
    check('cambiar de capa', 'c=sst' in page.url and s.text('#legend .lname') != '', page.url)
    s.click('[data-k=layer-cur]')
    s.click(f'[data-day="{days[-2]}"]')
    check('cambiar de día', f'd={days[-2]}' in page.url, page.url)
    s.click('#dock-title')
    page.keyboard.press('ArrowRight')
    s.wait()
    check('flecha cambia de día', 'd=' not in page.url, page.url)
    page.keyboard.press('Escape')
    s.wait()
    check('Esc cierra el panel', not page.is_visible('#dock'))

    page.evaluate(f'location.hash = "p={SEA[0]}"')
    s.wait(1500)
    check('consultar un punto', s.has('#card', 'Profundidad') and s.has('#card', 'Corriente') and s.has('#card', 'Isobata'), s.text('#card'))
    if page.is_visible('[data-k=heavy]'):
        s.click('[data-k=heavy]')
    check('temperatura, salinidad y clorofila a pedido', s.has('#card', 'PSU') and s.has('#card', '°C'), s.text('#card'))
    s.click('#card .pclose')

    s.panel('route')
    for p in SEA:
        page.fill('[data-k=route-text]', p.replace(',', ' '))
        s.click('[data-k=route-add]')
    check('ruta de tres puntos', page.locator('.legs li').count() == 3 and s.has('#dock', 'Total'), s.text('#dock'))
    page.fill('[data-k=route-text]', 'hola')
    s.click('[data-k=route-add]')
    check('coordenada mal escrita', s.has('#dock', 'No se entiende'))
    page.fill('[data-k=speed]', '12')
    page.press('[data-k=speed]', 'Enter')
    s.wait()
    check('velocidad del barco', page.input_value('[data-k=speed]') == '12')
    s.click('[data-k=del-2]')
    check('borrar un punto', page.locator('.legs li').count() == 2)
    s.click('[data-k=undo]')
    check('deshacer', page.locator('.legs li').count() == 3)
    with page.expect_download() as download:
        s.click('[data-k=gpx]')
    with open(download.value.path(), encoding='utf-8') as f:
        check('exportar GPX', f.read().count('<rtept') == 3)
    s.click('[data-k=share]')
    link = page.evaluate('navigator.clipboard.readText()')
    check('compartir enlace', link.startswith(URL) and 'r=' in link, link)
    s.click('[data-k=copy]')
    check('copiar puntos', 'Punto 3' in page.evaluate('navigator.clipboard.readText()'))
    s.shot('ruta')

    s.panel('units')
    page.select_option('[data-k=unit-speed]', 'kmh')
    page.select_option('[data-k=unit-dist]', 'km')
    page.select_option('[data-k=unit-coord]', 'dd')
    s.click('#tools [data-k=lang]')
    check('cambiar idioma', page.evaluate('document.documentElement.lang') == 'en' and 'Southwestern' in page.title(), page.title())
    before = page.url
    page.reload()
    page.wait_for_selector('#days [data-day]', timeout=45000)
    s.wait(1500)
    check('recargar con el hash', page.url == before and page.locator('.legs li').count() == 3, (before, page.url))
    check('idioma y unidades recordados', page.evaluate('document.documentElement.lang') == 'en' and s.has('#dock', 'km/h'), s.text('#dock'))
    s.click('[data-k=unit]')
    check('cambiar unidad desde la leyenda', 'm/s' in s.text('#legend'), s.text('#legend'))
    s.close_panels()

    s.click('[data-k=play]')
    if page.is_visible('[data-k=play-yes]'):
        check('reproducir avisa el peso', 'KB' in s.text('#playask') or 'MB' in s.text('#playask'), s.text('#playask'))
        s.click('[data-k=play-yes]')
    seen = set()
    for _ in range(60):
        s.wait(500)
        seen.add(s.text('#daycaption'))
        if len(seen) >= 2:
            break
    check('reproducción avanza', len(seen) >= 2, seen)
    # con WebGL por software el botón no llega a quedarse quieto para un clic normal
    page.dispatch_event('[data-k=play]', 'click')
    s.wait()
    check('pausar', page.get_attribute('[data-k=play]', 'aria-label') == 'Play')
    check('contador de datos descargados', 'B' in s.text('#used'), s.text('#used'))
    s.close('recorrido')


def position(browser):
    s = Session(browser, 'movil', gps=False)
    s.open()
    s.welcome()
    s.panel('boat')
    s.click('[data-k=locate]')
    check('ubicación denegada', s.has('#dock', 'permiso'), s.text('#dock'))
    s.page.fill('[data-k=manual-pos]', '-20 -40')
    s.click('[data-k=set-pos]')
    check('posición fuera de la región', s.has('#dock', 'fuera de la región'), s.text('#dock'))
    s.page.fill('[data-k=manual-pos]', "45°30'S 60°15'O")
    s.click('[data-k=set-pos]')
    check('posición escrita a mano', s.has('#bridge', '45°30') and s.has('#dock', 'Profundidad'), s.text('#bridge'))
    s.shot('posicion-manual')
    s.close('posición')


def notices(browser, manifest):
    fake = copy.deepcopy(manifest)
    days, layers = fake['days'], fake['layers']
    fake['generated'] = '2020-01-01T03:00:00Z'
    fake['notices'] = [
        dict(id='n1', level='error', code='download', layers=['sst'], source='Copernicus Marine', last=days[-2]),
        dict(id='n2', level='warn', code='stale', layers=['cur', 'adt'], last=days[-1]),
        dict(id='n3', level='info', code='cloudy', layers=['pace'], last=days[-2]),
        dict(id='n4', level='info', code='manual', layers=[], text=dict(es='Mantenimiento el viernes.', en='Maintenance on Friday.')),
        dict(id='n5', level='warn', code='compute', layers=['eddies']),
        dict(id='n6', level='warn', code='missing', layers=['sss']),
    ]
    layers['sst'].pop(days[-1], None)
    any_file = layers['cur'][days[-1]]
    layers['pace3'] = {days[-1]: dict(f=any_file['f'], b=any_file['b'], cov=38.2, hd=dict(f=any_file['f'], b=420000))}
    for size, lang in (('notebook', 'es-AR'), ('chico', 'en-US')):
        es = lang.startswith('es')
        s = Session(browser, size, lang, routes=[('**/data/manifest.json', lambda r: r.fulfill(json=fake))])
        s.open()
        tag = f'{size} avisos'
        check(f'{tag}: el error se ve solo', s.has('#floating', 'no pudo descargar' if es else 'could not download'), s.text('#floating'))
        s.shot('aviso-error')
        s.welcome()
        s.panel('notices')
        check(f'{tag}: lista completa', s.page.locator('#dock .notice').count() == 7, s.text('#dock'))
        check(f'{tag}: texto del equipo en su idioma', s.has('#dock', 'viernes' if es else 'Friday'))
        s.shot('avisos')
        s.fits('avisos')
        s.close_panels()
        s.panel('layers')
        s.click('[data-k=layer-pace]')
        check(f'{tag}: cobertura y más detalle', s.has('#dock', '38') and s.has('#dock', '420 KB'), s.text('#dock'))
        s.click('[data-k=layer-sst]')
        check(f'{tag}: día sin dato propio marcado', 'missing' in (s.page.get_attribute(f'[data-day="{days[-1]}"]', 'class') or ''))
        s.close(tag)


def failures(browser):
    state = dict(block=True)
    s = Session(browser, routes=[('**/cur.*.bin', lambda r: r.abort() if state['block'] else r.continue_())],
                expected=('ERR_FAILED', 'ERR_INTERNET_DISCONNECTED', 'Failed to load resource'))
    s.open()
    check('archivo que falla: aviso', s.has('#floating', 'No se pudo bajar', 30000), s.text('#floating'))
    s.shot('falla-archivo')
    state['block'] = False
    s.click('#floating [data-k^="do-failed"]')
    check('reintentar recupera el archivo', s.has('#legend', 'Datos del') and 'No se pudo bajar' not in s.text('#floating'), s.text('#floating'))
    s.context.set_offline(True)
    check('sin conexión: aviso', s.has('#floating', 'Sin conexión'))
    check('sin conexión: se conserva lo visto', 'Datos del' in s.text('#legend'), s.text('#legend'))
    s.context.set_offline(False)
    s.wait(1500)
    check('vuelve la conexión', 'Sin conexión' not in s.text('#floating'), s.text('#floating'))
    s.close('fallas')

    s = Session(browser, routes=[('**/data/manifest.json', lambda r: r.fulfill(status=404))], expected=('404',))
    s.open()
    check('sin índice: aviso con reintento', s.has('#floating', 'índice') and s.page.is_visible('[data-k=do-manifest]'), s.text('#floating'))
    check('sin índice: la web no queda en blanco', s.page.is_visible('#bridge') and s.page.locator('#map canvas').count() > 0)
    s.close('sin índice')


def no_webgl(browser):
    block = """const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : get.call(this, type, ...rest); };"""
    s = Session(browser, setup=block, expected=('webgl2',))
    s.open(f'#p={SEA[0]}')
    check('sin WebGL2: aviso', s.has('#floating', 'WebGL2'), s.text('#floating'))
    check('sin WebGL2: la ficha funciona', s.has('#card', 'Profundidad') and s.has('#card', 'Corriente'), s.text('#card'))
    s.panel('route')
    s.page.fill('[data-k=route-text]', SEA[1].replace(',', ' '))
    s.click('[data-k=route-add]')
    check('sin WebGL2: la ruta funciona', s.page.locator('.legs li').count() == 1, s.text('#dock'))
    s.shot('sin-webgl')
    s.close('sin WebGL2')


def run(name, fn, *extra):
    try:
        fn(*extra)
    except Exception:
        traceback.print_exc()
        check(f'{name}: se completa', False, 'excepción')


with sync_playwright() as p:
    browser = p.chromium.launch(args=ARGS)
    response = browser.new_context().request.get(URL + 'data/manifest.json')
    check('manifest.json disponible', response.ok, response.status)
    parts = {f'panel-{size}-{lang[:2]}': (panels, size, lang) for size in SIZES for lang in ('es-AR', 'en-US')}
    parts.update({'recorrido': (journey,), 'posicion': (position,), 'fallas': (failures,), 'sin-webgl': (no_webgl,)})
    if response.ok:
        parts['avisos'] = (notices, response.json())
    wanted = args.partes.split(',') if args.partes else list(parts)
    check('partes conocidas', set(wanted) <= set(parts), sorted(parts))
    for name in wanted:
        if name in parts:
            fn, *extra = parts[name]
            run(name, fn, browser, *extra)
    browser.close()

print(f'\n{len(failed)} fallas' if failed else '\nTodo bien')
sys.exit(1 if failed else 0)
