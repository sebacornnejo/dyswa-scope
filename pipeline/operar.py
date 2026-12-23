"""Corrida diaria completa. La lanza cron por medio de diario.sh; no necesita a nadie mirando.

    python operar.py [--dias 15] [--sin-publicar] [--sin-satelites] [--procesos 3]

Cada fuente se trata por separado: si una falla queda su aviso en la web, se sigue con las demás y se
publica igual con lo último bueno. Lo que ya está calculado no se repite, así que correrla varias veces
por día solo agrega lo que falta."""
import argparse, datetime as D, glob, os, re, shutil, signal, subprocess, sys, time, traceback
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
SATELITES = {'pace': 'PACE', 'viirs': 'VIIRS', 'olci': 'Sentinel-3'}

fallas = []                                    # lo que no salió bien en esta corrida
hoy = lambda: D.datetime.now(D.timezone.utc).date()
def decir(*t): print(f'{D.datetime.now():%H:%M:%S}', *t, flush=True)
vivos = set()
def matar(p):
    """Al programa y a todo lo que haya lanzado."""
    try: os.killpg(p.pid, signal.SIGKILL)
    except ProcessLookupError: pass
def correr(cmd, minutos):
    """Corre un programa con un tiempo máximo y devuelve lo que escribió."""
    nombre = os.path.basename(next((c for c in cmd if c.endswith(('.py', '.sh'))), cmd[0]))
    p = subprocess.Popen(cmd, cwd=AQUI, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True); vivos.add(p)
    try: texto, _ = p.communicate(timeout=minutos*60)
    except subprocess.TimeoutExpired: matar(p); p.communicate(); raise RuntimeError(f'{nombre}: cortado a los {minutos} min') from None
    finally: vivos.discard(p)
    sal = [l for l in texto.splitlines() if l.strip() and ' - INFO' not in l and not l.startswith('INFO')]
    if p.returncode: raise RuntimeError(f'{nombre} terminó con {p.returncode}: '+' | '.join(sal[-4:])[-600:])
    return sal
def terminar(*_):
    for p in list(vivos): matar(p)
    decir('cortado desde afuera'); os._exit(143)
def py(exe, *a): return [exe, '-W', 'ignore', *map(str, a)]

def retomar():
    """Tras un corte de luz o un reinicio en medio de una corrida: descarta lo que quedó a medias para que se rehaga."""
    mal = almacen.revisar()
    if mal: decir('dañados, se rehacen:', ', '.join(mal[:12]), f'(+{len(mal)-12})' if len(mal) > 12 else '')
    for c in os.listdir(TRABAJO):
        p = os.path.join(TRABAJO, c)
        if re.fullmatch(r'20\d\d-\d\d-\d\d', c) and time.time()-os.path.getmtime(p) > 6*3600: shutil.rmtree(p, ignore_errors=True)
    from netCDF4 import Dataset
    for f in glob.glob(ALTI+'/*.nc'):
        try:
            with Dataset(f) as d: [d[v][0, 200:460, 800:1200] for v in ('sla', 'ugosa', 'vgosa')]
        except Exception as e: decir('mapa de altimetría dañado, se baja de nuevo:', os.path.basename(f), repr(e)[:120]); os.remove(f)

def altimetria(dias):
    """Mapas de los últimos días. Devuelve el último día completo."""
    try:
        for l in correr(py(PY, os.path.join(BASE, 'tools/descargar_altimetria.py'), '--fecha', 'ultimo', '--dias', dias, '--dest', os.path.join(SPASSO, 'Data/ALTI')), 40)[-2:]: decir('altimetría:', l)
        fallo = False
    except Exception as e: decir('altimetría: FALLÓ', str(e)[:400]); fallo = True
    d = mapas()
    if fallo: fallas.append('descarga de altimetría')
    if not d: raise RuntimeError('no hay ningún mapa de altimetría en el servidor')
    ult = max(d); atraso = (hoy()-D.date.fromisoformat(ult)).days
    if atraso > 2: almacen.avisar('altimetria', 'download' if fallo else 'stale', PROPIAS, 'error' if atraso > 6 else 'warn', DUACS, ult)
    else: almacen.avisar('altimetria')
    return ult

