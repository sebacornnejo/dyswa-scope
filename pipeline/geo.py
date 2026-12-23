"""Mapa base estático: costa (GSHHG), isobatas de 200 y 1000 m y profundidad (GEBCO 2026), y lugares.
Se corre una sola vez, con un entorno que tenga shapely:  python geo.py GEBCO.nc carpeta_gshhs web/public/geo destino_datos"""
import json, os, sys
import numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from netCDF4 import Dataset
from scipy.ndimage import label, uniform_filter
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union
import codec
W, S, E, N = -71., -59., -42., -32.8
gebco, gshhs, geo, datos = sys.argv[1:5]
marco = box(W-3, S-2, E+3, N+2)            # costa detallada
lejos = box(W-32, S-14, E+34, N+22)        # contexto alrededor, más simple

def leer(res, caja):
    """polígonos de tierra del formato de Basemap"""
    meta = [l.split() for l in open(f'{gshhs}/gshhsmeta_{res}.dat')]
    with open(f'{gshhs}/gshhs_{res}.dat', 'rb') as f:
        for m in meta:
            tipo, area, n, sur, norte, ini, nb = int(m[0]), float(m[1]), int(m[2]), float(m[3]), float(m[4]), int(m[5]), int(m[6])
            if tipo > 1 or norte < caja.bounds[1] or sur > caja.bounds[3] or area < (1. if caja is marco else 60.): continue
            f.seek(ini); xy = np.frombuffer(f.read(nb), '<f4').reshape(-1, 2).astype('f8')
            for d in (0, -360):
                q = xy+[d, 0]
                if q[:, 0].max() < caja.bounds[0] or q[:, 0].min() > caja.bounds[2]: continue
                p = Polygon(q).buffer(0).intersection(caja)
                if not p.is_empty: yield p
r = lambda c, k=3: [[round(x, k), round(y, k)] for x, y in c]
cerca = unary_union(list(leer('h', marco))).simplify(.004, preserve_topology=True)
tierra = unary_union([cerca, unary_union(list(leer('i', lejos))).simplify(.04, preserve_topology=True).difference(marco)])
partes = [p for p in getattr(tierra, 'geoms', [tierra]) if p.area > 2e-4]
fc = dict(type='FeatureCollection', features=[dict(type='Feature', properties={}, geometry=dict(type='Polygon',
     coordinates=[r(p.exterior.coords)]+[r(i.coords) for i in p.interiors if Polygon(i).area > 1e-3])) for p in partes])
os.makedirs(geo, exist_ok=True)
sep = dict(separators=(',', ':'), ensure_ascii=False)
# land.json: un polígono por elemento; cada anillo son diferencias [dx, dy, dx, dy...] en milésimas de grado (pesa la mitad)
def compacto(anillo):
    q = np.round(np.asarray(anillo)*1000).astype(int)
    return np.diff(q, axis=0, prepend=[[0, 0]]).ravel().tolist()
json.dump([[compacto(r) for r in f['geometry']['coordinates']] for f in fc['features']], open(f'{geo}/land.json', 'w'), **sep)
with Dataset(gebco) as d:
    lon, lat = d['lon'][:].data, d['lat'][:].data
    i = np.where((lon > W-1) & (lon < E+1))[0]; j = np.where((lat > S-1) & (lat < N+1))[0]
    z = d['z'][j[0]:j[-1]+1, i[0]:i[-1]+1].astype('f4').filled(0); lon, lat = lon[i], lat[j]
