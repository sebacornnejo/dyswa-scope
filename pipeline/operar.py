"""Corrida diaria completa. La lanza cron por medio de diario.sh; no necesita a nadie mirando.

    python operar.py [--dias 15] [--sin-publicar] [--sin-satelites] [--procesos 3]

Cada fuente se trata por separado: si una falla queda su aviso en la web, se sigue con las demás y se
publica igual con lo último bueno. Lo que ya está calculado no se repite, así que correrla varias veces
por día solo agrega lo que falta."""
import argparse, datetime as D, glob, os, re, shutil, subprocess, sys, time, traceback
from concurrent.futures import ThreadPoolExecutor
import almacen, manifiesto

AQUI = os.path.dirname(os.path.abspath(__file__)); RAIZ = os.path.dirname(AQUI); BASE = os.path.dirname(RAIZ)
SPASSO, TRABAJO = os.path.join(BASE, 'SPASSO_SWA'), os.path.join(RAIZ, 'trabajo')
ENVS = os.environ.get('CONDA_ENVS', os.path.expanduser('~/miniconda3/envs')); PY, PYE = f'{ENVS}/spasso/bin/python', f'{ENVS}/eddy/bin/python'
ALTI = os.path.join(SPASSO, 'Data/ALTI/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D')
GUARDAR = 30                                   # días como máximo en el servidor
PROPIAS = ['cur', 'adt', 'intr', 'adv', 'ftle', 'ret', 'ow', 'ke']
PRODUCTOS = {                                  # id, atraso normal en días, nombre para los avisos
    'sst': ('METOFFICE-GLO-SST-L4-NRT-OBS-SST-V2', 2, 'Copernicus Marine · OSTIA'),
    'sss': ('cmems_obs-mob_glo_phy-sss_nrt_multi_P1D-m', 9, 'Copernicus Marine · Multiobs'),
    'chl': ('cmems_obs-oc_glo_bgc-plankton_nrt_l4-gapfree-multi-4km_P1D', 3, 'Copernicus Marine · GlobColour')}
DUACS = 'Copernicus Marine · DUACS'

