import type { LngLat } from '../contract';
import { dict, moment } from '../i18n';
import { legs } from '../nav/geodesy';
import { parseCoord } from '../nav/parse';
import { bearing, coord, distance, duration, speed, speedFromMs, speedToMs } from '../nav/units';
import { addPoint, editRoute, goTo, hooks, removePoint, setSpeed, undoRoute } from './actions';
import { eddies } from './data';
import { fixInfo, interpreted } from './fix';
import { h } from './dom';
import { eddiesName, pickEddies, routePoints, world } from './model';
import { invalidate, shareHash, state } from './state';

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

function download(points: LngLat[]): void {
  const t = dict(state.lang).route;
  const pts = points
    .map((p, i) => `    <rtept lat="${p[1].toFixed(5)}" lon="${p[0].toFixed(5)}"><name>${esc(t.point(i + 1))}</name></rtept>`)
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="SPASSO remoto" xmlns="http://www.topografix.com/GPX/1/1">\n  <rte>\n    <name>SPASSO remoto</name>\n${pts}\n  </rte>\n</gpx>\n`;
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/gpx+xml' }));
  h('a', { href: url, download: `ruta-${new Date().toISOString().slice(0, 10)}.gpx` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

let manual = '';

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    state.routeNote = 'copied';
  } catch {
    manual = text;
    state.routeNote = 'manual';
  }
  invalidate();
}

function asText(points: LngLat[]): string {
  const t = dict(state.lang).route;
  return points
    .map((p, i) => {
      const c = coord(p, state.units.coord, state.lang);
      return `${t.point(i + 1)}: ${c.lat} ${c.lon}`;
    })
    .join('\n');
}

function submit(e: Event): void {
  e.preventDefault();
  const r = parseCoord(state.routeText, state.manifest?.region);
  state.routeAssumed = r.ok && r.assumed ? r.p : null;
  if (r.ok) {
    state.routeText = '';
    state.routeError = null;
    addPoint(r.p);
    hooks.fly(r.p);
  } else {
    state.routeError = r.reason;
    invalidate();
  }
}

function eddyChooser(): Node | null {
  const t = dict(state.lang);
  const pk = pickEddies();
  const day = pk && state.overlays.eddies ? eddies(pk.ref, eddiesName(pk.day)) : undefined;
  if (!day?.eddies.length) return null;
  const choose = (ev: Event) => {
    const select = ev.target as HTMLSelectElement;
    const e = day.eddies.find((x) => x.id === select.value);
    if (!e) return;
    select.value = '';
    state.eddy = e.id;
    goTo([e.lon, e.lat]);
    hooks.fly([e.lon, e.lat]);
  };
  const select = h(
    'select',
    { 'data-k': 'eddy-dest', 'aria-label': t.route.toEddy, onchange: choose },
    h('option', { value: '' }, t.route.choose),
    ...day.eddies.map((e) => h('option', { value: e.id }, `${e.id} · ${e.p === 1 ? t.card.anticyclonic : t.card.cyclonic}`)),
  );
  return h('label', { class: 'field' }, h('span', {}, t.route.toEddy), select);
}

export function routePanel(): Node[] {
  const t = dict(state.lang);
  const r = t.route;
  const u = state.units;
  const points = routePoints();
  const boatStart = points.length > state.route.length;
  const list = legs(points, world.land);
  const dist = (m: number) => {
    const d = distance(m, u.dist, state.lang);
    return `${d.value} ${d.unit}`;
  };
  const name = (i: number) => (boatStart && i === 0 ? r.boat : r.point(boatStart ? i : i + 1));

  const mode = h(
    'button',
    {
      class: state.routeMode ? 'act solid wide' : 'act wide',
      'aria-pressed': String(state.routeMode),
      'data-k': 'route-mode',
      onclick: () => {
        state.routeMode = !state.routeMode;
        invalidate();
      },
    },
    state.routeMode ? r.tapModeOn : r.tapMode,
  );

  const input = h('input', {
    type: 'text',
    'data-k': 'route-text',
    value: state.routeText,
    placeholder: '45°30′S 60°15′' + (state.lang === 'es' ? 'O' : 'W'),
    autocomplete: 'off',
    'aria-invalid': state.routeError ? 'true' : undefined,
    'aria-describedby': state.routeError ? 'route-error' : undefined,
    oninput: (e: Event) => (state.routeText = (e.target as HTMLInputElement).value),
  });

  const add: (Node | null)[] = [
    mode,
    h(
      'form',
      { class: 'field', onsubmit: submit, novalidate: true },
      h('label', {}, h('span', {}, r.inputLabel), input),
      h('button', { class: 'act', type: 'submit', 'data-k': 'route-add' }, r.add),
    ),
    state.routeError ? h('p', { class: 'warn', id: 'route-error', role: 'alert' }, t.boat.parse[state.routeError]) : null,
    state.routeAssumed ? h('p', { class: 'warn', role: 'status' }, interpreted(state.routeAssumed)) : null,
    eddyChooser(),
  ];
  const out: (Node | null)[] = [];

  if (state.fix) {
    const box = h('input', {
      type: 'checkbox',
      checked: state.fromVessel,
      'data-k': 'from-boat',
      onchange: (e: Event) => {
        state.fromVessel = (e.target as HTMLInputElement).checked;
        invalidate();
      },
    });
    out.push(h('label', { class: 'check' }, box, h('span', {}, r.fromBoat)));
  }

  if (!state.route.length) out.push(h('p', { class: 'note' }, r.empty));
  else if (!list.length) out.push(h('p', { class: 'note' }, r.needTwo));
  if (state.routeNote === 'opened') out.push(h('p', { class: 'note' }, r.opened));

  if (list.length) {
    const total = list.reduce((s, l) => s + l.metres, 0);
    const seconds = total / state.speedMs;
    const d = distance(total, u.dist, state.lang);
    out.push(
      h(
        'div',
        { class: 'totals' },
        h('span', {}, r.total),
        h('p', {}, h('b', { class: 'num big' }, d.value), h('small', {}, ` ${d.unit}`)),
        h('p', {}, h('b', { class: 'num big' }, duration(seconds, state.lang))),
        h('span', {}, r.eta),
        h('p', {}, h('b', { class: 'num' }, moment(Date.now() + seconds * 1000, state.lang))),
      ),
    );
  }

  if (state.route.length) {
    out.push(
      h(
        'ol',
        { class: 'legs' },
        ...points.map((p, i) => {
          const k = boatStart ? i - 1 : i;
          const leg = i > 0 ? list[i - 1] : null;
          const c = coord(p, u.coord, state.lang, boatStart && i === 0 && fixInfo(state.fix!).coarse);
          return h(
            'li',
            { class: k === state.routeSel ? 'on' : '' },
            leg
              ? h(
                  'p',
                  { class: 'leg' },
                  h('b', { class: 'num' }, dist(leg.metres)),
                  ` · ${bearing(leg.bearing)} · ${duration(leg.metres / state.speedMs, state.lang)}`,
                )
              : null,
            leg?.land ? h('p', { class: 'warn' }, r.land(`${name(i - 1)} → ${name(i)}`)) : null,
            h(
              'div',
              { class: 'wp' },
              h('span', {}, h('b', {}, name(i)), h('span', { class: 'dim' }, ` ${c.lat} ${c.lon}`)),
              k >= 0
                ? h('button', { class: 'icon', 'aria-label': r.remove(k + 1), 'data-k': `del-${k}`, onclick: () => removePoint(k) }, '×')
                : null,
            ),
          );
        }),
      ),
    );
  }

  const unit = speed(state.speedMs, u.speed, state.lang).unit;
  const shown = state.speedText ?? String(Math.round(speedFromMs(state.speedMs, u.speed) * 10) / 10);
  const change = (e: Event) => {
    const text = (e.target as HTMLInputElement).value;
    const v = Number(text.replace(',', '.'));
    if (v > 0 && Number.isFinite(v)) {
      state.speedText = null;
      setSpeed(speedToMs(v, u.speed));
    } else {
      state.speedText = text;
      invalidate();
    }
  };
  const spd = h('input', { type: 'number', min: '0.1', step: '0.5', inputmode: 'decimal', value: shown, 'data-k': 'speed', onchange: change });
  out.push(h('label', { class: 'field inline' }, h('span', {}, r.speed(unit)), spd));
  if (state.speedText !== null) out.push(h('p', { class: 'warn', role: 'alert' }, r.badSpeed));
  out.push(h('p', { class: 'note' }, r.assume));

  const has = state.route.length > 0;
  // lo que se comparte o exporta: la salida es la posición real del barco salvo que se la saque
  const shared = boatStart && !state.shareBoat ? state.route : points;
  if (boatStart) {
    const box = h('input', {
      type: 'checkbox',
      checked: !state.shareBoat,
      'data-k': 'omit-boat',
      onchange: (e: Event) => {
        state.shareBoat = !(e.target as HTMLInputElement).checked;
        state.routeNote = '';
        invalidate();
      },
    });
    if (state.shareBoat) out.push(h('p', { class: 'warn', 'data-k': 'has-boat' }, r.includesBoat));
    out.push(h('label', { class: 'check' }, box, h('span', {}, r.omitBoat)));
  }
  const btn = (label: string, key: string, fn: () => void, on: boolean) =>
    h('button', { class: 'act', 'data-k': key, disabled: !on, onclick: fn }, label);
  out.push(
    h(
      'div',
      { class: 'actions' },
      btn(r.undo, 'undo', undoRoute, state.history.length > 0),
      btn(r.clear, 'clear', () => editRoute([]), has),
      btn(r.share, 'share', () => void copy(new URL(shareHash(shared), location.href).href), has),
      btn(r.copy, 'copy', () => void copy(asText(shared)), has),
      btn(r.gpx, 'gpx', () => download(shared), has),
    ),
  );
  if (state.routeNote === 'copied') out.push(h('p', { class: 'note', role: 'status' }, r.copied));
  if (state.routeNote === 'manual') {
    out.push(h('p', { class: 'note' }, r.copyManual), h('textarea', { readonly: true, rows: '4', 'data-k': 'manual' }, manual));
  }
  const all = list.length ? [...out, h('h3', {}, r.addMore), ...add] : [...add, ...out];
  return all.filter((n): n is Node => n !== null);
}
