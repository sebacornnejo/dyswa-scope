import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetError, pull, STALL_MS } from '../src/data/net';

const url = new URL('https://ejemplo.invalid/data/a.bin');

/** Respuesta cuyo cuerpo entrega lo que se le pida y después puede quedarse callado. */
function body(chunks: number, everyMs: number, ends: boolean): Response {
  let sent = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent === chunks) return ends ? c.close() : new Promise<void>(() => undefined);
        return new Promise<void>((ok) =>
          setTimeout(() => {
            c.enqueue(new Uint8Array([++sent]));
            ok();
          }, everyMs),
        );
      },
    }),
  );
}

describe('descarga', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('un archivo lento que avanza no se corta', async () => {
    const fetch = vi.fn(async () => body(5, STALL_MS - 1000, true));
    vi.stubGlobal('fetch', fetch);
    const got = pull(url);
    await vi.advanceTimersByTimeAsync(STALL_MS * 6);
    expect([...(await got)]).toEqual([1, 2, 3, 4, 5]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('un cuerpo detenido se corta y se intenta tres veces', async () => {
    const fetch = vi.fn(async () => body(1, 10, false));
    vi.stubGlobal('fetch', fetch);
    const got = expect(pull(url)).rejects.toBeInstanceOf(NetError);
    await vi.advanceTimersByTimeAsync(STALL_MS * 4);
    await got;
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('un 404 no se reintenta y conserva el código', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(pull(url)).rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
