import type { LayerDef } from '../contract';
import { layers } from '../config/layers';
import { dict, size } from '../i18n';
import { setLayer } from './actions';
import { weight } from './data';
import { h } from './dom';
import { pickFor, variantOf } from './model';
import { sourceLink } from './sources';
import { invalidate, save, state, type Overlay } from './state';

const GROUPS = ['now', 'satellite', 'transport', 'eddies', 'bottom'] as const;
let aboutOpen = '';

function detail(l: LayerDef): Node {
  const t = dict(state.lang).layers;
  const v = variantOf(l);
  const p = pickFor(l);
  const parts: (Node | null)[] = [h('p', { class: 'hint' }, l.hint[state.lang])];

  if (l.variants.length > 1) {
    parts.push(
      h(
        'div',
        { class: 'seg', role: 'group', 'aria-label': t.variant },
        ...l.variants.map((x) =>
          h('button', { 'aria-pressed': String(x === v), 'data-k': `var-${x.id}`, onclick: () => setLayer(l.id, x.id) }, x.label[state.lang]),
        ),
      ),
    );
  }
  if (p?.ref.cov !== undefined) parts.push(h('p', { class: 'note' }, t.coverage(Math.round(p.ref.cov))));
  if (p?.ref.hd) {
    parts.push(
      h(
        'button',
        {
          class: 'act wide',
          'aria-pressed': String(state.detail),
          'data-k': 'hd',
          onclick: () => {
            state.detail = !state.detail;
            invalidate();
          },
        },
        state.detail ? t.detailOn : t.detail(size(p.ref.hd.b, state.lang)),
      ),
    );
  }
  const box = h(
    'details',
    { class: 'about', open: aboutOpen === l.id, ontoggle: (e: Event) => (aboutOpen = (e.target as HTMLDetailsElement).open ? l.id : '') },
    h('summary', { 'data-k': 'about-layer' }, t.about),
    h('p', {}, l.about[state.lang]),
    h('p', { class: 'note' }, `${t.source}: `, ...l.source.flatMap((id, i) => [i ? ' + ' : '', sourceLink(id)])),
    l.tool ? h('p', { class: 'note' }, `${t.tool} `, sourceLink(l.tool)) : null,
  );
  parts.push(box);
  return h('div', { class: 'detail' }, ...parts);
}

function item(l: LayerDef): Node {
  const t = dict(state.lang).layers;
  const active = state.layer === l.id;
  const p = pickFor(l);
  const w = p ? weight(p.ref) : 0;
  const meta = !state.manifest ? '' : !p ? t.noData : w ? t.toDownload(size(w, state.lang)) : '';
  return h(
    'li',
    { class: active ? 'layer on' : 'layer' },
    h(
      'button',
      { class: 'pickl', 'aria-pressed': String(active), 'data-k': `layer-${l.id}`, onclick: () => setLayer(l.id) },
      h('span', { class: 'name' }, l.name[state.lang]),
      meta ? h('span', { class: 'meta' }, meta) : null,
      active ? null : h('span', { class: 'hint' }, l.hint[state.lang]),
    ),
    active ? detail(l) : null,
  );
}

export function layersPanel(): Node[] {
  const t = dict(state.lang).layers;
  const overlay = (id: Overlay, label: string) => {
    const box = h('input', {
      type: 'checkbox',
      checked: state.overlays[id],
      'data-k': `ov-${id}`,
      onchange: (e: Event) => {
        state.overlays[id] = (e.target as HTMLInputElement).checked;
        save();
        invalidate();
      },
    });
    return h('label', { class: 'check' }, box, h('span', {}, label));
  };
  return [
    ...GROUPS.flatMap((g) => [h('h3', {}, t.groups[g]), h('ul', { class: 'layerlist' }, ...layers.filter((l) => l.group === g).map(item))]),
    h('h3', {}, t.overlays),
    h(
      'div',
      { class: 'checks' },
      overlay('particles', t.particles),
      overlay('eddies', t.eddiesT),
      overlay('isobaths', t.isobaths),
      overlay('places', t.places),
      overlay('graticule', t.graticule),
    ),
    h('p', { class: 'note' }, `${t.eddiesTool} `, sourceLink('eddytracker')),
  ];
}
