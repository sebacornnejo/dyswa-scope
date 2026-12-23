"""Pasa los cálculos de un día al almacén de la web (entorno "spasso").
    exportar.py campos    --dia D --origen trabajo/D        npz de calcular.py
    exportar.py producto  --capa sst|sss|chl --dia D --archivo f.nc
    exportar.py remolinos --dia D --archivo REMOLINOS.nc --csv REMOLINOS.csv"""
import argparse, csv, sys
import numpy as np
from netCDF4 import Dataset
import almacen
W, S, E, N = -71., -59., -42., -32.8
PROD = {'sst': ('analysed_sst', 'lin', lambda z: z-273.15 if np.nanmedian(z) > 100 else z), 'sss': ('sos', 'lin', lambda z: z), 'chl': ('CHL', 'log10', lambda z: z)}

def campos(dia, origen):
    esp = dict(cur=('u', 'v'), adt=('adt',), ow=('ow',), ke=('ke',), ftle=('ftle',), ret=('ret',), adv=('lat', 'lon'), intr=('t', 'lat', 'lon'))
    lim = dict(ow=(-1, 1), ke=(0, 12000), ftle=(-.05, .4), ret=(0, 15), adv=(-12, 12))      # lo demás, con el rango del campo
    tot = 0
    for capa, bs in esp.items():
        with np.load(f'{origen}/{capa}.npz') as d:
            if not np.isfinite(d[bs[0]]).any() and capa != 'intr': raise SystemExit(f'{capa}: campo vacío')
            tot += almacen.agregar(capa, dia, d['_x'], d['_y'], [(b, d[b], 'lin', lim.get(capa)) for b in bs])['b']
    print(f'{dia}: campos propios {tot//1024} KB')

def producto(capa, dia, f):
    var, tf, fn = PROD[capa]
    with Dataset(f) as d:
        lo = d['longitude' if 'longitude' in d.variables else 'lon'][:].data.astype('f8'); la = d['latitude' if 'latitude' in d.variables else 'lat'][:].data.astype('f8')
        i = np.where((lo >= W) & (lo <= E))[0]; j = np.where((la >= S) & (la <= N))[0]
        z = d[var]; z = np.ma.filled(z[(0,)*(z.ndim-2)+(slice(j.min(), j.max()+1), slice(i.min(), i.max()+1))].astype('f8'), np.nan)
    z = fn(z)
    if np.isfinite(z).mean() < .2: raise SystemExit(f'{capa} {dia}: casi sin datos en la región')
    print(f"{dia}: {capa} {almacen.agregar(capa, dia, lo[i], la[j], [(capa, z, tf, None if tf == 'lin' else (.02, 60))])['b']//1024} KB")

def remolinos(dia, nc, tabla):
    filas = {r['id']: r for r in csv.DictReader(open(tabla))}; out = []
    with Dataset(nc) as d:
        g = lambda k: np.ma.filled(d[k][:], np.nan); x, y, am, ra, cx, cy, sp, conf = (g(k) for k in ('lon', 'lat', 'amplitude', 'radius', 'contour_lon', 'contour_lat', 'speed', 'confidence'))
        for k, n in enumerate(d['id'][:]):
            if conf[k] == 0: continue
            r = filas[n]; m = np.isfinite(x[k]); q = np.where(m)[0]; q0 = q[-1]; dias = int(r['dias_seguido'])
            suave = lambda v: [round(float(np.mean(v[max(0, i-1):i+2])), 3) for i in range(v.size)]      # como en el mapa del informe
            tx, ty = suave(x[k][m]), suave(y[k][m]); tx[-1], ty[-1] = round(float(x[k][q0]), 3), round(float(y[k][q0]), 3)
            c = np.isfinite(cx[k]); dist = int(r['desplazamiento_km'])
            rumbo = (np.degrees(np.arctan2((x[k][q0]-x[k][q[0]])*np.cos(np.radians(y[k][q0])), y[k][q0]-y[k][q[0]]))) % 360
            out.append(dict(id=n, p=int(d['polarity'][k]), state='firm' if conf[k] == 2 else 'recent' if dias < 10 else 'weak', lon=tx[-1], lat=ty[-1],
                amp=round(float(am[k][q0]), 1), ampMed=float(r['amplitud_mediana_cm']), rad=round(float(ra[k][q0])), spd=round(float(sp[k][q0]), 2), days=dias,
                full=r['desde_inicio_ventana'] == '1', shelf=r['toca_plataforma'] == '1', dist=dist, dir=round(float(rumbo)) if dist >= 5 else None,
                track=[list(t) for t in zip(tx, ty)], ring=[[round(float(a), 3), round(float(b), 3)] for a, b in zip(cx[k][c], cy[k][c])]))
    almacen.agregar_remolinos(dia, dict(day=dia, window=15, eddies=out)); print(f'{dia}: {len(out)} remolinos')

if __name__ == '__main__':
    p = argparse.ArgumentParser(); s = p.add_subparsers(dest='que', required=True)
    for q, args in (('campos', ('origen',)), ('producto', ('capa', 'archivo')), ('remolinos', ('archivo', 'csv'))):
        k = s.add_parser(q); k.add_argument('--dia', required=True); [k.add_argument('--'+x, required=True) for x in args]
    a = p.parse_args()
    if a.que == 'campos': campos(a.dia, a.origen)
    elif a.que == 'producto': producto(a.capa, a.dia, a.archivo)
    else: remolinos(a.dia, a.archivo, a.csv)
