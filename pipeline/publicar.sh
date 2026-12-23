#!/usr/bin/env bash
# Publica la app (app/) y los datos en la rama gh-pages, siempre como un único commit:
# el repositorio no acumula historia de datos. Solo sube lo que la web necesita.
set -Eeuo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; RAIZ="$(dirname "$AQUI")"
REPO="${REPO:-git@github.com:sebacornnejo/spasso-remoto.git}"
WEB="${WEB:-https://sebacornnejo.github.io/spasso-remoto}"
PUB="$RAIZ/publicacion"
export GIT_DIR="$RAIZ/.git-publicacion" GIT_WORK_TREE="$PUB"
export GIT_SSH_COMMAND="ssh -i $HOME/.ssh/spasso_remoto -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30 -o UserKnownHostsFile=$AQUI/github_host -o StrictHostKeyChecking=yes -o CheckHostIP=no"
export GIT_AUTHOR_NAME="sebacornnejo" GIT_AUTHOR_EMAIL="121766445+sebacornnejo@users.noreply.github.com"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

[[ -f "$RAIZ/app/index.html" ]] || { echo "Falta la app compilada en app/ (ver README)" >&2; exit 1; }
rm -rf "$PUB.nuevo"; mkdir -p "$PUB.nuevo"
cp -a "$RAIZ/app/." "$PUB.nuevo/"; touch "$PUB.nuevo/.nojekyll"
python3 "$AQUI/reunir.py" "$RAIZ/almacen/data" "$PUB.nuevo/data"
rm -rf "$PUB"; mv "$PUB.nuevo" "$PUB"

[[ -d "$GIT_DIR" ]] || { git init -q; git config gc.auto 0; }
git add -A
ARBOL="$(git write-tree)"
COMMIT="$(git commit-tree "$ARBOL" -m "Datos al $(python3 -c "import json;print(json.load(open('$PUB/data/manifest.json'))['days'][-1])")")"
for i in 1 2 3; do
  git push -q -f "$REPO" "$COMMIT:refs/heads/gh-pages" && break
  [[ $i == 3 ]] && { echo "No se pudo subir a GitHub" >&2; exit 1; }
  sleep $((30 * i))
done
git update-ref refs/heads/publicado "$COMMIT"
git reflog expire --expire=now --all; git gc -q --prune=now
echo "subido: $(du -sh "$PUB" | cut -f1) en $(find "$PUB" -type f | wc -l) archivos"

# GitHub tarda uno o dos minutos en servirlo: se comprueba desde afuera
QUIERO="$(python3 -c "import json;print(json.load(open('$PUB/data/manifest.json'))['generated'])")"
for i in $(seq 1 30); do
  VEO="$(curl -fsS -m 20 "$WEB/data/manifest.json?t=$RANDOM$i" 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['generated'])" 2>/dev/null || true)"
  [[ "$VEO" == "$QUIERO" ]] && { echo "en línea: $WEB/ ($VEO)"; exit 0; }
  sleep 20
done
echo "Subido, pero la web sigue mostrando ${VEO:-nada} tras 10 minutos" >&2; exit 1
