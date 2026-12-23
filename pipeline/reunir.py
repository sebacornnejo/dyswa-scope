"""Copia a la carpeta de publicación solo los archivos que nombra el manifiesto y revisa que no se cuele nada más."""
import json, os, re, shutil, sys
org, dst = sys.argv[1:3]; m = json.load(open(f'{org}/manifest.json', encoding='utf-8')); quiero = {m['bathy']['f']}
for g in [*m['layers'].values(), m['eddies']]:
    for r in g.values(): quiero.add(r['f']); quiero |= {r['hd']['f']} if 'hd' in r else set()
tot = 0
for f in sorted(quiero):
    if not re.fullmatch(r'[a-z0-9]+/[a-z0-9-]+\.[0-9a-f]{10}\.bin', f): sys.exit(f'Nombre inesperado: {f}')
    s, d = os.path.join(org, f), os.path.join(dst, f)
    with open(s, 'rb') as h:
        if h.read(2) != b'\x1f\x8b': sys.exit(f'{f} no es un campo comprimido')
    os.makedirs(os.path.dirname(d), exist_ok=True); shutil.copyfile(s, d); tot += os.path.getsize(s)
shutil.copyfile(f'{org}/manifest.json', f'{dst}/manifest.json')
# toda la publicación: solo tipos conocidos y sin rastro de credenciales
malo = re.compile(rb'BEGIN [A-Z ]*PRIVATE KEY|client_secret|password\s*[=:]\s*["\'][^"\']+|netrc|aws_secret|/home/|/datos/', re.I)
for c, _, fs in os.walk(os.path.dirname(dst)):
    for f in fs:
        p = os.path.join(c, f)
        if not re.search(r'\.(html|js|css|json|bin|woff2|svg|webp|png|ico|txt|nojekyll)$', f): sys.exit(f'Tipo de archivo no permitido: {p}')
        if not f.endswith(('.bin', '.woff2', '.webp', '.png')) and (k := malo.search(open(p, 'rb').read())): sys.exit(f'Contenido sospechoso en {p}: {k[0][:30]!r}')
if tot > 700e6: sys.exit(f'Demasiados datos: {tot/1e6:.0f} MB (GitHub Pages admite 1 GB)')
print(f'{len(quiero)} campos, {tot/1e6:.1f} MB')
