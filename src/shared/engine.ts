import {
  CastlingRights,
  Color,
  F,
  GameMode,
  GameState,
  Move,
  PieceCode,
  PieceType,
  PromoPiece,
  MoveResult,
  isPromoPiece,
} from './types';

export type BoardSnapshot = Pick<GameState, 'b' | 'rights' | 'ep'>;

export function sqn(i: number): string {
  return F[i & 7] + (8 - (i >> 3));
}

export function freezeDurationForCd(cdMs: number): number {
  if (cdMs <= 500) return 3000;
  if (cdMs <= 1000) return 4000;
  if (cdMs <= 1500) return 5000;
  if (cdMs <= 2000) return 6000;
  return 8000;
}

export function hasNonKingPieces(S: BoardSnapshot, c: Color): boolean {
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c && p[1] !== 'K') return true;
  }
  return false;
}

export function findSafeReprieveSquare(S: BoardSnapshot, c: Color): number {
  const opp: Color = c === 'w' ? 'b' : 'w';
  const kSq = S.b.indexOf(`${c}K` as PieceCode);
  const kr = kSq >= 0 ? kSq >> 3 : c === 'w' ? 7 : 0;
  const kf = kSq >= 0 ? kSq & 7 : 4;

  let bestSq = -1;
  let bestDist = Infinity;

  for (let i = 0; i < 64; i++) {
    if (S.b[i] !== null) continue;
    // Temporarily place King on candidate empty square to test if opponent attacks it
    const tempBoard = S.b.slice();
    if (kSq >= 0) tempBoard[kSq] = null;
    tempBoard[i] = `${c}K` as PieceCode;
    const T: BoardSnapshot = { b: tempBoard, rights: { ...S.rights }, ep: null };
    if (attacked(T, i, opp)) continue;

    const r = i >> 3;
    const f = i & 7;
    const dist = Math.abs(r - kr) + Math.abs(f - kf);
    if (dist < bestDist) {
      bestDist = dist;
      bestSq = i;
    }
  }
  return bestSq;
}

export function resolveSupremeFreezeEnd(
  S: GameState,
  now: number
): 'none' | 'unfrozen' | 'reprieve' | 'ko' | 'stalled' | 'elimination' {
  if (S.status !== 'play' || S.mode !== 'supreme' || !S.supreme?.freeze) return 'none';
  const fz = S.supreme.freeze;
  if (now < fz.until) return 'none';

  const { frozen, attacker, capsAtStart } = fz;
  const capsMade = S.cap[attacker].length - capsAtStart;
  S.supreme.freeze = null;
  S.supreme.dryFreezes = capsMade === 0 ? S.supreme.dryFreezes + 1 : 0;

  // Refresh checks after the freeze window
  const wKingSq = S.b.indexOf('wK');
  const bKingSq = S.b.indexOf('bK');
  S.check.w = attacked(S, wKingSq, 'b');
  S.check.b = attacked(S, bKingSq, 'w');

  // If attacker already eliminated all non-king pieces during freeze
  if (!hasNonKingPieces(S, frozen)) {
    S.status = 'over';
    S.winner = attacker;
    S.why = 'elimination';
    return 'elimination';
  }

  // Prevent infinite zero-capture freeze loops
  if (S.supreme.dryFreezes >= 3) {
    S.status = 'over';
    S.winner = null;
    S.why = 'stalled-siege';
    return 'stalled';
  }

  // If frozen player now has a legal move, simply thaw and resume
  if (canMove(S, frozen)) {
    S.ready[frozen] = Math.min(S.ready[frozen], now);
    return 'unfrozen';
  }

  // Option A: Royal Reprieve — rescue the King to the nearest safe empty square
  const kSq = S.b.indexOf(`${frozen}K` as PieceCode);
  const safeSq = findSafeReprieveSquare(S, frozen);
  if (safeSq < 0) {
    S.status = 'over';
    S.winner = attacker;
    S.why = 'survival-ko';
    return 'ko';
  }

  if (kSq >= 0) S.b[kSq] = null;
  S.b[safeSq] = `${frozen}K` as PieceCode;
  if (frozen === 'w') {
    S.rights.wK = 0;
    S.rights.wQ = 0;
  } else {
    S.rights.bK = 0;
    S.rights.bQ = 0;
  }
  S.check.w = attacked(S, S.b.indexOf('wK'), 'b');
  S.check.b = attacked(S, S.b.indexOf('bK'), 'w');
  S.ready[frozen] = Math.min(S.ready[frozen], now);
  S.supreme.reprieves[frozen]++;
  S.supreme.graceUntil[frozen] = now + S.cd;
  S.supreme.lastReprieve = { c: frozen, from: kSq, to: safeSq, at: now };
  return 'reprieve';
}

