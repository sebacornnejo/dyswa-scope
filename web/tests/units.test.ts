import { describe, expect, it } from 'vitest';
import { layerById } from '../src/config/layers';
import {
  bearing, compass, coord, defaultUnits, depth, distance, duration, layerValue, legendTicks, speed, speedFromMs, speedToMs,
} from '../src/nav/units';

describe('distancia', () => {
  it('nudos náuticos con coma decimal en español y unidad mn', () => {
    expect(distance(1852, 'nm', 'es')).toEqual({ value: '1,0', unit: 'mn' });
    expect(distance(9260, 'nm', 'es')).toEqual({ value: '5,0', unit: 'mn' });
    expect(distance(250000, 'nm', 'es')).toEqual({ value: '135', unit: 'mn' });
  });

  it('nm, km y mi en inglés con punto decimal', () => {
    expect(distance(1852, 'nm', 'en')).toEqual({ value: '1.0', unit: 'nm' });
    expect(distance(12345, 'km', 'en')).toEqual({ value: '12', unit: 'km' });
    expect(distance(1609.344, 'mi', 'en')).toEqual({ value: '1.0', unit: 'mi' });
  });
});

describe('velocidad', () => {
  it('convierte desde m/s y usa el nombre de la unidad en cada idioma', () => {
    expect(speed(1852 / 3600, 'kn', 'es')).toEqual({ value: '1,0', unit: 'nudos' });
    expect(speed((1852 / 3600) * 2.5, 'kn', 'en')).toEqual({ value: '2.5', unit: 'kn' });
    expect(speed(10, 'kmh', 'es')).toEqual({ value: '36,0', unit: 'km/h' });
    expect(speed(3.5, 'ms', 'en')).toEqual({ value: '3.50', unit: 'm/s' });
  });

  it('ida y vuelta con nudos y km/h', () => {
    expect(speedToMs(10, 'kn')).toBeCloseTo(5.144444, 5);
    expect(speedToMs(36, 'kmh')).toBeCloseTo(10, 10);
    expect(speedFromMs(10, 'kmh')).toBeCloseTo(36, 10);
    expect(speedFromMs(speedToMs(7, 'kn'), 'kn')).toBeCloseTo(7, 10);
  });
});

describe('profundidad', () => {
  it('brazas de 1,8288 m', () => {
    expect(depth(100, 'fm', 'es')).toEqual({ value: '54,7', unit: 'brazas' });
    expect(depth(100, 'fm', 'en')).toEqual({ value: '54.7', unit: 'fathoms' });
    expect(depth(10, 'fm', 'en')).toEqual({ value: '5.5', unit: 'fathoms' });
  });

  it('pies y metros, agrupando miles según el idioma', () => {
    expect(depth(100, 'ft', 'en')).toEqual({ value: '328', unit: 'ft' });
    expect(depth(1000, 'm', 'es')).toEqual({ value: '1.000', unit: 'm' });
    expect(depth(1000, 'm', 'en')).toEqual({ value: '1,000', unit: 'm' });
  });
});

describe('duración', () => {
  it('omite las partes en cero y no muestra segundos', () => {
    expect(duration(45 * 60, 'es')).toBe('45 min');
    expect(duration(7 * 3600 + 20 * 60, 'es')).toBe('7 h 20 min');
    expect(duration(3600, 'en')).toBe('1 h');
    expect(duration(86400, 'es')).toBe('1 d');
    expect(duration(2 * 86400 + 5 * 3600, 'en')).toBe('2 d 5 h');
  });
});

describe('rumbo y rosa', () => {
  it('siempre tres cifras y 360 pasa a 000', () => {
    expect(bearing(47.4)).toBe('047°');
    expect(bearing(5)).toBe('005°');
    expect(bearing(359.6)).toBe('000°');
    expect(bearing(360)).toBe('000°');
    expect(bearing(-10)).toBe('350°');
  });

  it('dieciséis rumbos; el español usa O para oeste', () => {
    expect(compass(0, 'en')).toBe('N');
    expect(compass(22.5, 'en')).toBe('NNE');
    expect(compass(90, 'es')).toBe('E');
    expect(compass(225, 'es')).toBe('SO');
    expect(compass(225, 'en')).toBe('SW');
    expect(compass(270, 'es')).toBe('O');
    expect(compass(270, 'en')).toBe('W');
    expect(compass(315, 'es')).toBe('NO');
    expect(compass(340, 'es')).toBe('NNO');
    expect(compass(348.7, 'en')).toBe('NNW');
  });
});

describe('coordenadas', () => {
  it('grados y minutos decimales, como en la carta', () => {
    expect(coord([-58.02, -45.2], 'dmm', 'es')).toEqual({ lat: '45°12,000′ S', lon: '58°01,200′ O' });
    expect(coord([-58.02, -45.2], 'dmm', 'en')).toEqual({ lat: '45°12.000′ S', lon: '58°01.200′ W' });
  });

  it('el redondeo de minutos pasa de grado y nunca muestra 60.000′', () => {
    expect(coord([0, -45.9999999], 'dmm', 'en').lat).toBe('46°00.000′ S');
    expect(coord([0, 0], 'dmm', 'en')).toEqual({ lat: '0°00.000′ N', lon: '0°00.000′ E' });
  });

  it('grados, minutos y segundos; y grados decimales', () => {
    expect(coord([-58.02, -45.2], 'dms', 'en')).toEqual({ lat: '45°12′00.0″ S', lon: '58°01′12.0″ W' });
    expect(coord([-58.02, -45.2], 'dd', 'en')).toEqual({ lat: '45.20000° S', lon: '58.02000° W' });
    expect(coord([-58.02, -45.2], 'dd', 'es')).toEqual({ lat: '45,20000° S', lon: '58,02000° O' });
  });

  it('el meridiano de 180 es este', () => {
    expect(coord([180, 0], 'dd', 'en').lon).toBe('180.00000° E');
  });
});

