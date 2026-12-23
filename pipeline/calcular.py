"""Campos de un día de altimetría para la web (entorno conda "spasso").

Usa los módulos de SPASSO (Diagnostics, MDT) sobre la región operativa, sin figuras ni informe:
corrientes y altura con MDT CNES-CLS18, KE, OW, FTLE, origen del agua, retención e ingreso a plataforma.
    python calcular.py --dia 2026-12-22 --salida trabajo/2026-12-22
Deja un .npz por campo; publicar.py los codifica."""
import argparse, contextlib, datetime as D, glob, io, os, sys
AQUI = os.path.dirname(os.path.abspath(__file__)); SPASSO = os.path.join(AQUI, '..', '..', 'SPASSO_SWA')
sys.path.insert(0, os.path.join(SPASSO, 'src'))
import numpy as np
from netCDF4 import Dataset
from scipy.interpolate import RegularGridInterpolator
import MDT
import Library
from Diagnostics import Lagrangian, ParticleSet
Library.tic = Library.toc = Library.Logfile = lambda *k: None     # sin bitácora de crucero

W, S, E, N = -71., -59., -42., -32.8          # región operativa
MARGEN = 24.                                  # grados: ninguna partícula sale del recorte en 15 días
ALTI = 'cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D'
MDTF = os.path.join(SPASSO, 'Data/MDT/mdt_cnes_cls18_atlantico_sur.nc')
GEBCO = os.path.join(SPASSO, 'Data/BATHY/GEBCO_2026_ATLSO.nc')

def mapa(alti, dia):
    f = sorted(glob.glob(f'{alti}/*_{dia:%Y%m%d}_*.nc'))
    f = [x for x in f if os.path.basename(x).split('_')[-2] == f'{dia:%Y%m%d}']
    if not f: raise SystemExit(f'Falta la altimetría de {dia:%Y-%m-%d}')
    return f[-1]

def leer(f, nombres, caja):
    with Dataset(f) as d:
        lon, lat = d['longitude'][:].data.astype('f8'), d['latitude'][:].data.astype('f8')
        i = np.where((lon >= caja[0]) & (lon <= caja[2]))[0]; j = np.where((lat >= caja[1]) & (lat <= caja[3]))[0]
        return lon[i], lat[j], [MDT.read(d, n, MDTF).filled(np.nan)[j[0]:j[-1]+1, i[0]:i[-1]+1] for n in nombres]

def fondo():
    """GEBCO completo (15") sin las depresiones de más de 200 m que no llegan al océano abierto. Se prepara una vez."""
    f = os.path.join(AQUI, '..', 'almacen', 'gebco_abierto.npz')
    if not os.path.exists(f):
        with Dataset(GEBCO) as d: lon, lat, z = d['lon'][:].data, d['lat'][:].data, d['z'][:]
        tmp = f'{f}.{os.getpid()}.npz'; np.savez(tmp, lon=lon, lat=lat, z=Lagrangian.open_ocean_depth(z, -200.).astype('i2')); os.replace(tmp, f)
    with np.load(f) as d: return d['lat'], d['lon'], d['z']

def main():
    p = argparse.ArgumentParser(); p.add_argument('--dia', required=True); p.add_argument('--salida', required=True)
    p.add_argument('--alti', default=os.path.join(SPASSO, 'Data/ALTI', ALTI)); p.add_argument('--dias', type=int, default=15)
    p.add_argument('--paso', type=float, default=.05); p.add_argument('--margen', type=float, default=MARGEN)
    a = p.parse_args(); dia = D.date.fromisoformat(a.dia); os.makedirs(a.salida, exist_ok=True)
    def guardar(n, _x, _y, **b): np.savez(f'{a.salida}/{n}.npz', _x=_x, _y=_y, **b)
    # campos del día, en la grilla del producto
    lon, lat, (adt, u, v) = leer(mapa(a.alti, dia), ('adt', 'ugos', 'vgos'), (W, S, E, N))
    guardar('cur', lon, lat, u=u, v=v); guardar('adt', lon, lat, adt=adt)
    x, y, (uu, vv) = leer(mapa(a.alti, dia), ('ugos', 'vgos'), (W-1, S-1, E+1, N+1))
    R = 6371e3; X, Y = np.meshgrid(np.radians(x), np.radians(y)); dx = R*np.cos(Y)*np.gradient(X, axis=1); dy = R*np.gradient(Y, axis=0)
    ux, uy, vx, vy = np.gradient(uu, axis=1)/dx, np.gradient(uu, axis=0)/dy, np.gradient(vv, axis=1)/dx, np.gradient(vv, axis=0)/dy
    ow = ((ux-vy)**2+(vx+uy)**2-(vx-uy)**2)*86400**2; i = np.isin(x, lon); j = np.isin(y, lat)
    guardar('ow', lon, lat, ow=ow[np.ix_(j, i)]); guardar('ke', lon, lat, ke=(u**2+v**2)*1e4)
    # trayectorias hacia atrás
    m = a.margen; dias = [dia-D.timedelta(days=k) for k in range(a.dias, -1, -1)]; U, V = [], []
    for d in dias:
        x, y, (uu, vv) = leer(mapa(a.alti, d), ('ugos', 'vgos'), (W-m, S-min(m, 18), E+m, N+m))
        U.append((uu/(R*np.cos(np.radians(y))[:, None])*180/np.pi*86400).T); V.append((vv*180/np.pi/R*86400).T)
    campo = dict(lon=x, lat=y, u=np.array(U), v=np.array(V), dates=np.array([d.toordinal() for d in dias]))
    with contextlib.redirect_stdout(io.StringIO()):
        s = ParticleSet.from_grid(a.dias, [W, E+a.paso/2], [S, N+a.paso/2], a.paso, a.dia, fieldset=campo, mode='backward')
        kw = dict(numstep=4, numdays=a.dias, dayv=a.dia, ds=1/6, coordinates='plano'); s.Nstep = 4
        t = s.rk4flat(Lagrangian.interpf, 4, **kw)
        # tierra: donde la altimetría no tiene dato
        tierra = RegularGridInterpolator((y, x), np.isnan(uu).astype('f8'), method='nearest', bounds_error=False, fill_value=1)
        lons, lats = s.lons, s.lats; seco = tierra(np.stack(np.meshgrid(lats, lons, indexing='ij'), -1)) > .5
        f = Lagrangian.FTLE(s, t, **kw); o = Lagrangian.OWTRAJ(s, t, **kw); l = Lagrangian.LLADV(s, t, **kw)
        blat, blon, z = fondo(); q = Lagrangian.INTRUSION(s, t, bathyfield=dict(lon=blon, lat=blat, z=z), intrusionlvl=-200., intrusionocean=False, **kw)
    mar = lambda c: np.where(seco, np.nan, c)
    guardar('ftle', lons, lats, ftle=mar(np.where(np.isfinite(f['ftle']), f['ftle'], np.nan)))
    guardar('ret', lons, lats, ret=mar(-o['owdisp'])); guardar('adv', lons, lats, lat=mar(l['latf_map']), lon=mar(l['lonf_map']))
    guardar('intr', lons, lats, t=mar(q['timdeep']), lat=mar(q['latdeep']), lon=mar(q['londeep']))
    print(f"{a.dia}: {lons.size}x{lats.size} partículas, sin dato {np.isnan(t['lonf'][0]).sum()}, puntos con ingreso {np.isfinite(q['timdeep']).sum()}")
if __name__ == '__main__': main()