export function fresh(now: number, cd: number, mode: GameMode = 'classic'): GameState {
  const b: (PieceCode | null)[] = Array(64).fill(null);
  const bk: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  for (let c = 0; c < 8; c++) {
    b[c] = `b${bk[c]}` as PieceCode;
    b[8 + c] = 'bP';
    b[48 + c] = 'wP';
    b[56 + c] = `w${bk[c]}` as PieceCode;
  }
  const state: GameState = {
    b,
    rights: { wK: 1, wQ: 1, bK: 1, bQ: 1 },
    ep: null,
    ready: { w: 0, b: 0 },
    cd,
    rec: {},
    rcd: 1500,
    cap: { w: [], b: [] },
    hist: [],
    status: 'play',
    winner: null,
    check: { w: false, b: false },
    checks: { w: 0, b: 0 },
    sel: { w: null, b: null },
    selAt: { w: 0, b: 0 },
    last: [],
    t0: now,
    noProgress: 0,
    posCounts: {},
    mode,
    ...(mode === 'supreme'
      ? {
          supreme: {
            freeze: null,
            dryFreezes: 0,
            freezesCount: { w: 0, b: 0 },
            reprieves: { w: 0, b: 0 },
            graceUntil: { w: 0, b: 0 },
            lastReprieve: null,
          },
        }
      : {}),
  };
  const key = positionKey(state);
  state.posCounts![key] = 1;
  return state;
}

export function positionKey(S: BoardSnapshot): string {
  const board = S.b.map((p) => p ?? '.').join('');
  const rights = `${S.rights.wK}${S.rights.wQ}${S.rights.bK}${S.rights.bQ}`;
  const ep = S.ep ? `${S.ep.to}${S.ep.c}` : '-';
  return `${board}|${rights}|${ep}`;
}

export function isInsufficientMaterial(S: BoardSnapshot): boolean {
  const minors: { c: Color; t: 'B' | 'N'; sq: number }[] = [];
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (!p) continue;
    const t = p[1] as PieceType;
    if (t === 'K') continue;
    if (t === 'P' || t === 'R' || t === 'Q') return false;
    minors.push({ c: p[0] as Color, t, sq: i });
    if (minors.length > 2) return false;
  }
  // K vs K, K+B vs K, or K+N vs K
  if (minors.length <= 1) return true;
  // K+B vs K+B on same-colored squares cannot produce checkmate
  const [a, b] = minors;
  if (a.t === 'B' && b.t === 'B' && a.c !== b.c) {
    const colorA = ((a.sq >> 3) + (a.sq & 7)) & 1;
    const colorB = ((b.sq >> 3) + (b.sq & 7)) & 1;
    return colorA === colorB;
  }
  return false;
}

