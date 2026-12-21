import { apply, attacked, canMove, legal, pseudo, type BoardSnapshot } from '../shared/engine';
import {
  VAL,
  type Color,
  type GameState,
  type Move,
  type PieceCode,
  type PieceType,
} from '../shared/types';
import type { Difficulty } from './types';

const MATE_SCORE = 100_000;
const INF = 1_000_000;

/* Piece-Square Tables (White perspective, index 0 = a8 ... 63 = h1) */
const PST_P: readonly number[] = [
   0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  12, 12, 22, 32, 32, 22, 12, 12,
   6,  6, 12, 26, 26, 12,  6,  6,
   2,  2,  4, 22, 22,  4,  2,  2,
   4, -4,-10,  0,  0,-10, -4,  4,
   6, 10, 10,-20,-20, 10, 10,  6,
   0,  0,  0,  0,  0,  0,  0,  0,
];

const PST_N: readonly number[] = [
 -50,-40,-30,-30,-30,-30,-40,-50,
 -40,-20,  0,  5,  5,  0,-20,-40,
 -30,  5, 14, 18, 18, 14,  5,-30,
 -30,  8, 18, 22, 22, 18,  8,-30,
 -30,  5, 18, 22, 22, 18,  5,-30,
 -30,  8, 14, 16, 16, 14,  8,-30,
 -40,-20,  0,  4,  4,  0,-20,-40,
 -50,-40,-30,-30,-30,-30,-40,-50,
];

const PST_B: readonly number[] = [
 -20,-10,-10,-10,-10,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  8, 12, 12,  8,  0,-10,
 -10,  6,  8, 12, 12,  8,  6,-10,
 -10,  2, 12, 12, 12, 12,  2,-10,
 -10, 10, 10, 10, 10, 10, 10,-10,
 -10,  6,  0,  0,  0,  0,  6,-10,
 -20,-10,-10,-10,-10,-10,-10,-20,
];

const PST_R: readonly number[] = [
   0,  0,  4,  6,  6,  4,  0,  0,
   8, 12, 12, 14, 14, 12, 12,  8,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  2,  2,  0,  0, -5,
   0,  0,  2,  8,  8,  2,  0,  0,
];

const PST_Q: readonly number[] = [
 -20,-10,-10, -5, -5,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  6,  6,  6,  6,  0,-10,
  -5,  0,  6,  6,  6,  6,  0, -5,
   0,  0,  6,  6,  6,  6,  0, -5,
 -10,  4,  6,  6,  6,  6,  0,-10,
 -10,  0,  4,  0,  0,  0,  0,-10,
 -20,-10,-10, -5, -5,-10,-10,-20,
];

const PST_K_MG: readonly number[] = [
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -20,-30,-30,-40,-40,-30,-30,-20,
 -10,-20,-20,-20,-20,-20,-20,-10,
  20, 22,  2,  0,  0,  2, 22, 20,
  20, 32, 12,  0,  0, 12, 32, 20,
];

const PST_K_EG: readonly number[] = [
 -50,-40,-30,-20,-20,-30,-40,-50,
 -30,-20,-10,  0,  0,-10,-20,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-30,  0,  0,  0,  0,-30,-30,
 -50,-30,-30,-30,-30,-30,-30,-50,
];

const PHASE_W: Record<PieceType, number> = { P: 0, N: 1, B: 1, R: 2, Q: 4, K: 0 };
const ORTHO_DIRS: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG_DIRS: readonly [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function pstIdx(i: number, c: Color): number {
  return c === 'w' ? i : i ^ 56;
}

function gamePhase(S: BoardSnapshot): number {
  let ph = 0;
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p) ph += PHASE_W[p[1] as PieceType];
  }
  return Math.min(24, ph);
}

function isPassedPawn(S: BoardSnapshot, i: number, c: Color): boolean {
  const r = i >> 3;
  const f = i & 7;
  const oppP: PieceCode = c === 'w' ? 'bP' : 'wP';
  const rStart = c === 'w' ? r - 1 : r + 1;
  const rEnd = c === 'w' ? -1 : 8;
  const step = c === 'w' ? -1 : 1;
  for (let rr = rStart; rr !== rEnd; rr += step) {
    for (let df = -1; df <= 1; df++) {
      const ff = f + df;
      if (ff < 0 || ff > 7) continue;
      if (S.b[rr * 8 + ff] === oppP) return false;
    }
  }
  return true;
}

