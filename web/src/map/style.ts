import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { LngLat } from '../contract';
import { mercX, mercY } from './geodesy';

export type Region = [west: number, south: number, east: number, north: number];

export const ANTICYCLONE = '#ff7a3d';
export const CYCLONE = '#39b6ff';
const LIME = '#a8ff00';
const SEA = '#15151d';
const LAND = '#060608';

export const empty = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });

const get = (name: string): ExpressionSpecification => ['get', name];
const kind = (name: string): ExpressionSpecification => ['==', get('kind'), name];
/** Valor según el remolino esté seleccionado, normal o en segundo plano. */
const tone = (selected: number, normal: number, dimmed: number): ExpressionSpecification => [
  'match', get('tone'), 1, selected, 2, dimmed, normal,
];
const spin: ExpressionSpecification = ['case', ['==', get('p'), 1], ANTICYCLONE, CYCLONE];
const zoomed = (...stops: (number | ExpressionSpecification)[]): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], ...stops] as ExpressionSpecification;

const contour: ExpressionSpecification = ['==', get('kind'), 'ring'];
const firm: ExpressionSpecification = ['all', contour, ['==', get('state'), 'firm']];
const loose: ExpressionSpecification = ['all', contour, ['!=', get('state'), 'firm']];
const rounded = { 'line-join': 'round', 'line-cap': 'round' } as const;
const free = { 'icon-allow-overlap': true, 'icon-ignore-placement': true } as const;

