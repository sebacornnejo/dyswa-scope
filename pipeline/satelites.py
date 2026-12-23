"""Clorofila satelital L2 casi en tiempo real (NASA OB.DAAC), grillada por día (entorno "spasso").

    satelites.py --desde AAAA-MM-DD --hasta AAAA-MM-DD [--sensores pace,viirs,olci] [--rehacer]

Las credenciales de Earthdata las resuelve requests al redirigir; acá no se leen.
Las direcciones firmadas no se escriben nunca en el registro: de los errores solo se informa el tipo.
trabajo/sat/<sensor>/AAAAMMDD.npz guarda suma y cuenta de log10(chl) y los gránulos ya incorporados."""
import argparse, datetime as D, fcntl, itertools, logging, os, resource, shutil, sys, threading, time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
os.environ.setdefault('HDF5_USE_FILE_LOCKING', 'FALSE')
sys.dont_write_bytecode = True
import numpy as np
import requests
from netCDF4 import Dataset
from scipy.ndimage import convolve
import almacen, codec

AQUI = os.path.dirname(os.path.abspath(__file__))
TRABAJO = os.path.abspath(os.environ.get('SPASSO_REMOTO_SAT') or os.path.join(AQUI, '..', 'trabajo', 'sat'))
GEBCO = os.environ.get('SPASSO_REMOTO_GEBCO') or os.path.join(AQUI, '..', '..', 'SPASSO_SWA', 'Data', 'BATHY', 'GEBCO_2026_ATLSO.nc')
CMR = os.environ.get('SPASSO_REMOTO_CMR') or 'https://cmr.earthdata.nasa.gov/search/granules.json'
ORIGEN = 'https://obdaac-tea.earthdatacloud.nasa.gov/'
SERVIDOR = os.environ.get('SPASSO_REMOTO_OBDAAC') or ORIGEN            # solo para probar fallas de red

SENSORES = dict(
    pace=('PACE', ['PACE_OCI_L2_BGC_NRT']),
    viirs=('VIIRS', ['VIIRSJ1_L2_OC_NRT', 'VIIRSJ2_L2_OC_NRT']),
    olci=('Sentinel-3', ['OLCIS3A_L2_ERR_OC_NRT', 'OLCIS3B_L2_ERR_OC_NRT']))
# los que excluye la NASA en sus mapas L3 de clorofila (atributo l2_flag_names de los L3m)
BANDERAS = ('ATMFAIL LAND HIGLINT HILT HISATZEN STRAYLIGHT CLDICE COCCOLITH HISOLZEN LOWLW CHLFAIL NAVWARN NAVFAIL '
            'MAXAERITER CHLWARN ATMWARN FILTER').split()

W, S, E, N = -71., -59., -42., -32.8
PASO, K = 0.02, 4                                       # detalle; la liviana junta K x K celdas (0.08)
NX, NY = int((E-W)/(PASO*K)+1e-6)*K, int((N-S)/(PASO*K)+1e-6)*K
LON, LAT = W+PASO*(np.arange(NX)+.5), S+PASO*(np.arange(NY)+.5)
LONL, LATL = LON.reshape(-1, K).mean(1), LAT.reshape(-1, K).mean(1)
LIMITES = (0.02, 60)

PARALELO, EN_DISCO = 4, 6                               # descargas a la vez y L2 sin borrar como máximo
INTENTOS, ESPERAS, TOPE_ARCHIVO = 3, (5, 30), 900       # s
LIBRE_MINIMO = 2e9
GUARDAR_CADA = 5
RETENCION = 6                                           # días de acumulados


def log(*t):
    print(D.datetime.now(D.timezone.utc).strftime('%H:%M:%S'), *t, flush=True)


class Falla(Exception):
    """Error ya depurado: el mensaje no lleva direcciones."""


def motivo(e):
    r = getattr(e, 'response', None)
    return str(e) if isinstance(e, Falla) else f'HTTP {r.status_code}' if r is not None else type(e).__name__


