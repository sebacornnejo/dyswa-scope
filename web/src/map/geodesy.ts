import type { LngLat } from '../contract';

const RAD = Math.PI / 180;
const EARTH = 6371.0088;

export const mercX = (lon: number): number => (lon + 180) / 360;
export const mercY = (lat: number): number => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / (2 * Math.PI);
export const latOf = (y: number): number => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Distancia en km por círculo máximo. */
export function distance([lon1, lat1]: LngLat, [lon2, lat2]: LngLat): number {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2);
  const b = Math.sin(((lon2 - lon1) * RAD) / 2);
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(a * a + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * b * b)));
}

/** Tramo por círculo máximo con un punto cada 15 km como mucho. */
export function greatCircle(from: LngLat, to: LngLat): LngLat[] {
  const km = distance(from, to);
  const steps = clamp(Math.ceil(km / 15), 1, 256);
  const angle = km / EARTH;
  if (steps === 1 || angle < 1e-9) return [from, to];
  const vector = ([lon, lat]: LngLat) => [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  ];
  const a = vector(from);
  const b = vector(to);
  const line: LngLat[] = [from];
  for (let i = 1; i < steps; i++) {
    const p = Math.sin((1 - i / steps) * angle) / Math.sin(angle);
    const q = Math.sin((i / steps) * angle) / Math.sin(angle);
    const [x, y, z] = [0, 1, 2].map((k) => p * a[k] + q * b[k]);
    line.push([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]);
  }
  line.push(to);
  return line;
}

export function circle([lon, lat]: LngLat, meters: number): LngLat[] {
  const d = meters / 1000 / EARTH;
  const ring: LngLat[] = [];
  for (let i = 0; i <= 72; i++) {
    const az = (i / 72) * 2 * Math.PI;
    const la = Math.asin(Math.sin(lat * RAD) * Math.cos(d) + Math.cos(lat * RAD) * Math.sin(d) * Math.cos(az));
    const lo = lon * RAD + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(lat * RAD), Math.cos(d) - Math.sin(lat * RAD) * Math.sin(la));
    ring.push([lo / RAD, la / RAD]);
  }
  return ring;
}

type Box = [west: number, south: number, east: number, north: number];

/** Recorta un anillo contra un rectángulo, lado por lado (Sutherland–Hodgman). */
export function clipRing(ring: LngLat[], [west, south, east, north]: Box): LngLat[] {
  const sides: [axis: 0 | 1, limit: number, sign: 1 | -1][] = [[0, west, 1], [0, east, -1], [1, south, 1], [1, north, -1]];
  return sides.reduce((points, [axis, limit, sign]) => {
    const out: LngLat[] = [];
    points.forEach((b, i) => {
      const a = points[(i + points.length - 1) % points.length];
      const inA = (a[axis] - limit) * sign >= 0;
      const inB = (b[axis] - limit) * sign >= 0;
      if (inA !== inB) out.push(between(a, b, (limit - a[axis]) / (b[axis] - a[axis])));
      if (inB) out.push(b);
    });
    return out;
  }, ring);
}

/** Partes de una línea que quedan dentro de un rectángulo. */
export function clipLine(line: LngLat[], [west, south, east, north]: Box): LngLat[][] {
  const parts: LngLat[][] = [];
  let open: LngLat[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    let from = 0;
    let to = 1;
    for (const [axis, low, high] of [[0, west, east], [1, south, north]] as const) {
      const d = b[axis] - a[axis];
      if (!d) {
        if (a[axis] < low || a[axis] > high) to = -1;
        continue;
      }
      const [s, t] = [(low - a[axis]) / d, (high - a[axis]) / d];
      from = Math.max(from, Math.min(s, t));
      to = Math.min(to, Math.max(s, t));
    }
    if (from > to) {
      open = null;
      continue;
    }
    if (!open || from > 0) parts.push((open = [between(a, b, from)]));
    open.push(between(a, b, to));
    if (to < 1) open = null;
  }
  return parts;
}

const between = (a: LngLat, b: LngLat, t: number): LngLat => (t <= 0 ? a : t >= 1 ? b : [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