function kingSafetyScore(
  S: BoardSnapshot,
  kingSq: number,
  c: Color,
  phase: number,
  pawnFiles: Int8Array,
  oppHasQueen: boolean
): number {
  if (kingSq < 0 || (phase <= 4 && !oppHasQueen)) return 0;
  const effPhase = oppHasQueen ? Math.max(phase, 14) : phase;
  const r = kingSq >> 3;
  const f = kingSq & 7;
  const forward = c === 'w' ? -1 : 1;
  const myPawn: PieceCode = `${c}P` as PieceCode;
  let score = 0;

  // Pawn shield directly in front of the king
  for (let df = -1; df <= 1; df++) {
    const ff = f + df;
    if (ff < 0 || ff > 7) continue;
    const r1 = r + forward;
    const r2 = r + forward * 2;
    if (r1 >= 0 && r1 < 8 && S.b[r1 * 8 + ff] === myPawn) {
      score += 18;
    } else if (r2 >= 0 && r2 < 8 && S.b[r2 * 8 + ff] === myPawn) {
      score += 9;
    } else if (pawnFiles[ff] === 0) {
      score -= 22; // Open file right beside king
    } else {
      score -= 10; // Missing pawn shield
    }
  }

  // Penalize an exposed king wandering into the center while enemy has a Queen
  if (oppHasQueen) {
    const backRank = c === 'w' ? 7 : 0;
    const dist = Math.abs(r - backRank);
    if (dist >= 2) score -= dist * 20;
  }

  return Math.round((score * effPhase) / 24);
}

/* Detects absolute pins & friendly discovered-attack setups along king rays */
function rayTacticsScore(S: BoardSnapshot, c: Color, oppKingSq: number): number {
  if (oppKingSq < 0) return 0;
  const opp: Color = c === 'w' ? 'b' : 'w';
  const kr = oppKingSq >> 3;
  const kf = oppKingSq & 7;
  let score = 0;

  const scan = (dirs: readonly [number, number][], sliders: readonly PieceType[]): void => {
    for (const [dr, df] of dirs) {
      let blockerSq = -1;
      let blockerColor: Color | null = null;
      for (let k = 1; k < 8; k++) {
        const rr = kr + dr * k;
        const ff = kf + df * k;
        if (rr < 0 || rr > 7 || ff < 0 || ff > 7) break;
        const sq = rr * 8 + ff;
        const p = S.b[sq];
        if (!p) continue;
        const pcColor = p[0] as Color;
        const pt = p[1] as PieceType;
        if (blockerSq < 0) {
          blockerSq = sq;
          blockerColor = pcColor;
        } else {
          if (pcColor === c && sliders.includes(pt)) {
            if (blockerColor === opp) {
              const bp = S.b[blockerSq];
              const bv = bp ? VAL[bp[1] as PieceType] : 0;
              score += 24 + Math.min(40, Math.round(bv / 20)); // Absolute pin
            } else {
              score += 18; // Discovered-attack alignment
            }
          }
          break;
        }
      }
    }
  };

  scan(ORTHO_DIRS, ['R', 'Q']);
  scan(DIAG_DIRS, ['B', 'Q']);
  return score;
}

