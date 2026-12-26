import type { EddyDay, Field, LayerDef, LngLat, MapView, Variant } from './contract';
import { layers } from './config/layers';
import { loadGeo, loadManifest } from './data/store';
import { dayLabel, dict, size } from './i18n';
import { createMap } from './map';
import { buildLandIndex } from './nav/geodesy';
import { coord } from './nav/units';
import { addPoint, closeCard, goTo, hooks, isMobile, locate, openCard, openPanel, resumeFollow, togglePanel } from './ui/actions';
import { boatPanel } from './ui/boat';
import { bridge } from './ui/bridge';
import { cardBody, cardTitle } from './ui/card';
import { dropGone, eddies, failed, field, meter, retryAll, scanCache, source, used } from './ui/data';
import { $, h, mount } from './ui/dom';
import { layersPanel } from './ui/layers';
import { legend } from './ui/legend';
import { bathyName, eddiesName, layer, layerName, pickEddies, pickFor, target, variant, world } from './ui/model';
import { alerts, floating, noticesPanel, pending, reload } from './ui/notices';
import { routePanel } from './ui/route';
import { aboutPanel, unitsPanel } from './ui/settings';
import { fromHash, invalidate, onRender, state, toHash, type PanelId } from './ui/state';
import { initTimeline, stop, timeline, togglePlay, userDay } from './ui/time';

const REGION: [number, number, number, number] = [-71, -59, -42, -32.8];
const REFRESH_MS = 60 * 60 * 1000;

let map: MapView | null = null;
try {
  map = createMap($('map'), REGION);
} catch (e) {
  state.mapError = e instanceof Error && e.message === 'webgl2' ? 'webgl' : 'mapfail';
  console.error(e);
}

/* ------------------------------------------------------------- mapa */

/** lo último que se le pasó al mapa, para no repetirle lo mismo */
const sent = new Map<string, string>();
function changed(key: string, value: unknown): boolean {
  const s = JSON.stringify(value);
  if (sent.get(key) === s) return false;
  sent.set(key, s);
  return true;
}

let shownField: Field | null = null;
let shownVariant: Variant | null = null;
let shownLayer: LayerDef | null = null;
let shownFlow: Field | null = null;
let shownEddies: EddyDay | null = null;

/*
 * Nunca se deja en pantalla el dato de un día bajo la fecha de otro sin decirlo: si el archivo
 * pedido falló se quita lo anterior, y mientras baja se conserva con una marca sobre el mapa.
 * `undefined` significa que todavía está bajando.
 */
function wantedField(): Field | null | undefined {
  const l = layer();
  const v = variant();
  const p = pickFor(l);
  if (!p) return null;
  const name = v.data === 'bathy' ? bathyName : layerName(l, p.day);
  // si falla la versión detallada queda la común, que es del mismo día
  const detail = state.detail && !!p.ref.hd && !failed(p.ref.hd.f);
  const got = field(p.ref, name, detail);
  return got ?? (failed(detail ? p.ref.hd!.f : p.ref.f) ? null : undefined);
}

function wantedFlow(): Field | null | undefined {
  if (!state.overlays.particles) return null;
  const cur = layers.find((l) => l.id === 'cur')!;
  const p = pickFor(cur, cur.variants[0]);
  if (!p) return null;
  return field(p.ref, layerName(cur, p.day)) ?? (failed(p.ref.f) ? null : undefined);
}

function wantedEddies(): EddyDay | null | undefined {
  const pk = state.overlays.eddies ? pickEddies() : null;
  if (!pk) return null;
  return eddies(pk.ref, eddiesName(pk.day)) ?? (failed(pk.ref.f) ? null : undefined);
}

