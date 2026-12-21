import type { AvatarId, PieceType } from '../shared/types';
import type {
  Achievement,
  AvatarDef,
  LocalProfile,
  VisualOptions,
} from './types';

export const AVATARS: readonly AvatarDef[] = [
  {
    id: 'bolt',
    name: 'Lightning',
    bg: '#3a2512',
    fg: '#f7d147',
    svg: '<path d="M56 12L24 54h22l-6 34 36-44H52z" fill="#ffe169" stroke="#5a3610" stroke-width="4" stroke-linejoin="round"/>',
  },
  {
    id: 'bullet',
    name: 'Bullet',
    bg: '#33221a',
    fg: '#f0793a',
    svg: '<path d="M18 38h36c18 0 30 6 30 12s-12 12-30 12H18z" fill="#f4b958" stroke="#4a2810" stroke-width="4"/><path d="M8 44h10M5 50h13M8 56h10" stroke="#ff7a33" stroke-width="4" stroke-linecap="round"/>',
  },
  {
    id: 'beam',
    name: 'Light Beam',
    bg: '#27253a',
    fg: '#7cc8ff',
    svg: '<path d="M14 78L76 16M26 84L84 26" stroke="#7cc8ff" stroke-width="9" stroke-linecap="round"/><circle cx="74" cy="24" r="14" fill="#fff3c4" stroke="#4a2b14" stroke-width="3"/>',
  },
  {
    id: 'comet',
    name: 'Comet',
    bg: '#252038',
    fg: '#68c2ff',
    svg: '<path d="M16 80Q40 62 66 34" stroke="#68c2ff" stroke-width="14" stroke-linecap="round" opacity=".55"/><path d="M22 76Q44 60 66 34" stroke="#fff0b3" stroke-width="6" stroke-linecap="round"/><circle cx="68" cy="32" r="15" fill="#ffe074" stroke="#4a2b14" stroke-width="4"/>',
  },
  {
    id: 'meteor',
    name: 'Meteor',
    bg: '#3d1f16',
    fg: '#ff7838',
    svg: '<path d="M16 78l48-48" stroke="#ff6624" stroke-width="16" stroke-linecap="round" opacity=".5"/><circle cx="64" cy="34" r="18" fill="#c97442" stroke="#3b1d0c" stroke-width="4"/><circle cx="58" cy="30" r="4" fill="#7a3e1d"/><circle cx="69" cy="40" r="3" fill="#7a3e1d"/>',
  },
  {
    id: 'rocket',
    name: 'Rocket',
    bg: '#2c1f2e',
    fg: '#ff884d',
    svg: '<path d="M50 14c14 14 16 32 14 48H36c-2-16 0-34 14-48z" fill="#f7ecd3" stroke="#4a2b14" stroke-width="4"/><path d="M36 52l-12 14h12M64 52l12 14H64" fill="#e55a3c" stroke="#4a2b14" stroke-width="3"/><circle cx="50" cy="38" r="7" fill="#5aa9ff" stroke="#4a2b14" stroke-width="3"/><path d="M43 66l7 18 7-18z" fill="#ffb838"/>',
  },
  {
    id: 'sonic',
    name: 'Sonic Wave',
    bg: '#1e2d3b',
    fg: '#5ee2c5',
    svg: '<path d="M22 50c8-18 20-18 28 0s20 18 28 0" fill="none" stroke="#5ee2c5" stroke-width="7" stroke-linecap="round"/><path d="M16 34c12-12 24-12 34 0s22 12 34 0M16 66c12-12 24-12 34 0s22 12 34 0" fill="none" stroke="#a6fff0" stroke-width="3.5" stroke-linecap="round" opacity=".7"/>',
  },
  {
    id: 'spark',
    name: 'Electric Spark',
    bg: '#382a14',
    fg: '#ffe266',
    svg: '<path d="M50 12l8 26 26-8-18 20 22 16-28-2-10 24-8-26-26 8 18-20-22-16 28 2z" fill="#ffe266" stroke="#593812" stroke-width="3.5" stroke-linejoin="round"/>',
  },
  {
    id: 'flame',
    name: 'Flame',
    bg: '#3d1c12',
    fg: '#ff8a33',
    svg: '<path d="M52 14c18 18 26 32 22 50-3 14-14 22-26 22s-24-9-24-24c0-14 10-22 14-34 2 8 6 12 10 12 0-10 2-18 4-26z" fill="#ff7326" stroke="#4a1d0c" stroke-width="4" stroke-linejoin="round"/><path d="M50 44c9 10 12 18 9 27-2 7-7 10-12 10s-10-4-10-12c0-8 7-14 13-25z" fill="#ffe066"/>',
  },
  {
    id: 'speed',
    name: 'Speedster',
    bg: '#2a231c',
    fg: '#e8c468',
    svg: '<path d="M14 34h44M22 50h58M18 66h46" stroke="#e8c468" stroke-width="7" stroke-linecap="round"/><path d="M62 24l24 26-24 26" fill="none" stroke="#fff3d1" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: 'flash',
    name: 'Flash of Light',
    bg: '#332c19',
    fg: '#fff3a8',
    svg: '<circle cx="50" cy="50" r="14" fill="#fff7cc" stroke="#6b4b16" stroke-width="3"/><path d="M50 10v16M50 74v16M10 50h16M74 50h16M22 22l11 11M67 67l11 11M78 22L67 33M33 67L22 78" stroke="#ffe169" stroke-width="5" stroke-linecap="round"/>',
  },
  {
    id: 'storm',
    name: 'Thundercloud',
    bg: '#232638',
    fg: '#9cb4ff',
    svg: '<path d="M26 56h48a14 14 0 0 0 2-28 20 20 0 0 0-38-4 14 14 0 0 0-12 32z" fill="#b7c6e8" stroke="#2c334d" stroke-width="4" stroke-linejoin="round"/><path d="M52 54l-10 16h10l-4 16 16-20H54z" fill="#ffe169" stroke="#5a3610" stroke-width="3" stroke-linejoin="round"/>',
  },
] as const;

