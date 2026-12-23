import type { Map as GlMap } from 'maplibre-gl';
import type { LngLat, VesselFix } from '../contract';
import type { Region } from './style';
import { clamp } from './geodesy';

const HULL = `<svg viewBox="-20 -20 40 40" width="40" height="40" aria-hidden="true"><path d="M0-17C5-10 7-4 7 3L6 14H-6L-7 3C-7-4-5-10 0-17Z"/><path class="mark" d="M0-8V9M-3.4 9H3.4"/></svg>`;
const DIAMOND = `<svg viewBox="-20 -20 40 40" width="40" height="40" aria-hidden="true"><path d="M0-13 13 0 0 13-13 0Z"/><path class="mark" d="M0-6V6M-6 0H6"/></svg>`;
const PIN = `<svg viewBox="-16 -16 32 32" width="32" height="32" aria-hidden="true"><path class="edge" d="M0-14V-5M0 14V5M-14 0H-5M14 0H5"/><path d="M0-14V-5M0 14V5M-14 0H-5M14 0H5"/><rect x="-2" y="-2" width="4" height="4"/></svg>`;

interface Handlers {
  moved: (i: number, p: LngLat, done: boolean) => void;
  tapped: (i: number) => void;
}

interface Waypoint {
  el: HTMLButtonElement;
  at: LngLat;
}

/** Barco, puntos de ruta y punto consultado. Van en el DOM para que se puedan tocar, enfocar y leer. */
export class Overlay {
  private readonly vessel = document.createElement('div');
  private readonly pin = document.createElement('div');
  private readonly group = document.createElement('div');
  private vesselAt: LngLat | null = null;
  private pinAt: LngLat | null = null;
  private waypoints: Waypoint[] = [];
  private dragging: number | null = null;

  constructor(
    private readonly map: GlMap,
    host: HTMLElement,
    private readonly region: Region,
    private readonly on: Handlers,
  ) {
    this.vessel.className = 'map-vessel';
    this.pin.className = 'map-pin';
    this.pin.innerHTML = PIN;
    host.append(this.pin, this.vessel, this.group);
    this.update();
  }

  setVessel(fix: VesselFix | null): void {
    this.vesselAt = fix ? [fix.lon, fix.lat] : null;
    if (fix) {
      const pointed = fix.heading !== null && Number.isFinite(fix.heading);
      const shape = pointed ? 'hull' : 'diamond';
      if (this.vessel.dataset.shape !== shape) {
        this.vessel.dataset.shape = shape;
        this.vessel.innerHTML = pointed ? HULL : DIAMOND;
      }
      (this.vessel.firstElementChild as SVGElement).style.transform = pointed ? `rotate(${fix.heading}deg)` : '';
    }
    this.update();
  }

  setPin(p: LngLat | null): void {
    this.pinAt = p;
    this.update();
  }

  setRoute(points: LngLat[], selected: number | null): void {
    while (this.waypoints.length > points.length) this.waypoints.pop()!.el.remove();
    points.forEach((p, i) => {
      const w = (this.waypoints[i] ??= this.create(i));
      if (this.dragging !== i) w.at = p;
      w.el.classList.toggle('is-selected', i === selected);
      w.el.setAttribute('aria-pressed', String(i === selected));
    });
    if (this.dragging !== null && this.dragging >= points.length) this.dragging = null;
    this.update();
  }

  update(): void {
    this.put(this.vessel, this.vesselAt);
    this.put(this.pin, this.pinAt);
    this.waypoints.forEach((w) => this.put(w.el, w.at));
  }

  private put(el: HTMLElement, at: LngLat | null): void {
    el.hidden = !at;
    if (!at) return;
    const { x, y } = this.map.project(at);
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  private create(i: number): Waypoint {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'map-waypoint';
    el.innerHTML = `<span>${i + 1}</span>`;
    el.setAttribute('aria-label', String(i + 1));
    this.group.append(el);
    const w: Waypoint = { el, at: [0, 0] };

    let start: { id: number; x: number; y: number; dx: number; dy: number; moved: boolean } | null = null;
    // El mapa escucha en el mismo contenedor: sin esto, arrastrar un punto también lo movería.
    for (const type of ['mousedown', 'touchstart', 'click', 'dblclick'] as const) {
      el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    }
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0 || !e.isPrimary) return;
      const p = this.map.project(w.at);
      el.setPointerCapture(e.pointerId);
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: p.x - e.clientX, dy: p.y - e.clientY, moved: false };
    });
    el.addEventListener('pointermove', (e) => {
      if (start?.id !== e.pointerId) return;
      e.stopPropagation();
      const slack = e.pointerType === 'mouse' ? 3 : 7;
      if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < slack) return;
      if (!start.moved) {
        start.moved = true;
        this.dragging = i;
        el.classList.add('is-dragging');
      }
      const p = this.map.unproject([e.clientX + start.dx, e.clientY + start.dy]);
      const [west, south, east, north] = this.region;
      w.at = [clamp(p.lng, west, east), clamp(p.lat, south, north)];
      this.put(el, w.at);
      this.on.moved(i, w.at, false);
    });
    const finish = (e: PointerEvent): void => {
      if (start?.id !== e.pointerId) return;
      e.stopPropagation();
      const { moved } = start;
      start = null;
      this.dragging = null;
      el.classList.remove('is-dragging');
      if (moved) this.on.moved(i, w.at, true);
      else if (e.type === 'pointerup') this.on.tapped(i);
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      this.on.tapped(i);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    return w;
  }
}