def mapas():
    """{día: fecha en que Copernicus produjo ese mapa}. Rehace cada día a los 3 y a los 6, con más pasadas de satélite."""
    out = {}
    for f in glob.glob(ALTI+'/*.nc'):
        if m := re.search(r'_(\d{4})(\d\d)(\d\d)_(\d{8})\.nc$', f): d = f'{m[1]}-{m[2]}-{m[3]}'; out[d] = max(m[4], out.get(d, ''))
    return out

def dia_propio(dia, produccion):
    """Corrientes, diagnósticos y remolinos de un día; se rehacen si cambió su mapa de altimetría. Devuelve lo que falló."""
    otra = almacen.leer().get('produccion', {}).get(dia) != produccion
    d, mal = f'{TRABAJO}/{dia}', []; c = dia.replace('-', ''); os.makedirs(d, exist_ok=True)
    try:
        if otra or not all(almacen.tiene(k, dia) for k in PROPIAS):
            decir('campos:', correr(py(PY, 'calcular.py', '--dia', dia, '--salida', d), 30)[-1]); correr(py(PY, 'exportar.py', 'campos', '--dia', dia, '--origen', d), 5)
    except Exception as e: decir(dia, 'campos: FALLÓ', str(e)[:500]); mal.append('campos')
    try:
        if otra or dia not in almacen.leer()['remolinos']:
            correr(py(PYE, os.path.join(BASE, 'tools/remolinos.py'), '--alti', ALTI, '--fecha', c, '--dias', 15, '--bathy', f'{SPASSO}/Data/BATHY/GEBCO_2026_ATLSO.nc', '--workers', 4,
                      '--lon', -71, -42, '--lat', -59, -32.8, '--mdt', f'{SPASSO}/Data/MDT/mdt_cnes_cls18_atlantico_sur.nc', '--out', f'{d}/remolinos'), 30)
            decir('remolinos:', correr(py(PY, 'exportar.py', 'remolinos', '--dia', dia, '--archivo', f'{d}/remolinos.nc', '--csv', f'{d}/remolinos.csv'), 5)[-1])
    except Exception as e: decir(dia, 'remolinos: FALLÓ', str(e)[:500]); mal.append('remolinos')
    if otra and not mal:
        with almacen.indice() as i: i.setdefault('produccion', {})[dia] = produccion
    shutil.rmtree(d, ignore_errors=True); return mal

def propios(ult, dias, procesos):
    d = mapas(); u = D.date.fromisoformat(ult); atras = lambda f, k: (f-D.timedelta(days=k)).isoformat()
    pedir = [atras(u, k) for k in range(dias)]; pedir = [x for x in pedir if all(atras(D.date.fromisoformat(x), k) in d for k in range(16))]
    with ThreadPoolExecutor(procesos) as ex: res = dict(zip(pedir, ex.map(lambda x: dia_propio(x, d[x]), pedir)))
    i = almacen.leer()
    for clave, que, capas, tiene in (('calculo', 'campos', PROPIAS, i['capas'].get('cur', {})), ('remolinos', 'remolinos', ['eddies'], i['remolinos'])):
        if any(que in v for v in res.values()): fallas.append(f'cálculo de {que}')
        if que in res.get(ult, []) or ult not in tiene: almacen.avisar(clave, 'compute', capas, 'warn', 'SPASSO · CIMA', max(tiene, default=None))
        else: almacen.avisar(clave)

def producto(capa, dias):
    """Baja y exporta los días que faltan de un producto de Copernicus. Devuelve si falló. Corre como proceso aparte: ver --producto."""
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
    shutil.rmtree(tmp, ignore_errors=True); return fallo

