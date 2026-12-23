import type {
  AvatarId,
  Color,
  GameEndReason,
  GameMode,
  Move,
  MoveHistoryEntry,
  PromoPiece,
} from '../shared/types';
import type { MissionProgressData } from '../shared/missions';
import type { MatchReplayRecord } from '../shared/replay';

export type AnimMode = 'full' | 'subtle' | 'off';
export type BoardTheme = 'oak' | 'walnut' | 'maple';
export type PieceTheme = 'classic' | 'royal' | 'parchment';
export type ThreatMode = 'off' | 'basic' | 'full';
export type Difficulty = 'easy' | 'medium' | 'hard';

export type BoardOrientationPref = 'auto' | 'white';

export interface VisualOptions {
  anim: AnimMode;
  board: BoardTheme;
  pieces: PieceTheme;
  legalInd: boolean;
  threatInd: ThreatMode;
  autoQueen: boolean;
  cursor: boolean;
  uiSfx: boolean;
  moveTrail: boolean;
  lastMoveHl: boolean;
  coords: boolean;
  orientation: BoardOrientationPref;
  highContrast: boolean;
  focusMode: boolean;
}

export interface LocalRecentMatch {
  opp: string;
  res: 'W' | 'L' | 'D';
  why?: GameEndReason | string;
  moves: number;
  caps: number;
  durMs: number;
  mode: string;
  cdMs?: number;
  eloDelta?: number | null;
  ts: number;
  replay?: MatchReplayRecord;
}

export interface LocalProfile {
  id: string | null;
  secret: string | null;
  name: string;
  avatar: AvatarId;
  rating: number | null;
  peak: number | null;
  provisional: boolean;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  captures: number;
  mates: number;
  durMs: number;
  streak: number;
  bestStreak: number;
  fastestWinMs: number | null;
  recent: LocalRecentMatch[];
  missions: MissionProgressData;
}

export interface MatchMode {
  ai: Color | null;
  lv: Difficulty;
  ranked: boolean;
  gameMode: GameMode;
  online?: boolean;
  myColor?: Color | null;
  roomCode?: string | null;
  oppAvatar?: AvatarId | null;
  oppRating?: number | null;
  oppOnline?: boolean;
  rematchOffered?: boolean;
}

export interface SetupConfig {
  vs: 0 | 1;
  lv: Difficulty;
  me: Color;
  ranked: boolean;
  gameMode: GameMode;
}

export interface Premove {
  from: number;
  to: number;
  promo: PromoPiece;
}

export interface PendingPromo {
  c: Color;
  from: number;
  to: number;
}

export interface DragState {
  i: number;
  c: Color;
  x: number;
  y: number;
  id: number;
  on: boolean;
  touch: boolean;
  lastSq: number;
  g?: HTMLDivElement;
  legSet?: Map<number, Move>;
  rect?: DOMRect;
  sqSize?: number;
  hoverEl?: HTMLElement | null;
  hoverCls?: string;
}

export interface AnimEntry {
  t: number;
  a: number;
  h: Partial<MoveHistoryEntry>;
  chk?: boolean;
  esc?: boolean;
  pre?: boolean;
  fx?: boolean;
}

export interface BoardAnalysis {
  atkBy: Record<Color, Set<number>>;
  attacked: Record<number, number>;
  defended: Record<number, number>;
  hanging: Record<number, number>;
  byCheaper: Record<number, number>;
}

export interface MaterialBalance {
  w: number;
  b: number;
  diff: number;
}

export interface Achievement {
  id: string;
  ico: string;
  name: string;
  desc: string;
  ok: boolean;
  cat?: 'starter' | 'combat' | 'survival' | 'mastery';
}

export type AvatarCategory = 'legends' | 'pieces' | 'speed';

export interface AvatarDef {
  id: AvatarId;
  name: string;
  title: string;
  cat: AvatarCategory;
  bg: string;
  fg: string;
  svg: string;
}
