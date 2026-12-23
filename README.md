# SPASSO remoto

Explorador web del Atlántico Sudoccidental (71–42°W, 59–32,8°S) para mirar desde el barco los campos que calcula
[SPASSO](https://github.com/OceanCruises/SPASSO) cada día: corrientes, temperatura, clorofila, remolinos e ingreso de agua
de Malvinas a la plataforma. Está en <https://sebacornnejo.github.io/spasso-remoto/>.

No reemplaza la carta náutica ni los avisos a los navegantes.

## Cómo funciona

```
servidor de cálculo ── git push ──▶ rama gh-pages ──▶ GitHub Pages ──▶ navegador
  cron, 3 veces por día              un solo commit
```

El servidor solo sale hacia afuera: no recibe conexiones ni expone nada. La web son archivos estáticos.

| Carpeta | Qué hay |
|---|---|
| `web/` | la app: TypeScript, Vite y MapLibre GL |
| `pipeline/` | descarga, cálculo, codificación y publicación |
| `.github/workflows/` | control diario de que los datos estén frescos |

### Corrida diaria

`pipeline/diario.sh` llama a `operar.py`, que:

1. baja altimetría, temperatura, salinidad y clorofila de Copernicus Marine, y clorofila de PACE, VIIRS y Sentinel-3 de la NASA;
2. calcula los días que faltan de los últimos 15 (corrientes, FTLE, origen del agua, retención, ingreso a plataforma y remolinos) y
   rehace los que Copernicus actualizó: cada mapa de altimetría se vuelve a producir a los 3 y a los 6 días, con más pasadas;
3. codifica los campos (`codec.py`), borra lo que tiene más de 30 días y arma `manifest.json`;
4. publica y comprueba desde afuera que la web muestre la versión nueva. Lo hace dos veces: antes y después de los satélites, que pueden tardar.

Si el servidor se apaga, la web sigue en línea con lo último publicado y avisa que los datos tienen horas o días. Al volver, `diario.sh
--ponerse-al-dia` (cada hora; solo actúa si hace más de 10 horas que no se publica) retoma: revisa la huella de cada archivo, rehace lo
que un apagón haya dejado a medias y completa los días que falten, también los de satélites.

Si una fuente falla, la web muestra un aviso y sigue con el último dato bueno. Todos los días `frescura.yml` la revisa desde GitHub y, si
los datos envejecen o una fuente sigue caída, el trabajo falla y GitHub manda un correo. Para escribir un aviso propio, `avisos.json`
en la raíz: `[{"id": "campaña", "level": "info", "text": {"es": "...", "en": "..."}}]` (`level`: `info`, `warn` o `error`).

Las credenciales viven solo en el servidor, fuera del repositorio.
`reunir.py` revisa cada publicación y la frena si aparece algo que no corresponde.

### Requisitos del cálculo

Los scripts esperan al lado una copia de SPASSO con las modificaciones para el Atlántico Sudoccidental (`../SPASSO_SWA`) y
las herramientas de remolinos y altimetría (`../tools`), más dos entornos conda: `spasso` y `eddy` (py-eddy-tracker).

## Desarrollo de la web

```
cd web
npm ci
npm run dev        # usa los datos de ../almacen/data
npm test
npm run build      # deja la app en dist/
```

Para publicar una versión nueva de la app: copiar `web/dist/` a `app/` y correr `pipeline/publicar.sh`.

## Datos y agradecimientos

- E.U. Copernicus Marine Service Information: altimetría DUACS, OSTIA, Multiobs y GlobColour.
- NASA Ocean Biology Processing Group: PACE/OCI, VIIRS y Sentinel-3/OLCI.
- GEBCO Compilation Group (2026), grilla GEBCO 2026. Costa: GSHHG. Topografía media: CNES-CLS18.
- Remolinos: [py-eddy-tracker](https://github.com/AntSimi/py-eddy-tracker), con los criterios de Pegliasco et al. (2022).

Hecho por Anarcomedia y el grupo [SOPHyA](https://www.cima.fcen.uba.ar/sophya/) del CIMA (UBA–CONICET).