/** Qué decir sobre el mapa cuando algo de lo que se ve es de antes. */
function staleText(nextField: unknown, nextFlow: unknown, nextEddies: unknown): string {
  const t = dict(state.lang);
  const day = (d: string) => dayLabel(d, state.lang);
  const l = layer();
  const wanted = pickFor(l)?.day ?? state.day;
  if (nextField === undefined && shownField && shownLayer) {
    if (shownLayer === l && shownVariant === variant()) return t.stale.day(day(shownField.day), day(wanted));
    const before = shownLayer.id === 'depth' ? shownLayer.name[state.lang] : `${shownLayer.name[state.lang]}, ${day(shownField.day)}`;
    return t.stale.other(before, l.id === 'depth' ? l.name[state.lang] : `${l.name[state.lang]}, ${day(wanted)}`);
  }
  const behind = nextEddies === undefined ? shownEddies : nextFlow === undefined ? shownFlow : null;
  return behind ? t.stale.day(day(behind.day), day(state.day)) : '';
}

function syncMap(): void {
  pending.text = '';
  if (!state.manifest) return;
  const nextField = wantedField();
  const nextFlow = wantedFlow();
  const nextEddies = wantedEddies();
  const m = map;
  if (!m) return;

  if (nextField !== undefined) {
    const v = nextField ? variant() : null;
    if (nextField !== shownField || v !== shownVariant) {
      shownField = nextField;
      shownVariant = v;
      shownLayer = nextField ? layer() : null;
      m.setField(nextField, v);
    }
  }
  if (nextFlow !== undefined && nextFlow !== shownFlow) {
    shownFlow = nextFlow;
    m.setFlow(nextFlow);
  }
  if (nextEddies !== undefined && (changed('eddy', state.eddy) || nextEddies !== shownEddies)) {
    shownEddies = nextEddies;
    m.setEddies(nextEddies, state.eddy);
  }
  pending.text = staleText(nextField, nextFlow, nextEddies);

  for (const o of ['isobaths', 'places', 'graticule'] as const) if (changed(o, state.overlays[o])) m.setOverlay(o, state.overlays[o]);
  if (changed('lang', state.lang)) m.setLang(state.lang);
  const following = state.follow && !state.followPaused;
  if (changed('vessel', [state.fix, following])) m.setVessel(state.fix, following);
  const from: LngLat | null = state.fromVessel && state.fix && state.route.length ? [state.fix.lon, state.fix.lat] : null;
  if (changed('route', [state.route, from, state.routeSel])) m.setRoute(state.route, from, state.routeSel);
  const pin = state.held ?? state.pin;
  if (changed('pin', pin)) m.setPin(pin);
}

function syncPadding(): void {
  if (!map) return;
  const dock = $('dock');
  const card = $('card');
  const foot = $('foot').getBoundingClientRect();
  const pad = { top: $('bridge').offsetHeight, right: 0, bottom: innerHeight - foot.top, left: 0 };
  if (isMobile()) {
    const sheet = !dock.hidden ? dock : !card.hidden ? card : null;
    // offsetTop no ve la animación de entrada: se mide la hoja ya apoyada
    if (sheet) pad.bottom = innerHeight - sheet.offsetTop;
  } else {
    if (!dock.hidden) pad.left = dock.getBoundingClientRect().right;
    if (!card.hidden) pad.right = innerWidth - card.offsetLeft;
  }
  if (changed('padding', pad)) map.setPadding(pad);
}

/* ------------------------------------------------------------ pintado */

const TITLES: Record<PanelId, (t: ReturnType<typeof dict>) => string> = {
  layers: (t) => t.nav.layers,
  route: (t) => t.nav.route,
  boat: (t) => t.nav.boat,
  notices: (t) => t.nav.notices,
  units: (t) => t.units.title,
  about: (t) => t.nav.about,
};

function panelBody(id: PanelId): Node[] {
  switch (id) {
    case 'layers':
      return layersPanel();
    case 'route':
      return routePanel();
    case 'boat': {
      // en el teléfono la ficha del barco va aquí mismo, antes que los controles que ya se usaron
      if (!isMobile() || !state.fix) return boatPanel();
      const t = dict(state.lang);
      return [...cardBody([state.fix.lon, state.fix.lat], true), h('h3', {}, t.nav.boat), ...boatPanel()];
    }
    case 'notices':
      return noticesPanel();
    case 'units':
      return unitsPanel();
    case 'about':
      return aboutPanel();
  }
}