def insistir(fn):
    for i in range(INTENTOS):
        try:
            return fn()
        except Exception as e:
            r = getattr(e, 'response', None)
            if i == INTENTOS-1 or (r is not None and r.status_code in (401, 403, 404)):
                raise Falla(motivo(e)) from None
            time.sleep(ESPERAS[min(i, len(ESPERAS)-1)])


# ------------------------------------------------------------------ búsqueda

def buscar(colecciones, desde, hasta):
    """Gránulos de las colecciones que tocan la región entre dos instantes."""
    out = []
    for col in colecciones:
        siguiente = {}
        while True:
            def pedir():
                r = requests.get(CMR, params=dict(short_name=col, bounding_box=f'{W},{S},{E},{N}', temporal=f'{desde},{hasta}', page_size=200),
                                 headers=siguiente, timeout=(20, 60))
                r.raise_for_status()
                return r.json()['feed']['entry'], r.headers.get('CMR-Search-After')
            pagina, resto = insistir(pedir)
            for g in pagina:
                url = next((x['href'] for x in g.get('links', []) if x['href'].startswith(ORIGEN) and x['href'].endswith('.nc')), None)
                if url:
                    out.append(dict(nombre=g['title'], url=SERVIDOR+url[len(ORIGEN):], ini=g['time_start'], fin=g.get('time_end') or g['time_start'],
                                    marca=g.get('day_night_flag', '')))
            if not resto or not pagina:
                break
            siguiente = {'CMR-Search-After': resto}
    return out


def hora(t):
    return D.datetime.strptime(t[:19], '%Y-%m-%dT%H:%M:%S')


def de_dia(g, limite=80.):
    """Falso si en toda la región el sol está bajo durante el gránulo (CMR marca "BOTH" muchos sin clorofila útil)."""
    if g['marca'] == 'NIGHT':
        return False
    a, b = hora(g['ini']), hora(g['fin'])
    lon, lat = np.meshgrid(np.linspace(W, E, 7), np.radians(np.linspace(S, N, 7)))
    for t in (a, a+(b-a)/2, b):
        dec = np.radians(-23.44*np.cos(2*np.pi*(t.timetuple().tm_yday+10)/365.25))
        h = np.radians((t.hour+t.minute/60-12)*15+lon)
        if (np.sin(lat)*np.sin(dec)+np.cos(lat)*np.cos(dec)*np.cos(h)).max() > np.cos(np.radians(limite)):
            return True
    return False


def del_dia(colecciones, dia):
    todos = buscar(colecciones, f'{dia}T00:00:00Z', f'{dia}T23:59:59Z')
    return sorted((g for g in todos if g['ini'][:10] == dia and de_dia(g)), key=lambda g: g['nombre'])


# ------------------------------------------------------------------ descarga

local = threading.local()


def bajar(g, carpeta):
    destino = os.path.join(carpeta, g['nombre'])
    if not hasattr(local, 'sesion'):
        local.sesion = requests.Session()

    def una():
        if shutil.disk_usage(carpeta).free < LIBRE_MINIMO:
            raise Falla('disco casi lleno')
        limite, n = time.monotonic()+TOPE_ARCHIVO, 0
        with local.sesion.get(g['url'], stream=True, timeout=(30, 60)) as r:
            r.raise_for_status()
            total = int(r.headers.get('Content-Length', 0))
            with open(destino+'.part', 'wb') as h:
                for trozo in r.iter_content(1 << 20):
                    h.write(trozo)
                    n += len(trozo)
                    if time.monotonic() > limite:
                        raise Falla('tiempo agotado')
        if not total or n != total:
            raise Falla(f'tamaño {n} distinto de {total}')
        os.replace(destino+'.part', destino)
        return destino, n
    try:
        return insistir(una)
    finally:
        if os.path.exists(destino+'.part'):
            os.remove(destino+'.part')