# La de 200 m es la frontera de los ingresos: sale del mismo fondo que usa calcular.py (15", sin pozos cerrados de la plataforma)
with np.load(f'{datos}/../gebco_abierto.npz') as d: flon, flat, abierto = d['lon'], d['lat'], d['z'].astype('f4')
k = 4; ny, nx = z.shape[0]//k*k, z.shape[1]//k*k      # 1 minuto de arco
m = z[:ny, :nx].reshape(ny//k, k, nx//k, k).mean((1, 3)); x, y = lon[:nx].reshape(-1, k).mean(1), lat[:ny].reshape(-1, k).mean(1)
iso = {}
for prof, tol, largo, (cx, cy, q) in ((200, .003, .35, (flon, flat, uniform_filter(abierto, 5))), (1000, .015, 1.2, (x, y, uniform_filter(m, 3)))):
    c = plt.contour(cx, cy, q, levels=[-prof]); iso[prof] = []
    for s in c.allsegs[0]:
        l = LineString(s).intersection(box(W-1, S-1, E+1, N+1)) if len(s) > 3 else None
        if l is None or l.length < largo: continue
        iso[prof] += [compacto(p.simplify(tol).coords) for p in getattr(l, 'geoms', [l])]
json.dump(iso, open(f'{geo}/isobaths.json', 'w'), **sep)
# profundidad a 0.05 grados: promedio del agua de cada celda
gx, gy = np.arange(W+.025, E, .05), np.arange(S+.025, N, .05)
ix, iy = np.floor((lon-W)/.05).astype(int), np.floor((lat-S)/.05).astype(int); ox, oy = (ix >= 0) & (ix < gx.size), (iy >= 0) & (iy < gy.size)
b = (iy[oy][:, None]*gx.size+ix[ox][None]).ravel(); v = z[np.ix_(oy, ox)].ravel(); mar = v < 0
n = np.bincount(b, minlength=gx.size*gy.size); nm = np.bincount(b[mar], minlength=n.size); sm = np.bincount(b[mar], -v[mar], minlength=n.size)
p = np.where(nm > .4*n, sm/np.maximum(nm, 1), np.nan).reshape(gy.size, gx.size)
rel, nb = codec.guardar(datos, 'fijo', 'profundidad', codec.codificar('bathy', '2026-01-01', gx, gy, [('depth', p, 'l20', (0, 6500))]))
json.dump(dict(f=rel, b=nb), open(f'{datos}/fijo/bathy.json', 'w'))
L = [('Buenos Aires', -58.38, -34.6, 1, 'city', 'left'), ('Montevideo', -56.19, -34.9, 1, 'port', 'right'), ('Mar del Plata', -57.53, -38.04, 1, 'port', 'left'),
     ('Bahía Blanca', -62.1, -38.79, 2, 'port', 'left'), ('Puerto Madryn', -65.03, -42.77, 1, 'port', 'left'), ('Rawson', -65.05, -43.33, 3, 'port', 'left'),
     ('Comodoro Rivadavia', -67.47, -45.86, 1, 'port', 'left'), ('Puerto Deseado', -65.9, -47.75, 2, 'port', 'left'), ('Puerto San Julián', -67.71, -49.31, 3, 'port', 'left'),
     ('Río Gallegos', -69.2, -51.62, 2, 'port', 'left'), ('Ushuaia', -68.3, -54.81, 1, 'port', 'left'), ('Río Grande', -67.7, -53.79, 3, 'city', 'left'),
     ('Puerto Argentino', -57.85, -51.69, 2, 'port', 'right'), ('Quequén', -58.7, -38.57, 3, 'port', 'left'), ('San Antonio Oeste', -64.95, -40.73, 3, 'port', 'left'),
     ('Punta del Este', -54.95, -34.96, 2, 'port', 'right'), ('La Paloma', -54.15, -34.66, 3, 'port', 'right')]
lug = [dict(name=a, lon=o, lat=t, rank=k, kind=c, side=s) for a, o, t, k, c, s in L]
lug += [dict(name='Islas Malvinas', lon=-59.3, lat=-51.75, rank=1, kind='island', en='Malvinas Islands'), dict(name='Isla de los Estados', lon=-64.2, lat=-54.8, rank=2, kind='island'),
        dict(name='Banco Burdwood', lon=-59.5, lat=-54.3, rank=2, kind='sea', en='Burdwood Bank'), dict(name='Golfo San Jorge', lon=-66.3, lat=-46.2, rank=2, kind='sea', en='San Jorge Gulf'),
        dict(name='Golfo San Matías', lon=-64.2, lat=-41.6, rank=2, kind='sea', en='San Matías Gulf'), dict(name='Río de la Plata', lon=-56.9, lat=-35.2, rank=2, kind='sea'),
        dict(name='Océano Atlántico Sur', lon=-49.5, lat=-46.5, rank=1, kind='sea', en='South Atlantic Ocean')]
json.dump(lug, open(f'{geo}/places.json', 'w'), indent=0, ensure_ascii=False)
import gzip
print(len(partes), 'polígonos,', sum(map(len, iso.values())), 'tramos de isobata; gzip KB:', {f: round(len(gzip.compress(open(f'{geo}/{f}', 'rb').read()))/1024) for f in sorted(os.listdir(geo)) if f.endswith('.json')}, 'profundidad', nb//1024, 'KB')
