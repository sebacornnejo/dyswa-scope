import type { Lang, Variant } from '../contract';

export type DistUnit = 'nm' | 'km' | 'mi';
export type SpeedUnit = 'kn' | 'kmh' | 'ms';
export type TempUnit = 'c' | 'f';
export type DepthUnit = 'm' | 'ft' | 'fm';
export type CoordFormat = 'dmm' | 'dms' | 'dd';

export interface Units {
  dist: DistUnit;
  speed: SpeedUnit;
  temp: TempUnit;
  depth: DepthUnit;
  coord: CoordFormat;
}

export const defaultUnits: Units = { dist: 'nm', speed: 'kn', temp: 'c', depth: 'm', coord: 'dmm' };

const NM = 1852;
const MI = 1609.344;
const KN = NM / 3600;
const FATHOM = 1.8288;
const FT = 0.3048;

const locale = (lang: Lang) => (lang === 'es' ? 'es-AR' : 'en-US');

function fixed(x: number, digits: number, lang: Lang): string {
  // sin "-0" cuando el redondeo deja cero
  const v = Math.abs(x) < 0.5 * 10 ** -digits ? 0 : x;
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

/** Una cifra decimal para valores chicos, enteros para los grandes. */
const autoDigits = (x: number) => (Math.abs(x) < 10 ? 1 : 0);

export function distance(m: number, u: DistUnit, lang: Lang): { value: string; unit: string } {
  const v = u === 'nm' ? m / NM : u === 'mi' ? m / MI : m / 1000;
  const unit = u === 'nm' ? (lang === 'es' ? 'mn' : 'nm') : u === 'mi' ? 'mi' : 'km';
  return { value: fixed(v, autoDigits(v), lang), unit };
}

export function speedToMs(v: number, u: SpeedUnit): number {
  return u === 'kn' ? v * KN : u === 'kmh' ? v / 3.6 : v;
}

export function speedFromMs(ms: number, u: SpeedUnit): number {
  return u === 'kn' ? ms / KN : u === 'kmh' ? ms * 3.6 : ms;
}

const speedDigits = (u: SpeedUnit) => (u === 'ms' ? 2 : 1);

export function speed(ms: number, u: SpeedUnit, lang: Lang): { value: string; unit: string } {
  const unit = u === 'kn' ? (lang === 'es' ? 'nudos' : 'kn') : u === 'kmh' ? 'km/h' : 'm/s';
  return { value: fixed(speedFromMs(ms, u), speedDigits(u), lang), unit };
}

export function depth(m: number, u: DepthUnit, lang: Lang): { value: string; unit: string } {
  if (u === 'fm') return { value: fixed(m / FATHOM, 1, lang), unit: lang === 'es' ? 'brazas' : 'fathoms' };
  if (u === 'ft') return { value: fixed(m / FT, 0, lang), unit: 'ft' };
  return { value: fixed(m, 0, lang), unit: 'm' };
}

export function duration(seconds: number, _lang: Lang): string {
  // las abreviaturas son iguales en español e inglés
  const total = Math.round(seconds / 60);
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

export function bearing(deg: number): string {
  const n = Math.round(((deg % 360) + 360) % 360) % 360;
  return `${String(n).padStart(3, '0')}°`;
}

const COMPASS_ES = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
const COMPASS_EN = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function compass(deg: number, lang: Lang): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return (lang === 'es' ? COMPASS_ES : COMPASS_EN)[i];
}

/** Descompone en grados, minutos y segundos enteros sin pasar a 60 por redondeo. */
function sexagesimal(abs: number, decimals: number): { d: number; m: number; s: number } {
  const scale = 10 ** decimals;
  const total = Math.round(abs * 3600 * scale);
  const d = Math.floor(total / (3600 * scale));
  const rest = total - d * 3600 * scale;
  const m = Math.floor(rest / (60 * scale));
  const s = rest - m * 60 * scale;
  return { d, m, s };
}

function formatOne(x: number, f: CoordFormat, lang: Lang, pos: string, neg: string, coarse: boolean): string {
  const hem = x >= 0 ? pos : neg;
  const abs = Math.abs(x);
  if (coarse) {
    // con una posición aproximada, más cifras serían inventadas
    if (f === 'dd') return `${fixed(abs, 2, lang)}° ${hem}`;
    const total = Math.round(abs * 60);
    return `${Math.floor(total / 60)}°${String(total % 60).padStart(2, '0')}′ ${hem}`;
  }
  if (f === 'dd') return `${fixed(abs, 5, lang)}° ${hem}`;
  if (f === 'dms') {
    const { d, m, s } = sexagesimal(abs, 1);
    const sec = fixed(s / 10, 1, lang);
    return `${d}°${String(m).padStart(2, '0')}′${sec.padStart(4, '0')}″ ${hem}`;
  }
  const total = Math.round(abs * 60000);
  const d = Math.floor(total / 60000);
  const m = (total - d * 60000) / 1000;
  return `${d}°${fixed(m, 3, lang).padStart(6, '0')}′ ${hem}`;
}

export function coord(p: [number, number], f: CoordFormat, lang: Lang, coarse = false): { lat: string; lon: string } {
  const [lon, lat] = p;
  return {
    lat: formatOne(lat, f, lang, 'N', 'S', coarse),
    lon: formatOne(lon, f, lang, 'E', lang === 'es' ? 'O' : 'W', coarse),
  };
}

/** Pasa un valor de la unidad base del campo a la unidad elegida y lo formatea. */
function convert(v: number, variant: Variant, u: Units, lang: Lang): { value: string; unit: string } {
  switch (variant.unitGroup) {
    case 'speed':
      return { value: fixed(speedFromMs(v, u.speed), variant.digits, lang), unit: speed(v, u.speed, lang).unit };
    case 'temp':
      return u.temp === 'f'
        ? { value: fixed(v * 1.8 + 32, variant.digits, lang), unit: '°F' }
        : { value: fixed(v, variant.digits, lang), unit: '°C' };
    case 'depth': {
      const x = u.depth === 'fm' ? v / FATHOM : u.depth === 'ft' ? v / FT : v;
      return { value: fixed(x, variant.digits, lang), unit: depth(v, u.depth, lang).unit };
    }
    case 'height':
      return { value: fixed(v, variant.digits, lang), unit: 'm' };
    case 'none':
      return { value: fixed(v, variant.digits, lang), unit: variant.unit };
  }
}

export function layerValue(v: number, variant: Variant, u: Units, lang: Lang): { value: string; unit: string } {
  return convert(v, variant, u, lang);
}

const scaleFn: Record<Variant['scale'], (v: number) => number> = {
  lin: (v) => v,
  log: (v) => Math.log10(v),
  l20: (v) => Math.log(1 + v / 20),
};

/** De la unidad base a la que se muestra, y vuelta. null si la variante se muestra en su unidad base. */
function display(variant: Variant, u: Units): { to: (v: number) => number; from: (v: number) => number } | null {
  if (variant.unitGroup === 'speed' && u.speed !== 'ms') return { to: (v) => speedFromMs(v, u.speed), from: (v) => speedToMs(v, u.speed) };
  if (variant.unitGroup === 'temp' && u.temp === 'f') return { to: (v) => v * 1.8 + 32, from: (v) => (v - 32) / 1.8 };
  if (variant.unitGroup === 'depth' && u.depth !== 'm') {
    const k = u.depth === 'fm' ? FATHOM : FT;
    return { to: (v) => v / k, from: (v) => v * k };
  }
  return null;
}

/** Entre 4 y 6 valores redondos dentro de lo..hi. */
function roundTicks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => (hi - lo) / s <= 5.2)!;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + 1e-9; k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}

export function legendTicks(variant: Variant, u: Units, lang: Lang): { at: number; label: string }[] {
  const f = scaleFn[variant.scale];
  const [lo, hi] = variant.range.map(f) as [number, number];
  const text = new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 2 });
  const d = display(variant, u);
  // Al cambiar de unidad las marcas originales dejan de ser redondas: se eligen otras.
  // Con escala de profundidad (l20) se redondean a una cifra, porque no están equiespaciadas.
  const shown = !d
    ? variant.ticks
    : variant.scale === 'lin'
      ? roundTicks(d.to(variant.range[0]), d.to(variant.range[1]))
      : variant.ticks.map((v) => Number(d.to(v).toPrecision(1)));
  return shown
    .map((v) => ({ at: (f(d ? d.from(v) : v) - lo) / (hi - lo), label: text.format(v) }))
    .filter((k) => k.at > -1e-9 && k.at < 1 + 1e-9);
}
