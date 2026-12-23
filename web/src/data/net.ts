/** Descarga con reintentos que no se cuelga: se corta por falta de avance, no por tardar. */

export class NetError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** espera hasta las cabeceras */
export const WAIT_MS = 30_000;
/** tiempo máximo sin recibir ni un byte del cuerpo */
export const STALL_MS = 20_000;

async function attempt(url: URL, init: RequestInit): Promise<Uint8Array> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cut = () => undefined as void;
  const stalled = new Promise<never>((_, fail) => {
    cut = () => {
      stop.abort();
      fail(new Error('sin avance'));
    };
  });
  const arm = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(cut, ms);
  };
  // la carrera asegura que la promesa termina aunque el navegador no corte la lectura al abortar
  const race = <T>(p: Promise<T>) => Promise.race([p, stalled]);
  try {
    arm(WAIT_MS);
    const r = await race(fetch(url, { ...init, signal: stop.signal }));
    if (!r.ok) throw new NetError(`${url.pathname}: ${r.status}`, r.status);
    if (!r.body) return new Uint8Array(await race(r.arrayBuffer()));
    const reader = r.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      arm(STALL_MS);
      const { done, value } = await race(reader.read());
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/** Internet de barco: tres intentos con espera creciente antes de rendirse. */
export async function pull(url: URL, init: RequestInit = {}): Promise<Uint8Array> {
  for (let k = 0; ; k++) {
    try {
      return await attempt(url, init);
    } catch (e) {
      const status = e instanceof NetError ? e.status : 0;
      if (k === 2 || status === 404) throw e instanceof NetError ? e : new NetError(`${url.pathname}: ${String(e)}`);
    }
    await new Promise((ok) => setTimeout(ok, 700 * 2 ** k));
  }
}