export function formatEndReason(why?: string): string {
  switch (why) {
    case 'mate':
      return 'Checkmate — king has no legal escape.';
    case 'resign':
      return 'Victory by resignation.';
    case 'abandoned':
      return 'Victory by opponent disconnect.';
    case 'king-captured':
      return 'King removed from the board.';
    case 'kings-removed':
      return 'Draw — both kings were removed from the board.';
    case 'stale':
      return 'Stalemate — no legal moves remaining.';
    case 'insufficient':
      return 'Draw — insufficient material to deliver checkmate.';
    case 'repetition':
      return 'Draw — same board position repeated three times.';
    case 'fifty-move':
      return 'Draw — 100 consecutive moves without a capture or pawn move.';
    case 'elimination':
      return 'Total Elimination — every opposing non-king piece captured!';
    case 'survival-ko':
      return 'Survival Knockout — no safe square left for Royal Reprieve!';
    case 'stalled-siege':
      return 'Draw — 3 consecutive freezes ended with zero captures.';
    default:
      return 'Match ended in a draw.';
  }
}

export function evaluateGameEnd(S: GameState, now = 0): boolean {
  if (S.status === 'over') return true;

  // 1. King presence safety net (guarantees game can never hang with missing kings)
  const wKingSq = S.b.indexOf('wK');
  const bKingSq = S.b.indexOf('bK');
  if (wKingSq < 0 && bKingSq < 0) {
    S.status = 'over';
    S.winner = null;
    S.why = 'kings-removed';
    return true;
  }
  if (wKingSq < 0 || bKingSq < 0) {
    S.status = 'over';
    S.winner = wKingSq >= 0 ? 'w' : 'b';
    S.why = 'king-captured';
    return true;
  }

  // 2. Refresh check flags
  for (const k of ['w', 'b'] as const) {
    S.check[k] = attacked(S, k === 'w' ? wKingSq : bKingSq, k === 'w' ? 'b' : 'w');
  }

  // 2b. Survival Mode (CHESSER SUPREME) special end & freeze rules
  if (S.mode === 'supreme' && S.supreme) {
    const wHas = hasNonKingPieces(S, 'w');
    const bHas = hasNonKingPieces(S, 'b');
    if (!wHas && !bHas) {
      S.supreme.freeze = null;
      S.status = 'over';
      S.winner = null;
      S.why = 'insufficient';
      return true;
    }
    if (!bHas) {
      S.supreme.freeze = null;
      S.status = 'over';
      S.winner = 'w';
      S.why = 'elimination';
      return true;
    }
    if (!wHas) {
      S.supreme.freeze = null;
      S.status = 'over';
      S.winner = 'b';
      S.why = 'elimination';
      return true;
    }

    // While a freeze window is active, don't trigger another freeze or stalemate
    if (S.supreme.freeze) return false;

    const wCanMove = canMove(S, 'w');
    const bCanMove = canMove(S, 'b');
    const triggerFreeze = (frozen: Color, attacker: Color, kingSq: number): void => {
      const durMs = freezeDurationForCd(S.cd);
      S.supreme!.freeze = {
        frozen,
        attacker,
        until: now + durMs,
        durMs,
        capsAtStart: S.cap[attacker].length,
        kingSq,
      };
      S.supreme!.freezesCount[attacker]++;
    };

    if (!wCanMove && S.check.w && now >= S.supreme.graceUntil.w) {
      triggerFreeze('w', 'b', wKingSq);
      return false;
    }
    if (!bCanMove && S.check.b && now >= S.supreme.graceUntil.b) {
      triggerFreeze('b', 'w', bKingSq);
      return false;
    }
    if ((!wCanMove && !S.check.w) || (!bCanMove && !S.check.b)) {
      S.status = 'over';
      S.winner = null;
      S.why = 'stale';
      return true;
    }

    if (S.posCounts) {
      const key = positionKey(S);
      if ((S.posCounts[key] || 0) >= 3) {
        S.status = 'over';
        S.winner = null;
        S.why = 'repetition';
        return true;
      }
    }
    if ((S.noProgress || 0) >= 100) {
      S.status = 'over';
      S.winner = null;
      S.why = 'fifty-move';
      return true;
    }
    return false;
  }

  // 3. Checkmate first (prioritized over stalemate), then stalemate
  const wCanMove = canMove(S, 'w');
  const bCanMove = canMove(S, 'b');
  if (!wCanMove && S.check.w) {
    S.status = 'over';
    S.winner = 'b';
    S.why = 'mate';
    return true;
  }
  if (!bCanMove && S.check.b) {
    S.status = 'over';
    S.winner = 'w';
    S.why = 'mate';
    return true;
  }
  if (!wCanMove || !bCanMove) {
    S.status = 'over';
    S.winner = null;
    S.why = 'stale';
    return true;
  }

  // 4. Mathematically forced insufficient material
  if (isInsufficientMaterial(S)) {
    S.status = 'over';
    S.winner = null;
    S.why = 'insufficient';
    return true;
  }

  // 5. Threefold repetition (board + castling rights + en passant state)
  if (S.posCounts) {
    const key = positionKey(S);
    if ((S.posCounts[key] || 0) >= 3) {
      S.status = 'over';
      S.winner = null;
      S.why = 'repetition';
      return true;
    }
  }

  // 6. 100 consecutive quiet moves (no capture and no pawn move)
  if ((S.noProgress || 0) >= 100) {
    S.status = 'over';
    S.winner = null;
    S.why = 'fifty-move';
    return true;
  }

  return false;
}