const layers: LayerSpecification[] = [
  { id: 'sea', type: 'background', paint: { 'background-color': SEA } },
  // Aquí van las capas propias: campo y estelas.
  { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': LAND } },
  {
    id: 'coast', type: 'line', source: 'land', layout: rounded,
    paint: { 'line-color': '#e6e9f5', 'line-opacity': 0.85, 'line-width': zoomed(3, 0.5, 6, 0.9, 10, 1.4) },
  },
  {
    // Sobre los campos claros la línea blanca se perdería; sobre los oscuros este borde no se nota.
    id: 'graticule-casing', type: 'line', source: 'graticule',
    paint: { 'line-color': '#000000', 'line-opacity': 0.2, 'line-width': 2.4 },
  },
  {
    id: 'graticule', type: 'line', source: 'graticule',
    paint: { 'line-color': '#ffffff', 'line-opacity': 0.16, 'line-width': 1 },
  },
  {
    id: 'isobath-casing', type: 'line', source: 'isobaths', layout: rounded,
    paint: {
      'line-color': '#000000',
      'line-opacity': ['match', get('depth'), 200, 0.6, 0.38],
      'line-width': zoomed(3, ['match', get('depth'), 200, 2.4, 1.4], 8, ['match', get('depth'), 200, 4.4, 2.8]),
    },
  },
  {
    id: 'isobath-1000', type: 'line', source: 'isobaths', layout: rounded, filter: ['==', get('depth'), 1000],
    paint: { 'line-color': '#dfe3f2', 'line-opacity': 0.7, 'line-width': zoomed(3, 0.6, 8, 1.1) },
  },
  {
    id: 'isobath-200', type: 'line', source: 'isobaths', layout: rounded, filter: ['==', get('depth'), 200],
    paint: { 'line-color': '#ffffff', 'line-width': zoomed(3, 1.1, 8, 2.2) },
  },
  // Un velo apenas perceptible sobre lo que queda fuera de la región, que tiene costa pero no datos.
  { id: 'outside', type: 'fill', source: 'frame', filter: kind('outside'), paint: { 'fill-color': '#000000', 'fill-opacity': 0.42, 'fill-antialias': false } },
  { id: 'frame', type: 'line', source: 'frame', filter: kind('frame'), paint: { 'line-color': '#ffffff', 'line-width': 1, 'line-opacity': 0.13 } },

  // De lejos hay unos cien contornos: quedan finos y tenues para no competir con el campo, y toman cuerpo al acercarse.
  {
    id: 'eddy-fill', type: 'fill', source: 'eddies', filter: ['all', kind('core'), ['==', get('state'), 'firm']],
    paint: { 'fill-color': spin, 'fill-opacity': zoomed(4, tone(0.24, 0.03, 0), 6, tone(0.24, 0.1, 0.03)), 'fill-antialias': false },
  },
  {
    id: 'eddy-casing', type: 'line', source: 'eddies', filter: firm, layout: rounded,
    paint: {
      'line-color': '#000000',
      'line-opacity': zoomed(4, tone(0.8, 0.22, 0.1), 6, tone(0.8, 0.5, 0.2)),
      'line-width': zoomed(3, tone(4, 1.6, 1.4), 5, tone(5, 2.4, 2.2), 7, tone(6.4, 4, 3.4)),
    },
  },
  {
    id: 'eddy-firm', type: 'line', source: 'eddies', filter: firm, layout: rounded,
    paint: {
      'line-color': spin,
      'line-opacity': zoomed(4, tone(1, 0.55, 0.28), 6, tone(1, 0.95, 0.4)),
      'line-width': zoomed(3, tone(2.2, 0.7, 0.6), 5, tone(2.8, 1.1, 1), 7, tone(3.6, 2, 1.6)),
    },
  },
  {
    // El doble de ancho y la mitad de guion: los trazos coinciden con los de la línea de color y los huecos quedan libres.
    id: 'eddy-loose-casing', type: 'line', source: 'eddies', filter: loose,
    paint: {
      'line-color': '#000000', 'line-dasharray': [1.1, 0.9],
      'line-opacity': zoomed(4, tone(0.8, 0.2, 0.1), 6, tone(0.8, 0.5, 0.2)),
      'line-width': zoomed(3, tone(4, 1.2, 1.2), 5, tone(4.8, 1.8, 1.8), 7, tone(6, 3.2, 2.8)),
    },
  },
  {
    id: 'eddy-loose', type: 'line', source: 'eddies', filter: loose,
    paint: {
      'line-color': spin, 'line-dasharray': [2.2, 1.8],
      'line-opacity': zoomed(4, tone(1, 0.4, 0.2), 6, tone(1, 0.85, 0.35)),
      'line-width': zoomed(3, tone(2, 0.6, 0.6), 5, tone(2.4, 0.9, 0.9), 7, tone(3, 1.6, 1.4)),
    },
  },
  {
    id: 'eddy-track-casing', type: 'line', source: 'eddies', filter: kind('track'), layout: rounded,
    paint: { 'line-color': '#000000', 'line-width': tone(5, 3, 3), 'line-opacity': zoomed(4.8, tone(0.7, 0, 0), 5.8, tone(0.7, 0.45, 0.15)) },
  },
  {
    id: 'eddy-track', type: 'line', source: 'eddies', filter: kind('track'), layout: rounded,
    paint: { 'line-color': spin, 'line-width': tone(2.6, 1.3, 1.1), 'line-opacity': zoomed(4.8, tone(1, 0, 0), 5.8, tone(1, 0.95, 0.35)) },
  },
  {
    id: 'eddy-start', type: 'circle', source: 'eddies', filter: kind('start'),
    paint: {
      'circle-radius': tone(4.5, 2.6, 2.4), 'circle-color': '#000000', 'circle-stroke-color': spin, 'circle-stroke-width': tone(2, 1.3, 1.1),
      'circle-opacity': zoomed(4.8, tone(1, 0, 0), 5.8, tone(1, 0.9, 0.3)),
      'circle-stroke-opacity': zoomed(4.8, tone(1, 0, 0), 5.8, tone(1, 0.95, 0.4)),
    },
  },
  {
    id: 'eddy-now', type: 'circle', source: 'eddies', filter: kind('now'),
    paint: {
      'circle-radius': zoomed(3, tone(4, 1.2, 1.1), 5, tone(5, 2, 1.9), 7, tone(6, 4, 3.4)), 'circle-color': spin,
      'circle-stroke-color': '#000000', 'circle-stroke-width': 1,
      'circle-opacity': zoomed(4, tone(1, 0.6, 0.25), 6, tone(1, 1, 0.4)),
      'circle-stroke-opacity': zoomed(4, tone(1, 0.3, 0.1), 6, tone(1, 0.8, 0.3)),
    },
  },
  {
    id: 'eddy-arrow', type: 'symbol', source: 'eddies',
    filter: ['all', kind('arrow'), ['any', ['!', get('extra')], ['>=', ['zoom'], 7]], ['any', ['==', get('tone'), 1], ['>=', ['zoom'], 5]]],
    layout: { 'icon-image': get('icon'), 'icon-rotate': get('turn'), 'icon-rotation-alignment': 'map', 'icon-size': zoomed(3.6, 0.55, 5, 0.65, 8, 1.15), ...free },
    paint: { 'icon-opacity': tone(1, 1, 0.45) },
  },

  {
    id: 'route-casing', type: 'line', source: 'route', layout: rounded,
    paint: { 'line-color': '#000000', 'line-width': 6, 'line-opacity': 0.75 },
  },
  { id: 'route-line', type: 'line', source: 'route', filter: kind('leg'), layout: rounded, paint: { 'line-color': LIME, 'line-width': 2.6 } },
  {
    id: 'route-first', type: 'line', source: 'route', filter: kind('from'),
    paint: { 'line-color': LIME, 'line-width': 2.6, 'line-dasharray': [2, 1.6] },
  },
  { id: 'accuracy-fill', type: 'fill', source: 'accuracy', paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.12 } },
  { id: 'accuracy-line', type: 'line', source: 'accuracy', paint: { 'line-color': '#ffffff', 'line-width': 1.2, 'line-opacity': 0.8 } },

  // Se ubican de la última a la primera: los nombres de lugar ganan su espacio antes que los remolinos y las isobatas.
  {
    id: 'isobath-label', type: 'symbol', source: 'isobaths', minzoom: 5.4,
    filter: ['any', ['==', get('depth'), 200], ['>=', ['zoom'], 7]],
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 420, 'icon-image': get('icon'),
      'icon-rotation-alignment': 'map', 'icon-keep-upright': true, 'icon-padding': 12,
      'symbol-sort-key': get('depth'),
    },
  },
  {
    id: 'eddy-label', type: 'symbol', source: 'eddies', minzoom: 4.8,
    filter: ['all', kind('label'), ['!=', get('tone'), 1], ['any', ['==', get('state'), 'firm'], ['>=', ['zoom'], 6]]],
    layout: {
      'icon-image': get('icon'), 'icon-anchor': 'bottom', 'icon-offset': [0, -5], 'icon-padding': 7, 'symbol-sort-key': get('order'),
    },
    paint: { 'icon-opacity': tone(1, 1, 0.5) },
  },
  {
    id: 'places', type: 'symbol', source: 'places',
    filter: ['any', ['==', get('rank'), 1], ['all', ['==', get('rank'), 2], ['>=', ['zoom'], 5]], ['>=', ['zoom'], 6.5]],
    layout: {
      'icon-image': get('icon'), 'icon-anchor': get('anchor'), 'icon-offset': get('offset'), 'icon-padding': 4, 'symbol-sort-key': get('rank'),
    },
  },
  {
    id: 'eddy-label-selected', type: 'symbol', source: 'eddies', filter: ['all', kind('label'), ['==', get('tone'), 1]],
    layout: { 'icon-image': get('icon'), 'icon-anchor': 'bottom', 'icon-offset': [0, -8], 'icon-size': 1.25, 'icon-allow-overlap': true },
  },
];

