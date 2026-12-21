export type MissionPeriod = 'daily' | 'career';
export type DailyMetric = 'play' | 'wins' | 'caps' | 'checks' | 'supreme' | 'clean';
export type CareerMetric = 'wins' | 'caps' | 'checks' | 'dualModes' | 'bestStreak' | 'supremeWins';

export interface MissionDef {
  id: string;
  period: MissionPeriod;
  ico: string;
  name: string;
  desc: string;
  metric: DailyMetric | CareerMetric;
  target: number;
  points: number;
  rewardTitle?: string;
}

export interface MissionProgressData {
  dailyDate: string;
  daily: Record<DailyMetric, number>;
  claimed: Record<string, boolean>;
  points: number;
  unlockedTitles: string[];
  equippedTitle: string | null;
  checksTotal: number;
  classicGames: number;
  supremeGames: number;
  supremeWins: number;
  freezesTriggered: number;
  comebacks: number;
  matDomWins: number;
  cleanWins: number;
}

export interface MatchMissionEvent {
  won: boolean;
  isSupreme: boolean;
  captures: number;
  checks: number;
  piecesLost: number;
  minMatDiff: number;
  endMatDiff: number;
  freezesTriggered: number;
}

export const DAILY_POOL: readonly MissionDef[] = [
  {
    id: 'd_play',
    period: 'daily',
    ico: '♟',
    name: 'Warm-Up Battles',
    desc: 'Complete 2 matches today',
    metric: 'play',
    target: 2,
    points: 30,
  },
  {
    id: 'd_caps',
    period: 'daily',
    ico: '⚔',
    name: 'Piece Hunter',
    desc: 'Capture 8 opposing pieces today',
    metric: 'caps',
    target: 8,
    points: 35,
  },
  {
    id: 'd_checks',
    period: 'daily',
    ico: '👑',
    name: 'Royal Pressure',
    desc: 'Deliver 4 checks today',
    metric: 'checks',
    target: 4,
    points: 35,
  },
  {
    id: 'd_win',
    period: 'daily',
    ico: '🏆',
    name: 'Daily Victor',
    desc: 'Win 1 match today',
    metric: 'wins',
    target: 1,
    points: 40,
  },
  {
    id: 'd_supreme',
    period: 'daily',
    ico: '❄',
    name: 'Supreme Challenger',
    desc: 'Complete 1 Chesser Supreme match today',
    metric: 'supreme',
    target: 1,
    points: 45,
  },
  {
    id: 'd_clean',
    period: 'daily',
    ico: '🛡',
    name: 'Clean Defense',
    desc: 'Win a match losing 6 or fewer pieces',
    metric: 'clean',
    target: 1,
    points: 50,
  },
] as const;

export const CAREER_MISSIONS: readonly MissionDef[] = [
  {
    id: 'c_wins5',
    period: 'career',
    ico: '🏅',
    name: 'Rising Contender',
    desc: 'Win 5 total matches',
    metric: 'wins',
    target: 5,
    points: 80,
    rewardTitle: 'Board Tactician',
  },
  {
    id: 'c_caps50',
    period: 'career',
    ico: '🗡',
    name: 'Grand Collector',
    desc: 'Capture 50 lifetime pieces',
    metric: 'caps',
    target: 50,
    points: 90,
    rewardTitle: 'Piece Harvester',
  },
  {
    id: 'c_checks25',
    period: 'career',
    ico: '⚡',
    name: 'Relentless Striker',
    desc: 'Deliver 25 lifetime checks',
    metric: 'checks',
    target: 25,
    points: 90,
    rewardTitle: 'Check Striker',
  },
  {
    id: 'c_modes',
    period: 'career',
    ico: '★',
    name: 'Dual Specialist',
    desc: 'Play both Classic & Chesser Supreme',
    metric: 'dualModes',
    target: 2,
    points: 100,
    rewardTitle: 'Supreme Challenger',
  },
  {
    id: 'c_streak3',
    period: 'career',
    ico: '🔥',
    name: 'Momentum Runner',
    desc: 'Reach a 3-game win streak',
    metric: 'bestStreak',
    target: 3,
    points: 110,
    rewardTitle: 'Unstoppable',
  },
  {
    id: 'c_supreme3',
    period: 'career',
    ico: '❄',
    name: 'Survival Veteran',
    desc: 'Win 3 Chesser Supreme matches',
    metric: 'supremeWins',
    target: 3,
    points: 140,
    rewardTitle: 'Last Standing',
  },
] as const;

