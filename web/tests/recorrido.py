"""Recorrido de punta a punta de la interfaz.

    python recorrido.py URL [--capturas CARPETA] [--partes panel-movil,recorrido,...]

Las partes no dependen entre sí: se pueden correr en procesos separados para terminar antes.

Sirve contra el servidor local o la web publicada. Los avisos, las fallas y la falta de
WebGL2 se simulan en el navegador, sin tocar el servidor. Sale con código 1 si algo falla.
Necesita Playwright con Chromium.
"""
import argparse
import base64
import copy
import gzip
import json
import struct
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


LINKS = {
    'duacs': 'https://doi.org/10.48670/moi-00149', 'ostia': 'https://doi.org/10.48670/moi-00165',
    'multiobs': 'https://doi.org/10.48670/moi-00051', 'globcolour': 'https://doi.org/10.48670/moi-00279',
    'nasa': 'https://www.earthdata.nasa.gov/centers/ob-daac',
    'mdt': 'https://www.aviso.altimetry.fr/en/data/products/auxiliary-products/mdt.html',
    'gebco': 'https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa', 'gshhg': 'https://www.soest.hawaii.edu/pwessel/gshhg/',
    'spasso': 'https://github.com/OceanCruises/SPASSO', 'eddytracker': 'https://py-eddy-tracker.readthedocs.io/en/stable/',
    'maplibre': 'https://maplibre.org/'}


def credits(browser):
    """El nombre propio, y cada fuente y herramienta con su enlace."""
    for size, lang in (('escritorio', 'es-AR'), ('chico', 'en-US')):
        s = Session(browser, size, lang)
        s.open()
        s.welcome()
        page = s.page
        tag = f'{size} {lang[:2]}'
        check(f'{tag}: título', page.title().startswith('dySWA Scope · '), page.title())
        names = page.evaluate("[document.querySelector('h1').textContent, document.querySelector('#brand').textContent]")
        check(f'{tag}: marca', names[0] == 'dySWA Scope' and 'dySWA' in names[1] and 'SPASSO' not in ''.join(names), names)
        s.panel('about')
        read = "e => Object.fromEntries(e.map(a => [a.dataset.source, a.href]))"
        check(f'{tag}: todas las fuentes enlazadas', page.eval_on_selector_all('.sources a[data-source]', read) == LINKS)
        safe = page.eval_on_selector_all('.sources a', "e => e.every(a => a.target === '_blank' && a.rel === 'noopener')")
        check(f'{tag}: se abren aparte', safe)
        for name in ('spasso', 'eddytracker'):
            page.context.route('https://**/*', lambda r: r.fulfill(body='ok') if URL not in r.request.url else r.continue_())
            with page.expect_popup() as popup:
                page.click(f'.sources a[data-source={name}]')
            check(f'{tag}: se puede pinchar {name}', popup.value.url == LINKS[name], popup.value.url)
            popup.value.close()
        check(f'{tag}: agradecimiento', s.has('.thanks', 'SPASSO') and s.has('.thanks', 'py-eddy-tracker'))
        s.shot('creditos')
        s.fits('créditos')
        s.close_panels()
        s.panel('layers')
        s.click('[data-k=layer-intr]')
        s.click('[data-k=about-layer]')
        check(f'{tag}: la capa calculada enlaza datos y herramienta',
              page.eval_on_selector_all('.detail a[data-source]', 'e => e.map(a => a.dataset.source)') == ['duacs', 'mdt', 'spasso'])
        check(f'{tag}: remolinos enlazados', page.get_attribute('#dock .pbody > .note a', 'href') == LINKS['eddytracker'])
        s.shot('capa-fuentes')
        s.fits('fuentes de la capa')
        s.close(f'{tag} créditos')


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
        gpx = f.read()
        check('exportar GPX', gpx.count('<rtept') == 3 and 'dySWA Scope' in gpx and 'SPASSO' not in gpx)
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
    check('archivo que falla: aviso', s.has('#floating', 'No se pudo descargar', 30000), s.text('#floating'))
    s.shot('falla-archivo')
    state['block'] = False
    s.click('#floating [data-k^="do-failed"]')
    check('reintentar recupera el archivo', s.has('#legend', 'Datos del') and 'No se pudo descargar' not in s.text('#floating'), s.text('#floating'))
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