export const OVERLAYS: Record<'isobaths' | 'graticule' | 'places', string[]> = {
  isobaths: ['isobath-casing', 'isobath-1000', 'isobath-200', 'isobath-label'],
  graticule: ['graticule-casing', 'graticule'],
  places: ['places'],
};

export function baseStyle([west, south, east, north]: Region): StyleSpecification {
  const ring: LngLat[] = [[west, south], [east, south], [east, north], [west, north], [west, south]];
  const world: LngLat[] = [[-179.9, -85], [179.9, -85], [179.9, 85], [-179.9, 85], [-179.9, -85]];
  const frame: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { kind: 'outside' }, geometry: { type: 'Polygon', coordinates: [world, ring] } },
      { type: 'Feature', properties: { kind: 'frame' }, geometry: { type: 'LineString', coordinates: ring } },
    ],
  };
  const source = (data = empty(), extra = {}) => ({ type: 'geojson' as const, data, ...extra });
  return {
    version: 8,
    center: [(west + east) / 2, latitudeMiddle(south, north)],
    sources: {
      land: source(empty(), { tolerance: 0.3 }),
      isobaths: source(),
      graticule: source(),
      frame: source(frame),
      eddies: source(),
      route: source(empty(), { tolerance: 0.1 }),
      accuracy: source(),
      places: source(),
    },
    layers,
  };
}

const latitudeMiddle = (south: number, north: number): number => {
  const y = (mercY(south) + mercY(north)) / 2;
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
};

export const spanOf = ([west, south, east, north]: Region): { width: number; height: number } => ({
  width: mercX(east) - mercX(west),
  height: mercY(south) - mercY(north),
});