def traer(capa, dias):
    """producto() con un tiempo máximo (la descarga podría colgarse) y el aviso que corresponda."""
    _, normal, nombre = PRODUCTOS[capa]
    try:
        for l in correr(py(PY, 'operar.py', '--producto', capa, '--dias', dias), 60): print(l, flush=True)
        fallo = False
    except Exception as e: decir(capa, 'FALLÓ', str(e)[:600]); fallo = True
    hay = almacen.leer()['capas'].get(capa, {}); ult = max(hay, default=None); atraso = (hoy()-D.date.fromisoformat(ult)).days if ult else 99
    if not ult: almacen.avisar(capa, 'missing', [capa], 'warn', nombre)
    elif atraso > normal+2: almacen.avisar(capa, 'download' if fallo else 'stale', [capa], 'warn', nombre, ult)
    else: almacen.avisar(capa)
    if fallo: raise RuntimeError('descarga incompleta')

def satelites(dias):
    """Los últimos 3 días, o desde el primero que falte en la ventana: así se completa el hueco que deja un corte largo."""
    f = hoy(); hay = almacen.leer()['capas']; atras = 3
    for k in range(4, dias+2):
        if any((f-D.timedelta(days=k)).isoformat() not in hay.get(s, {}) for s in SATELITES): atras = k
    try:
        for l in correr(py(PY, 'satelites.py', '--desde', (f-D.timedelta(days=atras)).isoformat(), '--hasta', f.isoformat()), 150)[-12:]: decir('satélites:', l)
    except Exception:
        # si se cortó antes de avisar, el aviso sale de acá
        i = almacen.leer()
        for s, n in SATELITES.items():
            ult = max(i['capas'].get(s, {}), default=None)
            if f'sat-{s}' not in i['avisos'] and (not ult or (hoy()-D.date.fromisoformat(ult)).days > 1): almacen.avisar(f'sat-{s}', 'download', [s, s+'3'], 'warn', f'NASA OB.DAAC · {n}', ult)
        raise

def podar():
    n = almacen.podar(GUARDAR); lim = (hoy()-D.timedelta(days=GUARDAR)).strftime('%Y%m%d')
    for f in glob.glob(ALTI+'/*.nc'):
        m = re.search(r'_(\d{8})_\d{8}\.nc$', f)
        if m and m[1] < lim: os.remove(f); n += 1
    for f in glob.glob(f'{RAIZ}/registro/*.log'):
        if time.time()-os.path.getmtime(f) > GUARDAR*86400: os.remove(f)
    decir(f'poda: {n} archivos de más de {GUARDAR} días')

def main():
    p = argparse.ArgumentParser(); p.add_argument('--dias', type=int, default=15); p.add_argument('--procesos', type=int, default=3); p.add_argument('--producto', choices=PRODUCTOS)
    p.add_argument('--sin-publicar', action='store_true'); p.add_argument('--sin-satelites', action='store_true'); a = p.parse_args()
    os.makedirs(TRABAJO, exist_ok=True)
    if a.producto: sys.exit(bool(producto(a.producto, a.dias)))
    signal.signal(signal.SIGTERM, terminar); t0 = time.time()
    def paso(nombre, fn, *k):
        try: return fn(*k)
        except Exception as e: decir(f'{nombre}: FALLÓ', repr(e)[:700]); traceback.print_exc(limit=2); fallas.append(nombre)
    def publicar():
        m = paso('manifiesto', manifiesto.armar)
        if m: decir(f"{len(m['days'])} días hasta {m['days'][-1]}; avisos: {[n['id'] for n in m['notices']] or 'ninguno'}")
        if m and not a.sin_publicar: paso('publicación', lambda: [decir('publicar:', l) for l in correr(['bash', os.path.join(AQUI, 'publicar.sh')], 45)])
    paso('revisión', retomar)
    with ThreadPoolExecutor(3) as ex: [ex.submit(paso, c, traer, c, a.dias) for c in PRODUCTOS]; ult = paso('altimetría', altimetria, a.dias+15)
    if ult: paso('cálculo', propios, ult, a.dias, a.procesos)
    paso('poda', podar)
    # los satélites pueden tardar: lo que ya está listo sale antes
    publicar()
    if not a.sin_satelites:
        paso('satélites', satelites, a.dias); publicar()
    decir(f"fin en {(time.time()-t0)/60:.1f} min; {'con fallas en '+', '.join(dict.fromkeys(fallas)) if fallas else 'todo bien'}"); sys.exit(bool(fallas))
if __name__ == '__main__': main()
