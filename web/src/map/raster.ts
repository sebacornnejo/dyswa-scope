import type { Band, Field, GeoData } from '../contract';

export interface Level {
  nx: number;
  ny: number;
  /** 0 = sin dato, como en Band.q; con dos canales van intercalados */
  data: Uint8Array;
}

export interface Raster {
  channels: 1 | 2;
  bands: Band[];
  /** cada nivel tiene la mitad de celdas por lado que el anterior */
  levels: Level[];
}

/** Arma lo que se sube a la placa a partir de un Field y recuerda el resultado. */
export class Rasters {
  private land: GeoData['land'] | null = null;
  private coast = new Map<string, Uint32Array>();
  private ready = new WeakMap<Field, Map<string, Raster>>();

  setLand(land: GeoData['land']): void {
    this.land = land;
    this.coast.clear();
    this.ready = new WeakMap();
  }

  get(field: Field, name: string): Raster | null {
    let known = this.ready.get(field);
    if (!known) this.ready.set(field, (known = new Map()));
    let raster = known.get(name) ?? null;
    if (!raster) {
      raster = this.build(field, name);
      if (raster) known.set(name, raster);
    }
    return raster;
  }

  private build(field: Field, name: string): Raster | null {
    const bands = (name === 'speed' ? ['u', 'v'] : [name]).map((n) => field.bands.find((b) => b.name === n));
    if (!bands.every((b): b is Band => !!b)) return null;
    const { nx, ny } = field;
    const channels = bands.length as 1 | 2;
    let data: Uint8Array;
    if (channels === 1) {
      data = bands[0].q.slice();
    } else {
      data = new Uint8Array(nx * ny * 2);
      const [u, v] = bands.map((b) => b.q);
      for (let i = 0; i < u.length; i++) {
        if (u[i] && v[i]) {
          data[2 * i] = u[i];
          data[2 * i + 1] = v[i];
        }
      }
    }
    const coast = this.coastCells(field);
    if (coast) extend(data, nx, ny, channels, coast);

    const levels: Level[] = [{ nx, ny, data }];
    while (levels[levels.length - 1].nx > 256) levels.push(halve(levels[levels.length - 1], channels));
    return { channels, bands, levels };
  }

  /** Celdas de la grilla que pisan tierra en alguna parte. */
  private coastCells(field: Field): Uint32Array | null {
    if (!this.land) return null;
    const { nx, ny, lon0, lat0, dlon, dlat } = field;
    const key = [nx, ny, lon0, lat0, dlon, dlat].join();
    const known = this.coast.get(key);
    if (known) return known;
    const canvas = document.createElement('canvas');
    canvas.width = nx;
    canvas.height = ny;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.beginPath();
    for (const { geometry } of this.land.features) {
      for (const ring of geometry.coordinates) {
        const points = ring.map(([lon, lat]) => [(lon - lon0) / dlon + 0.5, (lat - lat0) / dlat + 0.5]);
        const outside = [
          points.every(([x]) => x < 0), points.every(([x]) => x > nx), points.every(([, y]) => y < 0), points.every(([, y]) => y > ny),
        ];
        if (outside.includes(true)) continue;
        points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      }
    }
    ctx.fill('evenodd');
    ctx.lineWidth = 0.6;
    ctx.stroke();
    const pixels = new Uint32Array(ctx.getImageData(0, 0, nx, ny).data.buffer);
    let count = 0;
    for (let i = 0; i < pixels.length; i++) if (pixels[i]) pixels[count++] = i;
    const cells = pixels.slice(0, count);
    this.coast.set(key, cells);
    return cells;
  }
}

/**
 * Las celdas que comparten agua y tierra suelen venir sin dato y dejan una franja vacía contra la costa.
 * Se completan dos hileras con el promedio de sus vecinas; mar adentro no se inventa nada.
 */
function extend(data: Uint8Array, nx: number, ny: number, channels: number, coast: Uint32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const fresh: number[] = [];
    for (let n = 0; n < coast.length; n++) {
      const at = coast[n];
      const self = at * channels;
      if (data[self]) continue;
      // Casi todas son de tierra adentro: se descartan de un vistazo antes de promediar.
      const up = self - nx * channels;
      const down = self + nx * channels;
      const around =
        data[up - channels] | data[up] | data[up + channels] | data[self - channels] | data[self + channels] |
        data[down - channels] | data[down] | data[down + channels];
      if (!around) continue;
      const i = at % nx;
      const j = (at - i) / nx;
      let count = 0;
      let first = 0;
      let second = 0;
      for (let b = j > 0 ? j - 1 : 0; b <= j + 1 && b < ny; b++) {
        for (let a = i > 0 ? i - 1 : 0; a <= i + 1 && a < nx; a++) {
          const k = (b * nx + a) * channels;
          if (!data[k]) continue;
          count++;
          first += data[k];
          if (channels === 2) second += data[k + 1];
        }
      }
      if (count) fresh.push(self, Math.round(first / count), Math.round(second / count));
    }
    for (let k = 0; k < fresh.length; k += 3) {
      data[fresh[k]] = fresh[k + 1];
      if (channels === 2) data[fresh[k] + 1] = fresh[k + 2];
    }
  }
}

function halve({ nx, ny, data }: Level, channels: number): Level {
  const mx = Math.ceil(nx / 2);
  const my = Math.ceil(ny / 2);
  const out = new Uint8Array(mx * my * channels);
  for (let j = 0; j < my; j++) {
    for (let i = 0; i < mx; i++) {
      let count = 0;
      let first = 0;
      let second = 0;
      for (let k = 0; k < 4; k++) {
        const a = 2 * i + (k & 1);
        const b = 2 * j + (k >> 1);
        const at = (b * nx + a) * channels;
        if (a >= nx || b >= ny || !data[at]) continue;
        count++;
        first += data[at];
        if (channels === 2) second += data[at + 1];
      }
      if (count < 2) continue;
      const at = (j * mx + i) * channels;
      out[at] = Math.round(first / count);
      if (channels === 2) out[at + 1] = Math.round(second / count);
    }
  }
  return { nx: mx, ny: my, data: out };
}