let lastPanel: PanelId | null = null;

function panels(): void {
  const t = dict(state.lang);
  const dock = $('dock');
  dock.hidden = !state.panel;
  if (state.panel) {
    $('dock-title').textContent = TITLES[state.panel](t);
    const body = dock.querySelector<HTMLElement>('.pbody')!;
    mount(body, ...panelBody(state.panel));
    if (lastPanel !== state.panel) body.scrollTop = 0;
  }
  lastPanel = state.panel;

  const card = $('card');
  const at = state.card ? target() : null;
  card.hidden = !at;
  if (at) {
    $('card-title').textContent = cardTitle(at.boat);
    const body = card.querySelector<HTMLElement>('.pbody')!;
    const nodes = cardBody(at.p, at.boat);
    if (!at.boat && state.fix) {
      nodes.push(
        h('button', { class: 'act wide', 'data-k': 'seeboat', onclick: () => ((state.pin = null), (state.eddy = null), invalidate()) }, t.card.seeBoat),
      );
    }
    mount(body, ...nodes);
  }

  for (const el of [dock, card]) {
    el.querySelector('.pclose')!.setAttribute('aria-label', t.close);
    el.querySelector('.grab')!.setAttribute('aria-label', t.drag);
  }
}

function tabs(): void {
  const t = dict(state.lang).nav;
  const count = alerts().length;
  const tab = (id: PanelId, text: string, cls = '') =>
    h(
      'button',
      { class: cls, 'data-k': `tab-${id}`, 'aria-expanded': String(state.panel === id), 'aria-controls': 'dock', onclick: () => togglePanel(id) },
      text,
    );
  const notices = tab('notices', t.notices, count ? 'mobonly alert' : 'mobonly');
  if (count) notices.append(h('b', {}, String(count)));
  mount($('tabs'), tab('layers', t.layers), tab('route', t.route), tab('boat', t.boat), notices);
}

const ICONS = {
  fit: 'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5',
  centre: 'M12 2v5M12 17v5M2 12h5M17 12h5M8 8h8v8H8z',
};

function icon(d: string): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

function mapControls(): void {
  const t = dict(state.lang);
  const btn = (text: string | Node, label: string, key: string, run: () => void, extra: Record<string, string> = {}) =>
    h('button', { 'aria-label': label, title: label, 'data-k': key, onclick: run, ...extra }, text);
  const paused = state.follow && state.followPaused;
  mount(
    $('mapctl'),
    btn('+', t.zoomIn, 'zin', () => map?.zoomBy(1)),
    btn('−', t.zoomOut, 'zout', () => map?.zoomBy(-1)),
    btn(icon(ICONS.fit), t.fit, 'fit', () => {
      pauseFollow();
      map?.fitRegion();
    }),
    btn(
      icon(ICONS.centre),
      paused ? t.boat.resume : t.centre,
      'centre',
      () => {
        if (!state.fix) return state.panel === 'boat' ? locate() : openPanel('boat');
        if (state.follow) resumeFollow();
        map?.flyTo([state.fix.lon, state.fix.lat], 7);
      },
      state.follow ? { class: paused ? 'paused' : 'following', 'aria-pressed': String(!paused) } : {},
    ),
  );
  $('mapctl').hidden = !map;
}

function heldMenu(): void {
  const t = dict(state.lang);
  const el = $('held');
  const p = state.held;
  el.hidden = !p;
  if (!p) return;
  const c = coord(p, state.units.coord, state.lang);
  const done = () => ((state.held = null), invalidate());
  el.setAttribute('aria-label', t.card.heldTitle);
  mount(
    el,
    h('p', {}, `${c.lat} ${c.lon}`),
    h('button', { class: 'act solid', 'data-k': 'h-go', onclick: () => goTo(p) }, t.card.goHere),
    h('button', { class: 'act', 'data-k': 'h-add', onclick: () => (done(), addPoint(p), openPanel('route')) }, t.card.addRoute),
    h('button', { class: 'act', 'data-k': 'h-see', onclick: () => ((state.pin = p), (state.held = null), openCard(true)) }, t.card.mark),
    h('button', { class: 'icon', 'aria-label': t.close, 'data-k': 'h-x', onclick: done }, '×'),
  );
}

