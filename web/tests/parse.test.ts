import { describe, expect, it } from 'vitest';
import { parseCoord } from '../src/nav/parse';

const near = (r: ReturnType<typeof parseCoord>, lon: number, lat: number) => {
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.p[0]).toBeCloseTo(lon, 6);
  expect(r.p[1]).toBeCloseTo(lat, 6);
};

describe('formatos decimales', () => {
  it('lat, lon por defecto', () => {
    near(parseCoord('-45.5, -60.25'), -60.25, -45.5);
    near(parseCoord('-45.5 -60.25'), -60.25, -45.5);
  });

  it('coma decimal, con y sin separador', () => {
    near(parseCoord('-45,5 -60,25'), -60.25, -45.5);
    near(parseCoord('-45,5, -60,25'), -60.25, -45.5);
  });
});

describe('grados con letras', () => {
  it('letra después del número', () => {
    near(parseCoord('45.5S 60.25W'), -60.25, -45.5);
    near(parseCoord('45°30\'S 60°15\'W'), -60.25, -45.5);
  });

  it('minutos decimales con espacio y coma', () => {
    near(parseCoord('45°30.123′ S, 60°15.5′ O'), -60.258333333, -45.502050);
    near(parseCoord('45°30,5\' S 60°15,2\' O'), -60.253333333, -45.508333333);
  });

  it('letra al inicio', () => {
    near(parseCoord('S45 30.5 W060 15.2'), -60.253333333, -45.508333333);
  });

  it('grados, minutos y segundos', () => {
    near(parseCoord('45 30 15 S 60 15 0 W'), -60.25, -45.504166667);
  });

  it('letras en orden inverso: mandan las letras', () => {
    near(parseCoord('60.25W 45.5S'), -60.25, -45.5);
    near(parseCoord('W60 15.2 S45 30.5'), -60.253333333, -45.508333333);
  });

  it('E es este, O es oeste', () => {
    near(parseCoord('45.5S 60.25E'), 60.25, -45.5);
    near(parseCoord('45.5S 60.25O'), -60.25, -45.5);
  });

  it('minúsculas y comillas tipográficas', () => {
    near(parseCoord('45.5s 60.25w'), -60.25, -45.5);
    near(parseCoord('45°30’S 60°15’W'), -60.25, -45.5);
    near(parseCoord('45°30”S 60°15”W'), -60.25, -45.5);
  });

  it('letra norte y oeste con signo positivo', () => {
    near(parseCoord('45.5N 60.25W'), -60.25, 45.5);
  });
});

describe('rechazos', () => {
  it('vacío', () => {
    expect(parseCoord('   ')).toEqual({ ok: false, reason: 'empty' });
  });

  it('texto o formatos incompletos', () => {
    expect(parseCoord('Mar del Plata')).toEqual({ ok: false, reason: 'format' });
    expect(parseCoord('45.5')).toEqual({ ok: false, reason: 'format' });
    expect(parseCoord('45.5 S')).toEqual({ ok: false, reason: 'format' });
    expect(parseCoord('45 30 S')).toEqual({ ok: false, reason: 'format' });
    expect(parseCoord('45.5 -60.25 10')).toEqual({ ok: false, reason: 'format' });
  });

  it('signo contradictorio con la letra', () => {
    expect(parseCoord('-45.5S 60.25W')).toEqual({ ok: false, reason: 'format' });
    expect(parseCoord('45 30 S -60 W')).toEqual({ ok: false, reason: 'format' });
  });

  it('dos letras del mismo tipo', () => {
    expect(parseCoord('45.5S 60.25S')).toEqual({ ok: false, reason: 'format' });
  });

  it('minutos o segundos de 60 o más', () => {
    expect(parseCoord('45 60 S 60 W')).toEqual({ ok: false, reason: 'range' });
    expect(parseCoord('45 30 60 S 60 W')).toEqual({ ok: false, reason: 'range' });
    expect(parseCoord('-45 75, -60 0')).toEqual({ ok: false, reason: 'range' });
  });

  it('fuera de ±90 y ±180', () => {
    expect(parseCoord('91, 0')).toEqual({ ok: false, reason: 'range' });
    expect(parseCoord('-45.5, -181')).toEqual({ ok: false, reason: 'range' });
    expect(parseCoord('95 0 S 60 W')).toEqual({ ok: false, reason: 'range' });
  });
});

describe('sin signo ni letra', () => {
  it('se toma como sur y oeste si así cae en la región, y lo avisa', () => {
    expect(parseCoord('45.5 60.25')).toEqual({ ok: true, p: [-60.25, -45.5], assumed: true });
    expect(parseCoord('45 30 60 15')).toEqual({ ok: true, p: [-60.25, -45.5], assumed: true });
  });

  it('si no cae en la región pide el hemisferio', () => {
    expect(parseCoord('20 40')).toEqual({ ok: false, reason: 'hemisphere' });
  });

  it('con signo o letra no se supone nada', () => {
    expect(parseCoord('-45.5 -60.25')).toEqual({ ok: true, p: [-60.25, -45.5] });
    expect(parseCoord('+45.5 +60.25')).toEqual({ ok: true, p: [60.25, 45.5] });
    expect(parseCoord('45.5N 60.25E')).toEqual({ ok: true, p: [60.25, 45.5] });
  });
});
