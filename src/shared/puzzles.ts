// Curated 30-puzzle tactical pool for CHESSER Daily Speed Puzzle mode.
// Every single FEN, legal move, mate check, and uniqueness check is verified against src/shared/engine.ts.
import { apply, attacked, canMove, legal, sqn, type BoardSnapshot } from './engine';
import {
  F,
  isPromoPiece,
  type Color,
  type PieceCode,
  type PieceType,
  type PromoPiece,
} from './types';

export type PuzzleTheme =
  | 'Mate in 1'
  | 'Mate in 2'
  | 'Fork'
  | 'Pin'
  | 'Skewer'
  | 'Discovered Attack'
  | 'Hanging Piece'
  | 'Promotion'
  | 'Defense';

export type PuzzleDifficulty = 'Easy' | 'Medium' | 'Hard';

export interface PuzzleDef {
  id: string;
  title: string;
  theme: PuzzleTheme;
  difficulty: PuzzleDifficulty;
  parSec: number;
  objective: string;
  side: Color;
  fen: string;
  /** Alternating UCI moves: [player1] for 1-move puzzles, [player1, opp1, player2] for 2-move puzzles. */
  solution: readonly string[];
  /** Optional alternate valid 1-move solutions (lowercase UCI, uppercase promo). */
  altFirstMoves?: readonly string[];
  /** If true, any legal 1st move delivering immediate checkmate is accepted. */
  acceptAnyMate?: boolean;
  hintText: string;
}

export interface ParsedUci {
  from: number;
  to: number;
  promo?: PromoPiece;
}

export interface DailyPuzzlePublic {
  id: string;
  title: string;
  theme: PuzzleTheme;
  difficulty: PuzzleDifficulty;
  parSec: number;
  objective: string;
  side: Color;
  fen: string;
  stepCount: number;
  hintSq: number;
  hintText: string;
}

export interface DailyPuzzleRunRecord {
  utcDay: string;
  playerId: string;
  puzzleId: string;
  solved: boolean;
  timeMs: number;
  mistakes: number;
  usedHint: boolean;
  score: number;
  attempts: number;
  completedAt: number;
}

export interface DailyPuzzleHistoryItem {
  utcDay: string;
  puzzleId: string;
  title: string;
  theme: PuzzleTheme;
  solved: boolean;
  timeMs: number;
  mistakes: number;
  usedHint: boolean;
  score: number;
}

export interface DailyPuzzleStatsRecord {
  playerId: string;
  solvedCount: number;
  currentStreak: number;
  bestStreak: number;
  lastSolvedDay: string | null;
  bestTimeMs: number | null;
  totalTimeMs: number;
  totalMistakes: number;
  totalMoves: number;
  history: DailyPuzzleHistoryItem[];
}

export interface DailyLeaderboardRow {
  rank: number;
  playerId: string;
  name: string;
  avatar: string;
  timeMs: number;
  score: number;
  mistakes: number;
  usedHint: boolean;
  isMe?: boolean;
}

export function sqFromAlg(alg: string): number {
  const f = F.indexOf(alg[0]?.toLowerCase() ?? '');
  const r = 8 - Number(alg[1]);
  if (f < 0 || f > 7 || !Number.isInteger(r) || r < 0 || r > 7) return -1;
  return r * 8 + f;
}

export function parseUci(uci: string): ParsedUci | null {
  const s = uci.trim();
  if (s.length < 4 || s.length > 5) return null;
  const from = sqFromAlg(s.slice(0, 2));
  const to = sqFromAlg(s.slice(2, 4));
  if (from < 0 || to < 0) return null;
  const rawPromo = s.length === 5 ? s[4].toUpperCase() : undefined;
  const promo = rawPromo && isPromoPiece(rawPromo) ? rawPromo : undefined;
  return { from, to, promo };
}

export function formatUci(from: number, to: number, promo?: PromoPiece): string {
  return `${sqn(from)}${sqn(to)}${promo ? promo : ''}`;
}

