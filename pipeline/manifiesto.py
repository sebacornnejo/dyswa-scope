"""Arma almacen/data/manifest.json con los últimos 15 días. Solo biblioteca estándar.

Los días navegables siguen a las corrientes. Si la altimetría se frena más de 2 días, siguen a la capa más al día:
que falte una fuente no puede esconder lo nuevo de las otras."""
import datetime as D, json, os, sys
import almacen
VENTANA = 15
PRINCIPALES = ('cur', 'sst', 'chl', 'pace', 'viirs', 'olci')

def manuales():
    """Avisos escritos a mano en avisos.json. Uno mal escrito se ignora: no puede frenar la publicación."""
    f = os.path.join(almacen.RAIZ, '..', 'avisos.json')
    if not os.path.exists(f): return []
    try:
        with open(f, encoding='utf-8') as h: lista = json.load(h)
        assert isinstance(lista, list)
    except Exception as e: print('avisos.json: no se entiende, se ignora:', str(e)[:200], flush=True); return []
    out = []
    for k, a in enumerate(lista):
        t = a.get('text') if isinstance(a, dict) else None
        if not isinstance(t, dict) or not all(isinstance(t.get(x), str) for x in ('es', 'en')): print(f'avisos.json: el aviso {k+1} no tiene text con es y en, se ignora', flush=True); continue
        out.append(dict(id=str(a.get('id', f'manual-{k+1}')), level=a['level'] if a.get('level') in ('info', 'warn', 'error') else 'info', code='manual', layers=[], text=dict(es=t['es'], en=t['en'])))
    return out

def armar(ahora=None):
    i = almacen.leer(); hay = {d for c in PRINCIPALES for d in i['capas'].get(c, {})}; cur = max(i['capas'].get('cur', {}), default=None)
    if not hay: raise RuntimeError('no hay nada que publicar')
    fin = D.date.fromisoformat(max(hay))
    if cur and (fin-D.date.fromisoformat(cur)).days <= 2: fin = D.date.fromisoformat(cur)
    dias = [d for d in ((fin-D.timedelta(days=k)).isoformat() for k in range(VENTANA-1, -1, -1)) if d in hay]
    desde = (D.date.fromisoformat(dias[0])-D.timedelta(days=12)).isoformat()     # lo que alguna capa puede mostrar con atraso
    vivo = lambda g: {d: r for d, r in sorted(g.items()) if d >= desde and os.path.exists(os.path.join(almacen.DATA, r['f']))}
    avisos = [*i['avisos'].values(), *manuales()]
    m = dict(v=1, generated=(ahora or D.datetime.now(D.timezone.utc)).strftime('%Y-%m-%dT%H:%M:%SZ'), region=[-71, -59, -42, -32.8], days=dias,
             layers={c: vivo(g) for c, g in sorted(i['capas'].items())}, eddies=vivo(i['remolinos']), bathy=json.load(open(os.path.join(almacen.DATA, 'fijo/bathy.json'))), notices=avisos)
    f = os.path.join(almacen.DATA, 'manifest.json')
    with open(f+'.tmp', 'w', encoding='utf-8') as h: json.dump(m, h, ensure_ascii=False, separators=(',', ':'))
    os.replace(f+'.tmp', f); return m
if __name__ == '__main__':
    m = armar(); print(f"{len(m['days'])} días hasta {m['days'][-1]}, {len(m['notices'])} avisos, manifiesto {os.path.getsize(almacen.DATA+'/manifest.json')//1024} KB")
