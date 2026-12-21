import { apply, legal, type BoardSnapshot } from '../shared/engine';
import type { Color, GameState, PieceCode, PromoPiece } from '../shared/types';
import type { Premove } from './types';

export const MAX_PREMOVES = 5;

export interface ProjectedMoveInfo {
  idx: number; // 1-based sequence number
  from: number;
  to: number;
  piece: PieceCode;
  promo?: PromoPiece;
}

export interface QueueProjection {
  snap: BoardSnapshot;
  moves: ProjectedMoveInfo[];
  vacated: Set<number>; // Real squares whose piece moved away in projection
  ghostAt: Map<number, { piece: PieceCode; idx: number }>; // Projected destination pieces
}

/**
 * Computes a side's projected board AFTER applying their queued premoves in order.
 * Never mutates the real GameState `S`.
 */
export function projectQueue(S: GameState, c: Color, queue: readonly Premove[]): QueueProjection {
  const snap: BoardSnapshot = {
    b: S.b.slice(),
    rights: { ...S.rights },
    ep: S.ep ? { ...S.ep } : null,
  };
  const moves: ProjectedMoveInfo[] = [];
  const vacated = new Set<number>();
  const ghostAt = new Map<number, { piece: PieceCode; idx: number }>();

  for (let i = 0; i < queue.length; i++) {
    const q = queue[i];
    const movingPiece = snap.b[q.from];
    if (!movingPiece || movingPiece[0] !== c) break;

    const leg = legal(snap, q.from).find((m) => m.to === q.to);
    if (!leg) break;

    const m = { ...leg };
    apply(snap, q.from, m, q.promo);
    const landed = snap.b[q.to] ?? movingPiece;

    if (S.b[q.from] && S.b[q.from]?.[0] === c) {
      vacated.add(q.from);
    }
    // Remove ghost if this piece moved onward from an earlier projected square
    ghostAt.delete(q.from);
    ghostAt.set(q.to, { piece: landed, idx: i + 1 });

    moves.push({
      idx: i + 1,
      from: q.from,
      to: q.to,
      piece: landed,
      promo: m.promo,
    });
  }

  return { snap, moves, vacated, ghostAt };
}

/** Returns true if a premove sequence remains legally valid on the projected board. */
export function isProjectedMoveLegal(
  S: GameState,
  c: Color,
  queue: readonly Premove[],
  from: number,
  to: number
): boolean {
  const proj = projectQueue(S, c, queue);
  const p = proj.snap.b[from];
  if (!p || p[0] !== c) return false;
  return legal(proj.snap, from).some((m) => m.to === to);
}
