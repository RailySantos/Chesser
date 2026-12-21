import { apply, legal, pseudo, type BoardSnapshot } from '../shared/engine';
import {
  VAL,
  type Color,
  type GameState,
  type Move,
  type PieceCode,
  type PieceType,
} from '../shared/types';
import type { Difficulty } from './types';

export function evalB(S: BoardSnapshot, c: Color): number {
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const r = i >> 3;
    const f = i & 7;
    const t = p[1] as PieceType;
    const cen = 3.5 - Math.max(Math.abs(r - 3.5), Math.abs(f - 3.5));
    let v = VAL[t];
    if (t === 'P') v += (p[0] === 'w' ? 6 - r : r - 1) * 7 + cen * 3;
    else if (t === 'N' || t === 'B') v += cen * 8;
    else if (t === 'Q') v += cen * 2;
    else if (t === 'K') v -= Math.abs(r - (p[0] === 'w' ? 7 : 0)) * 6;
    s += p[0] === c ? v : -v;
  }
  return s;
}

export function qs(
  S: BoardSnapshot,
  c: Color,
  a: number,
  b: number,
  d: number
): number {
  const st = evalB(S, c);
  if (d === 0 || st >= b) return st;
  let best = st;
  if (st > a) a = st;
  const o: Color = c === 'w' ? 'b' : 'w';

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p || p[0] !== c) continue;
    for (const m of pseudo(S, i, false)) {
      const t = S.b[m.cap !== undefined ? m.cap : m.to];
      if (!t) continue;
      if (t[1] === 'K') return 1e5;
      const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
      apply(T, i, { ...m });
      const v = -qs(T, o, -b, -a, d - 1);
      if (v > best) best = v;
      if (v > a) a = v;
      if (a >= b) return best;
    }
  }
  return best;
}

export function search(
  S: BoardSnapshot,
  d: number,
  a: number,
  b: number,
  c: Color,
  Z: boolean
): number {
  if (d === 0) return Z ? qs(S, c, a, b, 2) : evalB(S, c);
  const o: Color = c === 'w' ? 'b' : 'w';
  const ms: [number, Move, PieceCode | null][] = [];
  let best = -1e9;

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c) {
      for (const m of pseudo(S, i, false)) {
        ms.push([i, m, S.b[m.cap !== undefined ? m.cap : m.to]]);
      }
    }
  }

  ms.sort(
    (x, y) =>
      (y[2] ? VAL[y[2][1] as PieceType] : 0) -
      (x[2] ? VAL[x[2][1] as PieceType] : 0)
  );

  for (const [i, m, t] of ms) {
    if (t && t[1] === 'K') return 1e5 + d;
    const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
    apply(T, i, { ...m });
    const v = -search(T, d - 1, -b, -a, o, Z);
    if (v > best) best = v;
    if (v > a) a = v;
    if (a >= b) break;
  }
  return best;
}

export function aiPick(
  S: GameState,
  c: Color,
  lv: Difficulty
): [number, number] | null {
  const o: Color = c === 'w' ? 'b' : 'w';
  const now = performance.now();
  const ms: [number, Move][] = [];

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c && !((S.rec[i] || 0) > now)) {
      for (const m of legal(S, i)) {
        ms.push([i, m]);
      }
    }
  }

  if (!ms.length) return null;
  if (lv === 'easy' && Math.random() < 0.3) {
    const m = ms[(Math.random() * ms.length) | 0];
    return [m[0], m[1].to];
  }

  const dMap: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 3 };
  const nzvMap: Record<Difficulty, number> = { easy: 120, medium: 25, hard: 3 };
  const d = dMap[lv];
  const nzv = nzvMap[lv];

  let best = -1e9;
  let bm: [number, number] | null = null;

  for (const [i, m] of ms) {
    const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
    apply(T, i, { ...m });
    const v =
      -search(T, d - 1, -1e9, lv === 'hard' ? -best : 1e9, o, lv !== 'easy') +
      Math.random() * nzv;
    if (v > best) {
      best = v;
      bm = [i, m.to];
    }
  }
  return bm;
}