export function attacked(S: BoardSnapshot, sq: number, by: Color): boolean {
  if (sq < 0) return false;
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === by && pseudo(S, i, true).some((m) => m.to === sq)) {
      return true;
    }
  }
  return false;
}

export function pseudo(S: BoardSnapshot, i: number, atk = false): Move[] {
  const b = S.b;
  const p = b[i];
  if (!p) return [];
  const c = p[0] as Color;
  const t = p[1] as PieceType;
  const o: Color = c === 'w' ? 'b' : 'w';
  const r = i >> 3;
  const f = i & 7;
  const out: Move[] = [];

  const add = (rr: number, ff: number): boolean => {
    if (rr < 0 || rr > 7 || ff < 0 || ff > 7) return false;
    const j = rr * 8 + ff;
    const q = b[j];
    if (q && q[0] === c) return false;
    out.push({ to: j });
    return !q;
  };

  if (t === 'P') {
    const d = c === 'w' ? -1 : 1;
    for (const df of [-1, 1]) {
      const rr = r + d;
      const ff = f + df;
      if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
      const j = rr * 8 + ff;
      const q = b[j];
      if (atk) {
        out.push({ to: j });
        continue;
      }
      if (q && q[0] !== c) {
        out.push({ to: j, cap: j });
      } else if (!q && S.ep && S.ep.to === j && S.ep.c !== c) {
        out.push({ to: j, cap: S.ep.pawn });
      }
    }
    if (!atk && r + d >= 0 && r + d < 8) {
      const j = (r + d) * 8 + f;
      if (!b[j]) {
        out.push({ to: j });
        if (r === (c === 'w' ? 6 : 1) && !b[j + d * 8]) {
          out.push({ to: j + d * 8, dbl: 1 });
        }
      }
    }
    return out;
  }

  if (t === 'N') {
    const jumps: readonly [number, number][] = [
      [1, 2],
      [2, 1],
      [-1, 2],
      [-2, 1],
      [1, -2],
      [2, -1],
      [-1, -2],
      [-2, -1],
    ];
    for (const [x, y] of jumps) add(r + x, f + y);
    return out;
  }

  if (t === 'K') {
    for (let x = -1; x < 2; x++) {
      for (let y = -1; y < 2; y++) {
        if (x || y) add(r + x, f + y);
      }
    }
    const h = c === 'w' ? 60 : 4;
    if (!atk && i === h && !attacked(S, h, o)) {
      const kRight: keyof CastlingRights = c === 'w' ? 'wK' : 'bK';
      const qRight: keyof CastlingRights = c === 'w' ? 'wQ' : 'bQ';
      if (
        S.rights[kRight] &&
        !b[h + 1] &&
        !b[h + 2] &&
        b[h + 3] === (`${c}R` as PieceCode) &&
        !attacked(S, h + 1, o) &&
        !attacked(S, h + 2, o)
      ) {
        out.push({ to: h + 2, castle: 'K' });
      }
      if (
        S.rights[qRight] &&
        !b[h - 1] &&
        !b[h - 2] &&
        !b[h - 3] &&
        b[h - 4] === (`${c}R` as PieceCode) &&
        !attacked(S, h - 1, o) &&
        !attacked(S, h - 2, o)
      ) {
        out.push({ to: h - 2, castle: 'Q' });
      }
    }
    return out;
  }

  const dirs: [number, number][] = [];
  if (t !== 'B') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  if (t !== 'R') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  for (const [x, y] of dirs) {
    for (let k = 1; k < 8 && add(r + x * k, f + y * k); k++) {
      // ray continues while squares are empty
    }
  }
  return out;
}

