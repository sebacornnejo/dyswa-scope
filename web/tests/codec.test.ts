import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import { decodeEddies, decodeField, sample } from '../src/data/codec';

/*
 * fixtures/campo_chico.bin lo escribe pipeline/codec.py (trabajo/nav_fixture.py).
 * Los valores esperados salen de los datos originales: interpolación bilineal en el espacio
 * transformado (log10 o ln(1+v/20)) y módulo de (u, v) por separado. No vienen de decodificar.
 */
const fixture = (f: string) => new URL(`./fixtures/${f}`, import.meta.url);
const raw = new Uint8Array(readFileSync(fixture('campo_chico.bin')));
const exp = JSON.parse(readFileSync(fixture('campo_chico.json'), 'utf8')) as {
  day: string;
  nx: number;
  ny: number;
  lon0: number;
  lat0: number;
  dlon: number;
  dlat: number;
  bands: Record<string, { tf: 'lin' | 'log10' | 'l20'; min: number; max: number; tol: number }>;
  nodos: Record<string, (number | null)[][]>;
  puntos: { band: string; lon: number; lat: number; valor: number | null; tol?: number }[];
};

const field = decodeField(raw);

describe('decodeField', () => {
  it('cabecera de la grilla', () => {
    expect(field.day).toBe(exp.day);
    expect(field.nx).toBe(exp.nx);
    expect(field.ny).toBe(exp.ny);
    expect(field.lon0).toBeCloseTo(exp.lon0, 9);
    expect(field.lat0).toBeCloseTo(exp.lat0, 9);
    expect(field.dlon).toBeCloseTo(exp.dlon, 9);
    expect(field.dlat).toBeCloseTo(exp.dlat, 9);
  });

  it('bandas, transformación y rango tal como los escribió el pipeline', () => {
    expect(field.bands.map((b) => b.name)).toEqual(Object.keys(exp.bands));
    for (const b of field.bands) {
      const e = exp.bands[b.name];
      expect(b.tf).toBe(e.tf);
      expect(b.min).toBeCloseTo(e.min, 6);
      expect(b.max).toBeCloseTo(e.max, 6);
      expect(b.q.length).toBe(exp.nx * exp.ny);
    }
  });

  it('cada celda devuelve su valor original (la celda sin dato da 0)', () => {
    for (const b of field.bands) {
      const e = exp.bands[b.name];
      exp.nodos[b.name].forEach((fila, r) =>
        fila.forEach((v, c) => {
          const q = b.q[r * exp.nx + c];
          if (v === null) expect(q).toBe(0);
          else expect(q).toBeGreaterThan(0);
          if (v !== null) {
            const decoded = field.bands.find((k) => k.name === b.name)!;
            const t = (decoded.q[r * exp.nx + c] - 1) / 254;
            const back = e.tf === 'lin' ? decoded.min + t * (decoded.max - decoded.min) : null;
            if (back !== null) expect(Math.abs(back - v)).toBeLessThanOrEqual(e.tol);
          }
        }),
      );
    }
  });
});

describe('sample', () => {
  for (const p of exp.puntos) {
    const label = `${p.band} en ${p.lon}, ${p.lat}`;
    it(label, () => {
      const got = sample(field, p.band, [p.lon, p.lat]);
      if (p.valor === null) {
        expect(got).toBeNull();
      } else {
        expect(got).not.toBeNull();
        expect(Math.abs(got! - p.valor)).toBeLessThanOrEqual(p.tol ?? exp.bands[p.band].tol);
      }
    });
  }

  it('nodo sin dato en la celda más cercana: null aunque los vecinos tengan dato', () => {
    expect(sample(field, 'sst', [-57.0, -42.1])).toBeNull();
  });

  it('banda inexistente: null', () => {
    expect(sample(field, 'chl_no', [-58.5, -41.5])).toBeNull();
  });
});

it('los remolinos llegan como JSON comprimido', () => {
  const day = { day: '2026-12-21', window: 15, eddies: [] };
  expect(decodeEddies(gzipSync(strToU8(JSON.stringify(day))))).toEqual(day);
});
