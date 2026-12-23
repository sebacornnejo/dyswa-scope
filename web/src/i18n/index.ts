import type { Lang } from '../contract';
import { en } from './en';
import { es, type Dict } from './es';

const dicts: Record<Lang, Dict> = { es, en };

export const dict = (lang: Lang): Dict => dicts[lang];

export const browserLang = (): Lang => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en');

const locale = (lang: Lang) => (lang === 'es' ? 'es-AR' : 'en-GB');

/** «22 dic» */
export function dayLabel(day: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${day}T00:00:00Z`))
    .replace('.', '');
}

export function dayLong(day: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** Fecha y hora en el huso del equipo. */
export function moment(t: number, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
}

export function size(bytes: number, lang: Lang): string {
  const nf = (x: number, d: number) => new Intl.NumberFormat(locale(lang), { maximumFractionDigits: d }).format(x);
  return bytes < 1e6 ? `${nf(Math.max(1, Math.round(bytes / 1000)), 0)} KB` : `${nf(bytes / 1e6, 1)} MB`;
}