describe('valores de capa', () => {
  const cur = layerById('cur')!.variants[0];
  const sst = layerById('sst')!.variants[0];
  const depthV = layerById('depth')!.variants[0];
  const adt = layerById('adt')!.variants[0];
  const chl = layerById('chl')!.variants[0];

  it('velocidad sigue la unidad elegida', () => {
    expect(layerValue(0.5, cur, defaultUnits, 'en')).toEqual({ value: '0.97', unit: 'kn' });
    expect(layerValue(0.5, cur, defaultUnits, 'es')).toEqual({ value: '0,97', unit: 'nudos' });
    expect(layerValue(0.5, cur, { ...defaultUnits, speed: 'ms' }, 'en')).toEqual({ value: '0.50', unit: 'm/s' });
  });

  it('temperatura en F respeta los decimales de la capa', () => {
    expect(layerValue(20, sst, defaultUnits, 'en')).toEqual({ value: '20.0', unit: '°C' });
    expect(layerValue(20, sst, { ...defaultUnits, temp: 'f' }, 'en')).toEqual({ value: '68.0', unit: '°F' });
  });

  it('profundidad en brazas o pies; la altura queda en metros', () => {
    expect(layerValue(1000, depthV, { ...defaultUnits, depth: 'fm' }, 'es')).toEqual({ value: '547', unit: 'brazas' });
    expect(layerValue(1000, depthV, { ...defaultUnits, depth: 'ft' }, 'en')).toEqual({ value: '3,281', unit: 'ft' });
    expect(layerValue(0.35, adt, { ...defaultUnits, speed: 'kmh' }, 'en')).toEqual({ value: '0.35', unit: 'm' });
  });

  it('las unidades propias de la capa quedan como están', () => {
    expect(layerValue(2.5, chl, defaultUnits, 'en')).toEqual({ value: '2.50', unit: 'mg/m³' });
  });
});

describe('marcas de leyenda', () => {
  const sst = layerById('sst')!.variants[0];
  const chl = layerById('chl')!.variants[0];
  const depthV = layerById('depth')!.variants[0];
  const cur = layerById('cur')!.variants[0];

  it('escala lineal: posición proporcional al rango', () => {
    const t = legendTicks(sst, defaultUnits, 'es');
    expect(t[0]).toEqual({ at: 0, label: '0' });
    expect(t[1].at).toBeCloseTo(5 / 26, 12);
    expect(t[5]).toEqual({ at: 25 / 26, label: '25' });
  });

  it('escala log10: la posición sale del logaritmo', () => {
    const t = legendTicks(chl, defaultUnits, 'en');
    expect(t[0].at).toBeCloseTo(0, 12);
    expect(t[2].at).toBeCloseTo(1 / Math.log10(200), 12);
    expect(t[5].at).toBeCloseTo(1, 12);
    expect(t[2].label).toBe('1');
  });

  it('escala l20 en brazas: valores redondos en su lugar', () => {
    const t = legendTicks(depthV, { ...defaultUnits, depth: 'fm' }, 'en');
    expect(t.map((k) => k.label)).toEqual(['0', '30', '100', '500', '3,000']);
    // 100 brazas = 182.88 m
    expect(t[2].at).toBeCloseTo(Math.log(1 + 182.88 / 20) / Math.log(326), 12);
  });

  it('en la unidad base respeta las marcas de la capa', () => {
    const t = legendTicks(cur, { ...defaultUnits, speed: 'ms' }, 'en');
    expect(t[2].at).toBeCloseTo(0.5, 12);
    expect(t[2].label).toBe('0.6');
  });

  it('en nudos elige marcas redondas y las ubica bien', () => {
    const t = legendTicks(cur, defaultUnits, 'es');
    expect(t.map((k) => k.label)).toEqual(['0', '0,5', '1', '1,5', '2']);
    // 1 nudo = 0.514444 m/s sobre un rango de 1.2 m/s
    expect(t[2].at).toBeCloseTo(0.5144444 / 1.2, 5);
  });

  it('en Fahrenheit no se sale del rango', () => {
    const t = legendTicks(sst, { ...defaultUnits, temp: 'f' }, 'en');
    expect(t.map((k) => k.label)).toEqual(['40', '50', '60', '70']);
    expect(t.every((k) => k.at >= 0 && k.at <= 1)).toBe(true);
  });
});

describe('posición aproximada', () => {
  it('sin decimales de minuto', () => {
    expect(coord([-60.2567, -45.5081], 'dmm', 'es', true)).toEqual({ lat: '45°30′ S', lon: '60°15′ O' });
    expect(coord([-60.2567, -45.5081], 'dd', 'en', true)).toEqual({ lat: '45.51° S', lon: '60.26° W' });
  });
});
