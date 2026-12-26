/**
 * Contrato entre el servidor de cálculo, los datos publicados y los módulos de la app.
 * Cualquier cambio aquí obliga a revisar pipeline/codec.py y pipeline/publicar.py.
 */
import type { SourceId } from './config/sources';

export type LngLat = [lon: number, lat: number];
export type Lang = 'es' | 'en';
export type Text = Record<Lang, string>;

/* ------------------------------------------------------------------ datos */

/** Conjuntos de datos que publica el servidor. Un archivo por día de dato. */
export type DataId =
  | 'cur' | 'adt' | 'sst' | 'sss' | 'chl'
  | 'pace' | 'viirs' | 'olci' | 'pace3' | 'viirs3' | 'olci3'
  | 'intr' | 'adv' | 'ftle' | 'ret'
  | 'ow' | 'ke';

export interface FileRef {
  /** ruta relativa a data/, con huella en el nombre: nunca cambia de contenido */
  f: string;
  /** bytes a descargar */
  b: number;
  /** versión de más detalle, solo a pedido (clorofila satelital) */
  hd?: { f: string; b: number };
  /** porcentaje de mar con dato, para los sensores que tapan las nubes */
  cov?: number;
}

export type NoticeCode =
  | 'stale'        // la fuente no publicó datos nuevos: se muestra el último disponible
  | 'missing'      // no hay ningún dato de esa fuente en la ventana
  | 'download'     // no se pudo descargar (servidor caído o cambio en el servicio)
  | 'compute'      // falló un cálculo propio
  | 'cloudy'       // el satélite pasó, pero casi todo estaba nublado
  | 'manual';      // texto escrito por el equipo

export interface Notice {
  id: string;
  level: 'info' | 'warn' | 'error';
  code: NoticeCode;
  /** capas afectadas; vacío = toda la web */
  layers: DataId[] | ['eddies'] | [];
  /** nombre de la fuente, sin traducir: "Copernicus Marine · OSTIA" */
  source?: string;
  /** último día con dato, AAAA-MM-DD */
  last?: string;
  /** solo para code = manual */
  text?: Text;
}

export interface Manifest {
  v: 1;
  /** última corrida que terminó, ISO UTC */
  generated: string;
  /** oeste, sur, este, norte */
  region: [number, number, number, number];
  /** días navegables, ascendente, hasta 15 */
  days: string[];
  layers: Partial<Record<DataId, Record<string, FileRef>>>;
  eddies: Record<string, FileRef>;
  bathy: FileRef;
  notices: Notice[];
}

/** Transformación aplicada antes de cuantizar. l20: ln(1 + v/20), para profundidad en metros. */
export type Transform = 'lin' | 'log10' | 'l20';

export interface Band {
  name: string;
  /** 0 = sin dato; 1..255 = min..max en el espacio transformado */
  q: Uint8Array;
  min: number;
  max: number;
  tf: Transform;
}

/** Grilla regular lon/lat. Fila 0 al norte. lon0/lat0 son el centro de la primera celda. */
export interface Field {
  id: DataId | 'bathy';
  /** día del dato */
  day: string;
  nx: number;
  ny: number;
  lon0: number;
  lat0: number;
  dlon: number;
  /** negativo */
  dlat: number;
  bands: Band[];
}

export interface Eddy {
  /** A1, C3...: el nombre vale solo para ese día */
  id: string;
  /** 1 anticiclónico, -1 ciclónico */
  p: 1 | -1;
  state: 'firm' | 'recent' | 'weak';
  lon: number;
  lat: number;
  /** cm, último día y mediana del seguimiento */
  amp: number;
  ampMed: number;
  /** km */
  rad: number;
  /** m/s */
  spd: number;
  /** días seguido; full = desde antes de la ventana */
  days: number;
  full: boolean;
  /** toca aguas de menos de 200 m */
  shelf: boolean;
  /** km recorridos en la ventana y rumbo en grados (null si casi no se movió) */
  dist: number;
  dir: number | null;
  /** una posición por día, la última es la actual */
  track: LngLat[];
  /** contorno cerrado actual */
  ring: LngLat[];
}

export interface EddyDay {
  day: string;
  window: number;
  eddies: Eddy[];
}

