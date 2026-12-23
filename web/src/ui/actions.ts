import type { LngLat, VesselFix } from '../contract';
import { layerById } from '../config/layers';
import { invalidate, save, state, type GpsError, type PanelId } from './state';

export const hooks = {
  /** lleva el mapa a un punto */
  fly: (_p: LngLat, _zoom?: number) => undefined as void,
  /** foco al abrir y cerrar paneles */
  focusPanel: (_which: 'dock' | 'card') => undefined as void,
};

const mobileQuery = matchMedia('(max-width: 759px)');
export const isMobile = (): boolean => mobileQuery.matches;
mobileQuery.addEventListener('change', invalidate);

let opener: HTMLElement | null = null;

export function openPanel(id: PanelId | null): void {
  if (id && !state.panel) opener = document.activeElement as HTMLElement | null;
  state.panel = id;
  // en el teléfono solo hay lugar para una hoja
  if (id && isMobile()) state.card = false;
  invalidate();
  if (id) queueMicrotask(() => hooks.focusPanel('dock'));
  else if (opener?.isConnected) opener.focus();
}

export const togglePanel = (id: PanelId): void => openPanel(state.panel === id ? null : id);

export function openCard(focus = false): void {
  state.card = true;
  if (isMobile()) state.panel = null;
  invalidate();
  if (focus) queueMicrotask(() => hooks.focusPanel('card'));
}

export function closeCard(): void {
  // si el foco estaba en la ficha vuelve al mapa, para no quedar perdido en la página
  if (document.getElementById('card')?.contains(document.activeElement)) {
    queueMicrotask(() => document.querySelector<HTMLElement>('#map canvas')?.focus({ preventScroll: true }));
  }
  state.card = false;
  state.pin = null;
  state.eddy = null;
  invalidate();
}

export function setLayer(id: string, variant?: string): void {
  if (!layerById(id)) return;
  state.layer = id;
  state.detail = false;
  if (variant) state.variants[id] = variant;
  invalidate();
}

export function setDay(day: string): void {
  if (day === state.day || !state.manifest?.days.includes(day)) return;
  state.day = day;
  state.lostDay = null;
  // los nombres de los remolinos valen solo para su día
  state.eddy = null;
  invalidate();
}

export function stepDay(delta: number): void {
  const days = state.manifest?.days;
  if (!days) return;
  setDay(days[Math.min(days.length - 1, Math.max(0, days.indexOf(state.day) + delta))]);
}

/* ------------------------------------------------------------- ruta */

export function editRoute(points: LngLat[]): void {
  state.history.push(state.route);
  if (state.history.length > 50) state.history.shift();
  state.route = points;
  state.routeSel = null;
  state.routeNote = '';
  invalidate();
}

export const addPoint = (p: LngLat): void => editRoute([...state.route, p]);
export const removePoint = (i: number): void => editRoute(state.route.filter((_, k) => k !== i));

export function undoRoute(): void {
  const last = state.history.pop();
  if (!last) return;
  state.route = last;
  state.routeSel = null;
  invalidate();
}

export function goTo(p: LngLat): void {
  state.routeAssumed = null;
  state.fromVessel = true;
  state.held = null;
  editRoute([p]);
  openPanel('route');
}

export function setSpeed(ms: number): void {
  state.speedMs = ms;
  save();
  invalidate();
}

/* ------------------------------------------------------------- posición */

let watch: number | null = null;

const reason = (e: GeolocationPositionError): GpsError => (e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable');

function take(pos: GeolocationPosition): VesselFix {
  const c = pos.coords;
  return {
    lon: c.longitude,
    lat: c.latitude,
    accuracy: c.accuracy,
    source: 'gps',
    time: pos.timestamp,
    heading: c.heading !== null && Number.isFinite(c.heading) ? c.heading : null,
    speed: c.speed !== null && Number.isFinite(c.speed) ? c.speed : null,
  };
}

const options: PositionOptions = { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 };

export function locate(): void {
  if (!('geolocation' in navigator)) {
    state.gpsError = 'unsupported';
    invalidate();
    return;
  }
  state.locating = true;
  state.gpsError = null;
  invalidate();
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.locating = false;
      state.followPaused = false;
      setFix(take(pos));
      hooks.fly([pos.coords.longitude, pos.coords.latitude]);
    },
    (e) => {
      state.locating = false;
      state.gpsError = reason(e);
      invalidate();
    },
    options,
  );
}

export function setFollow(on: boolean): void {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  state.follow = on && 'geolocation' in navigator;
  state.followPaused = false;
  if (state.follow) {
    state.gpsError = null;
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        state.gpsError = null;
        setFix(take(pos), false);
      },
      (e) => {
        state.gpsError = reason(e);
        if (e.code === 1) setFollow(false);
        invalidate();
      },
      options,
    );
  }
  invalidate();
}

export function resumeFollow(): void {
  state.followPaused = false;
  invalidate();
}

export function setFix(fix: VesselFix | null, clearPin = true): void {
  state.fix = fix;
  if (fix && clearPin) {
    state.pin = null;
    // en el teléfono la ficha del barco va dentro del panel «Barco»
    if (!isMobile()) state.card = true;
  }
  if (!fix && !state.pin) state.card = false;
  invalidate();
}
