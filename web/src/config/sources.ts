import type { Text } from '../contract';

interface Source {
  name: string;
  url: string;
  /** qué aporta, para la lista de «De dónde salen los datos» */
  what: Text;
}

/** Datos y herramientas de terceros, en el orden en que se listan. */
const all = {
  duacs: {
    name: 'Copernicus Marine · DUACS',
    url: 'https://doi.org/10.48670/moi-00149',
    what: { es: 'corrientes y altura del mar', en: 'currents and sea level' },
  },
  ostia: {
    name: 'Copernicus Marine · OSTIA (Met Office)',
    url: 'https://doi.org/10.48670/moi-00165',
    what: { es: 'temperatura', en: 'temperature' },
  },
  multiobs: {
    name: 'Copernicus Marine · Multiobs',
    url: 'https://doi.org/10.48670/moi-00051',
    what: { es: 'salinidad', en: 'salinity' },
  },
  globcolour: {
    name: 'Copernicus Marine · GlobColour',
    url: 'https://doi.org/10.48670/moi-00279',
    what: { es: 'clorofila', en: 'chlorophyll' },
  },
  nasa: {
    name: 'NASA OB.DAAC',
    url: 'https://www.earthdata.nasa.gov/centers/ob-daac',
    what: { es: 'clorofila satelital de PACE, VIIRS y Sentinel-3', en: 'satellite chlorophyll from PACE, VIIRS and Sentinel-3' },
  },
  mdt: {
    name: 'CNES-CLS18',
    url: 'https://www.aviso.altimetry.fr/en/data/products/auxiliary-products/mdt.html',
    what: { es: 'topografía dinámica media', en: 'mean dynamic topography' },
  },
  gebco: {
    name: 'GEBCO 2026',
    url: 'https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa',
    what: { es: 'profundidad', en: 'depth' },
  },
  gshhg: {
    name: 'GSHHG',
    url: 'https://www.soest.hawaii.edu/pwessel/gshhg/',
    what: { es: 'línea de costa', en: 'coastline' },
  },
  spasso: {
    name: 'SPASSO',
    url: 'https://github.com/OceanCruises/SPASSO',
    what: { es: 'cálculos de transporte, de OceanCruises', en: 'transport calculations, by OceanCruises' },
  },
  eddytracker: {
    name: 'py-eddy-tracker',
    url: 'https://py-eddy-tracker.readthedocs.io/en/stable/',
    what: { es: 'detección de remolinos', en: 'eddy detection' },
  },
  maplibre: {
    name: 'MapLibre',
    url: 'https://maplibre.org/',
    what: { es: 'dibujo del mapa', en: 'map drawing' },
  },
} satisfies Record<string, Source>;

export type SourceId = keyof typeof all;
export const sources: Record<SourceId, Source> = all;