/* Evaluates board from perspective `c` (rich chess + tactical evaluation) */
export function evalB(S: BoardSnapshot, c: Color, full = true): number {
  const o: Color = c === 'w' ? 'b' : 'w';
  const phase = gamePhase(S);
  const myBishops = { w: 0, b: 0 };
  const myPawnsByFile = new Int8Array(8);
  const oppPawnsByFile = new Int8Array(8);
  const wKingSq = S.b.indexOf('wK');
  const bKingSq = S.b.indexOf('bK');
  const myKingSq = c === 'w' ? wKingSq : bKingSq;
  const oppKingSq = c === 'w' ? bKingSq : wKingSq;

  let score = 0;

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const pcColor = p[0] as Color;
    const t = p[1] as PieceType;
    const idx = pstIdx(i, pcColor);
    let v = VAL[t];

    if (t === 'P') {
      v += PST_P[idx];
      if (pcColor === c) myPawnsByFile[i & 7]++;
      else oppPawnsByFile[i & 7]++;
    } else if (t === 'N') {
      v += PST_N[idx];
    } else if (t === 'B') {
      v += PST_B[idx];
      myBishops[pcColor]++;
    } else if (t === 'R') {
      v += PST_R[idx];
    } else if (t === 'Q') {
      v += PST_Q[idx];
    } else if (t === 'K') {
      v += Math.round((PST_K_MG[idx] * phase + PST_K_EG[idx] * (24 - phase)) / 24);
    }

    score += pcColor === c ? v : -v;
  }

  if (!full) {
    return score;
  }

  // Bishop pair bonus
  if (myBishops[c] >= 2) score += 32;
  if (myBishops[o] >= 2) score -= 32;

  // Pawn structure, passed pawns, rook open files & 7th rank
  for (let f = 0; f < 8; f++) {
    if (myPawnsByFile[f] > 1) score -= (myPawnsByFile[f] - 1) * 14;
    if (oppPawnsByFile[f] > 1) score += (oppPawnsByFile[f] - 1) * 14;
    if (myPawnsByFile[f] > 0) {
      const hasAdj =
        (f > 0 && myPawnsByFile[f - 1] > 0) || (f < 7 && myPawnsByFile[f + 1] > 0);
      if (!hasAdj) score -= 12;
    }
    if (oppPawnsByFile[f] > 0) {
      const hasAdj =
        (f > 0 && oppPawnsByFile[f - 1] > 0) || (f < 7 && oppPawnsByFile[f + 1] > 0);
      if (!hasAdj) score += 12;
    }
  }

  const atkCount: Record<Color, Uint8Array> = {
    w: new Uint8Array(64),
    b: new Uint8Array(64),
  };
  const minAtkVal: Record<Color, Int16Array> = {
    w: new Int16Array(64).fill(9999),
    b: new Int16Array(64).fill(9999),
  };

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const pcColor = p[0] as Color;
    const t = p[1] as PieceType;
    const r = i >> 3;
    const f = i & 7;
    const sign = pcColor === c ? 1 : -1;

    if (t === 'P' && isPassedPawn(S, i, pcColor)) {
      const adv = pcColor === 'w' ? 6 - r : r - 1;
      const bonus = 14 + adv * adv * 5 + Math.round(((24 - phase) * adv * 4) / 24);
      score += sign * bonus;
    } else if (t === 'R') {
      const ownPawns = pcColor === c ? myPawnsByFile[f] : oppPawnsByFile[f];
      const enemyPawns = pcColor === c ? oppPawnsByFile[f] : myPawnsByFile[f];
      if (ownPawns === 0 && enemyPawns === 0) score += sign * 22;
      else if (ownPawns === 0) score += sign * 12;
      if (r === (pcColor === 'w' ? 1 : 6)) score += sign * 18;
    }

    const moves = pseudo(S, i, true);
    if (t === 'N' || t === 'B') score += sign * Math.min(8, moves.length) * 3;
    else if (t === 'R') score += sign * Math.min(10, moves.length) * 2;
    else if (t === 'Q') score += sign * Math.min(14, moves.length);

    const attackerVal = VAL[t];
    let highTargets = 0;
    for (const m of moves) {
      atkCount[pcColor][m.to]++;
      if (attackerVal < minAtkVal[pcColor][m.to]) {
        minAtkVal[pcColor][m.to] = attackerVal;
      }
      const target = S.b[m.to];
      if (target && target[0] !== pcColor) {
        const tv = VAL[target[1] as PieceType];
        if (tv > attackerVal || target[1] === 'K') highTargets++;
      }
    }
    if (highTargets >= 2) {
      score += sign * 30; // Fork / double-threat bonus
    }
  }

  // Hanging pieces & unfavorable attack threats
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p || p[1] === 'K') continue;
    const pcColor = p[0] as Color;
    const enemy: Color = pcColor === 'w' ? 'b' : 'w';
    const eAtk = atkCount[enemy][i];
    if (eAtk === 0) continue;
    const myDef = atkCount[pcColor][i];
    const v = VAL[p[1] as PieceType];
    const sign = pcColor === c ? -1 : 1;

    if (myDef === 0) {
      // Undefended piece under attack (weighted moderately in static eval since side-to-move changes)
      score += sign * Math.round(v * 0.22);
    } else if (minAtkVal[enemy][i] < v) {
      // Attacked by a cheaper piece
      score += sign * Math.round((v - minAtkVal[enemy][i]) * 0.16);
    }
  }

  // King safety & tactical rays (pins + discovered attacks)
  const oppHasQueen = S.b.includes(`${o}Q` as PieceCode);
  const myHasQueen = S.b.includes(`${c}Q` as PieceCode);
  score += kingSafetyScore(S, myKingSq, c, phase, myPawnsByFile, oppHasQueen);
  score -= kingSafetyScore(S, oppKingSq, o, phase, oppPawnsByFile, myHasQueen);
  score += rayTacticsScore(S, c, oppKingSq);
  score -= rayTacticsScore(S, o, myKingSq);

  return score;
}

