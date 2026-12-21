export interface SpeedRank {
  tier: number;
  id: string;
  name: string;
  short: string;
  minElo: number;
  maxElo: number | null;
  color: string;
  bg: string;
  ico: string;
  tagline: string;
}

export interface RankProgress {
  rank: SpeedRank;
  next: SpeedRank | null;
  pct: number;
  toNext: number;
}

/**
 * 10 Speed-Based Chesser Ranks calibrated around Chesser's Glicko-1 start (1500).
 * Replaces traditional IM/GM chess titles with a slow -> light-speed progression.
 * Presentation layer only — never modifies Elo math or matchmaking.
 */
export const SPEED_RANKS: readonly SpeedRank[] = [
  {
    tier: 1,
    id: 'turtle',
    name: 'Turtle',
    short: 'TR',
    minElo: 0,
    maxElo: 899,
    color: '#9ec474',
    bg: '#27351e',
    ico: '🐢',
    tagline: 'Finding your first tempo',
  },
  {
    tier: 2,
    id: 'slow_mover',
    name: 'Slow Mover',
    short: 'SM',
    minElo: 900,
    maxElo: 1099,
    color: '#d4a373',
    bg: '#38271b',
    ico: '🐌',
    tagline: 'Learning real-time rhythm',
  },
  {
    tier: 3,
    id: 'steady_strider',
    name: 'Steady Strider',
    short: 'SS',
    minElo: 1100,
    maxElo: 1299,
    color: '#9db6cf',
    bg: '#242f3b',
    ico: '🚶',
    tagline: 'Consistent cooldown timing',
  },
  {
    tier: 4,
    id: 'quick_thinker',
    name: 'Quick Thinker',
    short: 'QT',
    minElo: 1300,
    maxElo: 1499,
    color: '#63d6a2',
    bg: '#1c362c',
    ico: '💡',
    tagline: 'Sharp eyes under pressure',
  },
  {
    tier: 5,
    id: 'speedster',
    name: 'Speedster',
    short: 'SP',
    minElo: 1500,
    maxElo: 1699,
    color: '#5ec8ff',
    bg: '#18334a',
    ico: '💨',
    tagline: 'Fast instincts across the board',
  },
  {
    tier: 6,
    id: 'rapid_master',
    name: 'Rapid Master',
    short: 'RM',
    minElo: 1700,
    maxElo: 1899,
    color: '#8f9eff',
    bg: '#23284f',
    ico: '🏹',
    tagline: 'Relentless tactical velocity',
  },
  {
    tier: 7,
    id: 'lightning_master',
    name: 'Lightning Master',
    short: 'LM',
    minElo: 1900,
    maxElo: 2099,
    color: '#ffd64d',
    bg: '#423311',
    ico: '⚡',
    tagline: 'Strikes before opponents blink',
  },
  {
    tier: 8,
    id: 'thunder_master',
    name: 'Thunder Master',
    short: 'TM',
    minElo: 2100,
    maxElo: 2249,
    color: '#c996ff',
    bg: '#34204a',
    ico: '🌩️',
    tagline: 'Overwhelming board-wide force',
  },
  {
    tier: 9,
    id: 'sonic_master',
    name: 'Sonic Master',
    short: 'SN',
    minElo: 2250,
    maxElo: 2399,
    color: '#ff8252',
    bg: '#4a2117',
    ico: '☄️',
    tagline: 'Supersonic precision and flow',
  },
  {
    tier: 10,
    id: 'light_speed_master',
    name: 'Light Speed Master',
    short: 'LSM',
    minElo: 2400,
    maxElo: null,
    color: '#fff3a6',
    bg: '#593c0f',
    ico: '✦',
    tagline: 'The pinnacle of real-time chess',
  },
] as const;

export function getSpeedRankForElo(elo: number): SpeedRank {
  const safe = Number.isFinite(elo) ? Math.max(0, Math.round(elo)) : 0;
  for (let i = SPEED_RANKS.length - 1; i >= 0; i--) {
    if (safe >= SPEED_RANKS[i].minElo) return SPEED_RANKS[i];
  }
  return SPEED_RANKS[0];
}

export function getRankProgress(elo: number): RankProgress {
  const safe = Number.isFinite(elo) ? Math.max(0, Math.round(elo)) : 0;
  const rank = getSpeedRankForElo(safe);
  const next = SPEED_RANKS.find((r) => r.tier === rank.tier + 1) ?? null;
  if (!next) {
    return { rank, next: null, pct: 100, toNext: 0 };
  }
  const span = Math.max(1, next.minElo - rank.minElo);
  const gained = Math.max(0, safe - rank.minElo);
  return {
    rank,
    next,
    pct: Math.min(100, Math.round((gained / span) * 100)),
    toNext: Math.max(0, next.minElo - safe),
  };
}

export function formatRankRange(r: SpeedRank): string {
  if (r.tier === 1) return `< ${r.maxElo! + 1}`;
  if (r.maxElo === null) return `${r.minElo}+`;
  return `${r.minElo} – ${r.maxElo}`;
}

export function renderRankPillHtml(elo: number | null | undefined, compact = false): string {
  if (typeof elo !== 'number' || !Number.isFinite(elo) || elo <= 0) {
    return `<span class="rk-pill rk-unrated" title="Complete online ranked matches to earn a Speed Rank">Unrated</span>`;
  }
  const r = getSpeedRankForElo(elo);
  const prestige = r.tier >= 10 ? ' rk-lsm' : r.tier >= 7 ? ' rk-high' : '';
  return `<span class="rk-pill${prestige}" style="--rk-c:${r.color};--rk-bg:${r.bg}" title="Tier ${r.tier}/10 · ${r.name} (${formatRankRange(r)} Elo)">${r.ico} ${compact ? r.short : r.name}</span>`;
}
