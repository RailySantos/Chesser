export type AtmospherePhase = 'calm' | 'intense' | 'finale';

export interface AtmosphereInfo {
  phase: AtmospherePhase;
  label: string;
  ico: string;
  desc: string;
  nextAt: number | null;
}

export const INTENSE_CAPTURES = 6;
export const FINALE_CAPTURES = 14;
export const INTENSE_PIECES_LEFT = 26;
export const FINALE_PIECES_LEFT = 16;

const RANK: Record<AtmospherePhase, number> = {
  calm: 0,
  intense: 1,
  finale: 2,
};

/**
 * Deterministic 3-phase match atmosphere evaluation (monotonic during a match):
 * - Calm:    0–5 captures (>26 pieces left) — peaceful warm wood baseline
 * - Intense: 6–13 captures (or ≤26 pieces left) — energetic warm amber midgame
 * - Finale:  14+ captures (or ≤16 pieces left) — dramatic crimson-gold endgame climax
 */
export function evaluateAtmosphere(
  totalCaptures: number,
  piecesLeft: number,
  prevPhase: AtmospherePhase = 'calm'
): AtmospherePhase {
  let next: AtmospherePhase = 'calm';
  if (totalCaptures >= FINALE_CAPTURES || piecesLeft <= FINALE_PIECES_LEFT) {
    next = 'finale';
  } else if (totalCaptures >= INTENSE_CAPTURES || piecesLeft <= INTENSE_PIECES_LEFT) {
    next = 'intense';
  }
  return RANK[next] >= RANK[prevPhase] ? next : prevPhase;
}

export function getAtmosphereInfo(phase: AtmospherePhase): AtmosphereInfo {
  if (phase === 'finale') {
    return {
      phase: 'finale',
      label: 'Finale',
      ico: '⚡',
      desc: 'Endgame climax — maximum board intensity',
      nextAt: null,
    };
  }
  if (phase === 'intense') {
    return {
      phase: 'intense',
      label: 'Intense',
      ico: '🔥',
      desc: 'Midgame heat — battles escalating across the board',
      nextAt: FINALE_CAPTURES,
    };
  }
  return {
    phase: 'calm',
    label: 'Calm',
    ico: '🌿',
    desc: 'Early game — peaceful warm wooden arena',
    nextAt: INTENSE_CAPTURES,
  };
}
