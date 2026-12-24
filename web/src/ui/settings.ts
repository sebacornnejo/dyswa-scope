import { sources, type SourceId } from '../config/sources';
import { dict, size } from '../i18n';
import type { Units } from '../nav/units';
import { openPanel } from './actions';
import { used } from './data';
import { h } from './dom';
import { sourceLink } from './sources';
import { invalidate, save, state } from './state';

const CHOICES: { [K in keyof Units]: Units[K][] } = {
  dist: ['nm', 'km', 'mi'],
  speed: ['kn', 'kmh', 'ms'],
  temp: ['c', 'f'],
  depth: ['m', 'ft', 'fm'],
  coord: ['dmm', 'dms', 'dd'],
};

export function setUnit<K extends keyof Units>(k: K, v: Units[K]): void {
  state.units = { ...state.units, [k]: v };
  state.speedText = null;
  save();
  invalidate();
}

export function cycleUnit(k: 'speed' | 'temp' | 'depth'): void {
  const list = CHOICES[k] as Units[typeof k][];
  setUnit(k, list[(list.indexOf(state.units[k]) + 1) % list.length]);
}

export function unitsPanel(): Node[] {
  const t = dict(state.lang).units;
  const out: Node[] = (Object.keys(CHOICES) as (keyof Units)[]).map((k) => {
    const select = h(
      'select',
      { 'data-k': `unit-${k}`, value: state.units[k], onchange: (e: Event) => setUnit(k, (e.target as HTMLSelectElement).value as Units[typeof k]) },
      ...CHOICES[k].map((v) => h('option', { value: v }, t[v])),
    );
    return h('label', { class: 'field inline' }, h('span', {}, t[k]), select);
  });
  out.push(h('button', { class: 'act wide', 'data-k': 'to-about', onclick: () => openPanel('about') }, dict(state.lang).nav.about));
  if (used) out.push(h('p', { class: 'note' }, dict(state.lang).used(size(used, state.lang))));
  return out;
}

export function aboutPanel(): Node[] {
  const t = dict(state.lang).about;
  return [
    h('p', {}, t.what),
    h('p', { class: 'warn' }, t.warning),
    h('h3', {}, t.sourcesTitle),
    h('ul', { class: 'sources' }, ...Object.entries(sources).map(([id, s]) => h('li', {}, sourceLink(id as SourceId), `: ${s.what[state.lang]}`))),
    h('h3', {}, t.thanksTitle),
    h('p', { class: 'thanks' }, t.thanks),
    h('h3', {}, t.who),
    // cuando esté el logo: reemplazar el texto 'SOPHyA' por un <img> con alt "SOPHyA"
    h('p', {}, h('a', { class: 'sophya', href: 'https://www.cima.fcen.uba.ar/sophya/', target: '_blank', rel: 'noopener' }, 'SOPHyA')),
    h('p', {}, `${t.sophya} ${t.and}`),
    h('p', {}, h('a', { href: '/portfoliog/' }, `>_ ${t.portfolio}`)),
  ];
}
