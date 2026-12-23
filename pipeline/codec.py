"""Formato de los campos publicados (lo lee web/src/data/codec.ts).

gzip( uint32 LE largo de cabecera | cabecera JSON | bandas uint8 )
Cada banda es ny*nx bytes, fila 0 al norte, con diferencia horizontal módulo 256 (comprime mejor).
0 = sin dato; 1..255 = min..max en el espacio transformado (lin, log10, l20 = ln(1+v/20)).
"""
import gzip, hashlib, json, os, struct
import numpy as np

TF = {'lin': lambda v: v, 'log10': lambda v: np.log10(np.maximum(v, 1e-6)), 'l20': lambda v: np.log1p(np.maximum(v, 0)/20)}
INV = {'lin': lambda t: t, 'log10': lambda t: 10**t, 'l20': lambda t: 20*np.expm1(t)}

def cuantizar(z, tf='lin', lim=None):
    """z con NaN donde no hay dato. lim: rango físico fijo; si falta, el del propio campo."""
    t = TF[tf](np.asarray(z, 'f8')); ok = np.isfinite(z) & np.isfinite(t)
    if lim: lo, hi = (float(x) for x in TF[tf](np.asarray(lim, 'f8')))
    elif ok.any(): lo, hi = float(t[ok].min()), float(t[ok].max())
    else: lo, hi = 0., 1.
    if hi-lo < 1e-9: hi = lo+1e-9
    q = np.zeros(t.shape, 'u1'); q[ok] = np.round(1+np.clip((t[ok]-lo)/(hi-lo), 0, 1)*254).astype('u1')
    return q, lo, hi

def codificar(ident, dia, lon, lat, bandas):
    """bandas: [(nombre, z[lat, lon], tf, lim)]. Devuelve los bytes comprimidos."""
    lon, lat = np.asarray(lon, 'f8'), np.asarray(lat, 'f8')
    al_norte = lat[0] < lat[-1]
    if al_norte: lat = lat[::-1]
    dx, dy = (lon[-1]-lon[0])/(lon.size-1), (lat[-1]-lat[0])/(lat.size-1)
    if np.abs(np.diff(lon)-dx).max() > abs(dx)*.02 or np.abs(np.diff(lat)-dy).max() > abs(dy)*.02: raise ValueError(f'{ident}: grilla no regular')
    meta, cuerpo = [], b''
    for nombre, z, tf, lim in bandas:
        z = np.ma.filled(np.ma.asarray(z, 'f8'), np.nan)
        if z.shape != (lat.size, lon.size): raise ValueError(f'{ident}/{nombre}: {z.shape} no es {(lat.size, lon.size)}')
        q, lo, hi = cuantizar(z[::-1] if al_norte else z, tf, lim)
        meta.append(dict(name=nombre, min=round(lo, 7), max=round(hi, 7), tf=tf))
        cuerpo += np.diff(q, axis=1, prepend=np.uint8(0)).astype('u1').tobytes()
    cab = json.dumps(dict(id=ident, day=dia, nx=int(lon.size), ny=int(lat.size), lon0=round(float(lon[0]), 6), lat0=round(float(lat[0]), 6),
                          dlon=round(float(dx), 9), dlat=round(float(dy), 9), bands=meta), separators=(',', ':')).encode()
    return gzip.compress(struct.pack('<I', len(cab))+cab+cuerpo, 9, mtime=0)

def decodificar(b):
    """Inversa de codificar: (cabecera, {banda: z[lat norte->sur, lon]})"""
    b = gzip.decompress(b); n = struct.unpack('<I', b[:4])[0]; m = json.loads(b[4:4+n]); p = 4+n; out = {}
    for k in m['bands']:
        q = np.cumsum(np.frombuffer(b, 'u1', m['nx']*m['ny'], p).reshape(m['ny'], m['nx']), axis=1, dtype='u1').astype('f8'); p += m['nx']*m['ny']
        out[k['name']] = np.where(q == 0, np.nan, INV[k['tf']](k['min']+(q-1)/254*(k['max']-k['min'])))
    return m, out

def escribir(f, b):
    """Atómico y a prueba de cortes de luz: o queda entero o queda el anterior."""
    with open(f+'.tmp', 'wb') as h: h.write(b); h.flush(); os.fsync(h.fileno())
    os.replace(f+'.tmp', f)

def guardar(raiz, carpeta, nombre, b, ext='bin'):
    """Escribe con huella en el nombre, de forma atómica. Devuelve (ruta relativa, bytes)."""
    rel = f'{carpeta}/{nombre}.{hashlib.sha256(b).hexdigest()[:10]}.{ext}'; f = os.path.join(raiz, rel)
    os.makedirs(os.path.dirname(f), exist_ok=True)
    if not os.path.exists(f) or os.path.getsize(f) != len(b): escribir(f, b)
    return rel, len(b)