export function apply(
  S: BoardSnapshot,
  i: number,
  m: Move,
  promo?: PromoPiece
): PieceCode | null {
  const b = S.b;
  const p = b[i];
  if (!p) return null;
  const c = p[0] as Color;
  const cs = m.cap !== undefined ? m.cap : m.to;
  const cp = b[cs];
  b[cs] = null;
  b[m.to] = p;
  b[i] = null;

  if (m.castle === 'K') {
    b[m.to - 1] = b[m.to + 1];
    b[m.to + 1] = null;
  } else if (m.castle === 'Q') {
    b[m.to + 1] = b[m.to - 2];
    b[m.to - 2] = null;
  }

  if (p[1] === 'K') {
    if (c === 'w') {
      S.rights.wK = 0;
      S.rights.wQ = 0;
    } else {
      S.rights.bK = 0;
      S.rights.bQ = 0;
    }
  }

  const rk: Partial<Record<number, keyof CastlingRights>> = {
    63: 'wK',
    56: 'wQ',
    7: 'bK',
    0: 'bQ',
  };
  const kFrom = rk[i];
  if (kFrom) S.rights[kFrom] = 0;
  const kTo = rk[m.to];
  if (kTo) S.rights[kTo] = 0;

  if (p[1] === 'P' && (m.to < 8 || m.to > 55)) {
    const pr: PromoPiece = isPromoPiece(promo) ? promo : 'Q';
    b[m.to] = `${c}${pr}` as PieceCode;
    m.promo = pr;
  }

  S.ep = m.dbl ? { to: (i + m.to) / 2, pawn: m.to, c } : null;
  return cp;
}

export function legal(S: BoardSnapshot, i: number): Move[] {
  const p = S.b[i];
  if (!p) return [];
  const c = p[0] as Color;
  const o: Color = c === 'w' ? 'b' : 'w';
  return pseudo(S, i, false).filter((m) => {
    const tg = S.b[m.cap !== undefined ? m.cap : m.to];
    if (tg && tg[1] === 'K') return false;
    const T: BoardSnapshot = { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep };
    apply(T, i, { ...m });
    return !attacked(T, T.b.indexOf(`${c}K` as PieceCode), o);
  });
}

export function canMove(S: BoardSnapshot, c: Color): boolean {
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c && legal(S, i).length > 0) return true;
  }
  return false;
}