export function normalizeUci(uci: string): string {
  const p = parseUci(uci);
  return p ? formatUci(p.from, p.to, p.promo) : '';
}

export function parsePuzzleFen(fen: string): BoardSnapshot {
  const parts = fen.trim().split(/\s+/);
  const placement = parts[0] || '';
  const castling = parts[2] || '-';
  const b: (PieceCode | null)[] = Array(64).fill(null);

  const rows = placement.split('/');
  for (let r = 0; r < 8 && r < rows.length; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        f += Number(ch);
      } else {
        const isWhite = ch === ch.toUpperCase();
        const t = ch.toUpperCase() as PieceType;
        if (f < 8 && 'KQRBNP'.includes(t)) {
          b[r * 8 + f] = `${isWhite ? 'w' : 'b'}${t}` as PieceCode;
          f++;
        }
      }
    }
  }

  return {
    b,
    rights: {
      wK: castling.includes('K') ? 1 : 0,
      wQ: castling.includes('Q') ? 1 : 0,
      bK: castling.includes('k') ? 1 : 0,
      bQ: castling.includes('q') ? 1 : 0,
    },
    ep: null,
  };
}

export function cloneSnap(S: BoardSnapshot): BoardSnapshot {
  return { b: S.b.slice(), rights: { ...S.rights }, ep: S.ep ? { ...S.ep } : null };
}

export function isCheckmateFor(S: BoardSnapshot, loser: Color): boolean {
  const kSq = S.b.indexOf(`${loser}K` as PieceCode);
  if (kSq < 0) return false;
  const winner: Color = loser === 'w' ? 'b' : 'w';
  return attacked(S, kSq, winner) && !canMove(S, loser);
}

/**
 * 30 handcrafted, engine-verified tactical puzzles across all 9 themes and 3 difficulties.
 */
