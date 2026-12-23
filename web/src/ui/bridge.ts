import { dict } from '../i18n';
import { bearing, compass, coord, depth, speed } from '../nav/units';
import { openCard, openPanel } from './actions';
import { readCurrent, readDepth } from './card';
import { $, h, mount } from './dom';
import { fixInfo } from './fix';
import { inRegion, target, world } from './model';
import { alerts } from './notices';
import { invalidate, save, state } from './state';

export function bridge(): void {
  const t = dict(state.lang);
  const at = target();
  const fix = state.fix;
  const label = !at ? t.bridge.none : !at.boat ? t.bridge.point : fix!.source === 'gps' ? t.bridge.gps : t.bridge.manual;

  const pos = $('position');
  if (!at) {
    pos.classList.remove('old');
    mount(
      pos,
      h('span', { class: 'label' }, label),
      h('button', { class: 'hintbtn', 'data-k': 'nopos', onclick: () => openPanel('boat') }, t.bridge.noneHint),
    );
  } else {
    const info = at.boat ? fixInfo(fix!) : null;
    const c = coord(at.p, state.units.coord, state.lang, info?.coarse);
    pos.classList.toggle('old', !!info?.old);
    mount(
      pos,
      h('span', { class: 'label' }, label),
      h(
        'button',
        { class: 'bigpos', 'data-k': 'pos', 'aria-label': [`${label}: ${c.lat}, ${c.lon}`, info?.note, t.bridge.open].filter(Boolean).join('. '), onclick: () => openCard(true) },
        h('span', {}, c.lat),
        h('span', {}, c.lon),
      ),
      info?.note ? h('span', { class: info.old || info.coarse ? 'fixnote warn' : 'fixnote', 'data-k': 'fixnote' }, info.note) : null,
    );
  }

  const below: Node[] = [];
  if (at && inRegion(at.p) && world.land?.isLand(at.p) !== true) {
    const z = readDepth(at.p);
    const cur = readCurrent(at.p)!;
    const item = (name: string, v: { value: string; unit: string }, extra = '') =>
      h('div', {}, h('span', { class: 'label' }, name), h('p', {}, h('b', { class: 'num' }, v.value), h('small', {}, ` ${v.unit} ${extra}`)));
    if (z.value !== null) below.push(item(t.bridge.depth, depth(z.value, state.units.depth, state.lang)));
    if (cur.status === 'ok') {
      below.push(item(t.bridge.current, speed(cur.speed, state.units.speed, state.lang), `→ ${compass(cur.dir, state.lang)} ${bearing(cur.dir)}`));
    }
  }
  mount($('below'), ...below);

  const count = alerts().length;
  const lang = h(
    'button',
    {
      class: 'tool',
      'data-k': 'lang',
      lang: state.lang === 'es' ? 'en' : 'es',
      'aria-label': state.lang === 'es' ? 'Switch to English' : 'Cambiar a español',
      onclick: () => {
        state.lang = state.lang === 'es' ? 'en' : 'es';
        save();
        invalidate();
      },
    },
    h('span', { class: state.lang === 'es' ? 'cur' : '' }, 'ES'),
    '/',
    h('span', { class: state.lang === 'en' ? 'cur' : '' }, 'EN'),
  );
  const tool = (id: 'notices' | 'units' | 'about', text: string, cls = '', name = text) =>
    h('button', { class: `tool ${cls}`, 'data-k': `tool-${id}`, 'aria-label': name, 'aria-expanded': String(state.panel === id), onclick: () => openPanel(state.panel === id ? null : id) }, text);
  mount(
    $('tools'),
    tool('notices', count ? t.notices.button(count) : t.nav.notices, count ? 'deskonly alert' : 'deskonly'),
    lang,
    tool('units', t.nav.units, 'deskonly'),
    tool('about', '?', 'deskonly', t.nav.about),
    tool('units', '≡', 'mobonly', `${t.nav.units}, ${t.nav.about}`),
  );
}
