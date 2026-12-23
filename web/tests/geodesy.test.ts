import { readFileSync } from 'node:fs';
import { unpackIsobaths, unpackLand } from '../src/data/codec';
import { describe, expect, it } from 'vitest';
import type { LngLat } from '../src/contract';
import { along, buildLandIndex, initialBearing, legs, metres, rhumbAlong, rhumbBearing, rhumbMetres, toIsobath } from '../src/nav/geodesy';

/*
 * Valores de referencia: pyproj.Geod(a=6371008.8, b=6371008.8) (esfera, radio medio),
 * calculados aparte en trabajo/nav_refs.py y salidos en trabajo/nav_refs.json.
 * Las isobatas se comparan contra el mínimo sobre tramos densificados en Python (400 puntos por tramo):
 * esa referencia tiene un error de decenas de metros, de ahí la tolerancia de 100 m.
 */
const geo = (f: string) => JSON.parse(readFileSync(new URL(`../public/geo/${f}`, import.meta.url), 'utf8'));
const land = unpackLand(geo('land.json') as number[][][]);
const isobaths = unpackIsobaths(geo('isobaths.json') as Record<string, number[][]>);

const MDP: LngLat = [-57.55, -38.0];
const STANLEY: LngLat = [-57.85, -51.7];
const MADRYN: LngLat = [-65.04, -42.77];
const USHUAIA: LngLat = [-68.3, -54.8];
const BSAS: LngLat = [-58.38, -34.6];
const MONTE: LngLat = [-56.16, -34.9];
const NYC: LngLat = [-74.0, 40.7];
const LONDON: LngLat = [-0.1, 51.5];
const SANTA_CRUZ: LngLat = [-70.5, -49.5];

describe('distancia y rumbo sobre la esfera', () => {
  it('coinciden con pyproj', () => {
    expect(Math.abs(metres(MDP, STANLEY) - 1523552.6796856856)).toBeLessThan(0.5);
    expect(Math.abs(metres(MADRYN, USHUAIA) - 1358449.3584912114)).toBeLessThan(0.5);
    expect(Math.abs(metres(BSAS, MONTE) - 205546.360154203)).toBeLessThan(0.5);
    expect(Math.abs(metres(NYC, LONDON) - 5572812.636163761)).toBeLessThan(0.5);
    expect(initialBearing(MDP, STANLEY)).toBeCloseTo(180.78499651794647, 5);
    expect(initialBearing(MADRYN, USHUAIA)).toBeCloseTo(188.9113707704197, 5);
    expect(initialBearing(BSAS, MONTE)).toBeCloseTo(99.97133709372798, 5);
    expect(initialBearing(NYC, LONDON)).toBeCloseTo(51.207868957874204, 5);
  });

  it('la distancia es simétrica y cero en el mismo punto', () => {
    expect(metres(MDP, STANLEY)).toBeCloseTo(metres(STANLEY, MDP), 6);
    expect(metres(MDP, MDP)).toBe(0);
  });

  it('el rumbo queda entre 0 y 360', () => {
    const b = initialBearing(STANLEY, MDP);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(360);
    expect(initialBearing(MDP, STANLEY)).toBeGreaterThan(90);
    expect(initialBearing(MDP, STANLEY)).toBeLessThan(270);
  });
});

describe('along', () => {
  it('puntos a un cuarto y a la mitad, como npts de pyproj', () => {
    const mid = along(MDP, STANLEY, 0.5);
    expect(mid[0]).toBeCloseTo(-57.6820748698688, 6);
    expect(mid[1]).toBeCloseTo(-44.850096771576254, 6);
    const q = along(MDP, STANLEY, 0.25);
    expect(q[0]).toBeCloseTo(-57.61254992323806, 6);
    expect(q[1]).toBeCloseTo(-41.42506721337338, 6);
  });

  it('los extremos son los puntos de partida y llegada', () => {
    const end = along(MADRYN, USHUAIA, 1);
    expect(end[0]).toBeCloseTo(USHUAIA[0], 9);
    expect(end[1]).toBeCloseTo(USHUAIA[1], 9);
    const start = along(MADRYN, USHUAIA, 0);
    expect(start[0]).toBeCloseTo(MADRYN[0], 9);
    expect(start[1]).toBeCloseTo(MADRYN[1], 9);
  });

  it('la fracción reparte la distancia en partes iguales', () => {
    const p = along(MADRYN, USHUAIA, 0.3);
    expect(metres(MADRYN, p) / metres(MADRYN, USHUAIA)).toBeCloseTo(0.3, 9);
  });
});

describe('isobata', () => {
  // [punto, profundidad, distancia (m), rumbo desde el punto]
  const cases: [LngLat, number, number, number, LngLat][] = [
    [[-57, -45], 200, 236141.3, 267.751, [-60.004, -45.044]],
    [[-57, -45], 1000, 204561.7, 259.452, [-59.572, -45.308]],
    [[-62.5, -41], 200, 353314.3, 129.196, [-59.135, -42.960]],
    [[-62.5, -41], 1000, 367994.2, 128.523, [-58.959, -43.008]],
    [[-68, -52.5], 200, 231594.2, 98.992, [-64.598, -52.777]],
    [[-68, -52.5], 1000, 325320.4, 156.301, [-65.942, -55.162]],
  ];
  for (const [p, depth, d, rumbo, en] of cases) {
    it(`${p} hasta la isobata de ${depth} m`, () => {
      const r = toIsobath(p, isobaths, depth);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.metres - d)).toBeLessThan(100);
      expect(Math.abs(r!.bearing - rumbo)).toBeLessThan(0.05);
      expect(Math.abs(r!.at[0] - en[0])).toBeLessThan(0.05);
      expect(Math.abs(r!.at[1] - en[1])).toBeLessThan(0.05);
    });
  }

  it('sin tramos de esa profundidad da null', () => {
    expect(toIsobath(MDP, { type: 'FeatureCollection', features: [] }, 200)).toBeNull();
  });

  it('el punto sobre la isobata está a cero metros', () => {
    const on = along([-60, -45.04], [-59.9, -45.1], 0.5);
    const r = toIsobath(on, { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { depth: 200 }, geometry: { type: 'LineString', coordinates: [[-60, -45.04], [-59.9, -45.1]] } }] }, 200);
    expect(r!.metres).toBeLessThan(0.5);
  });
});

