import type { Map as GlMap } from 'maplibre-gl';
import type { Lang } from '../contract';
import { empty, type Region } from './style';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const STEPS = [10, 5, 2, 1, 1 / 2, 1 / 4, 1 / 6, 1 / 12, 1 / 30, 1 / 60];

export const stepFor = (zoom: number, small: boolean): number => {
  const degree = (512 * 2 ** zoom) / 360;
  return [...STEPS].reverse().find((s) => s * degree >= (small ? 60 : 68)) ?? STEPS[0];
};

function values(lo: number, hi: number, step: number): number[] {
  const out: number[] = [];
  // Se cuentan pasos enteros para que 1/6 de grado no acumule error.
  for (let k = Math.ceil(lo / step - 1e-6); k * step <= hi + 1e-6; k++) out.push(k * step);
  return out;
}

export function graticuleLines([west, south, east, north]: Region, step: number): GeoJSON.FeatureCollection {
  const out = empty();
  const line = (coordinates: number[][]) => out.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } });
  values(west, east, step).forEach((lon) => line([[lon, south], [lon, north]]));
  values(south, north, step).forEach((lat) => line([[west, lat], [east, lat]]));
  return out;
}

export function degrees(value: number, axis: 'lon' | 'lat', step: number, lang: Lang): string {
  const total = Math.round(Math.abs(value) * 60);
  const minutes = total % 60;
  const side = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value >= 0 ? 'E' : lang === 'es' ? 'O' : 'W';
  return `${Math.floor(total / 60)}°${step < 1 ? `${String(minutes).padStart(2, '0')}′` : ''}${total ? side : ''}`;
}

/** Rótulos de la grilla: por fuera del marco de la región si se lo ve y, si no, contra el borde libre de la pantalla. */
export class EdgeLabels {
  private readonly spans = new Map<string, { el: HTMLSpanElement; width: number }>();
  private lang: Lang = 'es';
  on = true;

  constructor(
    private readonly map: GlMap,
    private readonly host: HTMLElement,
    private readonly region: Region,
  ) {}

  setLang(lang: Lang): void {
    this.lang = lang;
    this.clear();
  }

  clear(): void {
    this.spans.forEach(({ el }) => el.remove());
    this.spans.clear();
  }

  update(step: number, inset: Insets): void {
    if (!this.on) return this.clear();
    const { clientWidth, clientHeight } = this.map.getContainer();
    const box = { left: inset.left, top: inset.top, right: clientWidth - inset.right, bottom: clientHeight - inset.bottom };
    const [west, south, east, north] = this.region;
    const nw = this.map.project([west, north]);
    const se = this.map.project([east, south]);
    const used = new Set<string>();

    const outsideLeft = nw.x - box.left > 50;
    const outsideBottom = box.bottom - se.y > 24;
    const x = outsideLeft ? nw.x - 7 : box.left + 6;
    const y = outsideBottom ? se.y + 14 : box.bottom - 13;
    const place = (axis: 'lon' | 'lat', value: number): void => {
      const key = `${axis}${step}:${Math.round(value * 3600)}`;
      const text = degrees(value, axis, step, this.lang);
      let span = this.spans.get(key);
      if (!span) {
        const el = document.createElement('span');
        el.textContent = text;
        this.host.append(el);
        this.spans.set(key, (span = { el, width: el.offsetWidth }));
      }
      const half = span.width / 2;
      const { x: px, y: py } = this.map.project(axis === 'lon' ? [value, south] : [west, value]);
      const inside =
        axis === 'lon'
          ? px - half > Math.max(box.left + 4, outsideLeft ? box.left : box.left + 66) && px + half < box.right - 4
          : py > box.top + 12 && py < Math.min(box.bottom - (outsideBottom ? 0 : 34), se.y + 2);
      if (!inside) return;
      used.add(key);
      const cx = axis === 'lon' ? px - half : outsideLeft ? x - span.width : x;
      const cy = axis === 'lon' ? y : py;
      span.el.style.transform = `translate(${cx.toFixed(1)}px, ${(cy - 8).toFixed(1)}px)`;
      span.el.classList.toggle('is-inside', axis === 'lon' ? !outsideBottom : !outsideLeft);
    };
    if (nw.x < box.right && se.x > box.left) values(west, east, step).forEach((v) => place('lon', v));
    if (nw.y < box.bottom && se.y > box.top) values(south, north, step).forEach((v) => place('lat', v));
    for (const [key, { el }] of this.spans) {
      if (used.has(key)) continue;
      el.remove();
      this.spans.delete(key);
    }
  }
}