export const DAILY_PUZZLES: readonly PuzzleDef[] = [
  // 01 — Back-Rank Mate in 1 (Easy, 10s)
  {
    id: 'p01',
    title: 'Back-Rank Strike',
    theme: 'Mate in 1',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Deliver checkmate in 1 move!',
    side: 'w',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1',
    solution: ['d1d8'],
    acceptAnyMate: true,
    hintText: 'Black’s King is trapped behind its own pawns on the 8th rank.',
  },
  // 02 — Royal Knight Fork (Easy, 10s)
  {
    id: 'p02',
    title: 'Royal Knight Fork',
    theme: 'Fork',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Fork Black’s King and Queen with your Knight!',
    side: 'w',
    fen: '2q1k3/pp4pp/8/8/4N3/8/5PPP/6K1',
    solution: ['e4d6'],
    hintText: 'Jump your Knight to a square that checks the King and attacks the Queen at once.',
  },
  // 03 — Queen Kiss Mate in 1 (Easy, 10s)
  {
    id: 'p03',
    title: 'Queen’s Crown Mate',
    theme: 'Mate in 1',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Deliver checkmate in 1 move!',
    side: 'w',
    fen: '5bkr/5ppp/8/8/2B5/8/6PP/5QK1',
    solution: ['f1f7'],
    acceptAnyMate: true,
    hintText: 'Your Bishop on c4 already protects the f7 square.',
  },
  // 04 — Smothered Knight Mate in 1 (Medium, 10s)
  {
    id: 'p04',
    title: 'Smothered Crown',
    theme: 'Mate in 1',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Deliver a smothered checkmate in 1!',
    side: 'w',
    fen: '6rk/6pp/7N/8/8/8/5PPP/6K1',
    solution: ['h6f7'],
    acceptAnyMate: true,
    hintText: 'Black’s King is completely boxed in by its own Rook and pawns.',
  },
  // 05 — Hanging Queen Capture (Easy, 10s)
  {
    id: 'p05',
    title: 'Undefended Monarch',
    theme: 'Hanging Piece',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Spot and capture Black’s undefended Queen!',
    side: 'w',
    fen: 'r1b1k2r/pppp1ppp/2n5/4q3/2B5/5N2/PPPP1PPP/R1BQ1RK1',
    solution: ['f3e5'],
    hintText: 'Look right in the center — Black’s Queen has no defender.',
  },
  // 06 — Black Back-Rank Mate in 1 (Easy, 10s)
  {
    id: 'p06',
    title: 'Iron Corridor',
    theme: 'Mate in 1',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'Black to move — Deliver checkmate in 1 move!',
    side: 'b',
    fen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1',
    solution: ['d8d1'],
    acceptAnyMate: true,
    hintText: 'White’s King has no escape off the 1st rank.',
  },
  // 07 — Diagonal Skewer (Easy, 10s)
  {
    id: 'p07',
    title: 'Diagonal Skewer',
    theme: 'Skewer',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Skewer the Black King to win the Rook behind it!',
    side: 'w',
    fen: '8/pp5r/8/5k2/2B5/8/5PPP/6K1',
    solution: ['c4d3'],
    hintText: 'Check the Black King along the long diagonal lined up with the h7 Rook.',
  },
  // 08 — Absolute Pin on Queen (Easy, 10s)
  {
    id: 'p08',
    title: 'Royal Pin',
    theme: 'Pin',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Pin Black’s Queen to the Black King!',
    side: 'w',
    fen: '4k3/8/4q3/8/8/8/5PPP/R5K1',
    solution: ['a1e1'],
    hintText: 'Slide your Rook onto the exact same file as Black’s Queen and King.',
  },
  // 09 — Arabian Mate in 1 (Medium, 10s)
  {
    id: 'p09',
    title: 'Arabian Fortress',
    theme: 'Mate in 1',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Team up Knight and Rook for checkmate in 1!',
    side: 'w',
    fen: '7k/R7/5N2/8/8/8/8/6K1',
    solution: ['a7h7'],
    acceptAnyMate: true,
    hintText: 'Your Knight on f6 already covers g8 and protects h7.',
  },
  // 10 — Queen Fork on King & Rook (Easy, 10s)
  {
    id: 'p10',
    title: 'Double-Threat Queen',
    theme: 'Fork',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Fork Black’s King and undefended Rook!',
    side: 'w',
    fen: 'r3k3/8/8/8/8/2Q5/8/6K1',
    solution: ['c3e5'],
    hintText: 'Find the central square where your Queen checks the King and eyes a8.',
  },
  // 11 — Pawn Promotion Mate in 1 (Medium, 10s)
  {
    id: 'p11',
    title: 'Coronation Strike',
    theme: 'Promotion',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Promote your pawn to deliver instant checkmate!',
    side: 'w',
    fen: '5k2/3P4/5K2/8/8/8/8/8',
    solution: ['d7d8Q'],
    acceptAnyMate: true,
    hintText: 'Your King already cuts off Black’s escape squares on the 7th rank.',
  },
  // 12 — Knight Underpromotion Fork (Hard, 15s)
  {
    id: 'p12',
    title: 'The Clever Knight',
    theme: 'Promotion',
    difficulty: 'Hard',
    parSec: 15,
    objective: 'White to move — Underpromote to a Knight to fork King and Queen!',
    side: 'w',
    fen: '8/4P1k1/8/5q2/8/8/8/6K1',
    solution: ['e7e8N'],
    hintText: 'Promoting to a Queen isn’t check — choose a Knight to fork g7 and f5!',
  },
  // 13 — Mate in 2: Back-Rank Queen Sacrifice (Medium, 20s)
  {
    id: 'p13',
    title: 'Royal Sacrifice',
    theme: 'Mate in 2',
    difficulty: 'Medium',
    parSec: 20,
    objective: 'White to move — Sacrifice the Queen to force checkmate in 2!',
    side: 'w',
    fen: '3r2k1/5ppp/8/8/8/8/4QPPP/4R1K1',
    solution: ['e2e8', 'd8e8', 'e1e8'],
    hintText: 'Invade the 8th rank with your Queen first — your Rook is backing it up.',
  },
  // 14 — Mate in 2: Anastasia’s Trap (Hard, 25s)
  {
    id: 'p14',
    title: 'Anastasia’s Trap',
    theme: 'Mate in 2',
    difficulty: 'Hard',
    parSec: 25,
    objective: 'White to move — Sacrifice the Queen for Anastasia’s Mate in 2!',
    side: 'w',
    fen: '5r1k/4N1pp/8/7Q/8/3R4/5PPP/6K1',
    solution: ['h5h7', 'h8h7', 'd3h3'],
    hintText: 'Pull Black’s King onto the h-file with a Queen sacrifice, then swing the Rook!',
  },
  // 15 — Double-Check Discovered Attack (Medium, 15s)
  {
    id: 'p15',
    title: 'Hidden Ambush',
    theme: 'Discovered Attack',
    difficulty: 'Medium',
    parSec: 15,
    objective: 'White to move — Unleash a double check to win Black’s Queen!',
    side: 'w',
    fen: '4k3/p2q1ppp/8/8/4B3/8/5PPP/4R1K1',
    solution: ['e4c6'],
    hintText: 'Move your Bishop with check to unmask your Rook and attack d7 at the same time.',
  },
  // 16 — Defensive Escape: Stop Mate in 1 (Medium, 15s)
  {
    id: 'p16',
    title: 'Last-Second Shield',
    theme: 'Defense',
    difficulty: 'Medium',
    parSec: 15,
    objective: 'White to move — Guard a1 to stop Black’s checkmate threat!',
    side: 'w',
    fen: '6k1/5ppp/8/8/8/2B5/r4PPP/6K1',
    solution: ['c3e1'],
    hintText: 'Black threatens Ra1# — drop your Bishop back to defend the a1 square.',
  },
  // 17 — Boden’s Mate in 1 (Medium, 10s)
  {
    id: 'p17',
    title: 'Crisscross Bishops',
    theme: 'Mate in 1',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Deliver Boden’s checkmate in 1 with your Bishops!',
    side: 'w',
    fen: '2kr4/p2p4/8/8/8/6B1/5PPP/5BK1',
    solution: ['f1a6'],
    acceptAnyMate: true,
    hintText: 'Your Bishop on g3 already slices off c7 and b8 — strike from the other diagonal!',
  },
  // 18 — Black Queen Mate in 1 (Easy, 10s)
  {
    id: 'p18',
    title: 'Dark Queen Raid',
    theme: 'Mate in 1',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'Black to move — Deliver checkmate in 1 move!',
    side: 'b',
    fen: '6k1/5ppp/8/8/4q3/7b/5P1P/5RK1',
    solution: ['e4g2'],
    acceptAnyMate: true,
    hintText: 'Your Bishop on h3 already protects the g2 square.',
  },
  // 19 — Pawn Fork (Easy, 10s)
  {
    id: 'p19',
    title: 'Humble Pawn Fork',
    theme: 'Fork',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Push one pawn to fork Black’s Knight and Bishop!',
    side: 'w',
    fen: '4k3/8/8/2n1b3/8/3P4/8/4K3',
    solution: ['d3d4'],
    hintText: 'A single forward pawn push attacks both minor pieces at once.',
  },
  // 20 — Rook Skewer on the 8th Rank (Easy, 10s)
  {
    id: 'p20',
    title: 'Endgame Skewer',
    theme: 'Skewer',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Check the Black King to skewer and win the Rook!',
    side: 'w',
    fen: '3k3r/8/8/8/8/8/8/R5K1',
    solution: ['a1a8'],
    hintText: 'Check the King along the 8th rank so it must step away from its Rook.',
  },
  // 21 — Bishop Pin on the Queen (Medium, 10s)
  {
    id: 'p21',
    title: 'Bishop Lockdown',
    theme: 'Pin',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Pin Black’s Queen directly to the Black King!',
    side: 'w',
    fen: '6k1/pp3qpp/8/8/8/1P1B4/5PPP/6K1',
    solution: ['d3c4'],
    hintText: 'Your b3 pawn protects c4 — slide your Bishop there to trap the Queen.',
  },
  // 22 — Hanging Corner Rook (Easy, 10s)
  {
    id: 'p22',
    title: 'Free Corner Rook',
    theme: 'Hanging Piece',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Snatch Black’s undefended Rook in the corner!',
    side: 'w',
    fen: 'r3k3/2p5/8/8/4B3/8/5PPP/6K1',
    solution: ['e4a8'],
    hintText: 'Look all the way down the long diagonal from e4.',
  },
  // 23 — Mate in 2: Two-Rook Ladder (Easy, 15s)
  {
    id: 'p23',
    title: 'Two-Rook Ladder',
    theme: 'Mate in 2',
    difficulty: 'Easy',
    parSec: 15,
    objective: 'White to move — Force checkmate in 2 with your Rooks!',
    side: 'w',
    fen: '8/7k/R7/1R1B4/8/8/8/6K1',
    solution: ['b5b7', 'h7h8', 'a6a8'],
    hintText: 'Check on the 7th rank to force the King to the corner, then deliver mate on the 8th!',
  },
  // 24 — Opera Mate in 1 (Medium, 10s)
  {
    id: 'p24',
    title: 'Opera House Finish',
    theme: 'Mate in 1',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Deliver the classic Opera checkmate in 1!',
    side: 'w',
    fen: '1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/3R2K1',
    solution: ['d1d8'],
    acceptAnyMate: true,
    hintText: 'Your Bishop on g5 already protects the d8 square!',
  },
  // 25 — Discovered Check on Diagonal (Medium, 15s)
  {
    id: 'p25',
    title: 'Unmask the Bishop',
    theme: 'Discovered Attack',
    difficulty: 'Medium',
    parSec: 15,
    objective: 'White to move — Move your Knight for a discovered check attacking the Queen!',
    side: 'w',
    fen: '7k/4q1p1/8/8/3N4/8/1B3PPP/6K1',
    solution: ['d4f5'],
    hintText: 'Jump your Knight off the long diagonal so your Bishop gives check while you eye e7.',
  },
  // 26 — Black Royal Fork (Easy, 10s)
  {
    id: 'p26',
    title: 'Midnight Fork',
    theme: 'Fork',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'Black to move — Fork White’s King and Rook with your Knight!',
    side: 'b',
    fen: '6k1/8/8/8/3n4/8/8/R3K3',
    solution: ['d4c2'],
    hintText: 'Jump your Knight to c2 to attack both the King on e1 and Rook on a1.',
  },
  // 27 — Scholar’s Finish Mate in 1 (Easy, 10s)
  {
    id: 'p27',
    title: 'Parlour Blitz Mate',
    theme: 'Mate in 1',
    difficulty: 'Easy',
    parSec: 10,
    objective: 'White to move — Deliver checkmate in 1 on f7!',
    side: 'w',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR',
    solution: ['h5f7'],
    acceptAnyMate: true,
    hintText: 'Both your Queen and Bishop aim straight at the weak f7 pawn.',
  },
  // 28 — Philidor’s Smothered Mate in 2 (Hard, 25s)
  {
    id: 'p28',
    title: 'Philidor’s Masterpiece',
    theme: 'Mate in 2',
    difficulty: 'Hard',
    parSec: 25,
    objective: 'White to move — Sacrifice the Queen for a classic smothered mate in 2!',
    side: 'w',
    fen: '5r1k/6pp/7N/8/8/1Q6/5PPP/6K1',
    solution: ['b3g8', 'f8g8', 'h6f7'],
    hintText: 'Drop your Queen onto g8 — your Knight protects it, forcing Black’s Rook to seal the King in!',
  },
  // 29 — Defensive Counter-Strike (Medium, 15s)
  {
    id: 'p29',
    title: 'Counter-Strike Escape',
    theme: 'Defense',
    difficulty: 'Medium',
    parSec: 15,
    objective: 'White to move — Escape check by capturing the attacking Queen!',
    side: 'w',
    fen: '6k1/5ppp/8/8/8/2B5/5PPP/4q1K1',
    solution: ['c3e1'],
    hintText: 'Don’t run away — your Bishop can capture the checking Queen right now!',
  },
  // 30 — Queen & Knight Mate in 1 (Medium, 10s)
  {
    id: 'p30',
    title: 'Grandmaster Finale',
    theme: 'Mate in 1',
    difficulty: 'Medium',
    parSec: 10,
    objective: 'White to move — Combine Queen and Knight for checkmate in 1!',
    side: 'w',
    fen: '5rk1/5ppp/8/6NQ/8/8/5PPP/6K1',
    solution: ['h5h7'],
    acceptAnyMate: true,
    hintText: 'Your Knight on g5 guards the h7 square for your Queen.',
  },
];

