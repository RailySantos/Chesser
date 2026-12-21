export type Color = 'w' | 'b';
export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
export type PromoPiece = 'Q' | 'R' | 'B' | 'N';
export type PieceCode = `${Color}${PieceType}`;
export type CastleSide = 'K' | 'Q';
export type GameMode = 'classic' | 'supreme';
export type GameStatus = 'play' | 'over';
export type GameEndReason =
  | 'mate'
  | 'stale'
  | 'resign'
  | 'abandoned'
  | 'kings-removed'
  | 'king-captured'
  | 'insufficient'
  | 'repetition'
  | 'fifty-move'
  | 'elimination'
  | 'survival-ko'
  | 'stalled-siege';
export type MoveRejectReason = 'over' | 'piece' | 'cooldown' | 'recovering' | 'illegal' | 'frozen';

export const F = 'abcdefgh';

export const NM: Record<PieceType, string> = {
  K: 'King',
  Q: 'Queen',
  R: 'Rook',
  B: 'Bishop',
  N: 'Knight',
  P: 'Pawn',
};

export const GL: Record<PieceType, string> = {
  K: '♚',
  Q: '♛',
  R: '♜',
  B: '♝',
  N: '♞',
  P: '♟',
};

export const MAT: Record<PieceType, number> = {
  P: 1,
  N: 3,
  B: 3,
  R: 5,
  Q: 9,
  K: 0,
};

export const VAL: Record<PieceType, number> = {
  P: 100,
  N: 320,
  B: 330,
  R: 500,
  Q: 900,
  K: 5000,
};

export const PROMO_PIECES: readonly PromoPiece[] = ['Q', 'R', 'B', 'N'] as const;

export const AVATAR_IDS = [
  // Fictional chess legends
  'cagnus',
  'bikaru',
  'marry',
  'mobby',
  'pudith',
  'tikhail',
  'capabronca',
  'fishy',
  // Distinctive piece heroes
  'knight_ace',
  'queen_blaze',
  'rook_fort',
  'pawn_hero',
  // Classic Chesser speed emblems
  'bolt',
  'bullet',
  'beam',
  'comet',
  'meteor',
  'rocket',
  'sonic',
  'spark',
  'flame',
  'speed',
  'flash',
  'storm',
] as const;

export type AvatarId = (typeof AVATAR_IDS)[number];

export function isAvatarId(v: unknown): v is AvatarId {
  return typeof v === 'string' && (AVATAR_IDS as readonly string[]).includes(v);
}

export function isPromoPiece(v: unknown): v is PromoPiece {
  return typeof v === 'string' && (PROMO_PIECES as readonly string[]).includes(v);
}

export interface CastlingRights {
  wK: number;
  wQ: number;
  bK: number;
  bQ: number;
}

export interface EnPassantTarget {
  to: number;
  pawn: number;
  c: Color;
}

export interface Move {
  to: number;
  cap?: number;
  dbl?: 1;
  castle?: CastleSide;
  promo?: PromoPiece;
}

export interface MoveHistoryEntry {
  c: Color;
  t: PieceType;
  from: string;
  to: string;
  at: number;
  cap: PieceType | null;
  promo?: PromoPiece;
  castle?: CastleSide;
}

export interface SupremeFreezeState {
  frozen: Color;
  attacker: Color;
  until: number;
  durMs: number;
  capsAtStart: number;
  kingSq: number;
}

export interface SupremeReprieveInfo {
  c: Color;
  from: number;
  to: number;
  at: number;
}

export interface SupremeState {
  freeze: SupremeFreezeState | null;
  dryFreezes: number;
  freezesCount: Record<Color, number>;
  reprieves: Record<Color, number>;
  graceUntil: Record<Color, number>;
  lastReprieve: SupremeReprieveInfo | null;
}

export interface GameState {
  b: (PieceCode | null)[];
  rights: CastlingRights;
  ep: EnPassantTarget | null;
  ready: Record<Color, number>;
  cd: number;
  rec: Record<number, number>;
  rcd: number;
  cap: Record<Color, PieceCode[]>;
  hist: MoveHistoryEntry[];
  status: GameStatus;
  winner: Color | null;
  why?: GameEndReason;
  check: Record<Color, boolean>;
  checks: Record<Color, number>;
  sel: Record<Color, number | null>;
  selAt: Record<Color, number>;
  last: number[];
  t0: number;
  durMs?: number;
  noProgress?: number;
  posCounts?: Record<string, number>;
  mode?: GameMode;
  supreme?: SupremeState;
}

export type MoveResult =
  | { ok: true }
  | { ok: false; why: MoveRejectReason; left?: number };