# ------------------------------------------------------------------ grillado

class Acumulado:
    def __init__(self):
        self.s, self.n = np.zeros(NY*NX), np.zeros(NY*NX, 'u4')
        self.visto = np.zeros(NY*NX, bool)          # celdas donde cayó algún píxel, sirva o no
        self.nombres = set()

    @classmethod
    def abrir(cls, ruta):
        a = cls()
        if os.path.exists(ruta):
            try:
                with np.load(ruta) as d:
                    if tuple(d['grilla']) == (NY, NX):
                        i = d['i']
                        a.s[i], a.n[i] = d['s'], d['n']
                        a.visto = np.unpackbits(d['visto'], count=NY*NX).astype(bool)
                        a.nombres = set(d['nombres'].tolist())
            except Exception as e:
                log(f'acumulado ilegible, se rehace: {os.path.basename(ruta)} ({type(e).__name__})')
                return cls()
        return a

    def guardar(self, ruta):
        i = np.flatnonzero(self.n)
        with open(ruta+'.part', 'wb') as h:
            np.savez_compressed(h, grilla=(NY, NX), i=i.astype('i4'), s=self.s[i].astype('f4'), n=self.n[i], visto=np.packbits(self.visto),
                                nombres=np.array(sorted(self.nombres), 'U100'))
        os.replace(ruta+'.part', ruta)

    def sumar(self, otro):
        self.s += otro.s
        self.n += otro.n
        self.visto |= otro.visto

    def granulo(self, ruta):
        with Dataset(ruta) as d:
            g, nav = d['geophysical_data'], d['navigation_data']
            d.set_auto_mask(False)
            lat, lon = nav['latitude'][:], nav['longitude'][:]
            dentro = (lat >= S) & (lat < S+NY*PASO) & (lon >= W) & (lon < W+NX*PASO)
            filas = np.flatnonzero(dentro.any(1))
            if not filas.size:
                return 0
            corte = slice(filas[0], filas[-1]+1)
            lat, lon, dentro = lat[corte], lon[corte], dentro[corte]
            var = g['l2_flags']
            bits = dict(zip(var.flag_meanings.split(), np.asarray(var.flag_masks).astype('i8') & 0xffffffff))
            if 'CLDICE' not in bits or 'LAND' not in bits:
                raise Falla('banderas L2 desconocidas')
            flags = var[corte, :].astype('i8') & 0xffffffff
            chl = g['chlor_a'][corte, :]
        malas = 0
        for b in BANDERAS:
            malas |= int(bits.get(b, 0))
        celda = np.floor((lat[dentro]-S)/PASO).astype('i8').clip(0, NY-1)*NX + np.floor((lon[dentro]-W)/PASO).astype('i8').clip(0, NX-1)
        flags, chl = flags[dentro], chl[dentro]
        self.visto[celda[(flags & int(bits.get('BOWTIEDEL', 0))) == 0]] = True
        ok = ((flags & malas) == 0) & np.isfinite(chl) & (chl > 0)
        if ok.any():
            self.s += np.bincount(celda[ok], np.log10(chl[ok].astype('f8')), NY*NX)
            self.n += np.bincount(celda[ok], minlength=NY*NX).astype('u4')
        return int(ok.sum())


