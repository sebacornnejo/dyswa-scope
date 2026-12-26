# dySWA Scope

[Español](#español) · [English](#english)

## Español

Explorador web del Atlántico Sudoccidental (71–42°W, 59–32,8°S) para ver desde el barco cómo cambia el mar
cada día: corrientes, temperatura, clorofila, remolinos e ingreso de agua de Malvinas a la plataforma. El nombre viene de
*dynamic Southwestern Atlantic*. Está en <https://sebacornnejo.github.io/dyswa-scope/>.

No reemplaza la carta náutica ni los avisos a los navegantes.

### Cómo funciona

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

#### Corrida diaria

`pipeline/diario.sh` llama a `operar.py`, que:

1. descarga altimetría, temperatura, salinidad y clorofila de Copernicus Marine, y clorofila de PACE, VIIRS y Sentinel-3 de la NASA;
2. calcula los días que faltan de los últimos 15 (corrientes, FTLE, origen del agua, retención, ingreso a plataforma y remolinos) y
   rehace los que Copernicus actualizó: cada mapa de altimetría se vuelve a producir a los 3 y a los 6 días, con más pasadas;
3. codifica los campos (`codec.py`), borra lo que tiene más de 30 días y prepara `manifest.json`;
4. publica y comprueba desde afuera que la web muestre la versión nueva. Lo hace dos veces: antes y después de los satélites, que pueden tardar.

Si el servidor se apaga, la web sigue en línea con lo último publicado y avisa que los datos tienen horas o días. Al volver, `diario.sh
--ponerse-al-dia` (cada hora; solo actúa si hace más de 10 horas que no se publica) retoma: revisa la huella de cada archivo, rehace lo
que un apagón haya dejado a medias y completa los días que falten, también los de satélites.

Si una fuente falla, la web muestra un aviso y sigue con el último dato bueno. Todos los días `frescura.yml` la revisa desde GitHub y, si
los datos envejecen o una fuente sigue caída, el trabajo falla y GitHub envía un correo. Para escribir un aviso propio, `avisos.json`
en la raíz: `[{"id": "campaña", "level": "info", "text": {"es": "...", "en": "..."}}]` (`level`: `info`, `warn` o `error`).

Las credenciales viven solo en el servidor, fuera del repositorio.
`reunir.py` revisa cada publicación y la frena si aparece algo que no corresponde.

#### Requisitos del cálculo

Los scripts esperan al lado una copia de SPASSO con las modificaciones para el Atlántico Sudoccidental (`../SPASSO_SWA`) y
las herramientas de remolinos y altimetría (`../tools`), más dos entornos conda: `spasso` y `eddy` (py-eddy-tracker).

### Desarrollo de la web

```
cd web
npm ci
npm run dev        # usa los datos de ../almacen/data
npm test
npm run build      # deja la app en dist/
```

Para publicar una versión nueva de la app: copiar `web/dist/` a `app/` y ejecutar `pipeline/publicar.sh`.

### Datos y agradecimientos

- Generado con información del E.U. Copernicus Marine Service: [altimetría DUACS](https://doi.org/10.48670/moi-00149),
  [OSTIA](https://doi.org/10.48670/moi-00165), [Multiobs](https://doi.org/10.48670/moi-00051) y [GlobColour](https://doi.org/10.48670/moi-00279).
- [NASA OB.DAAC](https://www.earthdata.nasa.gov/centers/ob-daac), Ocean Biology Processing Group: PACE/OCI, VIIRS y Sentinel-3/OLCI.
- GEBCO Compilation Group (2026), [malla GEBCO 2026](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa). Costa:
  [GSHHG](https://www.soest.hawaii.edu/pwessel/gshhg/). Topografía media: [CNES-CLS18](https://www.aviso.altimetry.fr/en/data/products/auxiliary-products/mdt.html).
- Transporte: módulos de [SPASSO](https://github.com/OceanCruises/SPASSO), de OceanCruises (licencia MIT), que se usan desde el
  servidor y no se redistribuyen aquí.
- Remolinos: [py-eddy-tracker](https://py-eddy-tracker.readthedocs.io/en/stable/), con los criterios de Pegliasco et al. (2022).

Gracias a los equipos de SPASSO y py-eddy-tracker, que comparten su código. dySWA Scope es un proyecto independiente: no es un
producto de ellos ni de quienes proveen los datos, y sus errores son nuestros.

Hecho por Anarcomedia y el grupo [SOPHyA](https://www.cima.fcen.uba.ar/sophya/) del CIMA (UBA–CONICET).

## English

Web explorer of the Southwestern Atlantic (71–42°W, 59–32.8°S) to see from the ship how the sea changes every day: currents,
temperature, chlorophyll, eddies and Malvinas water entering the shelf. The name comes from *dynamic Southwestern Atlantic*.
It is at <https://sebacornnejo.github.io/dyswa-scope/>.

It does not replace the nautical chart or notices to mariners.

### How it works

```
compute server ── git push ──▶ gh-pages branch ──▶ GitHub Pages ──▶ browser
  cron, 3 times a day            a single commit
```

The server only makes outgoing connections: it accepts none and exposes nothing. The site is static files.

| Folder | Contents |
|---|---|
| `web/` | the app: TypeScript, Vite and MapLibre GL |
| `pipeline/` | download, computation, encoding and publishing |
| `.github/workflows/` | daily check that the data are fresh |

#### Daily run

`pipeline/diario.sh` calls `operar.py`, which:

1. downloads altimetry, temperature, salinity and chlorophyll from Copernicus Marine, and PACE, VIIRS and Sentinel-3 chlorophyll from NASA;
2. computes the missing days of the last 15 (currents, FTLE, water origin, retention, shelf intrusions and eddies) and redoes those
   that Copernicus updated: each altimetry map is produced again 3 and 6 days later, with more satellite passes;
3. encodes the fields (`codec.py`), deletes anything older than 30 days and prepares `manifest.json`;
4. publishes, and checks from outside that the site shows the new version. It does this twice: before and after the satellites, which can take a while.

If the server goes down, the site stays online with the last published data and says how many hours or days old they are. When it comes
back, `diario.sh --ponerse-al-dia` (every hour; it only acts if nothing has been published for more than 10 hours) picks up again: it
checks the hash of every file, redoes whatever an outage left half done and fills in the missing days, including the satellite ones.

If a source fails, the site shows a notice and carries on with the last good data. Every day `frescura.yml` checks the site from GitHub
and, if the data are getting old or a source is still down, the job fails and GitHub sends an email. To write your own notice, use
`avisos.json` in the root folder: `[{"id": "cruise", "level": "info", "text": {"es": "...", "en": "..."}}]` (`level`: `info`, `warn` or `error`).

Credentials live only on the server, outside the repository.
`reunir.py` checks every release and stops it if anything that does not belong there shows up.

#### Requirements for the computation

The scripts expect, next to this folder, a copy of SPASSO with the changes for the Southwestern Atlantic (`../SPASSO_SWA`) and the eddy
and altimetry tools (`../tools`), plus two conda environments: `spasso` and `eddy` (py-eddy-tracker).

### Web development

```
cd web
npm ci
npm run dev        # uses the data in ../almacen/data
npm test
npm run build      # leaves the app in dist/
```

To publish a new version of the app: copy `web/dist/` to `app/` and run `pipeline/publicar.sh`.

### Data and acknowledgements

- Generated using E.U. Copernicus Marine Service Information: [DUACS altimetry](https://doi.org/10.48670/moi-00149),
  [OSTIA](https://doi.org/10.48670/moi-00165), [Multiobs](https://doi.org/10.48670/moi-00051) and [GlobColour](https://doi.org/10.48670/moi-00279).
- [NASA OB.DAAC](https://www.earthdata.nasa.gov/centers/ob-daac), Ocean Biology Processing Group: PACE/OCI, VIIRS and Sentinel-3/OLCI.
- GEBCO Compilation Group (2026), [GEBCO 2026 Grid](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa). Coastline:
  [GSHHG](https://www.soest.hawaii.edu/pwessel/gshhg/). Mean dynamic topography: [CNES-CLS18](https://www.aviso.altimetry.fr/en/data/products/auxiliary-products/mdt.html).
- Transport: modules from [SPASSO](https://github.com/OceanCruises/SPASSO), by OceanCruises (MIT licence), which are used on the
  server and not redistributed here.
- Eddies: [py-eddy-tracker](https://py-eddy-tracker.readthedocs.io/en/stable/), with the criteria of Pegliasco et al. (2022).

Thanks to the SPASSO and py-eddy-tracker teams, who share their code. dySWA Scope is an independent project: it is not a product of
theirs or of the data providers, and its errors are ours.

Made by Anarcomedia and the [SOPHyA](https://www.cima.fcen.uba.ar/sophya/) group at CIMA (UBA–CONICET).
