import type { Color } from './types';

export interface ComboInfo {
  count: number;
  label: string;
  tier: 1 | 2 | 3 | 4 | 5;
  color: string;
  bg: string;
}

export interface PlayerCombo {
  count: number;
  lastCapAt: number;
  best: number;
}

export type MatchCombos = Record<Color, PlayerCombo>;

export const COMBO_NAMES: Readonly<Record<number, string>> = {
  2: 'Double Cap',
  3: 'Triple Cap',
  4: 'Quadra Cap',
  5: 'Penta Cap',
  6: 'Hexa Cap',
  7: 'Hepta Cap',
  8: 'Octa Cap',
  9: 'Nona Cap',
  10: 'Deca Cap',
};

export function freshCombos(): MatchCombos {
  return {
    w: { count: 0, lastCapAt: 0, best: 0 },
    b: { count: 0, lastCapAt: 0, best: 0 },
  };
}

export function comboWindowForCd(cdMs: number): number {
  return Math.max(10000, cdMs * 8);
}

/**
 * Pure visual/audio label mapping.
 * Returns null for count < 2. Caps strictly at "Deca Cap" for 10 or more consecutive captures.
 */
export function getComboInfo(count: number): ComboInfo | null {
  if (count < 2) return null;
  const clamped = Math.min(10, Math.floor(count));
  const label = COMBO_NAMES[clamped] || 'Deca Cap';
  if (clamped === 2) {
    return { count, label, tier: 1, color: '#ffe57f', bg: 'linear-gradient(135deg,#6b4816,#3f280c)' };
  }
  if (clamped <= 4) {
    return { count, label, tier: 2, color: '#ffb347', bg: 'linear-gradient(135deg,#8a3c12,#4f1d09)' };
  }
  if (clamped <= 7) {
    return { count, label, tier: 3, color: '#ff6b6b', bg: 'linear-gradient(135deg,#941b26,#520d16)' };
  }
  if (clamped <= 9) {
    return { count, label, tier: 4, color: '#d59bff', bg: 'linear-gradient(135deg,#5e2194,#321054)' };
  }
  return {
    count,
    label: 'Deca Cap',
    tier: 5,
    color: '#fff6b8',
    bg: 'linear-gradient(100deg,#8c580f,#d49824,#96371c,#6b2c8f)',
  };
}

/**
 * Updates a player's capture combo cleanly on every executed move.
 * - Capturing within the combo window increments the streak.
 * - A quiet (non-capturing) move by that player resets their own streak.
 * - Opponent moves never interrupt your combo.
 */
export function recordComboMove(
  combos: MatchCombos,
  c: Color,
  isCapture: boolean,
  now: number,
  cdMs: number
): ComboInfo | null {
  const slot = combos[c];
  if (!isCapture) {
    slot.count = 0;
    return null;
  }
  const winMs = comboWindowForCd(cdMs);
  if (slot.count > 0 && now - slot.lastCapAt <= winMs) {
    slot.count += 1;
  } else {
    slot.count = 1;
  }
  slot.lastCapAt = now;
  if (slot.count > slot.best) slot.best = slot.count;
  return getComboInfo(slot.count);
}

export function getActiveCombo(
  combos: MatchCombos,
  c: Color,
  now: number,
  cdMs: number
): ComboInfo | null {
  const slot = combos[c];
  if (slot.count < 2) return null;
  if (now - slot.lastCapAt > comboWindowForCd(cdMs)) return null;
  return getComboInfo(slot.count);
}
