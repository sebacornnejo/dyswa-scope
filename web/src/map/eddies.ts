import type { Eddy, EddyDay, LngLat } from '../contract';
import { clipRing, mercX, mercY } from './geodesy';
import { arrow, eddyLabel } from './labels';
import { empty, type Region } from './style';

const ORDER: Record<Eddy['state'], number> = { firm: 0, recent: 1, weak: 2 };

export function eddyFeatures(day: EddyDay | null, selected: string | null, region: Region): GeoJSON.FeatureCollection {
  const out = empty();
  if (!day) return out;
  const some = day.eddies.some((e) => e.id === selected);
  for (const e of day.eddies) {
    const base = { p: e.p, state: e.state, tone: e.id === selected ? 1 : some ? 2 : 0 };
    const add = (kind: string, geometry: GeoJSON.Geometry, extra: object = {}) =>
      out.features.push({ type: 'Feature', properties: { ...base, kind, ...extra }, geometry });
    const center: LngLat = [e.lon, e.lat];
    add('ring', { type: 'LineString', coordinates: closed(e.ring) });
    // El contorno puede salir de la región, pero ahí no hay datos que rellenar.
    const core = clipRing(e.ring, region);
    if (core.length > 2) add('core', { type: 'Polygon', coordinates: [closed(core)] });
    if (e.track.length > 1) {
      add('track', { type: 'LineString', coordinates: e.track });
      add('start', { type: 'Point', coordinates: e.track[0] });
    }
    add('now', { type: 'Point', coordinates: center });
    for (const { at, turn, extra } of spinMarks(e)) {
      add('arrow', { type: 'Point', coordinates: at }, { icon: arrow(e.p), turn, extra });
    }
    add('label', { type: 'Point', coordinates: center }, { icon: eddyLabel(e.id, e.p), order: ORDER[e.state] * 1000 - e.rad });
  }
  return out;
}

const closed = (ring: LngLat[]): LngLat[] => {
  const [a, b] = [ring[0], ring[ring.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
};

/** Flechas sobre el contorno en el sentido en que gira el agua: en el hemisferio sur el anticiclón va contra reloj. */
function spinMarks(e: Eddy): { at: LngLat; turn: number; extra: boolean }[] {
  const ring = closed(e.ring).map(([lon, lat]) => [mercX(lon), mercY(lat)]);
  let area = 0;
  const along = [0];
  for (let i = 1; i < ring.length; i++) {
    area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
    along.push(along[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]));
  }
  const length = along[along.length - 1];
  if (!length) return [];
  // En mercator la y crece hacia el sur, así que un área positiva es un anillo a favor del reloj.
  const clockwise = (e.p === 1) === e.lat > 0;
  const direction = clockwise === area > 0 ? 1 : -1;
  const point = (s: number): number[] => {
    s = ((s % length) + length) % length;
    let k = 1;
    while (k < along.length - 1 && along[k] < s) k++;
    const t = (s - along[k - 1]) / (along[k] - along[k - 1] || 1);
    return [0, 1].map((c) => ring[k - 1][c] + t * (ring[k][c] - ring[k - 1][c]));
  };
  const east = along[ring.reduce((best, p, i) => (p[0] > ring[best][0] ? i : best), 0)];
  return [0, 0.5, 0.25, 0.75].map((share, i) => {
    const s = east + share * length;
    const a = point(s - 0.03 * length);
    const b = point(s + 0.03 * length);
    const [x, y] = point(s);
    const turn = (Math.atan2((b[0] - a[0]) * direction, -(b[1] - a[1]) * direction) * 180) / Math.PI;
    return { at: [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI] as LngLat, turn, extra: i > 1 };
  });
}

/** Encuentra el remolino tocado: sobre el contorno o cerca del centro, no en cualquier parte de adentro. */
export class EddyFinder {
  private shapes: { id: string; rank: number; center: number[]; ring: number[][]; radius: number }[] = [];
  private selected: string | null = null;

  set(day: EddyDay | null, selected: string | null): void {
    this.selected = selected;
    this.shapes = (day?.eddies ?? []).map((e) => {
      const center = [mercX(e.lon), mercY(e.lat)];
      const ring = closed(e.ring).map(([lon, lat]) => [mercX(lon), mercY(lat)]);
      const radius = ring.reduce((sum, p) => sum + Math.hypot(p[0] - center[0], p[1] - center[1]), 0) / ring.length;
      return { id: e.id, rank: ORDER[e.state], center, ring, radius };
    });
  }

  at([lon, lat]: LngLat, zoom: number, touch: boolean): string | null {
    const px = 512 * 2 ** zoom;
    const x = mercX(lon);
    const y = mercY(lat);
    let best: string | null = null;
    let least = Infinity;
    for (const { id, rank, center, ring, radius } of this.shapes) {
      const size = radius * px;
      // Vistos de lejos los contornos son chicos y con la tolerancia entera taparían todo el mar.
      const slack = Math.min(touch ? 16 : 8, 4 + size * 0.45);
      const near = Math.hypot(x - center[0], y - center[1]) * px;
      if (near > size * 3 + slack) continue;
      let miss = near / (touch ? 22 : 14);
      let edge = Infinity;
      for (let i = 1; i < ring.length; i++) edge = Math.min(edge, toSegment(x, y, ring[i - 1], ring[i]));
      miss = Math.min(miss, (edge * px) / slack);
      if (miss > 1) continue;
      const score = miss + rank * 0.15 - (id === this.selected ? 0.3 : 0);
      if (score < least) {
        least = score;
        best = id;
      }
    }
    return best;
  }
}

function toSegment(x: number, y: number, a: number[], b: number[]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
