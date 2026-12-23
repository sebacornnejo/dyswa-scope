"""Archivos listos para la web y su índice.

almacen/data/<AAAAMMDD>/<capa>.<huella>.bin   lo que se publica
almacen/indice.json                           {"capas": {capa: {dia: FileRef}}, "remolinos": {dia: FileRef}, "avisos": {clave: Notice},
                                              "produccion": {dia: versión del mapa de altimetría con que se calculó}}
Varios procesos pueden agregar a la vez: el índice se modifica con candado y se reemplaza de forma atómica."""
import contextlib, datetime as D, fcntl, gzip, hashlib, json, os
import codec

RAIZ = os.path.abspath(os.environ.get('SPASSO_REMOTO_ALMACEN') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'almacen'))
DATA, INDICE = os.path.join(RAIZ, 'data'), os.path.join(RAIZ, 'indice.json')

def leer():
    """El índice; si un corte de luz lo dañó, su copia, y si no lo último publicado."""
    for f in (INDICE, INDICE+'.copia'):
        try:
            with open(f, encoding='utf-8') as h: i = json.load(h)
            if isinstance(i['capas'], dict) and isinstance(i['remolinos'], dict) and isinstance(i['avisos'], dict): return i
        except (OSError, ValueError, KeyError, TypeError): pass
    try:
        with open(os.path.join(DATA, 'manifest.json'), encoding='utf-8') as h: m = json.load(h)
        return dict(capas=m['layers'], remolinos=m['eddies'], avisos={})
    except (OSError, ValueError, KeyError): return dict(capas={}, remolinos={}, avisos={})

@contextlib.contextmanager
def indice():
    """with indice() as i: ... modifica y guarda"""
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(RAIZ, '.candado'), 'w') as c:
        fcntl.flock(c, fcntl.LOCK_EX); i = leer(); yield i
        b = json.dumps(i, ensure_ascii=False, indent=1, sort_keys=True).encode()
        codec.escribir(INDICE, b); codec.escribir(INDICE+'.copia', b)          # de a uno: un corte daña a lo sumo el que se escribe

def agregar(capa, dia, lon, lat, bandas, hd=None, cov=None):
    """Codifica y registra un campo. bandas: [(nombre, z[lat, lon], tf, lim)]; hd: (lon, lat, bandas) con más detalle."""
    car = dia.replace('-', ''); f, b = codec.guardar(DATA, car, capa, codec.codificar(capa, dia, lon, lat, bandas)); ref = dict(f=f, b=b)
    if hd: f, b = codec.guardar(DATA, car, capa+'-hd', codec.codificar(capa, dia, *hd)); ref['hd'] = dict(f=f, b=b)
    if cov is not None: ref['cov'] = round(float(cov), 1)
    with indice() as i: i['capas'].setdefault(capa, {})[dia] = ref
    return ref

def agregar_remolinos(dia, d):
    f, b = codec.guardar(DATA, dia.replace('-', ''), 'remolinos', gzip.compress(json.dumps(d, separators=(',', ':')).encode(), 9, mtime=0), 'bin')
    with indice() as i: i['remolinos'][dia] = dict(f=f, b=b)

def tiene(capa, dia):
    r = leer()['capas'].get(capa, {}).get(dia); return bool(r) and os.path.exists(os.path.join(DATA, r['f']))

def avisar(clave, code=None, capas=(), nivel='warn', fuente=None, ultimo=None):
    """Enciende el aviso `clave`; con code=None lo apaga."""
    with indice() as i:
        if code is None: i['avisos'].pop(clave, None); return
        n = dict(id=clave, level=nivel, code=code, layers=list(capas))
        if fuente: n['source'] = fuente
        if ultimo: n['last'] = ultimo
        i['avisos'][clave] = n

def revisar():
    """Compara cada archivo con la huella de su nombre. Lo dañado o perdido sale del índice y se vuelve a hacer."""
    def sano(f):
        try:
            with open(os.path.join(DATA, f), 'rb') as h: return hashlib.sha256(h.read()).hexdigest()[:10] == f.split('.')[-2]
        except OSError: return False
    mal = []
    with indice() as i:
        for nombre, g in [*i['capas'].items(), ('remolinos', i['remolinos'])]:
            for d, r in list(g.items()):
                rotos = [f for f in [r['f'], *([r['hd']['f']] if 'hd' in r else [])] if not sano(f)]
                if rotos: mal.append(f'{nombre} {d}'); del g[d]
                for f in rotos:
                    if os.path.exists(os.path.join(DATA, f)): os.remove(os.path.join(DATA, f))
    return mal

def podar(dias):
    """Saca del índice lo anterior a `dias` y borra los archivos que ya nadie usa."""
    lim = (D.datetime.now(D.timezone.utc).date()-D.timedelta(days=dias)).isoformat(); n = 0
    with indice() as i:
        for g in [*i['capas'].values(), i['remolinos']]:
            for d in [d for d in g if d < lim]: del g[d]
        i['produccion'] = {d: p for d, p in i.get('produccion', {}).items() if d >= lim}
        vivos = {r['f'] for g in [*i['capas'].values(), i['remolinos']] for r in g.values()} | {r['hd']['f'] for g in i['capas'].values() for r in g.values() if 'hd' in r}
        for c in os.listdir(DATA):
            p = os.path.join(DATA, c)
            if not (len(c) == 8 and c.isdigit()): continue          # solo carpetas AAAAMMDD
            for f in os.listdir(p):
                if f'{c}/{f}' not in vivos: os.remove(os.path.join(p, f)); n += 1
            if not os.listdir(p): os.rmdir(p)
    return n
