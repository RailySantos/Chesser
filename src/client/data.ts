import { defaultMissionProgress } from '../shared/missions';
import type { AvatarId, PieceType } from '../shared/types';
import type {
  Achievement,
  AvatarDef,
  LocalProfile,
  VisualOptions,
} from './types';

export const AVATARS: readonly AvatarDef[] = [
  /* ===== FICTIONAL CHESS LEGENDS (playful tributes, not real people) ===== */
  {
    id: 'cagnus',
    name: 'Cagnus Marlsen',
    title: 'Endgame Wizard',
    cat: 'legends',
    bg: '#2c3d59',
    fg: '#f6d264',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#3a527a" stroke="#23140b" stroke-width="3.5"/><path d="M40 72l10 12 10-12" fill="#f7ebd2" stroke="#23140b" stroke-width="2.5"/><path d="M36 24l6-12 8 7 8-7 6 12z" fill="#f6d264" stroke="#5b3910" stroke-width="3" stroke-linejoin="round"/><circle cx="50" cy="48" r="21" fill="#f5cfa6" stroke="#3a2212" stroke-width="3.5"/><path d="M29 44c0-15 10-23 22-23 13 0 21 9 19 24-4-8-10-12-20-12-9 0-16 4-21 11z" fill="#6b4426" stroke="#2e1a0c" stroke-width="3"/><path d="M39 45h7M54 45h7" stroke="#2e1a0c" stroke-width="3.2" stroke-linecap="round"/><circle cx="42.5" cy="50" r="2.7" fill="#2b1b12"/><circle cx="57.5" cy="50" r="2.7" fill="#2b1b12"/><path d="M44 60q6 5 12 0" fill="none" stroke="#4a2815" stroke-width="3" stroke-linecap="round"/>',
  },
  {
    id: 'bikaru',
    name: 'Bikaru Hakamura',
    title: 'Blitz Tactician',
    cat: 'legends',
    bg: '#3f2238',
    fg: '#7ce2ff',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#2d3c59" stroke="#1e1318" stroke-width="3.5"/><circle cx="50" cy="48" r="21" fill="#f3c79e" stroke="#321d12" stroke-width="3.5"/><path d="M27 42l8-18 9 7 9-12 7 12 11-5 2 18c-6-8-14-11-23-11-9 0-17 3-23 9z" fill="#262430" stroke="#110f17" stroke-width="3" stroke-linejoin="round"/><rect x="34" y="44" width="14" height="10" rx="3" fill="#b8f2ff44" stroke="#1d1822" stroke-width="3"/><rect x="52" y="44" width="14" height="10" rx="3" fill="#b8f2ff44" stroke="#1d1822" stroke-width="3"/><path d="M48 49h4" stroke="#1d1822" stroke-width="3"/><circle cx="41" cy="49" r="2.2" fill="#1d1822"/><circle cx="59" cy="49" r="2.2" fill="#1d1822"/><path d="M43 61q7 4 14-1" fill="none" stroke="#4a2815" stroke-width="3" stroke-linecap="round"/><path d="M77 12l-9 14h6l-4 12 11-15h-6z" fill="#ffe169" stroke="#5b3910" stroke-width="2" stroke-linejoin="round"/>',
  },
  {
    id: 'marry',
    name: 'Marry Gasparov',
    title: 'Fierce Attacker',
    cat: 'legends',
    bg: '#4b231d',
    fg: '#ff9642',
    svg: '<path d="M18 96c2-18 15-26 32-26s30 8 32 26z" fill="#5e2420" stroke="#26100d" stroke-width="3.5"/><path d="M42 70l8 16 8-16" fill="#ff9642" stroke="#26100d" stroke-width="2.5"/><circle cx="50" cy="48" r="21" fill="#f0c39a" stroke="#361c10" stroke-width="3.5"/><path d="M29 45c-1-16 8-26 21-26s22 10 21 26c-5-9-12-13-21-13s-16 4-21 13z" fill="#4f3326" stroke="#26150e" stroke-width="3"/><path d="M36 42l10 3M64 42l-10 3" stroke="#2e180f" stroke-width="4" stroke-linecap="round"/><circle cx="42" cy="50" r="2.6" fill="#2b1912"/><circle cx="58" cy="50" r="2.6" fill="#2b1912"/><path d="M42 61h16" stroke="#4a2815" stroke-width="3.2" stroke-linecap="round"/>',
  },
  {
    id: 'mobby',
    name: 'Mobby Bischer',
    title: 'Relentless Mind',
    cat: 'legends',
    bg: '#2b3932',
    fg: '#f2dfb4',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#f3e6cb" stroke="#2b1c12" stroke-width="3.5"/><path d="M46 70l4 20 4-20z" fill="#8b3b2d" stroke="#2b1c12" stroke-width="2"/><circle cx="50" cy="48" r="21" fill="#f6d2ac" stroke="#362014" stroke-width="3.5"/><path d="M28 45c0-17 10-25 22-25 13 0 22 8 22 25-3-7-7-10-12-10-8 0-12 5-20 4-6-1-9 2-12 6z" fill="#5b3d28" stroke="#2b1a0f" stroke-width="3"/><path d="M38 45h8M54 45h8" stroke="#3a2315" stroke-width="3" stroke-linecap="round"/><circle cx="42" cy="51" r="2.5" fill="#23160f"/><circle cx="58" cy="51" r="2.5" fill="#23160f"/><path d="M43 61q7-2 14 1" fill="none" stroke="#4a2815" stroke-width="2.8" stroke-linecap="round"/>',
  },
  {
    id: 'pudith',
    name: 'Pudith Jolgar',
    title: 'Queen of Attacks',
    cat: 'legends',
    bg: '#4b2a3c',
    fg: '#ffd56b',
    svg: '<path d="M24 44c0-20 12-30 26-30s26 10 26 30v28H24z" fill="#9c4527" stroke="#3b190d" stroke-width="3.5"/><path d="M20 96c2-17 14-25 30-25s28 8 30 25z" fill="#7c2f4e" stroke="#2d111d" stroke-width="3.5"/><path d="M35 28l6-10 9 7 9-7 6 10z" fill="#ffd56b" stroke="#634010" stroke-width="2.5" stroke-linejoin="round"/><circle cx="50" cy="48" r="20" fill="#f8d6b2" stroke="#3b2013" stroke-width="3.5"/><path d="M30 43c6-9 14-12 22-12s14 3 18 11c-2-11-9-16-20-16s-17 5-20 17z" fill="#a84c2a" stroke="#3b190d" stroke-width="2.5"/><circle cx="42" cy="49" r="2.5" fill="#2a1710"/><circle cx="58" cy="49" r="2.5" fill="#2a1710"/><path d="M42 59q8 7 16 0" fill="none" stroke="#8a3228" stroke-width="3" stroke-linecap="round"/>',
  },
  {
    id: 'tikhail',
    name: 'Tikhail Mal',
    title: 'Sacrifice Magician',
    cat: 'legends',
    bg: '#32264d',
    fg: '#ffe278',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#3b2d59" stroke="#1b122b" stroke-width="3.5"/><circle cx="50" cy="48" r="21" fill="#f2cda6" stroke="#321e12" stroke-width="3.5"/><path d="M27 46c-4-15 6-29 23-29s27 14 23 29c-4-10-11-15-23-15s-19 5-23 15z" fill="#33231d" stroke="#180f0c" stroke-width="3"/><circle cx="42" cy="49" r="3.4" fill="#fff"/><circle cx="58" cy="49" r="3.4" fill="#fff"/><circle cx="42.5" cy="49" r="1.9" fill="#1e1310"/><circle cx="58.5" cy="49" r="1.9" fill="#1e1310"/><path d="M42 59q8 8 16-1" fill="none" stroke="#4a2815" stroke-width="3" stroke-linecap="round"/><path d="M80 14l2.5 6.5L89 23l-6.5 2.5L80 32l-2.5-6.5L71 23l6.5-2.5z" fill="#ffe278" stroke="#5b3b10" stroke-width="1.5"/>',
  },
  {
    id: 'capabronca',
    name: 'Raul Capabronca',
    title: 'Smooth Prodigy',
    cat: 'legends',
    bg: '#2c3d3c',
    fg: '#f3cf74',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#2c363e" stroke="#141a1e" stroke-width="3.5"/><path d="M38 72l12 8 12-8v12l-12-5-12 5z" fill="#c94b3b" stroke="#24130f" stroke-width="2.5" stroke-linejoin="round"/><circle cx="50" cy="48" r="21" fill="#e9bd94" stroke="#361e12" stroke-width="3.5"/><path d="M29 45c0-17 11-26 24-25 11 1 18 9 18 25-6-8-14-12-26-11-6 1-11 4-16 11z" fill="#2a1d17" stroke="#140d0a" stroke-width="3"/><path d="M39 45q3-2 7 0M54 45q3-2 7 0" fill="none" stroke="#2a1d17" stroke-width="2.8" stroke-linecap="round"/><circle cx="42.5" cy="50" r="2.4" fill="#20140e"/><circle cx="57.5" cy="50" r="2.4" fill="#20140e"/><path d="M44 60q6 4 12 0" fill="none" stroke="#4a2815" stroke-width="2.8" stroke-linecap="round"/>',
  },
  {
    id: 'fishy',
    name: 'Fishy Aranand',
    title: 'Speedy Strategist',
    cat: 'legends',
    bg: '#1f424a',
    fg: '#ffd86b',
    svg: '<path d="M20 96c2-18 14-26 30-26s28 8 30 26z" fill="#26646e" stroke="#102b30" stroke-width="3.5"/><circle cx="50" cy="48" r="21" fill="#d79f74" stroke="#331d10" stroke-width="3.5"/><path d="M29 45c0-16 9-24 21-24s21 8 21 24c-5-7-12-10-21-10s-16 3-21 10z" fill="#221916" stroke="#110c0a" stroke-width="3"/><circle cx="42" cy="49" r="7" fill="#d9f4ff33" stroke="#1f1612" stroke-width="2.8"/><circle cx="58" cy="49" r="7" fill="#d9f4ff33" stroke="#1f1612" stroke-width="2.8"/><path d="M49 49h2" stroke="#1f1612" stroke-width="2.8"/><circle cx="42" cy="49" r="2.2" fill="#1b120e"/><circle cx="58" cy="49" r="2.2" fill="#1b120e"/><path d="M41 60q9 7 18 0" fill="none" stroke="#4a2414" stroke-width="3" stroke-linecap="round"/>',
  },

  /* ===== DISTINCTIVE PIECE HEROES ===== */
  {
    id: 'knight_ace',
    name: 'Sir Gallop',
    title: 'Tricky Forker',
    cat: 'pieces',
    bg: '#3f2e1a',
    fg: '#f5cc5d',
    svg: '<path d="M22 86h56v9H22z" fill="#d9a644" stroke="#45280d" stroke-width="3.5" stroke-linejoin="round"/><path d="M28 86c2-18 10-28 14-36-10 2-18 4-22-4-2-7 10-18 16-24l2-13 13 9c18-5 34 10 31 32-1 14-4 24-4 36z" fill="#f7ebd0" stroke="#462b14" stroke-width="3.8" stroke-linejoin="round"/><path d="M58 20c14 8 16 28 11 45" fill="none" stroke="#dfa73c" stroke-width="6.5" stroke-linecap="round"/><path d="M36 30l13 5" stroke="#462b14" stroke-width="3.6" stroke-linecap="round"/><circle cx="45" cy="36" r="3.4" fill="#2d1a0d"/><circle cx="46" cy="35" r="1.2" fill="#fff"/>',
  },
  {
    id: 'queen_blaze',
    name: 'Lady Crown',
    title: 'Board Commander',
    cat: 'pieces',
    bg: '#4b1f32',
    fg: '#ffe173',
    svg: '<path d="M18 92c2-18 14-30 32-30s30 12 32 30z" fill="#8f2948" stroke="#360e1b" stroke-width="3.5"/><path d="M24 85h52v10H24z" fill="#f6d264" stroke="#5b3910" stroke-width="3" rx="3"/><path d="M26 52l5-30 13 18 6-26 6 26 13-18 5 30z" fill="#f7d15c" stroke="#5a380f" stroke-width="3.5" stroke-linejoin="round"/><circle cx="31" cy="20" r="5" fill="#ff5a6e" stroke="#4a1820" stroke-width="2.5"/><circle cx="50" cy="12" r="5.5" fill="#70d6ff" stroke="#18384a" stroke-width="2.5"/><circle cx="69" cy="20" r="5" fill="#ff5a6e" stroke="#4a1820" stroke-width="2.5"/><path d="M30 50h40v12H30z" fill="#f7ebd2" stroke="#4a2b14" stroke-width="3" rx="4"/><circle cx="42" cy="56" r="2.6" fill="#2d1a0e"/><circle cx="58" cy="56" r="2.6" fill="#2d1a0e"/>',
  },
  {
    id: 'rook_fort',
    name: 'Bastion Rook',
    title: 'Iron Defender',
    cat: 'pieces',
    bg: '#2b3140',
    fg: '#a8b8e0',
    svg: '<rect x="18" y="84" width="64" height="11" rx="4" fill="#9ea8c4" stroke="#1e222e" stroke-width="3.5"/><rect x="26" y="42" width="48" height="44" rx="4" fill="#cbd3e6" stroke="#1e222e" stroke-width="3.5"/><path d="M18 14h15v11h10V14h14v11h10V14h15v30H18z" fill="#d9e0f0" stroke="#1e222e" stroke-width="3.5" stroke-linejoin="round"/><rect x="26" y="54" width="48" height="8" fill="#6d7894" stroke="#1e222e" stroke-width="2.5"/><path d="M38 69h8v5h-8zM54 69h8v5h-8z" fill="#ffbf47" stroke="#2e1d0b" stroke-width="2"/><path d="M44 86v-8a6 6 0 0 1 12 0v8z" fill="#323848" stroke="#1e222e" stroke-width="2.5"/>',
  },
  {
    id: 'pawn_hero',
    name: "Lil' Pawn",
    title: 'Future Queen',
    cat: 'pieces',
    bg: '#314526',
    fg: '#ffe272',
    svg: '<path d="M24 85c2-20 14-31 26-31s24 11 26 31z" fill="#c94f3b" stroke="#3d1710" stroke-width="3.5"/><rect x="22" y="84" width="56" height="11" rx="5" fill="#f5e6c8" stroke="#4a2e16" stroke-width="3.5"/><path d="M34 84q4-25 16-27q12 2 16 27z" fill="#f7ebd2" stroke="#4a2e16" stroke-width="3.5"/><rect x="33" y="49" width="34" height="9" rx="4" fill="#e8b84b" stroke="#5b3910" stroke-width="3"/><circle cx="50" cy="34" r="16" fill="#f7ebd2" stroke="#4a2e16" stroke-width="3.5"/><path d="M46 18l5-10 6 7 6-5-1 11z" fill="#ffd95a" stroke="#5b3910" stroke-width="2.5" stroke-linejoin="round"/><circle cx="44" cy="33" r="2.7" fill="#2d1a0d"/><circle cx="56" cy="33" r="2.7" fill="#2d1a0d"/><path d="M45 40q5 4 10 0" fill="none" stroke="#4a2815" stroke-width="2.6" stroke-linecap="round"/>',
  },

  /* ===== CLASSIC CHESSER SPEED EMBLEMS (all 12 preserved) ===== */
  {
    id: 'bolt',
    name: 'Lightning',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#3a2512',
    fg: '#f7d147',
    svg: '<path d="M56 12L24 54h22l-6 34 36-44H52z" fill="#ffe169" stroke="#5a3610" stroke-width="4" stroke-linejoin="round"/>',
  },
  {
    id: 'bullet',
    name: 'Bullet',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#33221a',
    fg: '#f0793a',
    svg: '<path d="M18 38h36c18 0 30 6 30 12s-12 12-30 12H18z" fill="#f4b958" stroke="#4a2810" stroke-width="4"/><path d="M8 44h10M5 50h13M8 56h10" stroke="#ff7a33" stroke-width="4" stroke-linecap="round"/>',
  },
  {
    id: 'beam',
    name: 'Light Beam',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#27253a',
    fg: '#7cc8ff',
    svg: '<path d="M14 78L76 16M26 84L84 26" stroke="#7cc8ff" stroke-width="9" stroke-linecap="round"/><circle cx="74" cy="24" r="14" fill="#fff3c4" stroke="#4a2b14" stroke-width="3"/>',
  },
  {
    id: 'comet',
    name: 'Comet',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#252038',
    fg: '#68c2ff',
    svg: '<path d="M16 80Q40 62 66 34" stroke="#68c2ff" stroke-width="14" stroke-linecap="round" opacity=".55"/><path d="M22 76Q44 60 66 34" stroke="#fff0b3" stroke-width="6" stroke-linecap="round"/><circle cx="68" cy="32" r="15" fill="#ffe074" stroke="#4a2b14" stroke-width="4"/>',
  },
  {
    id: 'meteor',
    name: 'Meteor',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#3d1f16',
    fg: '#ff7838',
    svg: '<path d="M16 78l48-48" stroke="#ff6624" stroke-width="16" stroke-linecap="round" opacity=".5"/><circle cx="64" cy="34" r="18" fill="#c97442" stroke="#3b1d0c" stroke-width="4"/><circle cx="58" cy="30" r="4" fill="#7a3e1d"/><circle cx="69" cy="40" r="3" fill="#7a3e1d"/>',
  },
  {
    id: 'rocket',
    name: 'Rocket',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#2c1f2e',
    fg: '#ff884d',
    svg: '<path d="M50 14c14 14 16 32 14 48H36c-2-16 0-34 14-48z" fill="#f7ecd3" stroke="#4a2b14" stroke-width="4"/><path d="M36 52l-12 14h12M64 52l12 14H64" fill="#e55a3c" stroke="#4a2b14" stroke-width="3"/><circle cx="50" cy="38" r="7" fill="#5aa9ff" stroke="#4a2b14" stroke-width="3"/><path d="M43 66l7 18 7-18z" fill="#ffb838"/>',
  },
  {
    id: 'sonic',
    name: 'Sonic Wave',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#1e2d3b',
    fg: '#5ee2c5',
    svg: '<path d="M22 50c8-18 20-18 28 0s20 18 28 0" fill="none" stroke="#5ee2c5" stroke-width="7" stroke-linecap="round"/><path d="M16 34c12-12 24-12 34 0s22 12 34 0M16 66c12-12 24-12 34 0s22 12 34 0" fill="none" stroke="#a6fff0" stroke-width="3.5" stroke-linecap="round" opacity=".7"/>',
  },
  {
    id: 'spark',
    name: 'Electric Spark',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#382a14',
    fg: '#ffe266',
    svg: '<path d="M50 12l8 26 26-8-18 20 22 16-28-2-10 24-8-26-26 8 18-20-22-16 28 2z" fill="#ffe266" stroke="#593812" stroke-width="3.5" stroke-linejoin="round"/>',
  },
  {
    id: 'flame',
    name: 'Flame',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#3d1c12',
    fg: '#ff8a33',
    svg: '<path d="M52 14c18 18 26 32 22 50-3 14-14 22-26 22s-24-9-24-24c0-14 10-22 14-34 2 8 6 12 10 12 0-10 2-18 4-26z" fill="#ff7326" stroke="#4a1d0c" stroke-width="4" stroke-linejoin="round"/><path d="M50 44c9 10 12 18 9 27-2 7-7 10-12 10s-10-4-10-12c0-8 7-14 13-25z" fill="#ffe066"/>',
  },
  {
    id: 'speed',
    name: 'Speedster',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#2a231c',
    fg: '#e8c468',
    svg: '<path d="M14 34h44M22 50h58M18 66h46" stroke="#e8c468" stroke-width="7" stroke-linecap="round"/><path d="M62 24l24 26-24 26" fill="none" stroke="#fff3d1" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: 'flash',
    name: 'Flash of Light',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#332c19',
    fg: '#fff3a8',
    svg: '<circle cx="50" cy="50" r="14" fill="#fff7cc" stroke="#6b4b16" stroke-width="3"/><path d="M50 10v16M50 74v16M10 50h16M74 50h16M22 22l11 11M67 67l11 11M78 22L67 33M33 67L22 78" stroke="#ffe169" stroke-width="5" stroke-linecap="round"/>',
  },
  {
    id: 'storm',
    name: 'Thundercloud',
    title: 'Speed Emblem',
    cat: 'speed',
    bg: '#232638',
    fg: '#9cb4ff',
    svg: '<path d="M26 56h48a14 14 0 0 0 2-28 20 20 0 0 0-38-4 14 14 0 0 0-12 32z" fill="#b7c6e8" stroke="#2c334d" stroke-width="4" stroke-linejoin="round"/><path d="M52 54l-10 16h10l-4 16 16-20H54z" fill="#ffe169" stroke="#5a3610" stroke-width="3" stroke-linejoin="round"/>',
  },
] as const;