export function tryMove(
  S: GameState,
  c: Color,
  from: number,
  to: number,
  now: number,
  promo?: PromoPiece
): MoveResult {
  if (S.status !== 'play') return { ok: false, why: 'over' };
  if (S.mode === 'supreme' && S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until) {
    return { ok: false, why: 'frozen', left: S.supreme.freeze.until - now };
  }
  const p = S.b[from];
  if (!p || p[0] !== c) return { ok: false, why: 'piece' };
  if (now < S.ready[c]) return { ok: false, why: 'cooldown', left: S.ready[c] - now };
  if ((S.rec[from] || 0) > now) {
    return { ok: false, why: 'recovering', left: S.rec[from] - now };
  }
  const m0 = legal(S, from).find((m) => m.to === to);
  if (!m0) return { ok: false, why: 'illegal' };

  const m: Move = { ...m0 };
  const cp = apply(S, from, m, promo);

  S.ready[c] = now + S.cd;
  delete S.rec[from];
  if (cp) S.rec[to] = now + S.rcd;

  S.hist.push({
    c,
    t: p[1] as PieceType,
    from: sqn(from),
    to: sqn(to),
    at: now - S.t0,
    cap: cp ? (cp[1] as PieceType) : null,
    promo: m.promo,
    castle: m.castle,
  });
  S.last = [from, to];
  if (cp) S.cap[c].push(cp);

  const opp: Color = c === 'w' ? 'b' : 'w';
  const prevOppChk = S.check[opp];
  for (const k of ['w', 'b'] as const) {
    S.check[k] = attacked(S, S.b.indexOf(`${k}K` as PieceCode), k === 'w' ? 'b' : 'w');
  }
  if (!prevOppChk && S.check[opp]) {
    S.checks[c]++;
  }

  // Track no-progress counter & position repetition counts
  if (cp || p[1] === 'P') {
    S.noProgress = 0;
  } else {
    S.noProgress = (S.noProgress || 0) + 1;
  }
  if (!S.posCounts) S.posCounts = {};
  const pk = positionKey(S);
  S.posCounts[pk] = (S.posCounts[pk] || 0) + 1;

  evaluateGameEnd(S, now);

  return { ok: true };
}