describe('tierra', () => {
  const idx = buildLandIndex(land);

  it('paridad coincide con recorrido por fuerza bruta en 400 puntos al azar', () => {
    const rings = land.features.flatMap((f: { geometry: { coordinates: number[][][] } }) => f.geometry.coordinates);
    const brute = (lon: number, lat: number) => {
      let par = 0;
      for (const r of rings) {
        for (let i = 0; i + 1 < r.length; i++) {
          const [x1, y1] = r[i];
          const [x2, y2] = r[i + 1];
          if (y1 > lat !== y2 > lat && lon < x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)) par ^= 1;
        }
      }
      return par === 1;
    };
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 400; k++) {
      const p: LngLat = [-72 + 28 * rnd(), -56 + 22 * rnd()];
      expect(idx.isLand(p)).toBe(brute(p[0], p[1]));
    }
  });

  it('puntos del continente y del mar', () => {
    expect(idx.isLand(SANTA_CRUZ)).toBe(true);
    expect(idx.isLand([-55, -45])).toBe(false);
    expect(idx.isLand([-68.5, -50.5])).toBe(false);
  });

  it('Puerto Madryn a Ushuaia en línea recta cruza tierra', () => {
    expect(idx.crosses(MADRYN, USHUAIA)).toBe(true);
  });

  it('desde un punto del interior de Santa Cruz hacia el mar cruza tierra', () => {
    expect(idx.crosses(SANTA_CRUZ, [-55, -45])).toBe(true);
  });

  it('tramo por mar abierto no cruza', () => {
    expect(idx.crosses([-55, -45], [-50, -45])).toBe(false);
  });

  it('desde Mar del Plata hacia el mar abierto no cruza (el extremo es puerto)', () => {
    expect(idx.crosses(MDP, [-56, -37])).toBe(false);
  });

  // Según land.json la recta pasa 12 km por la franja costera de Mar del Plata y ~11 km
  // por tierra de East Falkland a unos 27 km de Stanley. Eso se reporta como cruce.
  it('Mar del Plata a Puerto Argentino en línea recta: cruza según land.json', () => {
    expect(idx.crosses(MDP, STANLEY)).toBe(true);
  });

  it('legs calcula distancia, rumbo y cruce por tramo', () => {
    const [l] = legs([MADRYN, USHUAIA], idx);
    expect(l.from).toEqual(MADRYN);
    expect(l.to).toEqual(USHUAIA);
    expect(l.land).toBe(true);
    // los tramos van a rumbo constante, no por círculo máximo
    expect(Math.abs(l.metres - 1358553.5115)).toBeLessThan(0.5);
    expect(l.bearing).toBeCloseTo(190.0574495, 5);
  });

  it('legs sin índice no marca cruces y con un solo punto no da tramos', () => {
    expect(legs([MADRYN, USHUAIA], null)[0].land).toBe(false);
    expect(legs([MADRYN], idx)).toEqual([]);
  });
});

describe('rumbo constante (loxodrómica)', () => {
  const west: LngLat = [-65, -45];
  const east: LngLat = [-45, -45];

  it('por un paralelo el rumbo es 090 y la distancia la del paralelo', () => {
    expect(rhumbBearing(west, east)).toBeCloseTo(90, 9);
    expect(rhumbBearing(east, west)).toBeCloseTo(270, 9);
    expect(Math.abs(rhumbMetres(west, east) - 1572535.905)).toBeLessThan(0.5);
    // el círculo máximo sale más al sur y es algo más corto
    expect(initialBearing(west, east)).toBeGreaterThan(95);
    expect(metres(west, east)).toBeLessThan(rhumbMetres(west, east));
  });

  it('por un meridiano coincide con el círculo máximo', () => {
    expect(rhumbBearing([-55, -40], [-55, -50])).toBeCloseTo(180, 9);
    expect(rhumbMetres([-55, -40], [-55, -50])).toBeCloseTo(metres([-55, -40], [-55, -50]), 3);
  });

  it('en oblicuo, contra un cálculo aparte', () => {
    expect(Math.abs(rhumbMetres([-57.55, -38], [-57.85, -51.7]) - 1523553.551)).toBeLessThan(0.5);
    expect(rhumbBearing([-57.55, -38], [-57.85, -51.7])).toBeCloseTo(180.883069, 5);
  });

  it('los puntos intermedios mantienen el rumbo', () => {
    const a: LngLat = [-65, -42];
    const b: LngLat = [-50, -55];
    const mid = rhumbAlong(a, b, 0.5);
    expect(rhumbBearing(a, mid)).toBeCloseTo(rhumbBearing(a, b), 8);
    expect(rhumbMetres(a, mid)).toBeCloseTo(rhumbMetres(a, b) / 2, 3);
    expect(rhumbAlong(a, b, 1)[0]).toBeCloseTo(b[0], 9);
  });
});
