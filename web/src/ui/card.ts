import type { Eddy, Field, LngLat } from '../contract';
import { layerById } from '../config/layers';
import { inverse, sample } from '../data/codec';
import { dayLabel, dict, size } from '../i18n';
import { metres, rhumbBearing, rhumbMetres, toIsobath } from '../nav/geodesy';
import { bearing, compass, coord, depth, distance, layerValue, speed } from '../nav/units';
import { addPoint, goTo, openPanel } from './actions';
import { eddies, failed, failures, fetchField, field, have } from './data';
import { h } from './dom';
import { fixInfo } from './fix';
import { bathyName, eddiesName, inRegion, layerName, pickEddies, pickFor, world } from './model';
import { invalidate, state } from './state';

/** pedidos hechos con el botón, por capa y día: el nombre del archivo puede cambiar al republicar */
const wanted = new Set<string>();

export interface Read {
  status: 'ok' | 'none' | 'loading' | 'failed' | 'absent';
  field?: Field;
  /** día real, solo si no es el elegido */
  older?: string;
}

/** Campo de una capa para la ficha. `fetch` = pedirlo aunque todavía no esté en el equipo. */
export function read(id: string, fetch: boolean): Read {
  const l = layerById(id)!;
  const p = pickFor(l, l.variants[0]);
  if (!p) return { status: 'none' };
  const older = p.lag ? p.day : undefined;
  if (failed(p.ref.f)) return { status: 'failed', older };
  if (!fetch && !have(p.ref) && !wanted.has(`${id}:${p.day}`)) return { status: 'absent', older };
  const f = field(p.ref, layerName(l, p.day));
  return f ? { status: 'ok', field: f, older } : { status: 'loading', older };
}

export function readDepth(p: LngLat): { status: Read['status']; value: number | null } {
  const ref = state.manifest?.bathy;
  if (!ref) return { status: 'none', value: null };
  if (failed(ref.f)) return { status: 'failed', value: null };
  const f = field(ref, bathyName);
  return f ? { status: 'ok', value: sample(f, 'depth', p) } : { status: 'loading', value: null };
}

export function readCurrent(p: LngLat): { status: Read['status']; speed: number; dir: number; older?: string } | null {
  const r = read('cur', true);
  const base = { status: r.status, speed: 0, dir: 0, older: r.older };
  if (!r.field) return base;
  const u = sample(r.field, 'u', p);
  const v = sample(r.field, 'v', p);
  if (u === null || v === null) return { ...base, status: 'none' };
  return { ...base, speed: Math.hypot(u, v), dir: (Math.atan2(u, v) * 180) / Math.PI };
}

/** Celda más cercana: no tiene sentido interpolar «cuándo entró» entre agua que entró y agua que no. */
function nearest(f: Field, name: string, [lon, lat]: LngLat): number | null {
  const band = f.bands.find((b) => b.name === name);
  const i = Math.round((lon - f.lon0) / f.dlon);
  const j = Math.round((lat - f.lat0) / f.dlat);
  if (!band || i < 0 || j < 0 || i >= f.nx || j >= f.ny) return null;
  const q = band.q[j * f.nx + i];
  return q ? inverse[band.tf](band.min + ((q - 1) / 254) * (band.max - band.min)) : null;
}

function inside([x, y]: LngLat, ring: LngLat[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < xi + ((y - yi) / (yj - yi)) * (xj - xi)) hit = !hit;
  }
  return hit;
}

const big = (v: { value: string; unit: string }) => [h('b', { class: 'num' }, v.value), ' ', h('small', {}, v.unit)];

function row(label: string, value: (Node | string)[], older?: string, note?: string): HTMLElement {
  const t = dict(state.lang);
  const extra = [note, older ? t.card.onDay(dayLabel(older, state.lang)) : ''].filter(Boolean).join(' · ');
  return h('div', { class: 'row' }, h('dt', {}, label), h('dd', {}, h('span', {}, ...value), extra ? h('em', {}, extra) : null));
}

