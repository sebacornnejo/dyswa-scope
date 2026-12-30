import type { Lang, LngLat, Manifest, VesselFix } from '../contract';
import { layerById } from '../config/layers';
import { browserLang } from '../i18n';
import { defaultUnits, type Units } from '../nav/units';

export type PanelId = 'layers' | 'route' | 'boat' | 'notices' | 'units' | 'about';
export type Overlay = 'particles' | 'eddies' | 'isobaths' | 'places' | 'graticule';
export type ParseError = 'empty' | 'format' | 'range' | 'hemisphere';
export type GpsError = 'denied' | 'timeout' | 'unavailable' | 'unsupported';

const PREFS = 'dyswa-prefs';

interface Prefs {
  lang?: Lang;
  units?: Partial<Units>;
  overlays?: Partial<Record<Overlay, boolean>>;
  speedMs?: number;
  welcomed?: boolean;
  /** Falta en lo guardado cuando la cuadrícula venía apagada: ese "apagada" no lo eligió nadie. */
  grid?: true;
}

function readPrefs(): Prefs {
  try {
    const saved = (JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Prefs) ?? {};
    if (!saved.grid) delete saved.overlays?.graticule;
    return saved;
  } catch {
    return {};
  }
}

const prefs = readPrefs();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

function units(): Units {
  const u = { ...defaultUnits };
  const allowed: { [K in keyof Units]: Units[K][] } = {
    dist: ['nm', 'km', 'mi'],
    speed: ['kn', 'kmh', 'ms'],
    temp: ['c', 'f'],
    depth: ['m', 'ft', 'fm'],
    coord: ['dmm', 'dms', 'dd'],
  };
  for (const k of Object.keys(allowed) as (keyof Units)[]) {
    const v = prefs.units?.[k];
    if (v && (allowed[k] as string[]).includes(v)) Object.assign(u, { [k]: v });
  }
  return u;
}

export const state = {
  lang: (prefs.lang === 'es' || prefs.lang === 'en' ? prefs.lang : browserLang()) as Lang,
  units: units(),
  overlays: { particles: !calm, eddies: true, isobaths: true, places: true, graticule: true, ...prefs.overlays } as Record<Overlay, boolean>,
  welcomed: prefs.welcomed === true,

  manifest: null as Manifest | null,
  manifestFailed: false,
  geoFailed: false,
  mapError: null as null | 'webgl' | 'mapfail',

  layer: 'cur',
  variants: {} as Record<string, string>,
  day: '',
  /** día que pedía un enlace y ya no está publicado */
  lostDay: null as string | null,
  detail: false,

  panel: null as PanelId | null,
  card: false,
  pin: null as LngLat | null,
  held: null as LngLat | null,
  eddy: null as string | null,

  fix: null as VesselFix | null,
  follow: false,
  /** el mapa se movió con la mano: el GPS sigue, el recentrado espera */
  followPaused: false,
  locating: false,
  gpsError: null as GpsError | null,
  manualText: '',
  manualError: null as ParseError | null,
  /** las coordenadas venían sin hemisferio y se tomaron como sur y oeste */
  manualAssumed: null as LngLat | null,

  route: [] as LngLat[],
  history: [] as LngLat[][],
  fromVessel: true,
  routeMode: false,
  routeSel: null as number | null,
  routeText: '',
  routeError: null as ParseError | null,
  routeAssumed: null as LngLat | null,
  /** incluir la posición del barco al compartir o exportar */
  shareBoat: true,
  routeNote: '' as '' | 'copied' | 'opened' | 'manual',
  speedMs: prefs.speedMs && prefs.speedMs > 0 ? prefs.speedMs : (10 * 1852) / 3600,
  speedText: null as string | null,
};

export function save(): void {
  const data: Prefs = {
    lang: state.lang,
    units: state.units,
    overlays: state.overlays,
    speedMs: state.speedMs,
    welcomed: state.welcomed,
    grid: true,
  };
  try {
    localStorage.setItem(PREFS, JSON.stringify(data));
  } catch {
    /* modo privado: las preferencias duran lo que dure la pestaña */
  }
}

let renderer: () => void = () => undefined;
let queued = false;

export const onRender = (fn: () => void): void => void (renderer = fn);

export function invalidate(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    renderer();
  });
}

/* ------------------------------------------------------------- hash */

const num = (x: number) => Number(x.toFixed(4)).toString();
const point = (p: LngLat) => `${num(p[1])},${num(p[0])}`;

function parsePoint(text: string): LngLat | null {
  const [lat, lon, extra] = text.split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
  return extra === undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}

export function toHash(): string {
  const parts = [`c=${state.layer}`];
  const v = state.variants[state.layer];
  if (v) parts.push(`v=${v}`);
  // el último día no se escribe: un enlace guardado debe seguir abriendo en lo más nuevo
  if (state.day && state.day !== state.manifest?.days.at(-1)) parts.push(`d=${state.day}`);
  if (state.pin) parts.push(`p=${point(state.pin)}`);
  if (state.route.length) {
    parts.push(`r=${state.route.map(point).join(';')}`);
    if (state.fromVessel) parts.push('rb=1');
  }
  return `#${parts.join('&')}`;
}

/** Enlace que se comparte: incluye la salida desde el barco como un punto más. */
export function shareHash(points: LngLat[]): string {
  return `#c=${state.layer}&r=${points.map(point).join(';')}`;
}

export function fromHash(hash: string): void {
  const q = new URLSearchParams(hash.slice(1));
  const layer = layerById(q.get('c') ?? '');
  if (layer) {
    state.layer = layer.id;
    const v = layer.variants.find((x) => x.id === q.get('v'));
    if (v) state.variants[layer.id] = v.id;
  }
  const day = q.get('d');
  if (day && /^\d{4}-\d\d-\d\d$/.test(day)) state.day = day;
  const pin = q.get('p') ? parsePoint(q.get('p')!) : null;
  if (pin) {
    state.pin = pin;
    state.card = true;
  }
  const route = (q.get('r') ?? '')
    .split(';')
    .slice(0, 100)
    .map(parsePoint)
    .filter((p): p is LngLat => p !== null);
  if (route.length) {
    state.route = route;
    state.fromVessel = q.get('rb') === '1';
    state.routeNote = 'opened';
    state.panel = 'route';
  }
}
