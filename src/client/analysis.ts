import { pseudo } from '../shared/engine';
import { MAT, VAL, type Color, type GameState, type PieceType } from '../shared/types';
import type { BoardAnalysis, MaterialBalance } from './types';

export function analyzeBoard(S: GameState | null): BoardAnalysis {
  const res: BoardAnalysis = {
    atkBy: { w: new Set<number>(), b: new Set<number>() },
    attacked: {},
    defended: {},
    hanging: {},
    byCheaper: {},
  };
  if (!S) return res;

  const minAtkVal: Record<Color, Int16Array> = {
    w: new Int16Array(64).fill(9999),
    b: new Int16Array(64).fill(9999),
  };

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const c = p[0] as Color;
    const av = VAL[p[1] as PieceType];
    for (const m of pseudo(S, i, true)) {
      res.atkBy[c].add(m.to);
      if (av < minAtkVal[c][m.to]) minAtkVal[c][m.to] = av;
    }
  }

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const c = p[0] as Color;
    const o: Color = c === 'w' ? 'b' : 'w';
    const isAtk = res.atkBy[o].has(i);
    const isDef = res.atkBy[c].has(i);
    if (isAtk) res.attacked[i] = 1;
    if (isDef) res.defended[i] = 1;
    if (p[1] !== 'K') {
      if (isAtk && !isDef) {
        res.hanging[i] = 1;
      } else if (isAtk && minAtkVal[o][i] < VAL[p[1] as PieceType]) {
        res.byCheaper[i] = 1;
      }
    }
  }

  return res;
}

export function calcMaterial(S: GameState): MaterialBalance {
  let w = 0;
  let b = 0;
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const val = MAT[p[1] as PieceType];
    if (p[0] === 'w') w += val;
    else b += val;
  }
  return { w, b, diff: w - b };
}
