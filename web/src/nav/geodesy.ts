import type { GeoData, LngLat } from '../contract';

/** Radio medio de la Tierra (IUGG), en m: todas las distancias son sobre esa esfera. */
const R = 6371008.8;
const rad = Math.PI / 180;
const STEP = 5000;
const PORT_M = 3000;
const CELL = 0.5;

export function metres(a: LngLat, b: LngLat): number {
  const [lo1, la1] = [a[0] * rad, a[1] * rad];
  const [lo2, la2] = [b[0] * rad, b[1] * rad];
  const s1 = Math.sin((la2 - la1) / 2);
  const s2 = Math.sin((lo2 - lo1) / 2);
  const h = s1 * s1 + Math.cos(la1) * Math.cos(la2) * s2 * s2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function initialBearing(a: LngLat, b: LngLat): number {
  const la1 = a[1] * rad;
  const la2 = b[1] * rad;
  const dlo = (b[0] - a[0]) * rad;
  const y = Math.sin(dlo) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dlo);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/* Loxodrómica: el recorrido a rumbo constante, que en Mercator es una recta. */

const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2));

/** Diferencias de latitud, de latitud aumentada y de longitud (por el lado corto), en radianes. */
function rhumb(a: LngLat, b: LngLat): { dphi: number; dpsi: number; dlambda: number } {
  let dlambda = (b[0] - a[0]) * rad;
  if (Math.abs(dlambda) > Math.PI) dlambda -= Math.sign(dlambda) * 2 * Math.PI;
  return { dphi: (b[1] - a[1]) * rad, dpsi: mercator(b[1]) - mercator(a[1]), dlambda };
}

export function rhumbMetres(a: LngLat, b: LngLat): number {
  const { dphi, dpsi, dlambda } = rhumb(a, b);
  const q = Math.abs(dpsi) > 1e-10 ? dphi / dpsi : Math.cos(a[1] * rad);
  return R * Math.hypot(dphi, q * dlambda);
}

export function rhumbBearing(a: LngLat, b: LngLat): number {
  const { dpsi, dlambda } = rhumb(a, b);
  return (Math.atan2(dlambda, dpsi) / rad + 360) % 360;
}

/** Punto a la fracción f del recorrido a rumbo constante entre a y b. */
export function rhumbAlong(a: LngLat, b: LngLat, f: number): LngLat {
  const { dphi, dpsi, dlambda } = rhumb(a, b);
  const lat = a[1] + (f * dphi) / rad;
  const g = Math.abs(dpsi) > 1e-10 ? (mercator(lat) - mercator(a[1])) / dpsi : f;
  return [a[0] + (g * dlambda) / rad, lat];
}

function vec(p: LngLat): [number, number, number] {
  const la = p[1] * rad;
  const lo = p[0] * rad;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
}

function fromVec(x: number, y: number, z: number): LngLat {
  return [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad];
}

/** Punto a la fracción f del círculo máximo entre a y b (slerp). */
export function along(a: LngLat, b: LngLat, f: number): LngLat {
  const delta = metres(a, b) / R;
  if (delta < 1e-12) return a;
  const va = vec(a);
  const vb = vec(b);
  const k1 = Math.sin((1 - f) * delta) / Math.sin(delta);
  const k2 = Math.sin(f * delta) / Math.sin(delta);
  return fromVec(k1 * va[0] + k2 * vb[0], k1 * va[1] + k2 * vb[1], k1 * va[2] + k2 * vb[2]);
}

function destination(p: LngLat, bearingDeg: number, dist: number): LngLat {
  const d = dist / R;
  const t = bearingDeg * rad;
  const la1 = p[1] * rad;
  const lo1 = p[0] * rad;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(t));
  const lo2 = lo1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [((lo2 / rad + 540) % 360) - 180, la2 / rad];
}

export interface Leg {
  from: LngLat;
  to: LngLat;
  metres: number;
  bearing: number;
  land: boolean;
}

export interface LandIndex {
  isLand(p: LngLat): boolean;
  crosses(a: LngLat, b: LngLat): boolean;
}

/**
 * Índice de la costa por celdas de 0,5°. Cada segmento se anota en las celdas que toca su caja;
 * isLand cuenta cruces de un rayo hacia el este (paridad: los agujeros dan par).
 */