function status(s: Read['status']): (Node | string)[] {
  const t = dict(state.lang).card;
  return [h('span', { class: 'dim' }, s === 'loading' ? t.loading : s === 'failed' ? t.failed : t.noValue)];
}

function eddyRows(p: LngLat): Node[] {
  const t = dict(state.lang).card;
  const pk = pickEddies();
  if (!pk) return [row(t.eddy, status('none'))];
  const day = eddies(pk.ref, eddiesName(pk.day));
  const older = pk.lag ? pk.day : undefined;
  if (!day) return [row(t.eddy, status(failed(pk.ref.f) ? 'failed' : 'loading'), older)];
  if (!day.eddies.length) return [row(t.eddy, [t.noEddies], older)];

  const far = (e: Eddy) => metres(p, [e.lon, e.lat]);
  const steer = (e: Eddy) => rhumbMetres(p, [e.lon, e.lat]);
  const within = day.eddies.find((e) => inside(p, e.ring));
  const main = within ?? day.eddies.reduce((a, b) => (far(b) < far(a) ? b : a));
  const chosen = day.eddies.find((e) => e.id === state.eddy && e !== main);

  const block = (title: string, e: Eddy) => {
    const at: LngLat = [e.lon, e.lat];
    const km = (m: number) => Object.values(distance(m, state.units.dist, state.lang)).join(' ');
    const brg = rhumbBearing(p, at);
    const where = e === within ? '' : t.isoAt(km(steer(e)), bearing(brg), compass(brg, state.lang));
    const kind = e.p === 1 ? t.anticyclonic : t.cyclonic;
    const note = [t.eddyInfo(km(e.rad * 1000), String(e.days), e.full), t.eddyState[e.state], where].filter(Boolean).join(' · ');
    return [
      row(title, [h('b', {}, e.id), ' ', kind], older, note),
      h('button', { class: 'act wide', 'data-k': `eddy-${e.id}`, onclick: () => goTo(at) }, t.goEddy(e.id)),
    ];
  };
  return [...(chosen ? block(`${t.eddy} · ${t.selectedEddy}`, chosen) : []), ...block(`${t.eddy} · ${within ? t.insideEddy : t.nearestEddy}`, main)];
}

const HEAVY = ['sst', 'sss', 'chl'] as const;

function heavyRows(p: LngLat): Node[] {
  const t = dict(state.lang);
  const out: Node[] = [];
  const missing: { id: string; bytes: number }[] = [];
  for (const id of HEAVY) {
    const l = layerById(id)!;
    const r = read(id, false);
    const label = t.card[id];
    if (r.status === 'absent') {
      missing.push({ id, bytes: pickFor(l, l.variants[0])!.ref.b });
      continue;
    }
    const v = r.field ? sample(r.field, l.variants[0].band, p) : null;
    out.push(
      row(label, v === null ? status(r.status === 'ok' ? 'none' : r.status) : big(layerValue(v, l.variants[0], state.units, state.lang)), r.older),
    );
  }
  if (missing.length) {
    const names = missing.map((m) => t.card[m.id as (typeof HEAVY)[number]].toLowerCase());
    const what = names.length > 1 ? `${names.slice(0, -1).join(', ')} ${t.card.and} ${names.at(-1)}` : names[0];
    out.push(
      h(
        'button',
        {
          class: 'act wide',
          'data-k': 'heavy',
          onclick: () => {
            for (const m of missing) {
              const l = layerById(m.id)!;
              const pk = pickFor(l, l.variants[0])!;
              wanted.add(`${m.id}:${pk.day}`);
              void fetchField(pk.ref, layerName(l, pk.day));
            }
            invalidate();
          },
        },
        t.card.fetch(what, size(missing.reduce((s, m) => s + m.bytes, 0), state.lang)),
      ),
    );
  }
  return out;
}

export function cardTitle(boat: boolean): string {
  const t = dict(state.lang).card;
  return boat ? t.underBoat : t.atPoint;
}