function moveOrderScore(S: BoardSnapshot, i: number, m: Move): number {
  const mover = S.b[i];
  const target = S.b[m.cap !== undefined ? m.cap : m.to];
  let s = 0;
  if (target) {
    if (target[1] === 'K') return 1_000_000;
    s += 10_000 + VAL[target[1] as PieceType] * 10 - (mover ? VAL[mover[1] as PieceType] : 0);
  }
  if (mover && mover[1] === 'P' && (m.to < 8 || m.to > 55)) s += 9_000;
  if (m.castle) s += 400;
  return s;
}

interface SearchDeadline {
  end: number;
  aborted: boolean;
}

export function qs(
  S: BoardSnapshot,
  c: Color,
  a: number,
  b: number,
  d: number,
  deadline?: SearchDeadline
): number {
  if (deadline && performance.now() >= deadline.end) {
    deadline.aborted = true;
    return evalB(S, c, false);
  }

  const st = evalB(S, c, d === 0);
  if (d === 0 || st >= b) return st;
  let best = st;
  if (st > a) a = st;
  const o: Color = c === 'w' ? 'b' : 'w';

  const caps: [number, Move, number][] = [];
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p || p[0] !== c) continue;
    for (const m of pseudo(S, i, false)) {
      const t = S.b[m.cap !== undefined ? m.cap : m.to];
      if (!t) continue;
      if (t[1] === 'K') return MATE_SCORE;
      caps.push([i, m, moveOrderScore(S, i, m)]);
    }
  }
  caps.sort((x, y) => y[2] - x[2]);

  for (const [i, m] of caps) {
    const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
    apply(T, i, { ...m });
    const v = -qs(T, o, -b, -a, d - 1, deadline);
    if (deadline?.aborted) return best;
    if (v > best) best = v;
    if (v > a) a = v;
    if (a >= b) return best;
  }
  return best;
}

export function search(
  S: BoardSnapshot,
  d: number,
  a: number,
  b: number,
  c: Color,
  Z: boolean,
  deadline?: SearchDeadline
): number {
  if (deadline && performance.now() >= deadline.end) {
    deadline.aborted = true;
    return evalB(S, c, false);
  }
  if (d === 0) return Z ? qs(S, c, a, b, 2, deadline) : evalB(S, c, true);

  const o: Color = c === 'w' ? 'b' : 'w';
  const ms: [number, Move, PieceCode | null, number][] = [];
  let best = -INF;

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c) {
      for (const m of pseudo(S, i, false)) {
        const cap = S.b[m.cap !== undefined ? m.cap : m.to];
        if (cap && cap[1] === 'K') return MATE_SCORE + d;
        ms.push([i, m, cap, moveOrderScore(S, i, m)]);
      }
    }
  }

  if (!ms.length) {
    const kingSq = S.b.indexOf(`${c}K` as PieceCode);
    return attacked(S, kingSq, o) ? -(MATE_SCORE + d) : 0;
  }

  ms.sort((x, y) => y[3] - x[3]);

  for (const [i, m] of ms) {
    const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
    apply(T, i, { ...m });
    const v = -search(T, d - 1, -b, -a, o, Z, deadline);
    if (deadline?.aborted) return best === -INF ? evalB(S, c, false) : best;
    if (v > best) best = v;
    if (v > a) a = v;
    if (a >= b) break;
  }
  return best;
}

