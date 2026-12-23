import { dayLabel, dict } from '../i18n';
import { layerValue, legendTicks } from '../nav/units';
import { failed, have } from './data';
import { h } from './dom';
import { layer, pickFor, variant } from './model';
import { cycleUnit } from './settings';
import { state } from './state';

export function legend(): Node[] {
  const t = dict(state.lang);
  const l = layer();
  const v = variant();
  const p = pickFor(l);
  const unit = layerValue(v.range[0], v, state.units, state.lang).unit;
  const group = v.unitGroup;

  const ref = p && (state.detail && p.ref.hd ? p.ref.hd : p.ref);
  const status = !state.manifest
    ? ''
    : !p || !ref
      ? t.legend.nodata
      : failed(ref.f)
        ? t.legend.failed
        : !have(ref)
          ? t.legend.loading
          : v.data === 'bathy'
            ? t.legend.static
            : t.legend.day(dayLabel(p.day, state.lang));

  const bar = h('div', { class: 'scale', 'aria-hidden': 'true' });
  bar.style.setProperty('background-image', `linear-gradient(90deg, ${v.palette.join(',')})`);
  const ticks = legendTicks(v, state.units, state.lang).map(({ at, label }) => {
    const el = h('span', {}, label);
    el.style.setProperty('left', `${at * 100}%`);
    el.style.setProperty('transform', `translateX(${-at * 100}%)`);
    return el;
  });

  const name = l.variants.length > 1 ? `${l.name[state.lang]} · ${v.label[state.lang]}` : l.name[state.lang];
  return [
    h(
      'div',
      { class: 'lhead' },
      h('span', { class: 'lname' }, name),
      group === 'speed' || group === 'temp' || group === 'depth'
        ? h('button', { class: 'unit', 'data-k': 'unit', 'aria-label': `${t.legend.changeUnit}: ${unit}`, onclick: () => cycleUnit(group) }, unit)
        : h('span', { class: 'unit' }, unit),
    ),
    bar,
    h('div', { class: 'ticks' }, ...ticks),
    h('p', { class: p && p.lag && v.data !== 'bathy' ? 'lday old' : 'lday' }, status),
  ];
}
