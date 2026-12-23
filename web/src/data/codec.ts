import { gunzipSync, strFromU8 } from 'fflate';
import type { Band, EddyDay, Field, GeoData, LngLat, Transform } from '../contract';

/** Lee el formato de pipeline/codec.py */
export function decodeField(raw: Uint8Array): Field {
  const b = gunzipSync(raw);
  const n = new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
  const head = JSON.parse(strFromU8(b.subarray(4, 4 + n))) as Omit<Field, 'bands'> & { bands: Omit<Band, 'q'>[] };
  const size = head.nx * head.ny;
  let at = 4 + n;
  const bands = head.bands.map((m) => {
    const q = b.slice(at, at + size);
    if (q.length !== size) throw new Error('archivo incompleto');
    at += size;
    for (let r = 0; r < size; r += head.nx) for (let i = r + 1; i < r + head.nx; i++) q[i] = (q[i] + q[i - 1]) & 255;
    return { ...m, q };
  });
  return { ...head, bands };
}

export const inverse: Record<Transform, (t: number) => number> = {
  lin: (t) => t,
  log10: (t) => 10 ** t,
  l20: (t) => 20 * Math.expm1(t),
};

/** Valor interpolado de una banda. Ignora las celdas sin dato; null si la más cercana no tiene. */
export function sample(field: Field, name: string, [lon, lat]: LngLat): number | null {
  if (name === 'speed') {
    const u = sample(field, 'u', [lon, lat]);
    const v = sample(field, 'v', [lon, lat]);
    return u === null || v === null ? null : Math.hypot(u, v);
  }
  const band = field.bands.find((k) => k.name === name);
  if (!band) return null;
  const x = (lon - field.lon0) / field.dlon;
  const y = (lat - field.lat0) / field.dlat;
  if (x < -0.5 || y < -0.5 || x > field.nx - 0.5 || y > field.ny - 0.5) return null;
  const at = (i: number, j: number) => band.q[Math.min(field.ny - 1, Math.max(0, j)) * field.nx + Math.min(field.nx - 1, Math.max(0, i))];
  if (at(Math.round(x), Math.round(y)) === 0) return null;
  const i = Math.floor(x);
  const j = Math.floor(y);
  let sum = 0;
  let weight = 0;
  for (let k = 0; k < 4; k++) {
    const di = k & 1;
    const dj = k >> 1;
    const q = at(i + di, j + dj);
    const w = (di ? x - i : 1 - x + i) * (dj ? y - j : 1 - y + j);
    if (q > 0 && w > 0) {
      sum += w * q;
      weight += w;
    }
  }
  return weight ? inverse[band.tf](band.min + ((sum / weight - 1) / 254) * (band.max - band.min)) : null;
}

/** Los remolinos son JSON comprimido: Pages entrega el .bin tal cual, sin descomprimir. */
export const decodeEddies = (raw: Uint8Array): EddyDay => JSON.parse(strFromU8(gunzipSync(raw))) as EddyDay;

/** Anillos y líneas del mapa base: diferencias en milésimas de grado (ver pipeline/geo.py). */
function unpackLine(d: number[]): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 0, x = 0, y = 0; i < d.length; i += 2) out.push([(x += d[i]) / 1000, (y += d[i + 1]) / 1000]);
  return out;
}

export const unpackLand = (polygons: number[][][]): GeoData['land'] => ({
  type: 'FeatureCollection',
  features: polygons.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p.map(unpackLine) } })),
});

export const unpackIsobaths = (byDepth: Record<string, number[][]>): GeoData['isobaths'] => ({
  type: 'FeatureCollection',
  features: Object.entries(byDepth).flatMap(([depth, lines]) =>
    lines.map((l) => ({ type: 'Feature' as const, properties: { depth: Number(depth) }, geometry: { type: 'LineString' as const, coordinates: unpackLine(l) } })),
  ),
});
