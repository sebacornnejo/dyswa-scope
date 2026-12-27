#!/usr/bin/env bash
# Lo que llama cron. Una sola corrida a la vez; el detalle queda en registro/ (30 días).
set -Eeuo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$RAIZ/registro"
# --ponerse-al-dia: solo corre si hace más de 10 horas que no se publica (el servidor estuvo caído o sin red)
if [[ "${1:-}" == --ponerse-al-dia ]]; then
  shift; [[ -z "$(find "$RAIZ/registro/.publicado" -mmin -600 2>/dev/null)" ]] || exit 0
fi
exec 9>"$RAIZ/registro/.candado"
flock -n 9 || { echo "Ya hay una corrida en marcha" >&2; exit 0; }
export HDF5_USE_FILE_LOCKING=FALSE PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2
# Los archivos temporales, en carpeta propia: /tmp es del sistema, lo usan todos y puede llenarse
export TMPDIR="$RAIZ/trabajo/tmp"; mkdir -p "$TMPDIR"
find "${TMPDIR:?}" -mindepth 1 -mtime +2 -delete 2>/dev/null || true      # restos de un corte de luz
# Tope general: si algo se cuelga, la próxima corrida no puede quedar trabada detrás
nice -n 10 timeout -k 120 7h "$HOME/miniconda3/envs/spasso/bin/python" -W ignore "$RAIZ/pipeline/operar.py" "$@" >"$RAIZ/registro/$(date +%F_%H%M).log" 2>&1
