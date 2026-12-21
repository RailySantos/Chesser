import type { AtmospherePhase } from './atmosphere';
import type { Color, GameEndReason, GameMode, GameState, PieceCode, PieceType } from './types';
import { MAT } from './types';

export type ReplayEventTag = 'check' | 'freeze' | 'reprieve' | 'promo' | 'combo' | 'end';

export interface ReplayFrame {
  step: number;
  at: number;
  kind: 'start' | 'move' | 'reprieve';
  board: string; // 128-char lossless encoding (2 chars per square: '--' or PieceCode)
  c: Color | null;
  from: number | null;
  to: number | null;
  label: string;
  cap: PieceType | null;
  capsW: number;
  capsB: number;
  matW: number;
  matB: number;
  checkW: boolean;
  checkB: boolean;
  cdLeftW: number;
  cdLeftB: number;
  recCount: number;
  atmo: AtmospherePhase;
  eventTag?: ReplayEventTag;
  eventText?: string;
}

export interface MatchReplayRecord {
  id: string;
  white: string;
  black: string;
  mySide: Color;
  mode: GameMode;
  modeLabel: string;
  cdMs: number;
  winner: Color | null;
  why?: GameEndReason | string;
  durMs: number;
  ts: number;
  eloDelta: number | null;
  frames: ReplayFrame[];
}

export function encodeBoard(b: (PieceCode | null)[]): string {
  let out = '';
  for (let i = 0; i < 64; i++) {
    out += b[i] ?? '--';
  }
  return out;
}

export function decodeBoard(encoded: string): (PieceCode | null)[] {
  const out: (PieceCode | null)[] = Array(64).fill(null);
  for (let i = 0; i < 64; i++) {
    const tok = encoded.slice(i * 2, i * 2 + 2);
    out[i] = tok.length === 2 && tok !== '--' ? (tok as PieceCode) : null;
  }
  return out;
}

function boardMat(b: (PieceCode | null)[]): { w: number; b: number } {
  let w = 0;
  let bl = 0;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p) continue;
    const v = MAT[p[1] as PieceType] || 0;
    if (p[0] === 'w') w += v;
    else bl += v;
  }
  return { w, b: bl };
}

export function createInitialReplayFrame(S: GameState): ReplayFrame {
  const m = boardMat(S.b);
  return {
    step: 0,
    at: 0,
    kind: 'start',
    board: encodeBoard(S.b),
    c: null,
    from: null,
    to: null,
    label: 'Initial Position',
    cap: null,
    capsW: 0,
    capsB: 0,
    matW: m.w,
    matB: m.b,
    checkW: false,
    checkB: false,
    cdLeftW: 0,
    cdLeftB: 0,
    recCount: 0,
    atmo: 'calm',
  };
}

export function captureReplayFrame(
  S: GameState,
  opts: {
    step: number;
    now: number;
    kind: 'move' | 'reprieve';
    c: Color;
    from: number;
    to: number;
    label: string;
    cap?: PieceType | null;
    atmo: AtmospherePhase;
    eventTag?: ReplayEventTag;
    eventText?: string;
  }
): ReplayFrame {
  const m = boardMat(S.b);
  const recCount = Object.values(S.rec).filter((t) => t > opts.now).length;
  return {
    step: opts.step,
    at: Math.max(0, Math.round(opts.now - S.t0)),
    kind: opts.kind,
    board: encodeBoard(S.b),
    c: opts.c,
    from: opts.from,
    to: opts.to,
    label: opts.label,
    cap: opts.cap ?? null,
    capsW: S.cap.w.length,
    capsB: S.cap.b.length,
    matW: m.w,
    matB: m.b,
    checkW: !!S.check.w,
    checkB: !!S.check.b,
    cdLeftW: Math.max(0, Math.round((S.ready.w || 0) - opts.now)),
    cdLeftB: Math.max(0, Math.round((S.ready.b || 0) - opts.now)),
    recCount,
    atmo: opts.atmo,
    eventTag: opts.eventTag,
    eventText: opts.eventText,
  };
}

export function clampReplayStep(record: MatchReplayRecord, idx: number): number {
  if (!record.frames.length) return 0;
  return Math.max(0, Math.min(record.frames.length - 1, Math.floor(idx)));
}