export interface Place {
  name: string;
  lon: number;
  lat: number;
  /** 1 siempre visible, 2 desde zoom 5, 3 desde zoom 6.5 */
  rank: 1 | 2 | 3;
  kind: 'city' | 'port' | 'sea' | 'island';
  /** hacia dónde va el texto respecto del punto */
  side?: 'left' | 'right';
  en?: string;
}

/** public/geo/*.json */
export interface GeoData {
  /** polígonos de tierra: anillo exterior y agujeros */
  land: GeoJSON.FeatureCollection<GeoJSON.Polygon>;
  /** propiedad depth: 200 | 1000 */
  isobaths: GeoJSON.FeatureCollection<GeoJSON.LineString, { depth: number }>;
  places: Place[];
}

/* ------------------------------------------------------------------ capas */

export type UnitGroup = 'speed' | 'temp' | 'height' | 'depth' | 'none';

export interface Variant {
  id: string;
  label: Text;
  data: DataId | 'bathy';
  /** banda que se colorea; 'speed' = módulo de u,v */
  band: string;
  /** rango de la escala de color, en la unidad base */
  range: [number, number];
  scale: 'lin' | 'log' | 'l20';
  palette: string[];
  unit: string;
  unitGroup: UnitGroup;
  digits: number;
  /** marcas de la leyenda, en la unidad base */
  ticks: number[];
}

export interface LayerDef {
  id: string;
  group: 'now' | 'satellite' | 'transport' | 'eddies' | 'bottom';
  name: Text;
  /** una frase para quien navega, no para especialistas */
  hint: Text;
  /** explicación más larga, en la ficha de la capa */
  about: Text;
  source: SourceId[];
  /** la calculamos nosotros con esta herramienta */
  tool?: SourceId;
  variants: Variant[];
  /** días de atraso tolerados al buscar el dato más cercano hacia atrás */
  maxAge: number;
}

/* --------------------------------------------------------------- estado */

export interface VesselFix {
  lon: number;
  lat: number;
  /** m; null si se ingresó a mano */
  accuracy: number | null;
  source: 'gps' | 'manual';
  time: number;
  /** grados y m/s, si el equipo los informa */
  heading: number | null;
  speed: number | null;
}

/* --------------------------------------------------------------- mapa */

export interface MapEvents {
  /** toque o clic sobre el mapa que no cayó en un punto de ruta */
  tap: (p: LngLat) => void;
  /** pulsación larga o clic derecho */
  hold: (p: LngLat) => void;
  /** el cursor se mueve (solo con ratón); null al salir */
  hover: (p: LngLat | null) => void;
  /** se arrastró el punto de ruta i */
  waypointMoved: (i: number, p: LngLat, done: boolean) => void;
  /** se tocó el punto de ruta i */
  waypointTap: (i: number) => void;
  /** se tocó un remolino */
  eddyTap: (id: string) => void;
  /** el usuario movió el mapa con la mano: deja de seguir al barco */
  userPan: () => void;
  ready: () => void;
}

export interface MapView {
  on<K extends keyof MapEvents>(e: K, fn: MapEvents[K]): void;
  setGeo(geo: GeoData): void;
  /** colorea un campo; null lo quita. Al cambiar de campo funde en 250 ms */
  setField(field: Field | null, variant: Variant | null): void;
  /** corrientes para las partículas; null las apaga */
  setFlow(cur: Field | null): void;
  setEddies(day: EddyDay | null, selected: string | null): void;
  setOverlay(name: 'isobaths' | 'graticule' | 'places', on: boolean): void;
  setLang(lang: Lang): void;
  /** posición del barco; follow mantiene el mapa centrado */
  setVessel(fix: VesselFix | null, follow: boolean): void;
  /** puntos de la ruta; from = el primer tramo sale del barco */
  setRoute(points: LngLat[], from: LngLat | null, selected: number | null): void;
  /** marca del punto consultado */
  setPin(p: LngLat | null): void;
  flyTo(p: LngLat, zoom?: number): void;
  fitRegion(): void;
  /** espacio tapado por paneles, en px, para centrar bien */
  setPadding(p: { top: number; right: number; bottom: number; left: number }): void;
  zoomBy(delta: number): void;
  resize(): void;
}