export function avSvg(id: AvatarId | string, sz = 36): string {
  const a = AVATARS.find((x) => x.id === id) ?? AVATARS[0];
  return `<svg width="${sz}" height="${sz}" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="${a.bg}"/>${a.svg}</svg>`;
}

export function pc(t: PieceType): string {
  return `<svg class="pc" viewBox="0 0 100 100"><use href="#${t === 'B' ? 'B2' : t}"/></svg>`;
}

export const DEFAULT_OPT: VisualOptions = {
  anim:
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'off'
      : 'full',
  board: 'oak',
  pieces: 'classic',
  legalInd: true,
  threatInd: 'basic',
  autoQueen: false,
  cursor: true,
  uiSfx: true,
};

export const DEFAULT_PROFILE: LocalProfile = {
  id: null,
  secret: null,
  name: 'Player 1',
  avatar: 'bolt',
  rating: null,
  peak: null,
  provisional: true,
  games: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  captures: 0,
  mates: 0,
  durMs: 0,
  streak: 0,
  bestStreak: 0,
  fastestWinMs: null,
  recent: [],
};

export function getAchievements(
  prof: LocalProfile,
  fmtTime: (ms: number) => string
): Achievement[] {
  return [
    {
      id: 'first',
      ico: '🏅',
      name: 'First Victory',
      desc: 'Win your first match',
      ok: prof.wins >= 1,
    },
    {
      id: 'ten',
      ico: '🔥',
      name: '10 Wins',
      desc: 'Reach 10 total victories',
      ok: prof.wins >= 10,
    },
    {
      id: 'caps',
      ico: '⚔️',
      name: '100 Captures',
      desc: 'Capture 100 enemy pieces',
      ok: prof.captures >= 100,
    },
    {
      id: 'mate',
      ico: '👑',
      name: 'Checkmate Master',
      desc: 'Win 5 games by checkmate',
      ok: (prof.mates || 0) >= 5,
    },
    {
      id: 'streak',
      ico: '⚡',
      name: 'Winning Streak',
      desc: 'Win 3 games in a row',
      ok: (prof.bestStreak || 0) >= 3,
    },
    {
      id: 'pb',
      ico: '⏱️',
      name: 'Personal Best',
      desc: prof.fastestWinMs
        ? `Fastest win: ${fmtTime(prof.fastestWinMs)}`
        : 'Win a match to set a record',
      ok: !!prof.fastestWinMs,
    },
  ];
}
