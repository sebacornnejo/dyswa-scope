import { dict } from '../i18n';
import { parseCoord } from '../nav/parse';
import { speed } from '../nav/units';
import { hooks, locate, resumeFollow, setFix, setFollow } from './actions';
import { fixInfo, interpreted } from './fix';
import { h } from './dom';
import { inRegion } from './model';
import { invalidate, state } from './state';

function submit(e: Event): void {
  e.preventDefault();
  const r = parseCoord(state.manualText, state.manifest?.region);
  state.manualAssumed = r.ok && r.assumed ? r.p : null;
  if (!r.ok) {
    state.manualError = r.reason;
    invalidate();
    return;
  }
  state.manualError = null;
  setFollow(false);
  setFix({ lon: r.p[0], lat: r.p[1], accuracy: null, source: 'manual', time: Date.now(), heading: null, speed: null });
  hooks.fly(r.p);
}

export function boatPanel(): Node[] {
  const t = dict(state.lang).boat;
  const fix = state.fix;

  const follow = h('input', {
    type: 'checkbox',
    checked: state.follow,
    'data-k': 'follow',
    onchange: (e: Event) => setFollow((e.target as HTMLInputElement).checked),
  });

  const input = h('input', {
    type: 'text',
    'data-k': 'manual-pos',
    value: state.manualText,
    autocomplete: 'off',
    'aria-invalid': state.manualError ? 'true' : undefined,
    'aria-describedby': 'pos-example',
    oninput: (e: Event) => (state.manualText = (e.target as HTMLInputElement).value),
  });

  const out: (Node | null)[] = [
    h('button', { class: 'act solid wide', 'data-k': 'locate', disabled: state.locating, onclick: locate }, state.locating ? t.locating : t.locate),
    h('label', { class: 'check' }, follow, h('span', {}, t.follow)),
    state.follow && state.followPaused ? h('p', { class: 'warn', role: 'status' }, t.paused) : null,
    state.follow && state.followPaused ? h('button', { class: 'act', 'data-k': 'resume-panel', onclick: resumeFollow }, t.resume) : null,
    h('p', { class: 'note' }, t.privacy),
    state.gpsError ? h('p', { class: 'warn', role: 'alert' }, t.errors[state.gpsError]) : null,
    h(
      'form',
      { class: 'field', onsubmit: submit, novalidate: true },
      h('label', {}, h('span', {}, t.manual), input),
      h('button', { class: 'act', type: 'submit', 'data-k': 'set-pos' }, t.set),
    ),
    h('p', { class: 'note', id: 'pos-example' }, t.example),
    state.manualError ? h('p', { class: 'warn', role: 'alert' }, t.parse[state.manualError]) : null,
    state.manualAssumed ? h('p', { class: 'warn', role: 'status' }, interpreted(state.manualAssumed)) : null,
  ];

  if (fix) {
    const info = fixInfo(fix);
    if (info.note) out.push(h('p', { class: info.old || info.coarse ? 'warn' : 'note' }, info.note));
    const details: string[] = [];
    if (fix.accuracy !== null && !info.coarse) details.push(t.accuracy(String(Math.round(fix.accuracy))));
    if (fix.speed !== null && fix.speed > 0.2) {
      const s = speed(fix.speed, state.units.speed, state.lang);
      details.push(`${t.speedNow}: ${s.value} ${s.unit}`);
    }
    if (details.length) out.push(h('p', { class: 'note' }, details.join(' · ')));
    if (!inRegion([fix.lon, fix.lat])) out.push(h('p', { class: 'warn', role: 'alert' }, t.outside));
    out.push(
      h(
        'button',
        {
          class: 'act',
          'data-k': 'forget',
          onclick: () => {
            setFollow(false);
            state.manualAssumed = null;
            setFix(null);
          },
        },
        t.forget,
      ),
    );
  }
  return out.filter((n): n is Node => n !== null);
}