def mar_detalle():
    """Celdas de la grilla de detalle con más de la mitad de agua según GEBCO."""
    cache = os.path.join(TRABAJO, f'mar_{NY}x{NX}.npy')
    try:
        return np.unpackbits(np.load(cache), count=NY*NX).astype(bool).reshape(NY, NX)
    except (OSError, ValueError, EOFError):
        pass                                            # todavía no existe o quedó dañado: se hace
    if os.path.exists(GEBCO):
        with Dataset(GEBCO) as d:
            d.set_auto_mask(False)
            lon, lat = d['lon'][:], d['lat'][:]
            i, j = np.flatnonzero((lon > W) & (lon < W+NX*PASO)), np.flatnonzero((lat > S) & (lat < S+NY*PASO))
            z = d['z'][j[0]:j[-1]+1, i[0]:i[-1]+1]
        ix = np.floor((lon[i]-W)/PASO).astype(int).clip(0, NX-1)
        iy = np.floor((lat[j]-S)/PASO).astype(int).clip(0, NY-1)
        b = (iy[:, None]*NX+ix[None]).ravel()
        total = np.bincount(b, minlength=NY*NX)
        mar = (np.bincount(b[z.ravel() < 0], minlength=NY*NX) > .5*total).reshape(NY, NX)
    else:
        import json
        with open(os.path.join(almacen.DATA, 'fijo/bathy.json')) as h:
            rel = json.load(h)['f']
        with open(os.path.join(almacen.DATA, rel), 'rb') as h:
            m, b = codec.decodificar(h.read())
        ix = np.round((LON-m['lon0'])/m['dlon']).astype(int).clip(0, m['nx']-1)
        iy = np.round((LAT-m['lat0'])/m['dlat']).astype(int).clip(0, m['ny']-1)
        mar = np.isfinite(b['depth'][np.ix_(iy, ix)])
    np.save(cache, np.packbits(mar))
    return mar