def colourful(page):
    """Fracción de píxeles de color vivo en el centro del mapa: baja a casi cero sin campo, partículas ni remolinos."""
    png = base64.b64encode(page.screenshot(clip=dict(x=420, y=200, width=520, height=360), timeout=60000)).decode()
    return page.evaluate('''async (data) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const p = g.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < p.length; i += 4) if (Math.max(p[i], p[i+1], p[i+2]) - Math.min(p[i], p[i+1], p[i+2]) > 90) n++;
        return n / (p.length / 4);
    }''', png)


def short_day(day):
    """El número del día, como aparece en los textos."""
    return str(int(day[8:]))


def other_day(browser, manifest):
    days = manifest['days']
    new, old = days[-1], days[-2]
    names = [manifest['layers']['cur'][old]['f'], manifest['eddies'][old]['f']]
    held, mode = [], dict(hold=True)

    def handler(route):
        if mode['hold']:
            held.append(route)
        else:
            route.abort()

    s = Session(browser, routes=[(f'**/{n}', handler) for n in names], expected=('ERR_FAILED', 'Failed to load resource'))
    s.open()
    s.welcome()
    s.wait(2500)
    before = colourful(s.page)
    s.click(f'[data-day="{old}"]')
    check('mientras baja: marca sobre el mapa', s.has('#floating', 'descargando') and short_day(new) in s.text('#stale'), s.text('#floating'))
    check('mientras baja: se sigue viendo lo anterior', colourful(s.page) > before / 2)
    s.shot('bajando')
    mode['hold'] = False
    for route in held:
        route.abort()
    check('si falla: aviso', s.has('#floating', 'No se pudo descargar', 30000), s.text('#floating'))
    s.wait(2500)
    after = colourful(s.page)
    check('si falla: no queda el dato de otro día en el mapa', before > 0.05 and after < before / 5, (before, after))
    check('si falla: sin marca de descarga', s.page.locator('#stale').count() == 0)
    s.shot('dia-fallido')
    s.close('datos de otro día')


def stalled(browser, manifest):
    name = manifest['layers']['cur'][manifest['days'][-1]]['f']
    # un cuerpo que manda unos bytes y se calla, cosa que una ruta de Playwright no puede imitar
    setup = """const real = window.fetch.bind(window);
        window.__stalls = 0;
        window.fetch = (input, init) => {
          if (!String(input).endsWith(%s)) return real(input, init);
          window.__stalls++;
          return Promise.resolve(new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([31, 139])); } })));
        };""" % json.dumps(name)
    s = Session(browser, setup=setup)
    s.open()
    check('cuerpo detenido: termina en aviso con reintento', s.has('#floating', 'No se pudo descargar', 90000), s.text('#floating'))
    tries = s.page.evaluate('window.__stalls')
    check('cuerpo detenido: tres intentos', tries == 3, tries)
    s.close('cuerpo detenido')


def reopen(browser):
    block = dict(on=True)

    def blockable(route):
        route.abort() if block['on'] else route.continue_()

    expected = ('ERR_FAILED', 'Failed to load resource', 'ERR_INTERNET_DISCONNECTED')
    s = Session(browser, routes=[('**/data/manifest.json', blockable), ('**/geo/land.json', blockable)], expected=expected)
    s.open()
    check('sin índice ni costas: dos avisos con reintento', s.has('#floating', 'índice') and s.has('#floating', 'mapa base', 30000), s.text('#floating'))
    block['on'] = False
    s.click('[data-k=do-manifest]')
    s.click('[data-k=do-geo]')
    s.wait(2000)
    check('reintentar al abrir', s.page.locator('#days [data-day]').count() > 0 and 'mapa base' not in s.text('#floating'), s.text('#floating'))
    s.close('reintento al abrir')

    block['on'] = True
    s = Session(browser, routes=[('**/cur.*.bin', blockable)], expected=expected)
    s.open()
    s.has('#floating', 'No se pudo descargar', 30000)
    block['on'] = False
    s.context.set_offline(True)
    s.wait(800)
    s.context.set_offline(False)
    check('al volver la conexión se reintenta solo', s.has('#legend', 'Datos del'), s.text('#legend'))
    s.close('reintento en línea')