function render(): void {
  const t = dict(state.lang);
  document.documentElement.lang = state.lang;
  document.title = t.title;
  $('map').setAttribute('aria-label', t.mapLabel);

  panels();
  document.body.classList.toggle('dock-open', !$('dock').hidden);
  document.body.classList.toggle('card-open', !$('card').hidden);
  bridge();
  tabs();
  mapControls();
  heldMenu();
  mount($('legend'), ...legend());
  timeline();
  $('used').textContent = used ? `↓ ${size(used, state.lang)}` : '';
  $('used').title = used ? t.used(size(used, state.lang)) : '';
  syncMap();
  mount($('floating'), ...floating());
  syncPadding();

  const hash = toHash();
  if (hash !== location.hash) history.replaceState(null, '', hash);
}

/* ------------------------------------------------------------- paneles */

function initPanels(): void {
  const root = document.documentElement;
  for (const el of [$('dock'), $('card')]) {
    const close = () => (el.id === 'dock' ? openPanel(null) : closeCard());
    el.querySelector('.pclose')!.addEventListener('click', close);
    const grab = el.querySelector<HTMLElement>('.grab')!;
    const resize = (px: number) => root.style.setProperty('--sheet', `${Math.round(Math.min(innerHeight * 0.78, Math.max(120, px)))}px`);
    let start: { y: number; h: number } | null = null;
    let last = 0;
    grab.addEventListener('pointerdown', (e) => {
      start = { y: e.clientY, h: el.offsetHeight };
      last = start.h;
      grab.setPointerCapture(e.pointerId);
    });
    grab.addEventListener('pointermove', (e) => {
      if (!start) return;
      last = start.h + start.y - e.clientY;
      resize(last);
    });
    const end = () => {
      if (!start) return;
      start = null;
      if (last < 90) {
        root.style.removeProperty('--sheet');
        close();
      } else syncPadding();
    };
    grab.addEventListener('pointerup', end);
    grab.addEventListener('pointercancel', end);
    grab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      e.stopPropagation();
      resize(el.offsetHeight + (e.key === 'ArrowUp' ? 60 : -60));
      syncPadding();
    });
  }
  hooks.focusPanel = (which) => $(`${which}-title`).focus({ preventScroll: true });
}

function initKeys(): void {
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement;
    if (e.key === 'Escape') {
      if (state.held) state.held = null;
      else if (state.panel) return openPanel(null);
      else if (state.card) return closeCard();
      else if (state.routeMode) state.routeMode = false;
      else return stop();
      invalidate();
      return;
    }
    if (el.closest('input, select, textarea, #map')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      userDay(e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key === ' ' && !el.closest('button, a, summary')) {
      e.preventDefault();
      togglePlay();
    }
  });
}

/* --------------------------------------------------------------- mapa */

function pauseFollow(): void {
  if (!state.follow || state.followPaused) return;
  state.followPaused = true;
  invalidate();
}

function initMap(m: MapView): void {
  m.on('tap', (p) => {
    if (state.held) {
      state.held = null;
    } else if (state.routeMode) {
      addPoint(p);
      return;
    } else {
      state.pin = p;
      state.eddy = null;
      openCard();
      return;
    }
    invalidate();
  });
  m.on('hold', (p) => {
    state.held = p;
    invalidate();
  });
  m.on('hover', (p) => {
    const c = p && coord(p, state.units.coord, state.lang);
    $('cursor').textContent = c ? `${c.lat}  ${c.lon}` : '';
  });
  m.on('waypointMoved', (i, p, done) => {
    if (i < 0 || i >= state.route.length) return;
    // la posición previa al arrastre queda en el historial una sola vez
    if (!dragged) state.history.push(state.route);
    dragged = !done;
    state.route = state.route.map((q, k) => (k === i ? p : q));
    invalidate();
  });
  m.on('waypointTap', (i) => {
    state.routeSel = i;
    openPanel('route');
  });
  m.on('eddyTap', (id) => {
    if (state.routeMode) return;
    state.eddy = id;
    const pk = pickEddies();
    const e = pk && eddies(pk.ref, eddiesName(pk.day))?.eddies.find((x) => x.id === id);
    if (e) state.pin = [e.lon, e.lat];
    openCard();
  });
  // el usuario mira otra cosa: se sigue recibiendo la posición, pero sin recentrar
  m.on('userPan', pauseFollow);
  hooks.fly = (p, zoom) => {
    if (!state.fix || p[0] !== state.fix.lon || p[1] !== state.fix.lat) pauseFollow();
    m.flyTo(p, zoom);
  };
}
let dragged = false;

