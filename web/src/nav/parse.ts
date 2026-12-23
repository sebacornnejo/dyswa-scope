import type { LngLat } from '../contract';

export type ParseResult =
  | { ok: true; p: LngLat; assumed?: boolean }
  | { ok: false; reason: 'empty' | 'format' | 'range' | 'hemisphere' };

/** oeste, sur, este, norte */
const REGION = [-71, -59, -42, -32.8];

type Num = { kind: 'num'; negative: boolean; signed: boolean; value: number };
type Hem = { kind: 'hem'; letter: 'N' | 'S' | 'E' | 'W' };
type Token = Num | Hem;
type Reason = 'format' | 'range' | 'hemisphere';

const HEMISPHERE: Record<string, Hem['letter']> = { n: 'N', s: 'S', e: 'E', w: 'W', o: 'W' };

/** Pasa las variantes tipográficas de los símbolos a los rectos. */
function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[−–]/g, '-')
    .replace(/[‘’´`ʹ′]/g, "'")
    .replace(/[“”″ʺ]/g, '"')
    .replace(/[°º˚]/g, ' ')
    .trim();
}

/** Número con signo opcional (coma o punto decimal), letra de hemisferio o separador. */
const TOKEN = /([-+]?)(\d+(?:[.,]\d+)?)|([nsewo])|[\s,;'"]|(.)/gi;

function tokenize(s: string): Token[] | null {
  const out: Token[] = [];
  for (const m of s.matchAll(TOKEN)) {
    if (m[2] !== undefined) {
      out.push({ kind: 'num', negative: m[1] === '-', signed: m[1] !== '', value: Number(m[2].replace(',', '.')) });
    } else if (m[3] !== undefined) {
      out.push({ kind: 'hem', letter: HEMISPHERE[m[3].toLowerCase()] });
    } else if (m[4] !== undefined) {
      return null;
    }
  }
  return out;
}

/** Grados, o grados y minutos, o grados, minutos y segundos. Devuelve grados decimales. */
function angle(nums: Num[], letter: Hem['letter'] | undefined): { ok: true; v: number } | { ok: false; reason: Reason } {
  if (nums.length < 1 || nums.length > 3) return { ok: false, reason: 'format' };
  const [first, ...rest] = nums;
  if (rest.some((r) => r.signed)) return { ok: false, reason: 'format' };
  if (rest.length > 0 && !Number.isInteger(first.value)) return { ok: false, reason: 'format' };
  if (letter && first.negative) return { ok: false, reason: 'format' };
  const [m = 0, s = 0] = rest.map((r) => r.value);
  if (m >= 60 || s >= 60) return { ok: false, reason: 'range' };
  const mag = first.value + m / 60 + s / 3600;
  const negative = first.negative || letter === 'S' || letter === 'W';
  return { ok: true, v: negative ? -mag : mag };
}

export function parseCoord(text: string, region: readonly number[] = REGION): ParseResult {
  const s = normalize(text);
  if (s === '') return { ok: false, reason: 'empty' };
  const toks = tokenize(s);
  if (!toks) return { ok: false, reason: 'format' };
  const nums = toks.filter((t): t is Num => t.kind === 'num');
  const hems = toks.map((t, i) => [t, i] as const).filter(([t]) => t.kind === 'hem');
  if (nums.length === 0) return { ok: false, reason: 'format' };

  const fail = (reason: Reason): ParseResult => ({ ok: false, reason });
  const numsBetween = (a: number, b: number) => toks.slice(a, b).filter((t): t is Num => t.kind === 'num');
  let parts: { nums: Num[]; letter?: Hem['letter'] }[];

  if (hems.length === 0) {
    // Sin letras: lat y lon con la misma cantidad de números cada una.
    if (nums.length !== 2 && nums.length !== 4 && nums.length !== 6) return fail('format');
    const k = nums.length / 2;
    parts = [{ nums: nums.slice(0, k) }, { nums: nums.slice(k) }];
  } else if (hems.length === 2) {
    const [[h1, i1], [h2, i2]] = hems as [[Hem, number], [Hem, number]];
    if (i1 === 0) {
      // Letra al inicio: cada letra abre su coordenada.
      parts = [
        { nums: numsBetween(i1, i2), letter: h1.letter },
        { nums: numsBetween(i2, toks.length), letter: h2.letter },
      ];
    } else {
      // Letra al final: cada letra cierra su coordenada; no puede quedar nada después de la segunda.
      if (numsBetween(i2, toks.length).length > 0) return fail('format');
      parts = [
        { nums: numsBetween(0, i1), letter: h1.letter },
        { nums: numsBetween(i1, i2), letter: h2.letter },
      ];
    }
  } else {
    return fail('format');
  }

  const angles = parts.map((p) => angle(p.nums, p.letter));
  for (const a of angles) if (!a.ok) return fail(a.reason);
  const vals = angles.map((a) => (a as { ok: true; v: number }).v);

  let lat: number;
  let lon: number;
  if (hems.length === 0) {
    [lat, lon] = vals;
  } else {
    const la = parts.findIndex((p) => p.letter === 'N' || p.letter === 'S');
    const lo = parts.findIndex((p) => p.letter === 'E' || p.letter === 'W');
    if (la < 0 || lo < 0 || la === lo) return fail('format');
    [lat, lon] = [vals[la], vals[lo]];
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return fail('range');
  // Sin signo ni letra no se sabe el hemisferio: solo se supone sur y oeste si así cae donde se trabaja.
  if (hems.length === 0 && !nums.some((n) => n.signed)) {
    const [west, south, east, north] = region;
    const inside = -lon >= west && -lon <= east && -lat >= south && -lat <= north;
    return inside ? { ok: true, p: [-lon, -lat], assumed: true } : fail('hemisphere');
  }
  return { ok: true, p: [lon, lat] };
}