LATER = 'const now = Date.now; Date.now = () => now() + %d * 60000; document.dispatchEvent(new Event("visibilitychange"))'


def republished(browser, manifest):
    last = manifest['days'][-1]
    folder = last.replace('-', '')

    def serve(broken):
        reads = []
        first = copy.deepcopy(manifest)
        first['layers']['cur'][last]['f'] = broken

        def handler(route):
            reads.append(1)
            route.fulfill(json=first if len(reads) == 1 else manifest)

        return reads, ('**/data/manifest.json', handler)

    reads, route = serve(f'{folder}/cur.0000000000.bin')
    s = Session(browser, routes=[route], expected=('404',))
    s.open()
    check('404: relee el índice y baja el nombre nuevo', s.has('#legend', 'Datos del') and len(reads) == 2, (len(reads), s.text('#legend')))
    check('404: sin avisos de falla', 'No se pudo descargar' not in s.text('#floating'), s.text('#floating'))
    s.page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    s.wait(1000)
    check('volver a la pestaña enseguida no relee', len(reads) == 2, len(reads))
    s.page.evaluate(LATER % 11)
    s.wait(1500)
    check('volver a la pestaña pasados 10 minutos relee', len(reads) == 3, len(reads))
    s.close('versión nueva')

    broken = f'{folder}/cur.1111111111.bin'
    reads, route = serve(broken)
    s = Session(browser, routes=[route, (f'**/{broken}', lambda r: r.abort())], expected=('ERR_FAILED', 'Failed to load resource'))
    s.open()
    check('archivo que no baja: aviso', s.has('#floating', 'No se pudo descargar', 30000), s.text('#floating'))
    s.page.evaluate(LATER % 11)
    s.wait(2000)
    check('la falla de un archivo que ya no figura se descarta', 'No se pudo descargar' not in s.text('#floating'), s.text('#floating'))
    s.close('fallas viejas')


def old_position(browser):
    for size in ('escritorio', 'chico'):
        s = Session(browser, size, gps=False)
        s.context.grant_permissions(['geolocation'])
        s.context.set_geolocation(dict(latitude=-45.30833, longitude=-60.5125, accuracy=48000))
        s.open()
        s.welcome()
        s.panel('boat')
        s.click('[data-k=locate]')
        check(f'{size}: posición imprecisa avisada', s.has('#bridge', '±48 km') and s.has('#dock', '±48 km'), s.text('#bridge'))
        coords = s.text('.bigpos')
        check(f'{size}: sin milésimas de minuto', ',' not in coords and '′' in coords, coords)
        s.page.evaluate(LATER % 12)
        s.wait()
        check(f'{size}: antigüedad y posición vieja',
              s.has('#bridge', 'osición vieja') and s.has('#bridge', 'ace 12 min') and s.has('#dock', 'ace 12 min'), s.text('#bridge'))
        check(f'{size}: marcada en ámbar', 'old' in (s.page.get_attribute('#position', 'class') or ''))
        inside = s.page.evaluate('''() => { const b = document.getElementById('bridge').getBoundingClientRect();
            return [...document.querySelectorAll('#position > *')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }); }''')
        check(f'{size}: la nota entra en la barra', inside)
        s.shot('posicion-vieja')
        s.fits('posición vieja')
        s.page.fill('[data-k=manual-pos]', '-45.5 -60.25')
        s.click('[data-k=set-pos]')
        s.page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
        s.wait()
        check(f'{size}: la posición a mano no envejece', 'ace 1' not in s.text('#bridge') and 'a mano' in s.text('#bridge'), s.text('#bridge'))
        s.close(f'{size} posición vieja')