export function getAvatarDef(id: AvatarId | string): AvatarDef {
  return AVATARS.find((x) => x.id === id) ?? AVATARS[0];
}

export function avSvg(id: AvatarId | string, sz = 36): string {
  const a = getAvatarDef(id);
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
  moveTrail: true,
  lastMoveHl: true,
  coords: true,
  orientation: 'auto',
  highContrast: false,
  focusMode: false,
};

export const DEFAULT_PROFILE: LocalProfile = {
  id: null,
  secret: null,
  name: 'Player 1',
  avatar: 'cagnus',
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
  missions: defaultMissionProgress(),
};

export function getAchievements(
  prof: LocalProfile,
  fmtTime: (ms: number) => string
): Achievement[] {
  const m = prof.missions || defaultMissionProgress();
  return [
    {
      id: 'first',
      cat: 'starter',
      ico: '🏅',
      name: 'First Victory',
      desc: 'Win your first match',
      ok: prof.wins >= 1,
    },
    {
      id: 'pb',
      cat: 'starter',
      ico: '⏱️',
      name: 'Personal Best',
      desc: prof.fastestWinMs
        ? `Fastest win: ${fmtTime(prof.fastestWinMs)}`
        : 'Win a match to set a record',
      ok: !!prof.fastestWinMs,
    },
    {
      id: 'dual_mode',
      cat: 'starter',
      ico: '★',
      name: 'All-Rounder',
      desc: 'Play both Classic & Chesser Supreme',
      ok: m.classicGames >= 1 && m.supremeGames >= 1,
    },
    {
      id: 'ten',
      cat: 'starter',
      ico: '🔥',
      name: '10 Wins',
      desc: 'Reach 10 total victories',
      ok: prof.wins >= 10,
    },
    {
      id: 'cap25',
      cat: 'combat',
      ico: '🗡️',
      name: 'Capture Specialist',
      desc: 'Capture 25 enemy pieces',
      ok: prof.captures >= 25,
    },
    {
      id: 'caps',
      cat: 'combat',
      ico: '⚔️',
      name: '100 Captures',
      desc: 'Capture 100 enemy pieces',
      ok: prof.captures >= 100,
    },
    {
      id: 'checks20',
      cat: 'combat',
      ico: '⚡',
      name: 'Relentless Pressure',
      desc: 'Deliver 20 lifetime checks',
      ok: m.checksTotal >= 20,
    },
    {
      id: 'mat_dom',
      cat: 'combat',
      ico: '💎',
      name: 'Material Dominance',
      desc: 'Win a match ahead by 10+ material',
      ok: m.matDomWins >= 1,
    },
    {
      id: 'supreme_win',
      cat: 'survival',
      ico: '🛡️',
      name: 'Survival Expert',
      desc: 'Win a Chesser Supreme match',
      ok: m.supremeWins >= 1,
    },
    {
      id: 'icebreaker',
      cat: 'survival',
      ico: '❄️',
      name: 'Icebreaker',
      desc: 'Trigger a Checkmate Freeze in Supreme',
      ok: m.freezesTriggered >= 1,
    },
    {
      id: 'mate',
      cat: 'mastery',
      ico: '👑',
      name: 'Checkmate Master',
      desc: 'Win 5 games by checkmate',
      ok: (prof.mates || 0) >= 5,
    },
    {
      id: 'streak',
      cat: 'mastery',
      ico: '🔥',
      name: 'Perfect Streak',
      desc: 'Win 3 games in a row',
      ok: (prof.bestStreak || 0) >= 3,
    },
    {
      id: 'comeback',
      cat: 'mastery',
      ico: '🦅',
      name: 'Comeback Victory',
      desc: 'Win after trailing by 3+ material',
      ok: m.comebacks >= 1,
    },
    {
      id: 'clean_win',
      cat: 'mastery',
      ico: '✨',
      name: 'Surgical Victory',
      desc: 'Win a match losing 5 or fewer pieces',
      ok: m.cleanWins >= 1,
    },
  ];
}
