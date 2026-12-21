import { pseudo } from '../shared/engine';
import { MAT, type Color, type GameState, type PieceType } from '../shared/types';
import type { BoardAnalysis, MaterialBalance } from './types';

export function analyzeBoard(S: GameState | null): BoardAnalysis {
  const res: BoardAnalysis = {
    atkBy: { w: new Set<number>(), b: new Set<number>() },
    attacked: {},
    defended: {},
    hanging: {},
  };
  if (!S) return res;

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const c = p[0] as Color;
    for (const m of pseudo(S, i, true)) {
      res.atkBy[c].add(m.to);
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
    if (isAtk && !isDef && p[1] !== 'K') res.hanging[i] = 1;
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