export function cardBody(p: LngLat, boat: boolean): Node[] {
  const t = dict(state.lang);
  const info = boat && state.fix ? fixInfo(state.fix) : null;
  const c = coord(p, state.units.coord, state.lang, info?.coarse);
  const out: Node[] = [h('p', { class: info?.old ? 'coords old' : 'coords' }, h('span', {}, c.lat), ' ', h('span', {}, c.lon))];
  if (info?.note) out.push(h('p', { class: info.old || info.coarse ? 'warn' : 'note' }, info.note));

  if (!boat && state.fix) {
    const from: LngLat = [state.fix.lon, state.fix.lat];
    const d = distance(rhumbMetres(from, p), state.units.dist, state.lang);
    out.push(h('p', { class: 'note' }, t.card.from(`${d.value} ${d.unit}`, bearing(rhumbBearing(from, p)))));
  }
  if (!boat) {
    out.push(
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'act solid', 'data-k': 'go', onclick: () => goTo(p) }, t.card.goHere),
        h('button', { class: 'act', 'data-k': 'addroute', onclick: () => (addPoint(p), openPanel('route')) }, t.card.addRoute),
      ),
    );
  }
  if (!inRegion(p)) {
    out.push(h('p', { class: 'warn' }, t.card.outside));
    return out;
  }

  const rows: Node[] = [];
  const onLand = world.land?.isLand(p) === true;
  if (onLand) {
    rows.push(row(t.card.depth, [h('b', {}, t.card.onLand)]));
  } else {
    const z = readDepth(p);
    rows.push(row(t.card.depth, z.value === null ? status(z.status === 'ok' ? 'none' : z.status) : big(depth(z.value, state.units.depth, state.lang))));

    const cur = readCurrent(p)!;
    if (cur.status === 'ok') {
      rows.push(
        row(
          t.card.current,
          big(speed(cur.speed, state.units.speed, state.lang)),
          cur.older,
          t.card.toward(compass(cur.dir, state.lang), bearing(cur.dir)),
        ),
      );
    } else rows.push(row(t.card.current, status(cur.status), cur.older));

    rows.push(...heavyRows(p));

    const adt = read('adt', true);
    const level = adt.field ? sample(adt.field, 'adt', p) : null;
    const adtVariant = layerById('adt')!.variants[0];
    rows.push(
      row(t.card.adt, level === null ? status(adt.status === 'ok' ? 'none' : adt.status) : big(layerValue(level, adtVariant, state.units, state.lang)), adt.older),
    );

    const intr = read('intr', true);
    if (z.value !== null && z.value > 200) rows.push(row(t.card.intr, [t.card.offShelf]));
    // sin corriente en el punto no se pudo seguir el agua: eso no es «no ingresó»
    else if (cur.status !== 'ok') rows.push(row(t.card.intr, status(cur.status), intr.older));
    else if (intr.field) {
      const age = nearest(intr.field, 't', p);
      const lat = nearest(intr.field, 'lat', p);
      const text =
        age === null || lat === null
          ? t.card.intrNo
          : t.card.intrYes(String(Math.round(age)), `${Math.abs(lat).toFixed(1)}°${lat < 0 ? 'S' : 'N'}`);
      rows.push(row(t.card.intr, [text], intr.older));
    } else rows.push(row(t.card.intr, status(intr.status), intr.older));
  }

  if (world.geo) {
    const iso = toIsobath(p, world.geo.isobaths, 200);
    if (iso) {
      const d = distance(rhumbMetres(p, iso.at), state.units.dist, state.lang);
      const brg = rhumbBearing(p, iso.at);
      rows.push(row(t.card.iso, big(d), undefined, `${bearing(brg)} ${compass(brg, state.lang)}`));
    }
  }
  rows.push(...eddyRows(p));
  out.push(h('dl', { class: 'rows' }, ...rows));

  if ([...failures.keys()].length) {
    out.push(h('button', { class: 'act', 'data-k': 'retry-card', onclick: () => failures.forEach((f) => f.retry()) }, t.notices.retry));
  }
  return out;
}
