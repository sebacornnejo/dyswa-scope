import type { LngLat, VesselFix } from '../contract';
import { dict } from '../i18n';
import { coord, duration } from '../nav/units';
import { state } from './state';

const SHOW_AGE_MS = 2 * 60_000;
const OLD_MS = 5 * 60_000;
const COARSE_M = 1000;

export interface FixInfo {
  old: boolean;
  /** precisión peor que 1 km: no se muestran decimales de minuto */
  coarse: boolean;
  /** vacío si la posición es reciente y precisa */
  note: string;
}

/** Cuánto confiar en la posición del barco. La puesta a mano no envejece. */
export function fixInfo(fix: VesselFix): FixInfo {
  const t = dict(state.lang).boat;
  const age = fix.source === 'gps' ? Date.now() - fix.time : 0;
  const coarse = fix.accuracy !== null && fix.accuracy > COARSE_M;
  const old = age > OLD_MS;
  const note = [
    old ? t.old : '',
    age > SHOW_AGE_MS ? t.ago(duration(age / 1000, state.lang)) : '',
    coarse ? t.approx(String(Math.round(fix.accuracy! / 1000))) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { old, coarse, note: note && note[0].toUpperCase() + note.slice(1) };
}

export function interpreted(p: LngLat): string {
  const c = coord(p, state.units.coord, state.lang);
  return dict(state.lang).boat.interpreted(`${c.lat} ${c.lon}`);
}
