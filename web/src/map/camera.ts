import { LngLat as GlLngLat, type Map as GlMap } from 'maplibre-gl';
import type { LngLat } from '../contract';
import { clamp, latOf, mercX, mercY } from './geodesy';
import type { Insets } from './graticule';
import { spanOf, type Region } from './style';

/** Tan bajo solo se llega con una hoja abierta en un celular chico, cuando la región tiene que entrar en una franja. */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 11;
/** Aire alrededor de la región completa, con lugar para los rótulos de la grilla. */
const AIR: Insets = { top: 14, right: 18, bottom: 30, left: 62 };
/** Grados alrededor de la región que se pueden mostrar sin que se vea dónde termina la costa dibujada, y cuánto puede salirse el centro. */
const COAST = { west: 70, south: 9.5, east: 50, north: 21 };
const SLACK = 7;
/** Talud patagónico: centro de la vista inicial en pantallas anchas. */
const SLOPE: LngLat = [-58.5, -45];

interface Goal {
  center: LngLat;
  zoom: number;
}

export class Camera {
  padding: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private map!: GlMap;
  private goal: Goal | null = null;
  /** vista que se reacomoda sola a la pantalla mientras nadie mueva el mapa */
  private auto: 'home' | 'fit' | null = 'home';
  private following: LngLat | null = null;
  private pending = false;
  /** vista anterior a abrir un panel, para volver a ella si nadie movió el mapa mientras tanto */
  private before: { view: Goal; padding: Insets } | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly region: Region,
    private readonly onPan: () => void,
  ) {}

  /** Deja pasear alrededor de la región sin llegar al corte de la costa ni alejarse mucho más que la región completa. */
  readonly constrain = (center: GlLngLat, zoom: number): { center: GlLngLat; zoom: number } => {
    zoom = clamp(zoom, Math.max(MIN_ZOOM, this.fit().zoom - 0.3), MAX_ZOOM);
    const px = 1 / (512 * 2 ** zoom);
    const { left, right, top, bottom } = this.padding;
    const x = ((this.container.clientWidth - left - right) / 2) * px;
    const y = ((this.container.clientHeight - top - bottom) / 2) * px;
    const [west, south, east, north] = this.region;
    const between = (v: number, lo: number, hi: number, edgeLo: number, edgeHi: number): number => {
      const a = Math.max(lo, edgeLo);
      const b = Math.min(hi, edgeHi);
      return clamp(v, clamp(Math.min(a, b), lo, hi), clamp(Math.max(a, b), lo, hi));
    };
    const cx = between(
      mercX(center.lng), mercX(west - SLACK), mercX(east + SLACK),
      mercX(west - COAST.west) + x + left * px, mercX(east + COAST.east) - x - right * px,
    );
    const cy = between(
      mercY(center.lat), mercY(north + SLACK), mercY(south - SLACK),
      // Arriba y abajo lo tapado cubre todo el ancho: ahí no importa si se acaba la costa.
      mercY(north + COAST.north) + y, mercY(south - COAST.south) - y,
    );
    return { center: new GlLngLat(cx * 360 - 180, latOf(cy)), zoom };
  };

  /** Vista de arranque: en pantallas anchas la región entera sería una franja, así que se entra más cerca y sobre el talud. */
  home(): Goal {
    const fit = this.fit();
    // En un celular la franja que deja libre una hoja también es apaisada, pero ahí se quiere ver la región entera.
    if (this.container.clientWidth < 700) return fit;
    const w = this.container.clientWidth - this.padding.left - this.padding.right;
    const zoom = Math.min(fit.zoom + 0.8, Math.log2((0.7 * w) / spanOf(this.region).width / 512));
    return zoom > fit.zoom + 0.15 ? { center: SLOPE, zoom } : fit;
  }

  fit(): Goal {
    const { width, height } = spanOf(this.region);
    const w = this.container.clientWidth - this.padding.left - this.padding.right;
    const h = this.container.clientHeight - this.padding.top - this.padding.bottom;
    // En pantallas angostas los rótulos van adentro y no hace falta reservarles margen.
    const air = w < 560 ? { top: 8, right: 8, bottom: 26, left: 8 } : AIR;
    const zoom = clamp(
      Math.log2(Math.min(Math.max(80, w - air.left - air.right) / width, Math.max(80, h - air.top - air.bottom) / height) / 512),
      MIN_ZOOM,
      6,
    );
    const px = 1 / (512 * 2 ** zoom);
    const [west, south, east, north] = this.region;
    const x = (mercX(west) + mercX(east)) / 2 - ((air.left - air.right) / 2) * px;
    const y = (mercY(south) + mercY(north)) / 2 - ((air.top - air.bottom) / 2) * px;
    return { center: [x * 360 - 180, latOf(y)], zoom };
  }

  attach(map: GlMap): void {
    this.map = map;
    map.on('dragstart', (e) => {
      const touches = (e.originalEvent as TouchEvent | undefined)?.touches?.length ?? 1;
      // Un pellizco también arrastra un poco; si se está siguiendo al barco vale como zoom, no como movimiento.
      if (this.following && touches > 1) return;
      this.release();
    });
    map.on('movestart', (e) => {
      if (!e.originalEvent) return;
      this.auto = null;
      this.goal = null;
      this.before = null;
      if (e.originalEvent instanceof KeyboardEvent && e.originalEvent.key.startsWith('Arrow')) this.release();
    });
    map.on('moveend', (e) => {
      if (!map.isMoving()) this.goal = null;
      if (this.pending) {
        this.pending = false;
        this.setPadding(this.padding);
      } else if (this.following && e.originalEvent) {
        this.fly({ center: this.following, zoom: map.getZoom() }, 250);
      }
    });
  }

  setPadding(padding: Insets): void {
    this.padding = this.sane(padding);
    const map = this.map;
    if (map.dragPan.isActive() || map.touchZoomRotate.isActive() || map.scrollZoom.isActive()) {
      this.pending = true;
      return;
    }
    if (this.auto) this.fly(this[this.auto](), 200, this.auto);
    else if (this.goal) this.fly(this.goal, 500);
    else if (this.following) this.fly({ center: this.following, zoom: map.getZoom() }, 200);
    else {
      const same = (a: Insets, b: Insets) => (['top', 'right', 'bottom', 'left'] as const).every((k) => Math.abs(a[k] - b[k]) < 1);
      const padding = { top: 0, right: 0, bottom: 0, left: 0, ...map.getPadding() };
      if (same(padding, this.padding)) return;
      if (this.before && same(this.before.padding, this.padding)) {
        map.jumpTo({ ...this.before.view, padding: this.padding });
        this.before = null;
        return;
      }
      this.before ??= { view: { center: map.getCenter().toArray(), zoom: map.getZoom() }, padding };
      // Abrir un panel no corre lo que se está mirando: cambia cuál es el centro, no el encuadre.
      const { top, right, bottom, left } = this.padding;
      const { clientWidth, clientHeight } = this.container;
      const center = map.unproject([(left + clientWidth - right) / 2, (top + clientHeight - bottom) / 2]);
      map.jumpTo({ center, padding: this.padding });
    }
  }

  /** La pantalla cambió de tamaño. */
  resized(): void {
    if (this.auto) this.fly(this[this.auto](), 0, this.auto);
    else if (this.following) this.fly({ center: this.following, zoom: this.map.getZoom() }, 0);
  }

  fitRegion(): void {
    this.fly(this.fit(), 700, 'fit');
  }

  flyTo(center: LngLat, zoom?: number): void {
    const map = this.map;
    const goal = { center, zoom: clamp(zoom ?? this.goal?.zoom ?? map.getZoom(), MIN_ZOOM, MAX_ZOOM) };
    this.auto = null;
    this.before = null;
    map.flyTo({ ...goal, padding: this.padding, speed: 1.8, maxDuration: 1600 });
    this.goal = map.isMoving() ? goal : null;
  }

  zoomBy(delta: number): void {
    const zoom = clamp((this.goal?.zoom ?? this.map.getZoom()) + delta, MIN_ZOOM, MAX_ZOOM);
    this.auto = null;
    this.fly({ center: this.goal?.center ?? this.following ?? this.map.getCenter().toArray(), zoom }, 220);
  }

  follow(at: LngLat | null): void {
    const starting = at && !this.following;
    if (!at !== !this.following) {
      // Siguiendo al barco, el zoom de rueda o pellizco va hacia él y no hacia el cursor.
      const around = at ? { around: 'center' as const } : undefined;
      for (const handler of [this.map.scrollZoom, this.map.touchZoomRotate]) {
        handler.disable();
        handler.enable(around);
      }
      this.map.touchZoomRotate.disableRotation();
    }
    this.following = at;
    if (!at) return;
    this.auto = null;
    if (this.map.dragPan.isActive()) return;
    if (starting) this.flyTo(at);
    else if (this.goal) this.fly({ center: at, zoom: this.goal.zoom }, 500);
    else this.fly({ center: at, zoom: this.map.getZoom() }, 400);
  }

  private release(): void {
    this.auto = null;
    if (this.following) this.follow(null);
    this.onPan();
  }

  private fly(goal: Goal, duration: number, auto: 'home' | 'fit' | null = null): void {
    this.before = null;
    this.map.easeTo({ ...goal, padding: this.padding, duration, animate: duration > 0 });
    this.goal = this.map.isMoving() ? goal : null;
    this.auto = auto;
  }

  /** Un panel puede tapar casi todo en una pantalla chica: siempre queda algo de mapa donde centrar. */
  private sane({ top, right, bottom, left }: Insets): Insets {
    const spare = (a: number, b: number, size: number) => Math.min(1, Math.max(0, size - 120) / (a + b || 1));
    const x = spare(left, right, this.container.clientWidth);
    const y = spare(top, bottom, this.container.clientHeight);
    return { top: top * y, right: right * x, bottom: bottom * y, left: left * x };
  }
}