def mapas(a, mar):
    """(liviana, detalle, cobertura %) en mg/m3 con NaN sin dato; filas de sur a norte."""
    s, n = a.s.reshape(NY, NX)*mar, a.n.reshape(NY, NX)*mar
    bloques = lambda v: v.reshape(NY//K, K, NX//K, K).sum((1, 3))
    nl, marl = bloques(n), bloques(mar.astype(int)) > K*K/2
    liviana = np.where((nl > 0) & marl, 10**(bloques(s)/np.maximum(nl, 1)), np.nan)
    t = np.where(n > 0, s/np.maximum(n, 1), 0.)
    # hueco de barrido: ningún píxel cayó ahí (una nube sí deja píxeles, descartados) y entre los vecinos observados mandan los datos.
    # Con 4 vecinos se cierra el damero del borde de la pasada sin ensancharla.
    anillo = np.ones((3, 3))
    anillo[1, 1] = 0
    contar = lambda m: convolve(m.astype('f8'), anillo, mode='constant')
    visto = a.visto.reshape(NY, NX)
    vecinos = contar(n > 0)
    hueco = mar & (n == 0) & ~visto & (vecinos >= 4) & (vecinos > contar(visto & (n == 0) & mar))
    t[hueco] = convolve(t, anillo, mode='constant')[hueco]/vecinos[hueco]
    detalle = np.where((n > 0) | hueco, 10**t, np.nan)
    return liviana, detalle, 100*np.isfinite(liviana[marl]).mean()


def publicar(capa, dia, a, mar):
    if not (a.n.reshape(NY, NX)*mar).any():
        return
    liviana, detalle, cov = mapas(a, mar)
    ref = almacen.agregar(capa, dia, LONL, LATL, [('chl', liviana, 'log10', LIMITES)], hd=(LON, LAT, [('chl', detalle, 'log10', LIMITES)]), cov=cov)
    log(f"{capa} {dia}: cobertura {cov:.1f} %, {ref['b']/1024:.0f} KB, detalle {ref['hd']['b']/1024:.0f} KB")


# ------------------------------------------------------------------ un sensor

def acumulado_de(sensor, dia):
    return os.path.join(TRABAJO, sensor, dia.replace('-', '')+'.npz')


def procesar_dia(sensor, dia, rehacer):
    """Baja e incorpora lo que falte. Devuelve (acumulado, gránulos incorporados ahora, fallas)."""
    ruta = acumulado_de(sensor, dia)
    granulos = del_dia(SENSORES[sensor][1], dia)
    a = Acumulado() if rehacer else Acumulado.abrir(ruta)
    faltan = [g for g in granulos if g['nombre'] not in a.nombres]
    log(f'{sensor} {dia}: {len(granulos)} gránulos de día, {len(faltan)} nuevos')
    nuevos = fallas = octetos = 0
    carpeta = os.path.join(TRABAJO, 'l2', sensor)
    os.makedirs(carpeta, exist_ok=True)
    t0 = time.monotonic()
    with ThreadPoolExecutor(PARALELO) as pool:
        cola, curso = iter(faltan), {}
        while True:
            for g in itertools.islice(cola, EN_DISCO-len(curso)):
                curso[pool.submit(bajar, g, carpeta)] = g
            if not curso:
                break
            for f in wait(curso, return_when=FIRST_COMPLETED).done:
                g, archivo = curso.pop(f), None
                try:
                    archivo, n = f.result()
                    octetos += n
                    a.granulo(archivo)
                    a.nombres.add(g['nombre'])
                    nuevos += 1
                    if nuevos % GUARDAR_CADA == 0:
                        a.guardar(ruta)
                except Exception as e:
                    fallas += 1
                    log(f"{sensor}: falló {g['nombre']} ({motivo(e)})")
                finally:
                    if archivo and os.path.exists(archivo):
                        os.remove(archivo)
    if nuevos:
        a.guardar(ruta)
        log(f'{sensor} {dia}: {nuevos} incorporados, {octetos/1e6:.0f} MB en {time.monotonic()-t0:.0f} s')
    return a, nuevos, fallas


def correr(sensor, dias, rehacer, mar):
    """Devuelve True si el sensor quedó utilizable."""
    os.makedirs(os.path.join(TRABAJO, sensor), exist_ok=True)
    cambiados, fallas, buscados, total = set(), 0, 0, 0
    for dia in dias:
        # sin acumulado por antiguo y ya publicado: se da por cerrado en vez de volver a bajarlo
        if not rehacer and dia < limite_retencion() and almacen.tiene(sensor, dia) and not os.path.exists(acumulado_de(sensor, dia)):
            buscados += 1
            continue
        try:
            a, nuevos, f = procesar_dia(sensor, dia, rehacer)
        except Exception as e:
            log(f'{sensor} {dia}: no se pudo ({motivo(e)})')
            fallas += 1
            continue
        buscados += 1
        fallas += f
        total += nuevos
        if nuevos:
            cambiados.add(dia)
        if nuevos or not almacen.tiene(sensor, dia):
            publicar(sensor, dia, a, mar)

    # un día que se completa también cambia los compuestos de los dos siguientes
    corre = lambda d, k: (D.date.fromisoformat(d)+D.timedelta(days=k)).isoformat()
    afectados = set(dias) | {corre(d, k) for d in cambiados for k in (1, 2) if os.path.exists(acumulado_de(sensor, corre(d, k)))}
    for dia in sorted(afectados):
        tres = [corre(dia, -k) for k in (0, 1, 2)]
        perdido = any(almacen.tiene(sensor, d) and not os.path.exists(acumulado_de(sensor, d)) for d in tres)
        if almacen.tiene(sensor+'3', dia) and (perdido or not cambiados & set(tres)):
            continue
        suma = Acumulado()
        for d in tres:
            suma.sumar(Acumulado.abrir(acumulado_de(sensor, d)))
        publicar(sensor+'3', dia, suma, mar)

    estado(sensor, fallas, mar)
    return buscados > 0 and (not fallas or total > 0)


def fuente(sensor):
    return f'NASA OB.DAAC · {SENSORES[sensor][0]}'


def estado(sensor, fallas, mar):
    """Enciende o apaga el aviso del sensor; manda el problema más grave."""
    colecciones = SENSORES[sensor][1]
    clave, comun = 'sat-'+sensor, dict(capas=[sensor, sensor+'3'], fuente=fuente(sensor))
    publicados = almacen.leer()['capas'].get(sensor, {})
    ultimo = max(publicados, default=None)
    hoy = D.datetime.now(D.timezone.utc).date()
    try:
        recientes = buscar(colecciones, f'{hoy-D.timedelta(days=10)}T00:00:00Z', f'{hoy}T23:59:59Z')
        fuente_al = max((g['ini'][:10] for g in recientes if de_dia(g)), default=None)
    except Exception as e:
        log(f'{sensor}: no se pudo consultar lo último publicado ({motivo(e)})')
        almacen.avisar(clave, 'download', ultimo=ultimo, **comun)
        return
    if fallas:
        almacen.avisar(clave, 'download', ultimo=ultimo, **comun)
    elif not fuente_al or (hoy-D.date.fromisoformat(fuente_al)).days > 2:
        almacen.avisar(clave, 'stale', ultimo=fuente_al or ultimo, **comun)
    else:
        # hoy no cuenta: faltan pasadas
        cerrados = sorted(f for f in os.listdir(os.path.join(TRABAJO, sensor)) if f.endswith('.npz') and f[:8] < hoy.strftime('%Y%m%d'))
        a = Acumulado.abrir(os.path.join(TRABAJO, sensor, cerrados[-1])) if cerrados else None
        if a and a.nombres and mapas(a, mar)[2] < 2:
            d = cerrados[-1]
            almacen.avisar(clave, 'cloudy', nivel='info', ultimo=f'{d[:4]}-{d[4:6]}-{d[6:8]}', **comun)
        else:
            almacen.avisar(clave)


def limite_retencion():
    return (D.datetime.now(D.timezone.utc).date()-D.timedelta(days=RETENCION)).isoformat()


def limpiar():
    lim = limite_retencion().replace('-', '')
    for sensor in SENSORES:
        carpeta = os.path.join(TRABAJO, sensor)
        for f in os.listdir(carpeta) if os.path.isdir(carpeta) else []:
            if f.endswith('.part') or f[:8] < lim:
                os.remove(os.path.join(carpeta, f))


def main():
    p = argparse.ArgumentParser(description='Clorofila satelital diaria')
    p.add_argument('--desde', required=True, type=D.date.fromisoformat)
    p.add_argument('--hasta', required=True, type=D.date.fromisoformat)
    p.add_argument('--sensores', default=','.join(SENSORES))
    p.add_argument('--rehacer', action='store_true')
    a = p.parse_args()
    sensores = a.sensores.split(',')
    if set(sensores)-set(SENSORES) or a.hasta < a.desde:
        p.error('sensores o fechas no válidos')
    logging.getLogger('urllib3').setLevel(logging.CRITICAL)        # sus advertencias incluyen direcciones
    os.makedirs(TRABAJO, exist_ok=True)
    candado = open(os.path.join(TRABAJO, '.candado'), 'w')
    try:
        fcntl.flock(candado, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log('ya hay otra corrida en curso')
        return 1
    shutil.rmtree(os.path.join(TRABAJO, 'l2'), ignore_errors=True)
    t0 = time.monotonic()
    dias = [(a.desde+D.timedelta(days=k)).isoformat() for k in range((a.hasta-a.desde).days+1)]
    mar = mar_detalle()
    bien = []
    for sensor in sensores:
        try:
            if correr(sensor, dias, a.rehacer, mar):
                bien.append(sensor)
        except Exception as e:
            log(f'{sensor}: error inesperado ({motivo(e)})')
            almacen.avisar('sat-'+sensor, 'download', capas=[sensor, sensor+'3'], fuente=fuente(sensor))
    limpiar()
    shutil.rmtree(os.path.join(TRABAJO, 'l2'), ignore_errors=True)
    log(f"fin: {time.monotonic()-t0:.0f} s, memoria máxima {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024:.0f} MB; bien: {','.join(bien) or 'ninguno'}")
    return 0 if bien else 1


if __name__ == '__main__':
    sys.exit(main())