def follow(browser):
    s = Session(browser)
    s.open()
    s.welcome()
    s.panel('boat')
    s.click('[data-k=locate]')
    s.click('[data-k=follow]')
    s.close_panels()
    s.wait(2500)
    check('seguir: el botón de centrar lo muestra', s.page.get_attribute('[data-k=centre]', 'aria-pressed') == 'true')

    # las coordenadas bajo un píxel fijo dicen si el mapa se movió
    def under(x=900, y=300):
        s.page.mouse.move(x, y)
        s.page.mouse.move(x + 1, y)
        s.wait(500)
        return s.text('#cursor')

    s.page.mouse.move(700, 400)
    s.page.mouse.down()
    s.page.mouse.move(500, 300, steps=8)
    s.page.mouse.up()
    s.wait(1500)
    check('arrastrar pausa el seguimiento',
          s.page.locator('#paused').count() == 1 and s.page.get_attribute('[data-k=centre]', 'aria-pressed') == 'false', s.text('#floating'))
    view = under()
    s.context.set_geolocation(dict(latitude=-45.9, longitude=-59.9))
    check('en pausa el GPS sigue', s.has('#bridge', '45°54'), s.text('#bridge'))
    s.wait(1500)
    check('en pausa el mapa no vuelve al barco', view != '' and under() == view, (view, under()))
    s.shot('seguimiento-pausa')
    s.click('[data-k=centre]')
    s.wait(2000)
    check('centrar reanuda', s.page.locator('#paused').count() == 0 and s.page.get_attribute('[data-k=centre]', 'aria-pressed') == 'true')
    view = under()
    s.context.set_geolocation(dict(latitude=-47.5, longitude=-57.5))
    check('reanudado llega la posición', s.has('#bridge', '47°30'), s.text('#bridge'))
    s.wait(2000)
    check('reanudado, el mapa sigue al barco', under() != view, view)
    s.close('seguir al barco')


def blank_currents(browser, manifest):
    """Corriente sin ningún dato: la ficha no puede afirmar que no entró agua."""
    name = manifest['layers']['cur'][manifest['days'][-1]]['f']
    raw = gzip.decompress(browser.new_context().request.get(URL + 'data/' + name).body())
    head = 4 + struct.unpack('<I', raw[:4])[0]
    empty = gzip.compress(raw[:head] + bytes(len(raw) - head))
    s = Session(browser, routes=[(f'**/{name}', lambda r: r.fulfill(body=empty))])
    s.open('#p=-45.3,-60.5')
    s.has('#card', 'Agua de mar abierto')
    s.wait(1500)
    text = s.text('#card')
    check('sin corriente la ficha dice «sin dato»', 'Agua de mar abierto sin dato' in text and 'No ingresó' not in text, text)
    s.close('sin corriente')


def sharing(browser):
    s = Session(browser, gps=False)
    s.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    s.open()
    s.welcome()
    s.panel('boat')
    s.page.fill('[data-k=manual-pos]', '45.5 60.25')
    s.click('[data-k=set-pos]')
    check('sin hemisferio: se muestra cómo se interpretó', s.has('#dock', 'se interpretó como') and s.has('#bridge', '45°30,000′ S'), s.text('#dock'))
    s.shot('interpretado')
    s.page.fill('[data-k=manual-pos]', '20 40')
    s.click('[data-k=set-pos]')
    check('sin hemisferio y fuera de la región: pide aclararlo', s.has('#dock', 'Falta el hemisferio'), s.text('#dock'))
    s.close_panels()
    s.panel('route')
    for point in ('-45 -65', '-45 -45'):
        s.page.fill('[data-k=route-text]', point)
        s.click('[data-k=route-add]')
    check('rumbo constante: por un paralelo es 090', s.has('#dock', '090°'), s.text('#dock'))
    check('avisa que incluye la posición del barco', s.has('#dock', 'incluyen la posición actual del barco'), s.text('#dock'))
    s.shot('compartir')

    def exported():
        s.click('[data-k=share]')
        link = s.page.evaluate('navigator.clipboard.readText()')
        s.click('[data-k=copy]')
        copied = s.page.evaluate('navigator.clipboard.readText()')
        with s.page.expect_download() as download:
            s.click('[data-k=gpx]')
        with open(download.value.path(), encoding='utf-8') as f:
            return link, copied, f.read()

    link, copied, gpx = exported()
    check('con el barco: enlace, texto y GPX', '-45.5,-60.25' in link and 'Punto 3' in copied and gpx.count('<rtept') == 3, (link, copied))
    s.click('[data-k=omit-boat]')
    link, copied, gpx = exported()
    check('sin el barco: enlace, texto y GPX',
          '-45.5,-60.25' not in link and 'Punto 3' not in copied and gpx.count('<rtept') == 2 and '-45.50000' not in gpx, (link, copied))
    check('sin el barco: el aviso se va', 'incluyen la posición actual' not in s.text('#dock'))
    s.close('compartir')

    s = Session(browser)
    s.open('#d=2020-01-01')
    check('enlace con un día que ya no está: aviso', s.has('#floating', 'ya no está entre los días disponibles'), s.text('#floating'))
    s.shot('dia-fuera')
    s.close('día fuera de la ventana')


