import { layers } from '../config/layers';
import { dayLabel, dayLong, dict, size } from '../i18n';
import { setDay, stepDay } from './actions';
import { fetchEddies, fetchField, weight } from './data';
import { $, h, mount } from './dom';
import { eddiesName, layer, layerName, pickEddies, pickFor, variant } from './model';
import { invalidate, state } from './state';

const STEP_MS = 900;
const ASK_ABOVE = 500_000;

type Play = { phase: 'idle' } | { phase: 'ask'; bytes: number } | { phase: 'load'; done: number; total: number } | { phase: 'run' };

let play: Play = { phase: 'idle' };
let timer = 0;
let token = 0;
/** capa con la que se preparó la reproducción: si cambia, se corta */
let playing = '';

const currents = () => layers.find((x) => x.id === 'cur')!;
const signature = () => `${state.layer}/${variant().id}/${state.detail}`;

interface Job {
  id: string;
  bytes: number;
  run: () => Promise<unknown>;
}

function jobs(): Job[] {
  const l = layer();
  const out = new Map<string, Job>();
  for (const day of state.manifest?.days ?? []) {
    const add = (lay: typeof l, detail: boolean) => {
      const p = pickFor(lay, lay === l ? variant() : lay.variants[0], day);
      if (!p) return;
      const ref = detail && p.ref.hd ? p.ref.hd : p.ref;
      out.set(ref.f, { id: ref.f, bytes: weight(ref), run: () => fetchField(p.ref, layerName(lay, p.day), detail) });
    };
    add(l, state.detail);
    if (state.overlays.particles && l.id !== 'cur') add(currents(), false);
    const e = state.overlays.eddies ? pickEddies(day) : null;
    if (e) out.set(e.ref.f, { id: e.ref.f, bytes: weight(e.ref), run: () => fetchEddies(e.ref, eddiesName(e.day)) });
  }
  return [...out.values()];
}

export function stop(): void {
  if (play.phase === 'idle') return;
  clearInterval(timer);
  token++;
  play = { phase: 'idle' };
  invalidate();
}

async function start(list: Job[]): Promise<void> {
  const mine = ++token;
  playing = signature();
  let done = 0;
  play = { phase: 'load', done, total: list.length };
  invalidate();
  // de a dos: con poco ancho de banda más pedidos a la vez solo se estorban
  const queue = [...list];
  const worker = async () => {
    for (let job = queue.shift(); job && mine === token; job = queue.shift()) {
      await job.run();
      if (mine !== token) return;
      play = { phase: 'load', done: ++done, total: list.length };
      invalidate();
    }
  };
  await Promise.all([worker(), worker()]);
  if (mine !== token) return;
  const days = state.manifest!.days;
  play = { phase: 'run' };
  if (state.day === days.at(-1)) setDay(days[0]);
  timer = window.setInterval(() => {
    const at = days.indexOf(state.day);
    setDay(days[(at + 1) % days.length]);
  }, STEP_MS);
  invalidate();
}

export function togglePlay(): void {
  if (play.phase !== 'idle') return stop();
  const list = jobs();
  const bytes = list.reduce((s, j) => s + j.bytes, 0);
  if (bytes > ASK_ABOVE) {
    play = { phase: 'ask', bytes };
    playing = signature();
    invalidate();
  } else void start(list);
}

/** Cambio de día pedido por la persona: corta la reproducción. */
export function userDay(delta: number): void {
  stop();
  stepDay(delta);
}

let built = '';
let dragging = false;

function build(days: string[]): void {
  const t = dict(state.lang).time;
  const strip = $('days');
  strip.replaceChildren(
    ...days.map((d, i) =>
      h(
        'button',
        // en el teléfono no entran quince números: se rotula uno de cada cuatro, contando desde el último
        { type: 'button', role: 'radio', 'data-day': d, class: days.length < 8 || (days.length - 1 - i) % 4 === 0 ? 'lbl' : '', onclick: () => (stop(), setDay(d)) },
        h('span', { class: 'd' }, String(Number(d.slice(8)))),
        h('span', { class: 'm' }, dayLabel(d, state.lang).replace(/^\d+\s*/, '')),
      ),
    ),
  );
  strip.setAttribute('aria-label', t.days);
}