hoy = lambda: D.datetime.now(D.timezone.utc).date()
def decir(*t): print(f'{D.datetime.now():%H:%M:%S}', *t, flush=True)
def correr(cmd, minutos):
    r = subprocess.run(cmd, cwd=AQUI, timeout=minutos*60, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    sal = [l for l in r.stdout.splitlines() if l.strip() and ' - INFO' not in l and not l.startswith('INFO')]
    if r.returncode: raise RuntimeError(f'{os.path.basename(cmd[3] if len(cmd) > 3 else cmd[0])} terminó con {r.returncode}: '+' | '.join(sal[-4:])[-600:])
    return sal
def py(exe, *a): return [exe, '-W', 'ignore', *map(str, a)]

def altimetria(dias):
    """Mapas de los últimos días. Devuelve el último día completo."""
    try:
        for l in correr(py(PY, os.path.join(BASE, 'tools/descargar_altimetria.py'), '--fecha', 'ultimo', '--dias', dias, '--dest', os.path.join(SPASSO, 'Data/ALTI')), 40)[-2:]: decir('altimetría:', l)
        fallo = False
    except Exception as e: decir('altimetría: FALLÓ', str(e)[:400]); fallo = True
    d = mapas()
    if not d: raise RuntimeError('no hay ningún mapa de altimetría en el servidor')
    ult = max(d); atraso = (hoy()-D.date.fromisoformat(ult)).days
    if atraso > 2: almacen.avisar('altimetria', 'download' if fallo else 'stale', PROPIAS, 'error' if atraso > 6 else 'warn', DUACS, ult)
    else: almacen.avisar('altimetria')
    return ult

def mapas(): return {f'{m[1]}-{m[2]}-{m[3]}' for f in glob.glob(ALTI+'/*.nc') if (m := re.search(r'_(\d{4})(\d\d)(\d\d)_\d{8}\.nc$', f))}

def dia_propio(dia):
    """Corrientes, diagnósticos y remolinos de un día. Devuelve la lista de lo que falló."""
    d, mal = f'{TRABAJO}/{dia}', []; c = dia.replace('-', ''); os.makedirs(d, exist_ok=True)
    try:
        if not all(almacen.tiene(k, dia) for k in PROPIAS):
            decir('campos:', correr(py(PY, 'calcular.py', '--dia', dia, '--salida', d), 30)[-1]); correr(py(PY, 'exportar.py', 'campos', '--dia', dia, '--origen', d), 5)
    except Exception as e: decir(dia, 'campos: FALLÓ', str(e)[:500]); mal.append('campos')
    try:
        if dia not in almacen.leer()['remolinos']:
            correr(py(PYE, os.path.join(BASE, 'tools/remolinos.py'), '--alti', ALTI, '--fecha', c, '--dias', 15, '--bathy', f'{SPASSO}/Data/BATHY/GEBCO_2026_ATLSO.nc', '--workers', 4,
                      '--lon', -71, -42, '--lat', -59, -32.8, '--mdt', f'{SPASSO}/Data/MDT/mdt_cnes_cls18_atlantico_sur.nc', '--out', f'{d}/remolinos'), 30)
            decir('remolinos:', correr(py(PY, 'exportar.py', 'remolinos', '--dia', dia, '--archivo', f'{d}/remolinos.nc', '--csv', f'{d}/remolinos.csv'), 5)[-1])
    except Exception as e: decir(dia, 'remolinos: FALLÓ', str(e)[:500]); mal.append('remolinos')
    shutil.rmtree(d, ignore_errors=True); return mal

def propios(ult, dias, procesos):
    d = mapas(); u = D.date.fromisoformat(ult); atras = lambda f, k: (f-D.timedelta(days=k)).isoformat()
    pedir = [atras(u, k) for k in range(dias)]; pedir = [x for x in pedir if all(atras(D.date.fromisoformat(x), k) in d for k in range(16))]
    with ThreadPoolExecutor(procesos) as ex: res = dict(zip(pedir, ex.map(dia_propio, pedir)))
    i = almacen.leer()
    for clave, que, capas, tiene in (('calculo', 'campos', PROPIAS, i['capas'].get('cur', {})), ('remolinos', 'remolinos', ['eddies'], i['remolinos'])):
        if que in res.get(ult, []) or ult not in tiene: almacen.avisar(clave, 'compute', capas, 'warn', 'SPASSO · CIMA', max(tiene, default=None))
        else: almacen.avisar(clave)

def producto(capa, dias):
    """Baja y exporta los días que faltan de un producto de Copernicus. Los globales se borran enseguida."""
    import copernicusmarine as cm, logging; logging.getLogger('copernicusmarine').setLevel(logging.WARNING)
    ident, normal, nombre = PRODUCTOS[capa]; tmp = f'{TRABAJO}/{capa}'; fallo = False
    try:
        desde = hoy()-D.timedelta(days=dias+normal); meses = sorted({(desde+D.timedelta(days=k)).strftime('%Y/%m') for k in range((hoy()-desde).days+1)})
        for intento in range(3):
            try: r = cm.get(dataset_id=ident, regex='.*/('+'|'.join(meses)+')/.*', dry_run=True, disable_progress_bar=True); break
            except Exception:
                if intento == 2: raise
                time.sleep(20*(intento+1))
        rem = {}
        for f in r.files:
            m = re.search(r'(20\d\d)(\d\d)(\d\d)', os.path.basename(f.filename))      # la primera fecha es la del dato
            if m: rem[f'{m[1]}-{m[2]}-{m[3]}'] = os.path.basename(f.filename)
        falta = [d for d in sorted(rem, reverse=True) if d >= desde.isoformat() and not almacen.tiene(capa, d)]
        for d in falta:
            try:
                shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
                cm.get(dataset_id=ident, regex='.*'+re.escape(rem[d])+'$', output_directory=tmp, no_directories=True, overwrite=True, disable_progress_bar=True)
                decir(correr(py(PY, 'exportar.py', 'producto', '--capa', capa, '--dia', d, '--archivo', f'{tmp}/{rem[d]}'), 10)[-1])
            except Exception as e: decir(capa, d, 'FALLÓ', str(e)[:300]); fallo |= d == falta[0]
    except Exception as e: decir(capa, 'FALLÓ', repr(e)[:300]); fallo = True
    shutil.rmtree(tmp, ignore_errors=True)
    hay = almacen.leer()['capas'].get(capa, {}); ult = max(hay, default=None); atraso = (hoy()-D.date.fromisoformat(ult)).days if ult else 99
    if not ult: almacen.avisar(capa, 'missing', [capa], 'warn', nombre)
    elif atraso > normal+2: almacen.avisar(capa, 'download' if fallo else 'stale', [capa], 'warn', nombre, ult)
    else: almacen.avisar(capa)

def satelites(dias):
    f = hoy()
    for l in correr(py(PY, 'satelites.py', '--desde', (f-D.timedelta(days=dias)).isoformat(), '--hasta', f.isoformat()), 240)[-12:]: decir('satélites:', l)

def podar():
    n = almacen.podar(GUARDAR); lim = (hoy()-D.timedelta(days=GUARDAR)).strftime('%Y%m%d')
    for f in glob.glob(ALTI+'/*.nc'):
        m = re.search(r'_(\d{8})_\d{8}\.nc$', f)
        if m and m[1] < lim: os.remove(f); n += 1
    for f in glob.glob(f'{RAIZ}/registro/*.log'):
        if time.time()-os.path.getmtime(f) > GUARDAR*86400: os.remove(f)
    decir(f'poda: {n} archivos de más de {GUARDAR} días')

def main():
    p = argparse.ArgumentParser(); p.add_argument('--dias', type=int, default=15); p.add_argument('--procesos', type=int, default=3)
    p.add_argument('--sin-publicar', action='store_true'); p.add_argument('--sin-satelites', action='store_true'); a = p.parse_args()
    t0 = time.time(); os.makedirs(TRABAJO, exist_ok=True); graves = []
    def paso(nombre, fn, *k):
        try: return fn(*k)
        except Exception as e: decir(f'{nombre}: FALLÓ', repr(e)[:500]); traceback.print_exc(limit=2); graves.append(nombre)
    with ThreadPoolExecutor(3) as ex: prods = [ex.submit(paso, c, producto, c, a.dias) for c in PRODUCTOS]; ult = paso('altimetría', altimetria, a.dias+15)
    if ult: paso('cálculo', propios, ult, a.dias, a.procesos)
    if not a.sin_satelites:
        # los días ya completos no se vuelven a bajar: 3 alcanzan salvo la primera vez
        hay = almacen.leer()['capas'].get('viirs', {}); paso('satélites', satelites, 3 if len(hay) >= a.dias-3 else a.dias+1)
    paso('poda', podar); m = paso('manifiesto', manifiesto.armar)
    if m: decir(f"{len(m['days'])} días hasta {m['days'][-1]}; avisos: {[n['id'] for n in m['notices']] or 'ninguno'}")
    if m and not a.sin_publicar: paso('publicación', lambda: [decir('publicar:', l) for l in correr(['bash', os.path.join(AQUI, 'publicar.sh')], 30)])
    decir(f"fin en {(time.time()-t0)/60:.1f} min; {'con fallas en '+', '.join(graves) if graves else 'todo bien'}"); sys.exit(bool(graves))
if __name__ == '__main__': main()