def grid(browser):
    """La cuadrícula de lon/lat viene encendida, también para quien ya había entrado, y recuerda si se la apaga."""
    labels = "[...document.querySelectorAll('.map-edges span')].map(e => e.textContent)"
    old = """if (!sessionStorage.once) { sessionStorage.once = 1; localStorage.setItem('dyswa-prefs', JSON.stringify(
        {lang: 'es', welcomed: true, overlays: {particles: true, eddies: false, isobaths: true, places: true, graticule: false}})) }"""
    for size, setup, who in (('escritorio', None, 'visita nueva'), ('movil', None, 'visita nueva'), ('escritorio', old, 'visita anterior')):
        s = Session(browser, size, setup=setup)
        s.open()
        seen = s.page.evaluate(labels)
        check(f'cuadrícula, {size}, {who}: rótulos de latitud y longitud', sum(x.endswith('S') for x in seen) > 1 and sum(x.endswith('O') for x in seen) > 1, seen)
        s.shot(f'cuadricula-{who.replace(" ", "-")}')
        s.welcome()
        s.panel('layers')
        check(f'cuadrícula, {size}, {who}: marcada en Capas', s.page.is_checked('[data-k=ov-graticule]'))
        if setup:
            check('cuadrícula: lo demás que estaba guardado se conserva', not s.page.is_checked('[data-k=ov-eddies]') and s.page.is_checked('[data-k=ov-isobaths]'))
        s.page.uncheck('[data-k=ov-graticule]')
        s.wait()
        check(f'cuadrícula, {size}, {who}: se apaga', not s.page.evaluate(labels), s.page.evaluate(labels))
        s.page.reload()
        s.page.wait_for_selector('#days [data-day]', timeout=45000)
        s.wait(1500)
        check(f'cuadrícula, {size}, {who}: sigue apagada al volver', not s.page.evaluate(labels), s.page.evaluate(labels))
        s.close(f'cuadrícula, {size}, {who}')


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
    parts.update({'recorrido': (journey,), 'posicion': (position,), 'fallas': (failures,), 'sin-webgl': (no_webgl,),
                  'reintentos': (reopen,), 'posicion-vieja': (old_position,), 'seguir': (follow,), 'compartir': (sharing,), 'creditos': (credits,), 'cuadricula': (grid,)})
    if response.ok:
        m = response.json()
        parts.update({'avisos': (notices, m), 'otro-dia': (other_day, m), 'detenido': (stalled, m), 'version-nueva': (republished, m),
                      'sin-corriente': (blank_currents, m)})
    wanted = args.partes.split(',') if args.partes else list(parts)
    check('partes conocidas', set(wanted) <= set(parts), sorted(parts))
    for name in wanted:
        if name in parts:
            fn, *extra = parts[name]
            run(name, fn, browser, *extra)
    browser.close()

print(f'\n{len(failed)} fallas' if failed else '\nTodo bien')
sys.exit(1 if failed else 0)
