"""Arma almacen/data/manifest.json con los últimos 15 días. Solo biblioteca estándar."""
import datetime as D, json, os, sys
import almacen
VENTANA = 15
def armar(ahora=None):
    i = almacen.leer(); ult = max(i['capas'].get('cur') or {'': 0})
    if not ult: raise SystemExit('Sin corrientes: no hay nada que publicar')
    fin = D.date.fromisoformat(ult); dias = [(fin-D.timedelta(days=k)).isoformat() for k in range(VENTANA-1, -1, -1)]
    dias = [d for d in dias if d in i['capas']['cur']]
    desde = (D.date.fromisoformat(dias[0])-D.timedelta(days=12)).isoformat()     # lo que alguna capa puede mostrar con atraso
    vivo = lambda g: {d: r for d, r in sorted(g.items()) if d >= desde and os.path.exists(os.path.join(almacen.DATA, r['f']))}
    man = os.path.join(almacen.RAIZ, '..', 'avisos.json'); avisos = list(i['avisos'].values())
    if os.path.exists(man): avisos += [dict(level='info', layers=[], **a, code='manual') for a in json.load(open(man, encoding='utf-8'))]
    m = dict(v=1, generated=(ahora or D.datetime.now(D.timezone.utc)).strftime('%Y-%m-%dT%H:%M:%SZ'), region=[-71, -59, -42, -32.8], days=dias,
             layers={c: vivo(g) for c, g in sorted(i['capas'].items())}, eddies=vivo(i['remolinos']), bathy=json.load(open(os.path.join(almacen.DATA, 'fijo/bathy.json'))), notices=avisos)
    f = os.path.join(almacen.DATA, 'manifest.json')
    with open(f+'.tmp', 'w', encoding='utf-8') as h: json.dump(m, h, ensure_ascii=False, separators=(',', ':'))
    os.replace(f+'.tmp', f); return m
if __name__ == '__main__':
    m = armar(); print(f"{len(m['days'])} días hasta {m['days'][-1]}, {len(m['notices'])} avisos, manifiesto {os.path.getsize(almacen.DATA+'/manifest.json')//1024} KB")