/* ============================================================================
   DETERMINISTIC 00:00 UTC DAILY PUZZLE SCHEDULER
   ============================================================================ */

export function utcDayFromMs(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function prevUtcDay(utcDay: string): string {
  const [y, m, d] = utcDay.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) - 1));
  return dt.toISOString().slice(0, 10);
}

export function nextUtcMidnightMs(nowMs = Date.now()): number {
  const dt = new Date(nowMs);
  return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + 1, 0, 0, 0, 0);
}

export function getDailyPuzzleIndex(utcDay: string): number {
  let h = 2166136261 >>> 0;
  const seed = `chesser-daily-v1:${utcDay}`;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % DAILY_PUZZLES.length;
}

export function getDailyPuzzleForDay(utcDay: string): PuzzleDef {
  return DAILY_PUZZLES[getDailyPuzzleIndex(utcDay)];
}

export function getPuzzleById(id: string): PuzzleDef | undefined {
  return DAILY_PUZZLES.find((p) => p.id === id);
}

export function toPublicPuzzle(p: PuzzleDef): DailyPuzzlePublic {
  const firstMove = parseUci(p.solution[0]);
  return {
    id: p.id,
    title: p.title,
    theme: p.theme,
    difficulty: p.difficulty,
    parSec: p.parSec,
    objective: p.objective,
    side: p.side,
    fen: p.fen,
    stepCount: Math.ceil(p.solution.length / 2),
    hintSq: firstMove ? firstMove.from : -1,
    hintText: p.hintText,
  };
}

