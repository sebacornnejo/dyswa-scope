"""Archivos listos para la web y su índice.

almacen/data/<AAAAMMDD>/<capa>.<huella>.bin   lo que se publica
almacen/indice.json                           {"capas": {capa: {dia: FileRef}}, "remolinos": {dia: FileRef}, "avisos": {clave: Notice},
                                              "produccion": {dia: versión del mapa de altimetría con que se calculó}}
Varios procesos pueden agregar a la vez: el índice se modifica con candado y se reemplaza de forma atómica."""
import contextlib, datetime as D, fcntl, gzip, json, os
import codec

RAIZ = os.path.abspath(os.environ.get('SPASSO_REMOTO_ALMACEN') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'almacen'))
DATA, INDICE = os.path.join(RAIZ, 'data'), os.path.join(RAIZ, 'indice.json')

def leer():
    try:
        with open(INDICE, encoding='utf-8') as h: return json.load(h)
    except FileNotFoundError: return dict(capas={}, remolinos={}, avisos={})

@contextlib.contextmanager
def indice():
    """with indice() as i: ... modifica y guarda"""
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(RAIZ, '.candado'), 'w') as c:
        fcntl.flock(c, fcntl.LOCK_EX); i = leer(); yield i
        with open(INDICE+'.tmp', 'w', encoding='utf-8') as h: json.dump(i, h, ensure_ascii=False, indent=1, sort_keys=True)
        os.replace(INDICE+'.tmp', INDICE)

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
