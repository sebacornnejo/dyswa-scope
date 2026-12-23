import type { Map as GlMap } from 'maplibre-gl';
import type { Lang, Place } from '../contract';
import { ANTICYCLONE, CYCLONE } from './style';

/*
 * El estilo no lleva fuentes, así que cada rótulo es un icono dibujado con Fira Code. El identificador describe el dibujo
 * y MapLibre lo pide recién cuando lo necesita. Que sean iconos deja en sus manos la prioridad y los choques.
 */
type Look = 'dot-left' | 'dot-right' | 'island' | 'sea' | 'block' | 'eddy';

const FONT = '"Fira Code", ui-monospace, Menlo, Consolas, monospace';
/** distancia del borde del icono al centro del punto de un puerto */
const DOT = 6;
let edition = 0;

const labelId = (look: Look, color: string, text: string): string => `${edition}|${look}|${color}|${text}`;

export const eddyLabel = (id: string, p: 1 | -1): string => labelId('eddy', p === 1 ? ANTICYCLONE : CYCLONE, id);
export const depthLabel = (depth: number): string => labelId('block', '#ffffff', `${depth} m`);
export const arrow = (p: 1 | -1): string => `arrow|${p === 1 ? ANTICYCLONE : CYCLONE}`;

interface Spot {
  place: Place;
  name: string;
  look: Look;
  width: number;
}

/**
 * Nombres de lugar. Cada uno va del lado pedido si entra entero en la parte libre de la pantalla, si no del otro,
 * y si tampoco entra no se dibuja: nunca queda cortado.
 */
export class PlaceLabels {
  private spots: Spot[] = [];
  private shown = '';

  set(places: Place[], lang: Lang): void {
    this.shown = '';
    this.spots = places.map((place) => {
      const name = (lang === 'en' && place.en) || place.name;
      const point = place.kind === 'city' || place.kind === 'port';
      const look: Look = point ? (place.side === 'left' ? 'dot-left' : 'dot-right') : place.kind === 'island' ? 'island' : 'sea';
      return { place, name, look, width: measure(look, name).total };
    });
  }

  /** Los rótulos para este encuadre, o null si son los mismos que ya están dibujados. */
  arrange(map: GlMap, box: { left: number; top: number; right: number; bottom: number }): GeoJSON.FeatureCollection | null {
    const chosen = this.spots.map(({ place, look, width }): Look | null => {
      const { x, y } = map.project([place.lon, place.lat]);
      if (y < box.top + 10 || y > box.bottom - 10) return null;
      const fits = (left: number) => left >= box.left + 3 && left + width <= box.right - 3;
      if (look === 'sea' || look === 'island') return fits(x - width / 2) ? look : null;
      const sides: Look[] = look === 'dot-left' ? ['dot-left', 'dot-right'] : ['dot-right', 'dot-left'];
      return sides.find((side) => fits(side === 'dot-left' ? x + DOT - width : x - DOT)) ?? null;
    });
    const key = `${edition}${chosen.join()}`;
    if (key === this.shown) return null;
    this.shown = key;
    const features = this.spots.flatMap(({ place, name }, i): GeoJSON.Feature[] => {
      const look = chosen[i];
      if (!look) return [];
      const properties = {
        rank: place.rank,
        icon: labelId(look, look === 'sea' ? '#cfd8ff' : '#ffffff', name),
        anchor: look === 'dot-left' ? 'right' : look === 'dot-right' ? 'left' : 'center',
        offset: look === 'dot-left' ? [DOT, 0] : look === 'dot-right' ? [-DOT, 0] : [0, 0],
      };
      return [{ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [place.lon, place.lat] } }];
    });
    return { type: 'FeatureCollection', features };
  }
}

/** Atiende los pedidos de iconos y avisa si la fuente terminó de cargar después de haber dibujado con la de reserva. */
export function installLabels(map: GlMap, onFont: () => void): void {
  map.on('styleimagemissing', ({ id }) => {
    if (map.hasImage(id)) return;
    const [first, look, color, text] = id.split('|');
    const image = first === 'arrow' ? drawArrow(look) : text ? drawText(look as Look, color, text) : null;
    if (image) map.addImage(id, image.data, { pixelRatio: image.ratio });
  });
  const loaded = () => [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Fira Code' && f.status === 'loaded');
  const before = loaded();
  void Promise.all(['400 12px "Fira Code"', '700 12px "Fira Code"'].map((f) => document.fonts.load(f)))
    .catch(() => undefined)
    .then(() => {
      if (before || !loaded()) return;
      edition++;
      onFont();
    });
}

function sheet(width: number, height: number): { ctx: CanvasRenderingContext2D; finish: () => { data: ImageData; ratio: number } } {
  const ratio = Math.max(2, Math.ceil(window.devicePixelRatio));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.scale(ratio, ratio);
  return { ctx, finish: () => ({ data: ctx.getImageData(0, 0, canvas.width, canvas.height), ratio }) };
}

function drawArrow(color: string): { data: ImageData; ratio: number } {
  const { ctx, finish } = sheet(16, 16);
  ctx.beginPath();
  ctx.moveTo(8, 1.5);
  ctx.lineTo(13.5, 13.5);
  ctx.lineTo(8, 10.5);
  ctx.lineTo(2.5, 13.5);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = '#000000';
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  return finish();
}

let probe: CanvasRenderingContext2D | null = null;

function measure(look: Look, text: string): { size: number; pad: number; font: string; advances: number[]; total: number } {
  const size = look === 'block' ? 10 : look === 'eddy' ? 11 : look === 'sea' ? 11.5 : 12;
  const spacing = look === 'sea' ? 1.4 : look === 'island' ? 0.4 : 0;
  const pad = look === 'block' ? 4 : 3;
  const font = `${look === 'eddy' || look === 'island' ? 700 : 400} ${size}px ${FONT}`;
  probe ??= document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const advances = [...text].map((c) => probe!.measureText(c).width + spacing);
  const width = advances.reduce((a, b) => a + b, 0) - spacing;
  return { size, pad, font, advances, total: width + 2 * pad + (look.startsWith('dot') ? DOT + 4 : 0) };
}

function drawText(look: Look, color: string, text: string): { data: ImageData; ratio: number } {
  const { size, pad, font, advances, total } = measure(look, text);
  const { ctx, finish } = sheet(total, size + 2 * pad);
  const middle = size / 2 + pad;
  if (look === 'block') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fillRect(0, 0, total, size + 2 * pad);
  }
  if (look.startsWith('dot')) {
    const x = look === 'dot-left' ? total - DOT : DOT;
    ctx.fillStyle = '#000000';
    ctx.fillRect(x - 3.5, middle - 3.5, 7, 7);
    ctx.fillStyle = color;
    ctx.fillRect(x - 2.25, middle - 2.25, 4.5, 4.5);
  }
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillStyle = color;
  const start = pad + (look === 'dot-right' ? DOT + 4 : 0);
  for (const pass of look === 'block' ? ['fill'] : ['stroke', 'fill']) {
    let x = start;
    [...text].forEach((c, i) => {
      if (pass === 'stroke') ctx.strokeText(c, x, middle + 0.5);
      else ctx.fillText(c, x, middle + 0.5);
      x += advances[i];
    });
  }
  return finish();
}
