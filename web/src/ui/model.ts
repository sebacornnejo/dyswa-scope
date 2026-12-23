import type { DataId, GeoData, Lang, LayerDef, LngLat, Variant } from '../contract';
import { layerById, layers } from '../config/layers';
import { pick, pickVariant, type Pick } from '../data/store';
import { dayLabel, dict } from '../i18n';
import type { LandIndex } from '../nav/geodesy';
import { state } from './state';

export const world: { geo: GeoData | null; land: LandIndex | null } = { geo: null, land: null };

export const layer = (): LayerDef => layerById(state.layer) ?? layers[0];
export const variantOf = (l: LayerDef): Variant => l.variants.find((v) => v.id === state.variants[l.id]) ?? l.variants[0];
export const variant = (): Variant => variantOf(layer());

export function pickFor(l: LayerDef, v: Variant = variantOf(l), day = state.day): Pick | null {
  return state.manifest && day ? pickVariant(state.manifest, l, v, day) : null;
}

export const pickEddies = (day = state.day): Pick | null => (state.manifest && day ? pick(state.manifest.eddies, day, 3) : null);

/** Nombre de un archivo para los avisos: «Corrientes, 22 dic». */
export const fileName =
  (name: (lang: Lang) => string, day: string) =>
  (lang: Lang): string =>
    `${name(lang)}, ${dayLabel(day, lang)}`;

export const layerName = (l: LayerDef, day: string): ((lang: Lang) => string) => fileName((lang) => l.name[lang], day);
export const bathyName = (lang: Lang): string => dict(lang).notices.bathy;
export const eddiesName = (day: string): ((lang: Lang) => string) => fileName((lang) => dict(lang).notices.eddies, day);

export const layerOfData = (id: DataId): LayerDef | undefined => layers.find((l) => l.variants.some((v) => v.data === id));

export const inRegion = ([lon, lat]: LngLat): boolean => {
  const [w, s, e, n] = state.manifest?.region ?? [-71, -59, -42, -32.8];
  return lon >= w && lon <= e && lat >= s && lat <= n;
};

/** El punto del que habla la ficha: el consultado o, si no hay, el barco. */
export function target(): { p: LngLat; boat: boolean } | null {
  if (state.pin) return { p: state.pin, boat: false };
  if (state.fix) return { p: [state.fix.lon, state.fix.lat], boat: true };
  return null;
}

/** Puntos de la ruta tal como se recorren, con la salida desde el barco si corresponde. */
export function routePoints(): LngLat[] {
  return state.fromVessel && state.fix && state.route.length ? [[state.fix.lon, state.fix.lat], ...state.route] : state.route;
}