export function utcDayKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export function defaultMissionProgress(day = utcDayKey()): MissionProgressData {
  return {
    dailyDate: day,
    daily: { play: 0, wins: 0, caps: 0, checks: 0, supreme: 0, clean: 0 },
    claimed: {},
    points: 0,
    unlockedTitles: [],
    equippedTitle: null,
    checksTotal: 0,
    classicGames: 0,
    supremeGames: 0,
    supremeWins: 0,
    freezesTriggered: 0,
    comebacks: 0,
    matDomWins: 0,
    cleanWins: 0,
  };
}

export function ensureMissionDay(m: MissionProgressData, today: string): boolean {
  if (!m.daily) {
    m.daily = { play: 0, wins: 0, caps: 0, checks: 0, supreme: 0, clean: 0 };
  }
  if (!m.claimed) m.claimed = {};
  if (!Array.isArray(m.unlockedTitles)) m.unlockedTitles = [];
  if (m.dailyDate === today) return false;

  m.dailyDate = today;
  m.daily = { play: 0, wins: 0, caps: 0, checks: 0, supreme: 0, clean: 0 };
  // Prune expired daily claims so storage stays tidy while preserving all career claims
  for (const k of Object.keys(m.claimed)) {
    if (k.startsWith('daily:') && !k.startsWith(`daily:${today}:`)) {
      delete m.claimed[k];
    }
  }
  return true;
}

/** Deterministically picks 3 varied daily missions for any UTC date string (YYYY-MM-DD). */
export function getDailyMissionsForDay(day: string): MissionDef[] {
  let seed = 0;
  for (let i = 0; i < day.length; i++) {
    seed = (seed * 31 + day.charCodeAt(i)) >>> 0;
  }
  const pool = [...DAILY_POOL];
  const picked: MissionDef[] = [];
  while (picked.length < 3 && pool.length) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const idx = seed % pool.length;
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

export function missionClaimKey(def: MissionDef, day: string): string {
  return def.period === 'daily' ? `daily:${day}:${def.id}` : `career:${def.id}`;
}

export function getMissionValue(
  def: MissionDef,
  m: MissionProgressData,
  totals: { wins: number; captures: number; bestStreak: number }
): number {
  if (def.period === 'daily') {
    return m.daily[def.metric as DailyMetric] || 0;
  }
  switch (def.metric as CareerMetric) {
    case 'wins':
      return totals.wins;
    case 'caps':
      return totals.captures;
    case 'checks':
      return m.checksTotal || 0;
    case 'dualModes':
      return (m.classicGames > 0 ? 1 : 0) + (m.supremeGames > 0 ? 1 : 0);
    case 'bestStreak':
      return totals.bestStreak || 0;
    case 'supremeWins':
      return m.supremeWins || 0;
    default:
      return 0;
  }
}

export function applyMatchToMissions(
  m: MissionProgressData,
  ev: MatchMissionEvent,
  today: string
): void {
  ensureMissionDay(m, today);
  m.daily.play += 1;
  m.daily.caps += Math.max(0, ev.captures);
  m.daily.checks += Math.max(0, ev.checks);
  if (ev.won) m.daily.wins += 1;
  if (ev.isSupreme) {
    m.daily.supreme += 1;
    m.supremeGames += 1;
    if (ev.won) m.supremeWins += 1;
  } else {
    m.classicGames += 1;
  }
  if (ev.won && ev.piecesLost <= 6) m.daily.clean += 1;
  if (ev.won && ev.piecesLost <= 5) m.cleanWins += 1;
  if (ev.won && ev.minMatDiff <= -3) m.comebacks += 1;
  if (ev.won && ev.endMatDiff >= 10) m.matDomWins += 1;
  m.checksTotal += Math.max(0, ev.checks);
  m.freezesTriggered += Math.max(0, ev.freezesTriggered);
}

/** Exploit-proof claim: validates eligibility & single-claim guard before awarding cosmetic rewards. */
export function claimMissionReward(
  m: MissionProgressData,
  totals: { wins: number; captures: number; bestStreak: number },
  claimKey: string,
  today: string
): { ok: boolean; def?: MissionDef } {
  ensureMissionDay(m, today);
  if (m.claimed[claimKey]) return { ok: false };

  const active = [...getDailyMissionsForDay(today), ...CAREER_MISSIONS];
  const def = active.find((d) => missionClaimKey(d, today) === claimKey);
  if (!def) return { ok: false };

  const val = getMissionValue(def, m, totals);
  if (val < def.target) return { ok: false };

  m.claimed[claimKey] = true;
  m.points = (m.points || 0) + def.points;
  if (def.rewardTitle && !m.unlockedTitles.includes(def.rewardTitle)) {
    m.unlockedTitles.push(def.rewardTitle);
  }
  return { ok: true, def };
}
