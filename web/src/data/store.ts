import type { DataId, EddyDay, Field, FileRef, GeoData, LayerDef, Manifest, Variant } from '../contract';
import { decodeEddies, decodeField, unpackIsobaths, unpackLand } from './codec';
import { pull } from './net';

export { NetError } from './net';

const BASE = new URL('data/', document.baseURI);
const BOX = 'campos-v1';

/**
 * Los archivos llevan huella en el nombre, así que uno ya bajado sirve para siempre:
 * se guardan en el navegador para no gastar datos dos veces.
 */
async function bytes<T>(ref: { f: string }, decode: (raw: Uint8Array) => T): Promise<T> {
  const url = new URL(ref.f, BASE);
  const box = 'caches' in window ? await caches.open(BOX).catch(() => null) : null;
  const hit = await box?.match(url.href).catch(() => undefined);
  if (hit) {
    try {
      return decode(new Uint8Array(await hit.arrayBuffer()));
    } catch {
      // copia dañada: se descarta y se baja de nuevo
      await box!.delete(url.href).catch(() => false);
    }
  }
  const raw = await pull(url);
  const out = decode(raw);
  if (box) void box.put(url.href, new Response(raw as Uint8Array<ArrayBuffer>)).catch(() => undefined);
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

const json = async <T>(url: URL, init?: RequestInit): Promise<T> => JSON.parse(new TextDecoder().decode(await pull(url, init))) as T;

export async function loadManifest(): Promise<Manifest> {
  const m = await json<Manifest>(new URL('manifest.json', BASE), { cache: 'no-cache' });
  if (m.v !== 1 || !m.days?.length) throw new Error('manifest');
  await prune(m);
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
  return once(r.f, () => bytes(r, decodeField));
}

export function loadEddies(ref: FileRef): Promise<EddyDay> {
  return once(ref.f, () => bytes(ref, decodeEddies));
}

export function loadGeo(): Promise<GeoData> {
  return once('geo', async () => {
    const get = <T>(n: string) => json<T>(new URL(`geo/${n}.json`, document.baseURI));
    const [land, isobaths, places] = await Promise.all([
      get<number[][][]>('land').then(unpackLand),
      get<Record<string, number[][]>>('isobaths').then(unpackIsobaths),
      get<GeoData['places']>('places'),
    ]);
    return { land, isobaths, places };
  });
}
