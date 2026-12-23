import type { EddyDay, Field, FileRef, Lang } from '../contract';
import { loadEddies, loadField, NetError } from '../data/store';
import { invalidate } from './state';

const BASE = new URL('data/', document.baseURI);

type Value = Field | EddyDay;

const done = new Map<string, Value>();
const running = new Map<string, Promise<Value | null>>();
/** archivos que el navegador ya tiene guardados de visitas anteriores */
const stored = new Set<string>();

export const failures = new Map<string, { what: (lang: Lang) => string; retry: () => void }>();
export let netTrouble = false;

/** releer el índice: lo conecta el arranque */
export const source = {
  reread: async () => undefined as void,
  listed: (_f: string) => true,
};

export async function scanCache(): Promise<void> {
  if (!('caches' in window)) return;
  try {
    const box = await caches.open('campos-v1');
    const keys = await box.keys();
    stored.clear();
    for (const k of keys) stored.add(k.url);
    invalidate();
  } catch {
    /* sin almacenamiento: se baja de nuevo */
  }
}

export const have = (ref: { f: string }): boolean => done.has(ref.f) || stored.has(new URL(ref.f, BASE).href);

/** Bytes que todavía habría que bajar para tener este archivo. */
export const weight = (ref: { f: string; b: number }): number => (have(ref) ? 0 : ref.b);

function load<T extends Value>(f: string, what: (lang: Lang) => string, make: () => Promise<T>): Promise<T | null> {
  const ready = done.get(f) as T | undefined;
  if (ready) return Promise.resolve(ready);
  const old = running.get(f) as Promise<T | null> | undefined;
  if (old) return old;
  const p = make().then(
    (value) => {
      done.set(f, value);
      while (done.size > 60) done.delete(done.keys().next().value!);
      failures.delete(f);
      netTrouble = false;
      running.delete(f);
      invalidate();
      return value;
    },
    async (e: unknown) => {
      // Se publicó una versión nueva con la página abierta: el nombre viejo ya no existe.
      if (e instanceof NetError && e.status === 404) {
        await source.reread();
        if (!source.listed(f)) {
          running.delete(f);
          invalidate();
          return null;
        }
      }
      if (e instanceof NetError && e.status === 0) netTrouble = true;
      failures.set(f, {
        what,
        retry: () => {
          failures.delete(f);
          void load(f, what, make);
          invalidate();
        },
      });
      running.delete(f);
      invalidate();
      return null;
    },
  );
  running.set(f, p);
  return p;
}

export function fetchField(ref: FileRef, what: (lang: Lang) => string, detail = false): Promise<Field | null> {
  const r = detail && ref.hd ? ref.hd : ref;
  return load(r.f, what, () => loadField(ref, detail));
}

export function fetchEddies(ref: FileRef, what: (lang: Lang) => string): Promise<EddyDay | null> {
  return load(ref.f, what, () => loadEddies(ref));
}

/**
 * Devuelve el dato si ya está; si no, lo pide y avisa al llegar.
 * Un archivo que falló no se vuelve a pedir solo: hay que tocar «Reintentar».
 */
export function field(ref: FileRef, what: (lang: Lang) => string, detail = false): Field | undefined {
  const f = detail && ref.hd ? ref.hd.f : ref.f;
  const ready = done.get(f) as Field | undefined;
  if (!ready && !failures.has(f)) void fetchField(ref, what, detail);
  return ready;
}

export function eddies(ref: FileRef, what: (lang: Lang) => string): EddyDay | undefined {
  const ready = done.get(ref.f) as EddyDay | undefined;
  if (!ready && !failures.has(ref.f)) void fetchEddies(ref, what);
  return ready;
}

export const failed = (f: string): boolean => failures.has(f);

/** Olvida las fallas de archivos que el índice nuevo ya no menciona. */
export function dropGone(): void {
  for (const f of [...failures.keys()]) if (!source.listed(f)) failures.delete(f);
}

export function retryAll(): void {
  netTrouble = false;
  for (const x of [...failures.values()]) x.retry();
}

/* ------------------------------------------------- contador de datos */

export let used = 0;

export function meter(): void {
  if (!('PerformanceObserver' in window)) return;
  const count = (list: PerformanceEntry[]) => {
    for (const e of list as PerformanceResourceTiming[]) used += e.transferSize || 0;
    invalidate();
  };
  try {
    for (const type of ['navigation', 'resource']) {
      new PerformanceObserver((l) => count(l.getEntries())).observe({ type, buffered: true });
    }
  } catch {
    /* navegador sin soporte: no se muestra el contador */
  }
}