/* ------------------------------------------------------------ arranque */

let reading: Promise<void> | null = null;
let readAt = 0;

/** Relee el índice; los pedidos simultáneos comparten la misma lectura. */
function refresh(): Promise<void> {
  reading ??= readManifest().finally(() => (reading = null));
  return reading;
}

async function readManifest(): Promise<void> {
  try {
    const next = await loadManifest();
    const newest = !state.manifest || state.day === state.manifest.days.at(-1);
    const first = !state.manifest;
    state.manifest = next;
    state.manifestFailed = false;
    readAt = Date.now();
    settleDay(newest && !first);
    dropGone();
    await scanCache();
  } catch (e) {
    // con un índice ya cargado se sigue trabajando con él
    if (!state.manifest) state.manifestFailed = true;
    console.warn(e);
  }
  invalidate();
}

/** Lleva el día elegido a uno publicado, avisando si el que se pedía ya no está. */
function settleDay(follow = false): void {
  const days = state.manifest?.days;
  if (!days) return;
  const last = days.at(-1)!;
  if (!days.includes(state.day)) {
    if (state.day && !follow) state.lostDay = state.day;
    state.day = last;
  } else if (follow) state.day = last;
}

function listed(f: string): boolean {
  const m = state.manifest;
  if (!m) return true;
  const refs = [...Object.values(m.layers).flatMap((d) => Object.values(d ?? {})), ...Object.values(m.eddies), m.bathy];
  return refs.some((r) => r.f === f || r.hd?.f === f);
}

async function ground(): Promise<void> {
  try {
    const geo = await loadGeo();
    world.geo = geo;
    world.land = buildLandIndex(geo.land);
    state.geoFailed = false;
    map?.setGeo(geo);
  } catch (e) {
    state.geoFailed = true;
    console.warn(e);
  }
  invalidate();
}

onRender(render);
meter();
fromHash(location.hash);
initPanels();
initKeys();
initTimeline();
if (map) initMap(map);
if (isMobile() && state.panel) state.card = false;

source.reread = refresh;
source.listed = listed;
reload.manifest = () => void refresh();
reload.geo = () => void ground();

addEventListener('hashchange', () => {
  state.lostDay = null;
  fromHash(location.hash);
  settleDay();
  invalidate();
});
/** El servidor deja guardar el índice 10 minutos: pasado ese tiempo puede haber uno nuevo. */
const INDEX_AGE_MS = 10 * 60 * 1000;

addEventListener('online', () => {
  retryAll();
  if (state.geoFailed) void ground();
  if (state.manifestFailed || Date.now() - readAt > INDEX_AGE_MS) void refresh();
  invalidate();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (Date.now() - readAt > INDEX_AGE_MS) void refresh();
  invalidate();
});
// la antigüedad de la posición avanza aunque no llegue ninguna lectura nueva
setInterval(() => {
  if (state.fix?.source === 'gps' && !document.hidden) invalidate();
}, 20_000);
addEventListener('offline', invalidate);
addEventListener('resize', () => {
  map?.resize();
  invalidate();
});
setInterval(() => {
  if (!document.hidden) void refresh();
}, REFRESH_MS);

render();
void scanCache().then(refresh);
void ground();