export function runSelfTest(
  aiMatePicker?: (state: GameState) => [number, number] | null
): [string, boolean][] {
  const R: [string, boolean][] = [];
  const ck = (n: string, v: unknown) => R.push([n, Boolean(v)]);

  let T = fresh(0, 1000);
  ck('0.0s White e2->e4 accepted', tryMove(T, 'w', 52, 36, 0).ok);
  ck('0.2s Black e7->e5 accepted (independent cooldown)', tryMove(T, 'b', 12, 28, 200).ok);
  ck('0.5s White second move rejected during cooldown', !tryMove(T, 'w', 62, 45, 500).ok);
  ck('0.7s Black second move rejected during cooldown', !tryMove(T, 'b', 6, 21, 700).ok);
  ck('1.0s White moves again', tryMove(T, 'w', 62, 45, 1000).ok);
  ck('1.2s Black moves again', tryMove(T, 'b', 1, 18, 1200).ok);
  ck('Rejected attempts do not extend cooldown', T.ready.w === 2000);

  T = fresh(0, 1000);
  ck('Illegal move rejected', !tryMove(T, 'w', 52, 20, 0).ok);
  ck('Illegal move does not start cooldown', tryMove(T, 'w', 52, 36, 1).ok);
  ck('Cannot move enemy pieces', !tryMove(T, 'w', 12, 28, 5000).ok);

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[7] = 'bK';
  T.b[14] = 'bP';
  T.b[15] = 'bP';
  T.b[56] = 'wR';
  if (aiMatePicker) {
    const mv = aiMatePicker(T);
    ck('Hard AI finds mate in one (Ra8#)', mv && mv[0] === 56 && mv[1] === 0);
  }
  ck(
    'Back-rank checkmate ends game, White wins',
    tryMove(T, 'w', 56, 0, 0).ok && T.status === 'over' && T.winner === 'w' && T.why === 'mate'
  );
  ck('No moves accepted after game over', !tryMove(T, 'b', 14, 22, 9999).ok);

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[1] = 'bK';
  T.b[4] = 'bR';
  T.b[48] = 'wP';
  T.b[24] = 'wR';
  T.b[7] = 'wQ';
  for (const k of ['w', 'b'] as const) {
    T.check[k] = attacked(T, T.b.indexOf(`${k}K` as PieceCode), k === 'w' ? 'b' : 'w');
  }
  ck('Check detected on White king', T.check.w);
  ck('In check: unrelated pawn rejected', !tryMove(T, 'w', 48, 40, 0).ok);
  ck('In check: block with rook allowed', legal(T, 24).some((m) => m.to === 28));
  ck('In check: unrelated rook move rejected', !legal(T, 24).some((m) => m.to === 25));
  ck('In check: capturing attacker allowed', legal(T, 7).some((m) => m.to === 4));
  ck('In check: king may step to safety', legal(T, 60).some((m) => m.to === 59));
  ck('Opponent keeps moving while White in check', tryMove(T, 'b', 1, 9, 0).ok);

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[4] = 'bK';
  T.b[56] = 'wR';
  T.b[40] = 'bP';
  ck('Capture accepted', tryMove(T, 'w', 56, 40, 0).ok);
  ck('Opponent unaffected by capture recovery', tryMove(T, 'b', 4, 5, 100).ok);
  ck('Capturing piece still recovering at 1.0s', !tryMove(T, 'w', 40, 32, 1000).ok);
  ck('Other White pieces move at 1.0s', tryMove(T, 'w', 60, 59, 1000).ok);
  ck('Recovered piece moves after 1.5s', tryMove(T, 'w', 40, 32, 2000).ok);

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[4] = 'bK';
  T.b[8] = 'wP';
  ck('Pawn underpromotion to Knight supported', tryMove(T, 'w', 8, 0, 0, 'N').ok && T.b[0] === 'wN');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[63] = 'wR';
  T.b[4] = 'bK';
  ck('Kingside castling works', tryMove(T, 'w', 60, 62, 0).ok && T.b[62] === 'wK' && T.b[61] === 'wR');

  // Phase 5: King safety termination & draw detection
  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wQ';
  T.b[4] = 'bR';
  ck('Both kings missing triggers immediate draw', evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'kings-removed');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[4] = 'bR';
  ck('One king missing awards win to remaining king', evaluateGameEnd(T) && T.status === 'over' && T.winner === 'w' && T.why === 'king-captured');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[4] = 'bK';
  ck('K vs K triggers insufficient material draw', evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'insufficient');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[58] = 'wB'; // c1 (dark)
  T.b[4] = 'bK';
  T.b[5] = 'bB'; // f8 (dark square, same color as c1)
  ck('Same-color bishops K+B vs K+B draws', evaluateGameEnd(T) && T.why === 'insufficient');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[58] = 'wB'; // c1 (dark)
  T.b[4] = 'bK';
  T.b[2] = 'bB'; // c8 (light)
  ck('Opposite-color bishops K+B vs K+B continues', !evaluateGameEnd(T) && T.status === 'play');

  T = fresh(0, 1000);
  T.b.fill(null);
  T.b[60] = 'wK';
  T.b[48] = 'wP';
  T.b[4] = 'bK';
  ck('K+P vs K continues (not a draw)', !evaluateGameEnd(T) && T.status === 'play');

  T = fresh(0, 1000);
  // Repeat start position via Ng1-f3 and Nf3-g1 twice
  tryMove(T, 'w', 62, 45, 0);
  tryMove(T, 'w', 45, 62, 1000);
  tryMove(T, 'w', 62, 45, 2000);
  tryMove(T, 'w', 45, 62, 3000);
  ck('Threefold position repetition triggers draw', T.status === 'over' && T.winner === null && T.why === 'repetition');

  T = fresh(0, 1000);
  T.noProgress = 100;
  ck('100 quiet moves triggers draw', evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'fifty-move');

  return R;
}