/* Chesser-specific real-time evaluation adjustment for a candidate root move */
function chesserMoveBonus(
  S: GameState,
  after: BoardSnapshot,
  c: Color,
  from: number,
  m: Move,
  now: number,
  lv: Difficulty
): number {
  const o: Color = c === 'w' ? 'b' : 'w';
  const mover = S.b[from];
  if (!mover) return 0;

  let bonus = 0;
  const moverVal = VAL[mover[1] as PieceType];
  const captured = S.b[m.cap !== undefined ? m.cap : m.to];
  const capVal = captured ? VAL[captured[1] as PieceType] : 0;
  const oppOnCooldown = now < (S.ready[o] || 0);

  // Check if moving delivers check or checkmate
  const oppKingSq = after.b.indexOf(`${o}K` as PieceCode);
  const givesCheck = attacked(after, oppKingSq, c);
  if (givesCheck) {
    if (!canMove(after, o)) {
      return MATE_SCORE + 50; // Immediate checkmate always top priority!
    }
    bonus += lv === 'hard' ? (oppOnCooldown ? 65 : 42) : 25;
  }

  // CRITICAL CHESSER RULE: capturing freezes THAT piece for 1.5s (rcd).
  // Evaluate whether an enemy piece that is NOT deeply recovering can recapture it!
  if (captured && lv !== 'easy') {
    const dest = m.to;
    let canRecapture = false;
    let cheapestRecap = 9999;

    for (let i = 0; i < 64; i++) {
      const ep = after.b[i];
      if (!ep || ep[0] !== o) continue;
      // Discount enemy pieces still recovering for more than 800ms
      const recLeft = (S.rec[i] || 0) - now;
      if (recLeft > 800 && i !== dest) continue;
      if (pseudo(after, i, true).some((em) => em.to === dest)) {
        canRecapture = true;
        const ev = VAL[ep[1] as PieceType];
        const disc = recLeft > 0 ? 1 : 0;
        if (ev + disc < cheapestRecap) cheapestRecap = ev;
      }
    }

    if (canRecapture) {
      const net = capVal - moverVal;
      if (net < 0) {
        // Huge penalty for trapping a high-value piece (e.g., Q takes defended P)
        bonus += Math.round(net * (lv === 'hard' ? 0.95 : 0.7)) - 40;
      } else {
        // Small penalty for locking our piece in recovery on an attacked square
        bonus -= lv === 'hard' ? 18 : 10;
      }
    }
  }

  // Safe tactical bonus: moving an un-recovering piece away from an immediate enemy threat
  const wasAttacked = attacked(S, from, o);
  const nowAttacked = attacked(after, m.to, o);
  if (wasAttacked && !nowAttacked && !captured && moverVal >= 300) {
    bonus += Math.round(moverVal * 0.14);
  }

  // Avoid stepping a piece onto a square attacked by a cheaper enemy piece
  if (!captured && nowAttacked && moverVal >= 320 && lv !== 'easy') {
    let minAttacker = 9999;
    for (let i = 0; i < 64; i++) {
      const ep = after.b[i];
      if (!ep || ep[0] !== o) continue;
      const recLeft = (S.rec[i] || 0) - now;
      if (recLeft > 900) continue;
      if (pseudo(after, i, true).some((em) => em.to === m.to)) {
        minAttacker = Math.min(minAttacker, VAL[ep[1] as PieceType]);
      }
    }
    if (minAttacker < moverVal) {
      bonus -= Math.round((moverVal - minAttacker) * (lv === 'hard' ? 0.45 : 0.25));
    }
  }

  // Reward castling for king safety
  if (m.castle) {
    bonus += 48;
  }

  return bonus;
}

interface ScoredMove {
  from: number;
  to: number;
  score: number;
}