/** Arrastrar sobre la tira recorre los días. */
export function initTimeline(): void {
  const strip = $('days');
  const at = (x: number) => {
    const cells = [...strip.children] as HTMLElement[];
    const hit = cells.find((c) => x < c.getBoundingClientRect().right) ?? cells.at(-1);
    if (hit?.dataset.day) setDay(hit.dataset.day);
  };
  strip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    stop();
    at(e.clientX);
  });
  strip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (!strip.hasPointerCapture(e.pointerId)) strip.setPointerCapture(e.pointerId);
    at(e.clientX);
  });
  for (const type of ['pointerup', 'pointercancel']) strip.addEventListener(type, () => (dragging = false));
}

export function timeline(): void {
  const t = dict(state.lang).time;
  const days = state.manifest?.days ?? [];
  if (play.phase !== 'idle' && playing !== signature()) stop();

  const key = `${state.lang}:${days.join()}`;
  if (key !== built) {
    built = key;
    build(days);
  }
  const l = layer();
  const v = variant();
  for (const cell of $('days').children as HTMLCollectionOf<HTMLElement>) {
    const day = cell.dataset.day!;
    const p = v.data === 'bathy' ? null : pickFor(l, v, day);
    const own = v.data === 'bathy' || p?.lag === 0;
    const on = day === state.day;
    cell.setAttribute('aria-checked', String(on));
    cell.tabIndex = on ? 0 : -1;
    cell.classList.toggle('missing', !own);
    const note = own ? '' : p ? `${t.missing}, ${t.usingOlder(dayLabel(p.day, state.lang))}` : t.missing;
    cell.setAttribute('aria-label', [dayLong(day, state.lang), note].filter(Boolean).join(', '));
    cell.title = note;
  }
  if (document.activeElement && $('days').contains(document.activeElement)) {
    $('days').querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }

  const cur = v.data === 'bathy' ? null : pickFor(l, v);
  const caption = !days.length
    ? t.none
    : `${dayLong(state.day, state.lang)}${v.data !== 'bathy' && !cur ? ` · ${t.missing}` : cur?.lag ? ` · ${t.usingOlder(dayLabel(cur.day, state.lang))}` : ''}`;
  $('daycaption').textContent = caption;
  $('daycaption').classList.toggle('old', !!cur?.lag || (!!days.length && v.data !== 'bathy' && !cur));

  const idx = days.indexOf(state.day);
  const btn = (text: string, label: string, run: () => void, disabled: boolean, key: string) =>
    h('button', { class: 'tbtn', 'aria-label': label, 'data-k': key, disabled, onclick: run }, text);
  mount($('playbox'), btn(play.phase === 'idle' ? '▶' : '❚❚', play.phase === 'idle' ? t.play : t.pause, togglePlay, days.length < 2, 'play'));
  mount($('prevbox'), btn('‹', t.prev, () => userDay(-1), idx <= 0, 'prev'));
  mount($('nextbox'), btn('›', t.next, () => userDay(1), idx >= days.length - 1, 'next'));

  const ask = $('playask');
  ask.hidden = play.phase !== 'ask' && play.phase !== 'load';
  if (play.phase === 'ask') {
    mount(
      ask,
      h('span', {}, t.confirm(size(play.bytes, state.lang))),
      h('button', { class: 'act solid', 'data-k': 'play-yes', onclick: () => void start(jobs()) }, t.download),
      h('button', { class: 'act', 'data-k': 'play-no', onclick: stop }, t.cancel),
    );
  } else if (play.phase === 'load') {
    mount(ask, h('span', { role: 'status' }, t.preparing(play.done, play.total)), h('button', { class: 'act', 'data-k': 'play-no', onclick: stop }, t.cancel));
  }
}

