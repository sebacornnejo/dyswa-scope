import type { DataId, EddyDay, Field, FileRef, GeoData, LayerDef, Manifest, Variant } from '../contract';
import { decodeEddies, decodeField, unpackIsobaths, unpackLand } from './codec';

const BASE = new URL('data/', document.baseURI);
const BOX = 'campos-v1';

export class NetError extends Error {}

async function pull(url: URL, init: RequestInit = {}, ms = 45000): Promise<Response> {
  let last: unknown;
  // Internet de barco: tres intentos con espera creciente antes de rendirse.
  for (let k = 0; k < 3; k++) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch(url, { ...init, signal: stop.signal });
      if (r.ok) return r;
      last = new Error(String(r.status));
      if (r.status === 404) break;
    } catch (e) {
      last = e;
    } finally {
      clearTimeout(timer);
    }
    if (k < 2) await new Promise((ok) => setTimeout(ok, 700 * 2 ** k));
  }
  throw new NetError(`${url.pathname}: ${String(last)}`);
}

/**
 * Los archivos llevan huella en el nombre, así que uno ya bajado sirve para siempre:
 * se guardan en el navegador para no gastar datos dos veces.
 */
async function bytes(ref: { f: string }): Promise<Uint8Array> {
  const url = new URL(ref.f, BASE);
  const box = 'caches' in window ? await caches.open(BOX).catch(() => null) : null;
  const hit = await box?.match(url.href).catch(() => undefined);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const r = await pull(url);
  const copy = box ? r.clone() : null;
  const out = new Uint8Array(await r.arrayBuffer());
  if (copy) void box!.put(url.href, copy).catch(() => undefined);
  return out;
}

const memory = new Map<string, Promise<unknown>>();
function once<T>(key: string, make: () => Promise<T>, keep = 24): Promise<T> {
  const old = memory.get(key) as Promise<T> | undefined;
  if (old) {
    memory.delete(key);
    memory.set(key, old);
    return old;
  }
  const p = make();
  memory.set(key, p);
  p.catch(() => memory.delete(key));
  while (memory.size > keep) memory.delete(memory.keys().next().value!);
  return p;
}

export async function loadManifest(): Promise<Manifest> {
  const r = await pull(new URL('manifest.json', BASE), { cache: 'no-cache' }, 25000);
  const m = (await r.json()) as Manifest;
  if (m.v !== 1 || !m.days?.length) throw new Error('manifest');
  void prune(m);
  return m;
}

/** Borra del navegador los días que ya salieron de la ventana. */
async function prune(m: Manifest): Promise<void> {
  if (!('caches' in window)) return;
  const live = new Set<string>();
  const add = (r: FileRef) => {
    live.add(new URL(r.f, BASE).href);
    if (r.hd) live.add(new URL(r.hd.f, BASE).href);
  };
  Object.values(m.layers).forEach((d) => Object.values(d ?? {}).forEach(add));
  Object.values(m.eddies).forEach(add);
  add(m.bathy);
  try {
    const box = await caches.open(BOX);
    for (const k of await box.keys()) if (!live.has(k.url)) await box.delete(k);
  } catch {
    /* sin espacio o modo privado: no pasa nada */
  }
}

export interface Pick {
  ref: FileRef;
  /** día real del dato */
  day: string;
  /** días de atraso respecto del día elegido */
  lag: number;
}

const DAY = 864e5;
const stamp = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Dato del día elegido o, si falta, el más cercano hacia atrás dentro de lo tolerado. */
export function pick(files: Record<string, FileRef> | undefined, day: string, maxAge: number): Pick | null {
  if (!files) return null;
  for (let lag = 0; lag <= maxAge; lag++) {
    const d = new Date(stamp(day) - lag * DAY).toISOString().slice(0, 10);
    if (files[d]) return { ref: files[d], day: d, lag };
  }
  return null;
}

export function pickVariant(m: Manifest, layer: LayerDef, v: Variant, day: string): Pick | null {
  if (v.data === 'bathy') return { ref: m.bathy, day, lag: 0 };
  return pick(m.layers[v.data as DataId], day, layer.maxAge);
}

export function loadField(ref: FileRef, detail = false): Promise<Field> {
  const r = detail && ref.hd ? ref.hd : ref;
  return once(r.f, async () => decodeField(await bytes(r)));
}

export function loadEddies(ref: FileRef): Promise<EddyDay> {
  return once(ref.f, async () => decodeEddies(await bytes(ref)));
}

export function loadGeo(): Promise<GeoData> {
  return once('geo', async () => {
    const get = async <T>(n: string) => (await pull(new URL(`geo/${n}.json`, document.baseURI))).json() as Promise<T>;
    const [land, isobaths, places] = await Promise.all([
      get<number[][][]>('land').then(unpackLand),
      get<Record<string, number[][]>>('isobaths').then(unpackIsobaths),
      get<GeoData['places']>('places'),
    ]);
    return { land, isobaths, places };
  });
}