export function buildLandIndex(land: GeoData['land']): LandIndex {
  const segs: number[] = [];
  for (const f of land.features) {
    for (const ring of f.geometry.coordinates) {
      for (let i = 0; i + 1 < ring.length; i++) segs.push(ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
    }
  }
  const n = segs.length / 4;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < segs.length; k += 2) {
    x0 = Math.min(x0, segs[k]);
    x1 = Math.max(x1, segs[k]);
    y0 = Math.min(y0, segs[k + 1]);
    y1 = Math.max(y1, segs[k + 1]);
  }
  const nx = Math.ceil((x1 - x0) / CELL) + 1;
  const ny = Math.ceil((y1 - y0) / CELL) + 1;
  const cells: number[][] = Array.from({ length: nx * ny }, () => []);
  const cellOf = (x: number, y: number) => [Math.floor((x - x0) / CELL), Math.floor((y - y0) / CELL)] as const;
  for (let s = 0; s < n; s++) {
    const a = segs[4 * s], b = segs[4 * s + 1], c = segs[4 * s + 2], d = segs[4 * s + 3];
    const [ia, ja] = cellOf(Math.min(a, c), Math.min(b, d));
    const [ib, jb] = cellOf(Math.max(a, c), Math.max(b, d));
    for (let i = ia; i <= ib; i++) for (let j = ja; j <= jb; j++) cells[j * nx + i].push(s);
  }
  const stamp = new Int32Array(n);
  let tick = 0;

  /** Cruces del rayo horizontal hacia el este desde p, con las celdas de su fila. */
  function parityEast(p: LngLat): number {
    const i0 = Math.floor((p[0] - x0) / CELL);
    const j = Math.floor((p[1] - y0) / CELL);
    if (i0 < 0 || j < 0 || j >= ny) return 0;
    tick++;
    let hits = 0;
    for (let i = Math.max(0, i0); i < nx; i++) {
      for (const s of cells[j * nx + i]) {
        if (stamp[s] === tick) continue;
        stamp[s] = tick;
        const ya = segs[4 * s + 1], yb = segs[4 * s + 3];
        if ((ya > p[1]) === (yb > p[1])) continue;
        const xa = segs[4 * s], xb = segs[4 * s + 2];
        const xc = xa + ((p[1] - ya) * (xb - xa)) / (yb - ya);
        if (xc > p[0]) hits++;
      }
    }
    return hits;
  }

  function isLand(p: LngLat): boolean {
    return (parityEast(p) & 1) === 1;
  }

  /** Puerto: el extremo está en tierra, pero hay agua a menos de 3 km. */
  function hugsCoast(p: LngLat): boolean {
    if (!isLand(p)) return false;
    for (let r = 1000; r <= PORT_M; r += 1000) {
      for (let t = 0; t < 360; t += 30) if (!isLand(destination(p, t, r))) return true;
    }
    return false;
  }

  function segmentCrossing(p1: LngLat, p2: LngLat, s: number): LngLat | null {
    const ax = segs[4 * s], ay = segs[4 * s + 1], bx = segs[4 * s + 2], by = segs[4 * s + 3];
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    const ex = bx - ax, ey = by - ay;
    const den = dx * ey - dy * ex;
    if (den === 0) return null;
    const t = ((ax - p1[0]) * ey - (ay - p1[1]) * ex) / den;
    const u = ((ax - p1[0]) * dy - (ay - p1[1]) * dx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return [p1[0] + t * dx, p1[1] + t * dy];
  }

  function crosses(a: LngLat, b: LngLat): boolean {
    const d = rhumbMetres(a, b);
    const k = Math.max(1, Math.ceil(d / STEP));
    const pts: LngLat[] = [];
    for (let i = 0; i <= k; i++) pts.push(rhumbAlong(a, b, i / k));
    const skipA = hugsCoast(a);
    const skipB = hugsCoast(b);
    const ignored = (p: LngLat) => (skipA && metres(p, a) < PORT_M) || (skipB && metres(p, b) < PORT_M);
    for (const p of pts) if (!ignored(p) && isLand(p)) return true;

    tick++;
    const cand: number[] = [];
    for (const p of pts) {
      const i0 = Math.floor((p[0] - x0) / CELL);
      const j0 = Math.floor((p[1] - y0) / CELL);
      for (let i = i0 - 1; i <= i0 + 1; i++) {
        for (let j = j0 - 1; j <= j0 + 1; j++) {
          if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
          for (const s of cells[j * nx + i]) {
            if (stamp[s] === tick) continue;
            stamp[s] = tick;
            cand.push(s);
          }
        }
      }
    }
    for (let i = 0; i < k; i++) {
      for (const s of cand) {
        const hit = segmentCrossing(pts[i], pts[i + 1], s);
        if (hit && !ignored(hit)) return true;
      }
    }
    return false;
  }

  return { isLand, crosses };
}

export function legs(points: LngLat[], land: LandIndex | null): Leg[] {
  const out: Leg[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const from = points[i];
    const to = points[i + 1];
    out.push({
      from,
      to,
      metres: rhumbMetres(from, to),
      bearing: rhumbBearing(from, to),
      land: land ? land.crosses(from, to) : false,
    });
  }
  return out;
}

/** Distancia a la isobata de profundidad dada: la más cercana entre todos sus tramos. */
export function toIsobath(
  p: LngLat,
  isobaths: GeoData['isobaths'],
  depth: number,
): { metres: number; at: LngLat; bearing: number } | null {
  const cos = Math.cos(p[1] * rad);
  let best: { a: LngLat; b: LngLat; d: number } | null = null;
  for (const f of isobaths.features) {
    if (f.properties.depth !== depth) continue;
    const c = f.geometry.coordinates;
    for (let i = 0; i + 1 < c.length; i++) {
      const a = c[i] as LngLat;
      const b = c[i + 1] as LngLat;
      const ax = (a[0] - p[0]) * cos, ay = a[1] - p[1];
      const bx = (b[0] - p[0]) * cos, by = b[1] - p[1];
      const ex = bx - ax, ey = by - ay;
      const len2 = ex * ex + ey * ey;
      const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * ex + ay * ey) / len2));
      const d = Math.hypot(ax + t * ex, ay + t * ey);
      if (!best || d < best.d) best = { a, b, d };
    }
  }
  if (!best) return null;
  let lo = 0;
  let hi = 1;
  const phi = (Math.sqrt(5) - 1) / 2;
  const dist = (t: number) => metres(p, along(best!.a, best!.b, t));
  let x1 = hi - phi * (hi - lo);
  let x2 = lo + phi * (hi - lo);
  let f1 = dist(x1);
  let f2 = dist(x2);
  for (let k = 0; k < 60; k++) {
    if (f1 < f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - phi * (hi - lo);
      f1 = dist(x1);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + phi * (hi - lo);
      f2 = dist(x2);
    }
  }
  const t = (lo + hi) / 2;
  const at = along(best.a, best.b, t);
  return { metres: metres(p, at), at, bearing: initialBearing(p, at) };
}
