import type { Notice } from '../contract';
import { dayLabel, dict, moment } from '../i18n';
import { resumeFollow } from './actions';
import { failures, netTrouble, retryAll } from './data';
import { h } from './dom';
import { layerOfData } from './model';
import { invalidate, save, state } from './state';

export interface Alert {
  id: string;
  level: Notice['level'];
  text: string;
  action?: { label: string; run: () => void };
  /** se muestra solo aunque no sea un error */
  shows?: boolean;
}

const STALE_HOURS = 36;
const dismissed = new Set<string>();

/** lo escribe el pintado del mapa */
export const pending = { text: '' };

export const reload = { manifest: () => undefined as void, geo: () => undefined as void };

function fromServer(n: Notice): string {
  const t = dict(state.lang).notices;
  const names = (n.layers as string[]).map((id) => (id === 'eddies' ? t.eddies : layerOfData(id as never)?.name[state.lang])).filter(Boolean);
  const what = [[...new Set(names)].join(', ') || t.whole, n.source ? `(${n.source})` : ''].filter(Boolean).join(' ');
  const last = n.last && /^\d{4}-\d\d-\d\d$/.test(n.last) ? dayLabel(n.last, state.lang) : '';
  if (n.code === 'manual') return n.text?.[state.lang] ?? `${what}: ${t.manual}`;
  return n.code === 'missing' ? t.missing(what) : (t[n.code] ?? t.stale)(what, last);
}

export function alerts(): Alert[] {
  const t = dict(state.lang).notices;
  const out: Alert[] = [];
  const retry = (run: () => void) => ({ label: t.retry, run });

  if (state.mapError) out.push({ id: 'map', level: 'error', text: state.mapError === 'webgl' ? t.webgl : t.mapfail });
  if (!navigator.onLine) out.push({ id: 'offline', level: 'error', text: t.offline });
  else if (netTrouble && !failures.size) out.push({ id: 'network', level: 'warn', text: t.network });
  if (state.manifestFailed) out.push({ id: 'manifest', level: 'error', text: t.manifest, action: retry(reload.manifest) });
  if (state.geoFailed) out.push({ id: 'geo', level: 'error', text: t.geo, action: retry(reload.geo) });
  if (failures.size) {
    const names = [...failures.values()].map((f) => f.what(state.lang));
    const list = names.slice(0, 3).join('; ') + (names.length > 3 ? ` (+${names.length - 3})` : '');
    out.push({ id: `failed:${[...failures.keys()].join()}`, level: 'error', text: t.failed(list), action: retry(retryAll) });
  }

  const m = state.manifest;
  if (m && state.lostDay) {
    out.push({ id: `day:${state.lostDay}`, level: 'info', shows: true, text: t.lostDay(dayLabel(state.lostDay, state.lang), dayLabel(state.day, state.lang)) });
  }
  if (m) {
    const at = Date.parse(m.generated);
    const hours = Math.floor((Date.now() - at) / 36e5);
    if (hours > STALE_HOURS) out.push({ id: 'old', level: 'warn', text: t.old(moment(at, state.lang), hours) });
    for (const n of m.notices ?? []) out.push({ id: n.id, level: n.level, text: fromServer(n) });
  }
  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const item = (a: Alert, ...extra: Node[]) =>
  h(
    'li',
    { class: `notice ${a.level}` },
    h('p', {}, a.text),
    a.action ? h('button', { class: 'act', 'data-k': `do-${a.id}`, onclick: a.action.run }, a.action.label) : null,
    ...extra,
  );

export function noticesPanel(): Node[] {
  const t = dict(state.lang).notices;
  const list = alerts();
  return list.length ? [h('ul', { class: 'notices' }, ...list.map((a) => item(a)))] : [h('p', { class: 'note' }, t.none)];
}

/** Marcas sobre el mapa: lo que se ve no es lo pedido, o el barco no se está siguiendo. */
function mapNotes(): Node[] {
  const t = dict(state.lang);
  const out: Node[] = [];
  if (pending.text) out.push(h('li', { class: 'mapnote', id: 'stale' }, h('p', {}, pending.text)));
  if (state.follow && state.followPaused) {
    out.push(
      h('li', { class: 'mapnote', id: 'paused' }, h('p', {}, t.boat.paused), h('button', { class: 'act', 'data-k': 'resume', onclick: resumeFollow }, t.boat.resume)),
    );
  }
  return out;
}

/** Los errores se muestran solos, y también la advertencia de bienvenida una única vez. */
export function floating(): Node[] {
  const t = dict(state.lang);
  const out: Node[] = alerts()
    .filter((a) => (a.level === 'error' || a.shows) && !dismissed.has(a.id))
    .map((a) =>
      item(
        a,
        h(
          'button',
          { class: 'icon', 'aria-label': t.close, 'data-k': `x-${a.id}`, onclick: () => (dismissed.add(a.id), invalidate()) },
          '×',
        ),
      ),
    );
  out.unshift(...mapNotes());
  if (!state.welcomed) {
    out.push(
      h(
        'li',
        { class: 'notice info' },
        h('p', {}, t.about.welcome),
        h(
          'button',
          {
            class: 'act',
            'data-k': 'welcome',
            onclick: () => {
              state.welcomed = true;
              save();
              invalidate();
            },
          },
          t.about.ok,
        ),
      ),
    );
  }
  return out;
}
