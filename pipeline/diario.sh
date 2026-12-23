#!/usr/bin/env bash
# Lo que llama cron. Una sola corrida a la vez; el detalle queda en registro/ (30 días).
set -Eeuo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$RAIZ/registro"
exec 9>"$RAIZ/registro/.candado"
flock -n 9 || { echo "Ya hay una corrida en marcha" >&2; exit 0; }
export HDF5_USE_FILE_LOCKING=FALSE PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2
# Tope general: si algo se cuelga, la próxima corrida no puede quedar trabada detrás
nice -n 10 timeout -k 120 7h "$HOME/miniconda3/envs/spasso/bin/python" -W ignore "$RAIZ/pipeline/operar.py" "$@" >"$RAIZ/registro/$(date +%F_%H%M).log" 2>&1