export interface RecentMatch {
  opp: string;
  res: 'W' | 'L' | 'D';
  delta: number;
  rated: boolean;
  ranked: boolean;
  why: GameEndReason | string;
  ts: number;
  durMs: number;
}

export interface PlayerLite {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  rd: number;
  provisional: boolean;
  peak: number;
  ranked: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  captures: number;
  avgDurMs: number;
  created: number;
}

export interface PlayerPublic extends PlayerLite {
  recent: RecentMatch[];
}

export interface LeaderboardRow extends PlayerLite {
  rank: number;
}

export interface LeaderboardMe {
  rank: number;
  pointsToNextRank: number;
}

export interface LeaderboardResponse {
  total: number;
  page: number;
  size: number;
  sort: 'rating' | 'peak';
  rows: LeaderboardRow[];
  me: LeaderboardMe | null;
}

export interface GuestCreateResponse {
  id: string;
  secret: string;
  profile: PlayerPublic;
}

export type FriendStatus = 'online' | 'searching' | 'in-match' | 'offline';

export interface FriendEntry {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  provisional: boolean;
  status: FriendStatus;
}

export interface FriendRequestEntry {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  direction: 'in' | 'out';
  ts: number;
}

export interface FriendsListResponse {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
}

export interface RoomPlayerInfo {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  online: boolean;
}

export interface RatingChange {
  before: number;
  after: number;
  delta: number;
  provisional: boolean;
}

export interface MatchStatsSummary {
  moves: number;
  durMs: number;
  captures: Record<Color, number>;
}

export interface LastMoveInfo {
  c: Color;
  from: number;
  to: number;
}

/* WebSocket Protocol Messages */

export type ClientMsg =
  | { t: 'hello'; id?: string; secret?: string; token?: string }
  | { t: 'create'; ranked?: boolean; mode?: GameMode; cdMs?: number }
  | { t: 'join'; code: string }
  | { t: 'queue'; mode?: GameMode; cdMs?: number; ranked?: boolean }
  | { t: 'cancel' }
  | { t: 'move'; from: number; to: number; promo?: PromoPiece; clientMoveId?: string }
  | { t: 'chat'; text: string }
  | { t: 'report'; reason: string }
  | { t: 'resign' }
  | { t: 'rematch' }
  | { t: 'ping'; ts?: number };

export type ServerMsg =
  | { t: 'hello'; you: PlayerPublic; isGuest?: boolean }
  | { t: 'error'; error: string }
  | { t: 'room'; code: string; ranked: boolean; mode?: GameMode; cdMs?: number }
  | { t: 'queued'; mode?: GameMode; cdMs?: number; ranked?: boolean }
  | {
      t: 'state';
      seq?: number;
      room: string;
      ranked: boolean;
      mode?: GameMode;
      you?: Color;
      serverNow: number;
      status: 'wait' | 'play' | 'over';
      b: (PieceCode | null)[];
      rights: CastlingRights;
      ep: EnPassantTarget | null;
      cd: number;
      readyIn: Record<Color, number>;
      recIn: Record<number, number>;
      cap: Record<Color, PieceCode[]>;
      hist: MoveHistoryEntry[];
      check: Record<Color, boolean>;
      checks: Record<Color, number>;
      winner: Color | null;
      why?: GameEndReason;
      elapsed: number;
      last?: LastMoveInfo;
      atmo?: 'calm' | 'intense' | 'finale';
      combos?: Record<Color, { count: number; best: number }>;
      supremeFreeze?: {
        frozen: Color;
        attacker: Color;
        leftMs: number;
        durMs: number;
        kingSq: number;
      } | null;
      lastReprieve?: SupremeReprieveInfo | null;
      players: Partial<Record<Color, RoomPlayerInfo>>;
    }
  | { t: 'reject'; why: MoveRejectReason | 'duplicate'; left?: number; clientMoveId?: string }
  | { t: 'chat'; from: string; avatar: AvatarId; id: string; text: string; ts: number }
  | { t: 'reported' }
  | { t: 'rematch-offer' }
  | { t: 'opp'; online: boolean; graceMs?: number }
  | { t: 'pong'; serverNow: number; ts?: number }
  | { t: 'dm'; fromId: string; fromName: string; fromAvatar: AvatarId; message: unknown }
  | { t: 'friend-invite'; invite: unknown }
  | { t: 'friend-invite-declined'; inviteId: string; byId: string }
  | {
      t: 'over';
      matchId?: string;
      winner: Color | null;
      why: GameEndReason;
      rated: boolean;
      voidWhy: string | null;
      ratings: Record<Color, RatingChange>;
      stats: MatchStatsSummary;
    };