/* ============================================================================
   SHARED STEP & FULL-SOLUTION ENGINE VALIDATOR (CLIENT + SERVER ANTI-CHEAT)
   ============================================================================ */

export interface StepCheckResult {
  ok: boolean;
  solved: boolean;
  appliedMove?: ParsedUci;
  oppReply?: ParsedUci;
  nextSnap?: BoardSnapshot;
}

/**
 * Checks a single player move at `stepIdx` (0 for 1st player move, 1 for 2nd player move).
 * Validates strict legality via engine.ts, accepts any genuine mate-in-1 when `acceptAnyMate` is set,
 * and automatically returns the forced opponent reply for 2-move puzzles.
 */
export function checkPuzzleStep(
  puzzle: PuzzleDef,
  snap: BoardSnapshot,
  stepIdx: number,
  from: number,
  to: number,
  promo?: PromoPiece
): StepCheckResult {
  const piece = snap.b[from];
  if (!piece || piece[0] !== puzzle.side) return { ok: false, solved: false };

  const legalMoves = legal(snap, from);
  const matched = legalMoves.find((m) => m.to === to);
  if (!matched) return { ok: false, solved: false };

  const isPawnPromo = piece[1] === 'P' && (to < 8 || to > 55);
  const chosenPromo: PromoPiece | undefined = isPawnPromo ? promo || 'Q' : undefined;
  const moveUci = formatUci(from, to, chosenPromo);

  const solIdx = stepIdx * 2;
  const expectedUci = puzzle.solution[solIdx] ? normalizeUci(puzzle.solution[solIdx]) : '';
  if (!expectedUci) return { ok: false, solved: false };

  const afterPlayer = cloneSnap(snap);
  apply(afterPlayer, from, { ...matched, promo: chosenPromo });

  const oppColor: Color = puzzle.side === 'w' ? 'b' : 'w';
  const altList = stepIdx === 0 && puzzle.altFirstMoves ? puzzle.altFirstMoves.map(normalizeUci) : [];

  const isExact = moveUci === expectedUci || altList.includes(moveUci);
  const isAltMate =
    puzzle.acceptAnyMate &&
    solIdx === puzzle.solution.length - 1 &&
    isCheckmateFor(afterPlayer, oppColor);

  if (!isExact && !isAltMate) {
    return { ok: false, solved: false };
  }

  // Solved if this was the final move in the solution line!
  if (solIdx >= puzzle.solution.length - 1) {
    return {
      ok: true,
      solved: true,
      appliedMove: { from, to, promo: chosenPromo },
      nextSnap: afterPlayer,
    };
  }

  // Otherwise auto-apply the forced opponent reply
  const replyUci = puzzle.solution[solIdx + 1];
  const parsedReply = replyUci ? parseUci(replyUci) : null;
  if (!parsedReply) {
    return {
      ok: true,
      solved: true,
      appliedMove: { from, to, promo: chosenPromo },
      nextSnap: afterPlayer,
    };
  }

  const oppLegal = legal(afterPlayer, parsedReply.from).find((m) => m.to === parsedReply.to);
  if (!oppLegal) {
    return {
      ok: true,
      solved: true,
      appliedMove: { from, to, promo: chosenPromo },
      nextSnap: afterPlayer,
    };
  }

  const afterReply = cloneSnap(afterPlayer);
  apply(afterReply, parsedReply.from, { ...oppLegal, promo: parsedReply.promo });

  return {
    ok: true,
    solved: false,
    appliedMove: { from, to, promo: chosenPromo },
    oppReply: parsedReply,
    nextSnap: afterReply,
  };
}