export function aiPick(
  S: GameState,
  c: Color,
  lv: Difficulty
): [number, number] | null {
  const o: Color = c === 'w' ? 'b' : 'w';
  const now = performance.now();
  const legalMoves: [number, Move][] = [];

  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    // Respect Chesser's per-piece capture recovery strictly (never pick a recovering piece)
    if (p && p[0] === c && !((S.rec[i] || 0) > now)) {
      for (const m of legal(S, i)) {
        legalMoves.push([i, m]);
      }
    }
  }

  if (!legalMoves.length) return null;

  const maxDepth: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 3 };
  const budgetMs: Record<Difficulty, number> = { easy: 30, medium: 70, hard: 120 };
  const useQuiesce = lv !== 'easy';
  const targetDepth = maxDepth[lv];
  const deadline: SearchDeadline = { end: now + budgetMs[lv], aborted: false };

  // Pre-sort root moves for fast alpha-beta cutoffs and immediate mate-in-1 detection
  legalMoves.sort((a, b) => moveOrderScore(S, b[0], b[1]) - moveOrderScore(S, a[0], a[1]));

  let bestResults: ScoredMove[] = [];

  // Iterative deepening so even under tight fast time controls we always have a strong legal move
  for (let depth = 1; depth <= targetDepth; depth++) {
    if (depth > 1 && performance.now() >= deadline.end) break;
    deadline.aborted = false;

    const scored: ScoredMove[] = [];
    let alpha = -INF;

    for (const [from, m] of legalMoves) {
      const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
      apply(T, from, { ...m });

      const bonus = chesserMoveBonus(S, T, c, from, m, now, lv);
      if (bonus >= MATE_SCORE) {
        // Guaranteed mate-in-1!
        if (lv === 'easy' && Math.random() > 0.65) {
          scored.push({ from, to: m.to, score: 600 });
          continue;
        }
        return [from, m.to];
      }

      const raw =
        lv === 'easy'
          ? -evalB(T, o, true)
          : -search(
              T,
              depth - 1,
              -INF,
              lv === 'hard' && alpha > -INF ? -alpha + bonus + 120 : INF,
              o,
              useQuiesce,
              deadline
            );

      if (deadline.aborted && depth > 1) break;
      const total = raw + bonus;
      scored.push({ from, to: m.to, score: total });
      if (total > alpha) alpha = total;
    }

    if (scored.length === legalMoves.length && !deadline.aborted) {
      scored.sort((a, b) => b.score - a.score);
      bestResults = scored;
      // Reorder legalMoves for the next deeper iteration (principal variation first)
      if (depth < targetDepth) {
        const orderMap = new Map<string, number>();
        scored.forEach((s, idx) => orderMap.set(`${s.from}-${s.to}`, idx));
        legalMoves.sort(
          (a, b) =>
            (orderMap.get(`${a[0]}-${a[1].to}`) ?? 999) -
            (orderMap.get(`${b[0]}-${b[1].to}`) ?? 999)
        );
      }
    } else if (bestResults.length === 0 && scored.length > 0) {
      scored.sort((a, b) => b.score - a.score);
      bestResults = scored;
    }
  }

  if (!bestResults.length) {
    const fallback = legalMoves[0];
    return [fallback[0], fallback[1].to];
  }

  // Genuine difficulty selection (NOT pure random blunders):
  if (lv === 'hard') {
    // Tiny tie-breaker only among essentially equal top moves (within 4 cp)
    const top = bestResults[0].score;
    const ties = bestResults.filter((m) => top - m.score <= 4);
    const pick = ties[(Math.random() * ties.length) | 0];
    return [pick.from, pick.to];
  }

  if (lv === 'medium') {
    // Picks best move, or a very close tactical alternative (within 22 cp)
    const top = bestResults[0].score;
    const near = bestResults.slice(0, 3).filter((m) => top - m.score <= 22);
    const pick = near[(Math.random() * near.length) | 0];
    return [pick.from, pick.to];
  }

  // Easy: avoids glaring blunders most of the time, picks understandably among top 4 reasonable moves
  const top = bestResults[0].score;
  const pool = bestResults.slice(0, Math.min(4, bestResults.length)).filter((m) => top - m.score <= 180);
  const candidates = pool.length ? pool : bestResults.slice(0, Math.min(2, bestResults.length));
  // Bias toward higher-ranked candidates without playing completely randomly
  const weights = candidates.map((_, idx) => Math.max(1, candidates.length - idx));
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * sum;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return [candidates[i].from, candidates[i].to];
  }
  return [candidates[0].from, candidates[0].to];
}