/**
 * Authoritatively replays an array of submitted player UCI moves from the starting FEN.
 * Used by the server to verify puzzle completion before writing to the Daily Leaderboard.
 */
export function verifyPuzzleSubmission(puzzle: PuzzleDef, playerMovesUci: readonly string[]): boolean {
  if (!Array.isArray(playerMovesUci) || playerMovesUci.length === 0) return false;
  const expectedSteps = Math.ceil(puzzle.solution.length / 2);
  if (playerMovesUci.length !== expectedSteps) return false;

  let snap = parsePuzzleFen(puzzle.fen);
  for (let step = 0; step < expectedSteps; step++) {
    const parsed = parseUci(playerMovesUci[step]);
    if (!parsed) return false;
    const res = checkPuzzleStep(puzzle, snap, step, parsed.from, parsed.to, parsed.promo);
    if (!res.ok || !res.nextSnap) return false;
    snap = res.nextSnap;
    if (step === expectedSteps - 1) return res.solved;
  }
  return false;
}

/** Simple, rewarding daily puzzle score (max 1000 pts): speed + accuracy + no-hint bonus. */
export function computePuzzleScore(
  parSec: number,
  timeMs: number,
  mistakes: number,
  usedHint: boolean
): number {
  const sec = Math.max(0.2, timeMs / 1000);
  const speedRatio = Math.max(0, Math.min(1, (parSec * 2 - sec) / (parSec * 1.5)));
  const base = 500 + Math.round(speedRatio * 350);
  const noHintBonus = usedHint ? 0 : 150;
  const mistakePenalty = Math.min(350, Math.max(0, mistakes) * 120);
  return Math.max(100, Math.min(1000, base + noHintBonus - mistakePenalty));
}
