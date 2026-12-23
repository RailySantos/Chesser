// Structured PostgreSQL storage with automatic CREATE TABLE IF NOT EXISTS migrations
// and an atomic local JSON fallback when DATABASE_URL is unset (local dev / tests).
import fs from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import type {
  DailyPuzzleRunRecord,
  DailyPuzzleStatsRecord,
} from '../shared/puzzles';
import type { AvatarId, Color, GameEndReason, RecentMatch } from '../shared/types';
import { AVATAR_IDS } from '../shared/types';
import * as G from './glicko';

export interface PlayerRecord {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  rd: number;
  peak: number;
  ranked: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  captures: number;
  dur: number;
  recent: RecentMatch[];
  created: number;
  last: number;
  googleSub?: string;
  email?: string;
  isGuest: boolean;
  blockedIds: string[];
  missionsJson?: Record<string, unknown>;
}

export interface SessionRecord {
  tokenHash: string;
  playerId: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredFriendReq {
  id: string;
  ts: number;
}

export interface FriendState {
  friends: string[];
  incoming: StoredFriendReq[];
  outgoing: StoredFriendReq[];
}

export interface FriendInvite {
  id: string;
  fromId: string;
  toId: string;
  code: string;
  mode: string;
  cdMs: number;
  ranked: boolean;
  expiresAt: number;
}

export interface DirectMessage {
  id: string;
  fromId: string;
  text: string;
  ts: number;
  readBy: string[];
}

export interface SavedMatchRecord {
  id: string;
  mode: string;
  cdMs: number;
  ranked: boolean;
  rated: boolean;
  voidWhy: string | null;
  winner: Color | null;
  why: GameEndReason | string;
  whiteId: string;
  blackId: string;
  durMs: number;
  ts: number;
  replayJson: unknown;
}

export interface ReportRecord {
  id: string;
  byId: string;
  targetId?: string;
  roomCode?: string;
  reason: string;
  ts: number;
}

export interface Db {
  readonly kind: 'pg' | 'json';
  close(): Promise<void>;
  withTransaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T>;
  // Players
  getPlayer(id: string): Promise<PlayerRecord | null>;
  getPlayerByGoogleSub(sub: string): Promise<PlayerRecord | null>;
  listPlayers(): Promise<PlayerRecord[]>;
  savePlayer(p: PlayerRecord): Promise<void>;
  updatePlayer(
    id: string,
    updater: (p: PlayerRecord) => PlayerRecord | void
  ): Promise<PlayerRecord | null>;
  // Auth / Sessions
  setGuestSecretHash(playerId: string, secretHash: string): Promise<void>;
  getGuestSecretHash(playerId: string): Promise<string | null>;
  linkGoogleSub(sub: string, playerId: string): Promise<boolean>;
  saveSession(s: SessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  // Friends & Invites
  getFriendState(playerId: string): Promise<FriendState>;
  saveFriendState(playerId: string, st: FriendState): Promise<void>;
  saveFriendInvite(inv: FriendInvite): Promise<void>;
  getFriendInvite(id: string): Promise<FriendInvite | null>;
  listFriendInvitesFor(playerId: string): Promise<FriendInvite[]>;
  deleteFriendInvite(id: string): Promise<void>;
  // Direct Messages
  getDmThread(aId: string, bId: string): Promise<DirectMessage[]>;
  appendDmMessage(aId: string, bId: string, msg: DirectMessage): Promise<DirectMessage[]>;
  markDmRead(aId: string, bId: string, readerId: string): Promise<void>;
  // Matches & Replays
  saveMatch(m: SavedMatchRecord): Promise<void>;
  getMatch(id: string): Promise<SavedMatchRecord | null>;
  listMatchesForPlayer(playerId: string, limit?: number): Promise<SavedMatchRecord[]>;
  // Reports & Daily Pair Limits
  saveReport(r: ReportRecord): Promise<void>;
  getPairTimestamps(aId: string, bId: string): Promise<number[]>;
  savePairTimestamps(aId: string, bId: string, timestamps: number[]): Promise<void>;
  // Daily Speed Puzzle Runs & Persistent Player Stats
  getDailyPuzzleRun(utcDay: string, playerId: string): Promise<DailyPuzzleRunRecord | null>;
  saveDailyPuzzleRun(run: DailyPuzzleRunRecord): Promise<void>;
  listDailyPuzzleRuns(utcDay: string, limit?: number): Promise<DailyPuzzleRunRecord[]>;
  getDailyPuzzleStats(playerId: string): Promise<DailyPuzzleStatsRecord>;
  saveDailyPuzzleStats(stats: DailyPuzzleStatsRecord): Promise<void>;
}

export interface DbTx extends Omit<Db, 'kind' | 'close' | 'withTransaction'> {}

export function pairKey(aId: string, bId: string): string {
  return [aId, bId].sort().join(':');
}

function normalizeReqs(raw: unknown): StoredFriendReq[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredFriendReq[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push({ id: item, ts: Date.now() });
    } else if (item && typeof item === 'object' && typeof (item as StoredFriendReq).id === 'string') {
      const r = item as StoredFriendReq;
      out.push({ id: r.id, ts: typeof r.ts === 'number' ? r.ts : Date.now() });
    }
  }
  return out;
}

export function normalizePlayer(raw: Partial<PlayerRecord> & { id: string }): PlayerRecord {
  const now = Date.now();
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Guest',
    avatar:
      raw.avatar && (AVATAR_IDS as readonly string[]).includes(raw.avatar)
        ? raw.avatar
        : AVATAR_IDS[0],
    rating: typeof raw.rating === 'number' ? raw.rating : G.INIT.rating,
    rd: typeof raw.rd === 'number' ? raw.rd : G.INIT.rd,
    peak: typeof raw.peak === 'number' ? raw.peak : G.INIT.rating,
    ranked: typeof raw.ranked === 'number' ? raw.ranked : 0,
    games: typeof raw.games === 'number' ? raw.games : 0,
    wins: typeof raw.wins === 'number' ? raw.wins : 0,
    losses: typeof raw.losses === 'number' ? raw.losses : 0,
    draws: typeof raw.draws === 'number' ? raw.draws : 0,
    captures: typeof raw.captures === 'number' ? raw.captures : 0,
    dur: typeof raw.dur === 'number' ? raw.dur : 0,
    recent: Array.isArray(raw.recent) ? raw.recent : [],
    created: typeof raw.created === 'number' ? raw.created : now,
    last: typeof raw.last === 'number' ? raw.last : now,
    googleSub: raw.googleSub,
    email: raw.email,
    isGuest: typeof raw.isGuest === 'boolean' ? raw.isGuest : !raw.googleSub,
    blockedIds: Array.isArray(raw.blockedIds) ? raw.blockedIds : [],
    missionsJson: raw.missionsJson,
  };
}

interface JsonSnapshot {
  players: Record<string, PlayerRecord>;
  guestSecrets: Record<string, string>;
  googleSubs: Record<string, string>;
  sessions: Record<string, SessionRecord>;
  friends: Record<string, FriendState>;
  invites: Record<string, FriendInvite>;
  dms: Record<string, DirectMessage[]>;
  matches: Record<string, SavedMatchRecord>;
  reports: Record<string, ReportRecord>;
  pairLimits: Record<string, number[]>;
  dailyPuzzleRuns: Record<string, DailyPuzzleRunRecord>;
  dailyPuzzleStats: Record<string, DailyPuzzleStatsRecord>;
}

const emptySnapshot = (): JsonSnapshot => ({
  players: {},
  guestSecrets: {},
  googleSubs: {},
  sessions: {},
  friends: {},
  invites: {},
  dms: {},
  matches: {},
  reports: {},
  pairLimits: {},
  dailyPuzzleRuns: {},
  dailyPuzzleStats: {},
});

export function defaultDailyPuzzleStats(playerId: string): DailyPuzzleStatsRecord {
  return {
    playerId,
    solvedCount: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastSolvedDay: null,
    bestTimeMs: null,
    totalTimeMs: 0,
    totalMistakes: 0,
    totalMoves: 0,
    history: [],
  };
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id text PRIMARY KEY,
  name text NOT NULL,
  avatar text NOT NULL,
  rating double precision NOT NULL,
  rd double precision NOT NULL,
  peak double precision NOT NULL,
  ranked integer NOT NULL DEFAULT 0,
  games integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  draws integer NOT NULL DEFAULT 0,
  captures integer NOT NULL DEFAULT 0,
  dur bigint NOT NULL DEFAULT 0,
  recent jsonb NOT NULL DEFAULT '[]'::jsonb,
  created bigint NOT NULL,
  last bigint NOT NULL,
  google_sub text UNIQUE,
  email text,
  is_guest boolean NOT NULL DEFAULT true,
  blocked_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  missions_json jsonb
);

CREATE TABLE IF NOT EXISTS guest_secrets (
  player_id text PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  secret_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS google_links (
  google_sub text PRIMARY KEY,
  player_id text NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  linked_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  player_id text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions(player_id);

CREATE TABLE IF NOT EXISTS friends (
  player_id text PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  friends jsonb NOT NULL DEFAULT '[]'::jsonb,
  incoming jsonb NOT NULL DEFAULT '[]'::jsonb,
  outgoing jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS friend_invites (
  id text PRIMARY KEY,
  from_id text NOT NULL,
  to_id text NOT NULL,
  code text NOT NULL,
  mode text NOT NULL,
  cd_ms integer NOT NULL,
  ranked boolean NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_to ON friend_invites(to_id);

CREATE TABLE IF NOT EXISTS dm_threads (
  pair_key text PRIMARY KEY,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY,
  mode text NOT NULL,
  cd_ms integer NOT NULL,
  ranked boolean NOT NULL,
  rated boolean NOT NULL,
  void_why text,
  winner text,
  why text NOT NULL,
  white_id text NOT NULL,
  black_id text NOT NULL,
  dur_ms bigint NOT NULL,
  ts bigint NOT NULL,
  replay_json jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_matches_white_ts ON matches(white_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_matches_black_ts ON matches(black_id, ts DESC);

CREATE TABLE IF NOT EXISTS reports (
  id text PRIMARY KEY,
  by_id text NOT NULL,
  target_id text,
  room_code text,
  reason text NOT NULL,
  ts bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS pair_limits (
  pair_key text PRIMARY KEY,
  timestamps jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS daily_puzzle_runs (
  utc_day text NOT NULL,
  player_id text NOT NULL,
  puzzle_id text NOT NULL,
  solved boolean NOT NULL DEFAULT false,
  time_ms integer NOT NULL DEFAULT 0,
  mistakes integer NOT NULL DEFAULT 0,
  used_hint boolean NOT NULL DEFAULT false,
  score integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 1,
  completed_at bigint NOT NULL,
  PRIMARY KEY (utc_day, player_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_puzzle_runs_day
  ON daily_puzzle_runs(utc_day, solved, time_ms ASC, score DESC);

CREATE TABLE IF NOT EXISTS daily_puzzle_stats (
  player_id text PRIMARY KEY,
  solved_count integer NOT NULL DEFAULT 0,
  current_streak integer NOT NULL DEFAULT 0,
  best_streak integer NOT NULL DEFAULT 0,
  last_solved_day text,
  best_time_ms integer,
  total_time_ms bigint NOT NULL DEFAULT 0,
  total_mistakes integer NOT NULL DEFAULT 0,
  total_moves integer NOT NULL DEFAULT 0,
  history jsonb NOT NULL DEFAULT '[]'::jsonb
);
`;

interface PgPlayerRow {
  id: string;
  name: string;
  avatar: AvatarId;
  rating: number;
  rd: number;
  peak: number;
  ranked: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  captures: number;
  dur: string | number;
  recent: RecentMatch[];
  created: string | number;
  last: string | number;
  google_sub: string | null;
  email: string | null;
  is_guest: boolean;
  blocked_ids: string[];
  missions_json: Record<string, unknown> | null;
}

const mapPlayerRow = (r: PgPlayerRow): PlayerRecord =>
  normalizePlayer({
    id: r.id,
    name: r.name,
    avatar: r.avatar,
    rating: Number(r.rating),
    rd: Number(r.rd),
    peak: Number(r.peak),
    ranked: Number(r.ranked),
    games: Number(r.games),
    wins: Number(r.wins),
    losses: Number(r.losses),
    draws: Number(r.draws),
    captures: Number(r.captures),
    dur: Number(r.dur),
    recent: r.recent || [],
    created: Number(r.created),
    last: Number(r.last),
    googleSub: r.google_sub ?? undefined,
    email: r.email ?? undefined,
    isGuest: Boolean(r.is_guest),
    blockedIds: r.blocked_ids || [],
    missionsJson: r.missions_json ?? undefined,
  });

function createPgTx(q: Pool | PoolClient): DbTx {
  const tx: DbTx = {
    async getPlayer(id) {
      const res = await q.query<PgPlayerRow>('SELECT * FROM players WHERE id=$1', [id]);
      return res.rows[0] ? mapPlayerRow(res.rows[0]) : null;
    },
    async getPlayerByGoogleSub(sub) {
      const res = await q.query<PgPlayerRow>(
        'SELECT p.* FROM players p LEFT JOIN google_links g ON g.player_id=p.id WHERE p.google_sub=$1 OR g.google_sub=$1 LIMIT 1',
        [sub]
      );
      return res.rows[0] ? mapPlayerRow(res.rows[0]) : null;
    },
    async listPlayers() {
      const res = await q.query<PgPlayerRow>('SELECT * FROM players');
      return res.rows.map(mapPlayerRow);
    },
    async savePlayer(p) {
      await q.query(
        `INSERT INTO players(
          id,name,avatar,rating,rd,peak,ranked,games,wins,losses,draws,captures,dur,
          recent,created,last,google_sub,email,is_guest,blocked_ids,missions_json
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
        ON CONFLICT(id) DO UPDATE SET
          name=EXCLUDED.name, avatar=EXCLUDED.avatar, rating=EXCLUDED.rating, rd=EXCLUDED.rd,
          peak=EXCLUDED.peak, ranked=EXCLUDED.ranked, games=EXCLUDED.games, wins=EXCLUDED.wins,
          losses=EXCLUDED.losses, draws=EXCLUDED.draws, captures=EXCLUDED.captures, dur=EXCLUDED.dur,
          recent=EXCLUDED.recent, last=EXCLUDED.last, google_sub=EXCLUDED.google_sub,
          email=EXCLUDED.email, is_guest=EXCLUDED.is_guest, blocked_ids=EXCLUDED.blocked_ids,
          missions_json=EXCLUDED.missions_json`,
        [
          p.id,
          p.name,
          p.avatar,
          p.rating,
          p.rd,
          p.peak,
          p.ranked,
          p.games,
          p.wins,
          p.losses,
          p.draws,
          p.captures,
          p.dur,
          JSON.stringify(p.recent || []),
          p.created,
          p.last,
          p.googleSub ?? null,
          p.email ?? null,
          p.isGuest,
          JSON.stringify(p.blockedIds || []),
          p.missionsJson ? JSON.stringify(p.missionsJson) : null,
        ]
      );
    },
    async updatePlayer(id, updater) {
      const res = await q.query<PgPlayerRow>('SELECT * FROM players WHERE id=$1 FOR UPDATE', [id]);
      if (!res.rows[0]) return null;
      const current = mapPlayerRow(res.rows[0]);
      const next = updater(current) || current;
      await tx.savePlayer(next);
      return next;
    },
    async setGuestSecretHash(playerId, secretHash) {
      await q.query(
        'INSERT INTO guest_secrets(player_id,secret_hash) VALUES($1,$2) ON CONFLICT(player_id) DO UPDATE SET secret_hash=$2',
        [playerId, secretHash]
      );
    },
    async getGuestSecretHash(playerId) {
      const res = await q.query<{ secret_hash: string }>(
        'SELECT secret_hash FROM guest_secrets WHERE player_id=$1',
        [playerId]
      );
      return res.rows[0]?.secret_hash ?? null;
    },
    async linkGoogleSub(sub, playerId) {
      const existing = await q.query<{ player_id: string }>(
        'SELECT player_id FROM google_links WHERE google_sub=$1',
        [sub]
      );
      if (existing.rows[0]) return existing.rows[0].player_id === playerId;
      await q.query(
        'INSERT INTO google_links(google_sub,player_id,linked_at) VALUES($1,$2,$3)',
        [sub, playerId, Date.now()]
      );
      return true;
    },
    async saveSession(s) {
      await q.query(
        'INSERT INTO sessions(token_hash,player_id,created_at,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(token_hash) DO UPDATE SET expires_at=$4',
        [s.tokenHash, s.playerId, s.createdAt, s.expiresAt]
      );
    },
    async getSession(tokenHash) {
      const res = await q.query<{
        token_hash: string;
        player_id: string;
        created_at: string;
        expires_at: string;
      }>('SELECT * FROM sessions WHERE token_hash=$1', [tokenHash]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        tokenHash: r.token_hash,
        playerId: r.player_id,
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
      };
    },
    async deleteSession(tokenHash) {
      await q.query('DELETE FROM sessions WHERE token_hash=$1', [tokenHash]);
    },
    async getFriendState(playerId) {
      const res = await q.query<{ friends: string[]; incoming: unknown; outgoing: unknown }>(
        'SELECT friends,incoming,outgoing FROM friends WHERE player_id=$1',
        [playerId]
      );
      const r = res.rows[0];
      if (!r) return { friends: [], incoming: [], outgoing: [] };
      return {
        friends: Array.isArray(r.friends) ? r.friends : [],
        incoming: normalizeReqs(r.incoming),
        outgoing: normalizeReqs(r.outgoing),
      };
    },
    async saveFriendState(playerId, st) {
      await q.query(
        `INSERT INTO friends(player_id,friends,incoming,outgoing) VALUES($1,$2,$3,$4)
         ON CONFLICT(player_id) DO UPDATE SET friends=$2,incoming=$3,outgoing=$4`,
        [
          playerId,
          JSON.stringify(st.friends),
          JSON.stringify(st.incoming),
          JSON.stringify(st.outgoing),
        ]
      );
    },
    async saveFriendInvite(inv) {
      await q.query(
        `INSERT INTO friend_invites(id,from_id,to_id,code,mode,cd_ms,ranked,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT(id) DO UPDATE SET expires_at=$8`,
        [inv.id, inv.fromId, inv.toId, inv.code, inv.mode, inv.cdMs, inv.ranked, inv.expiresAt]
      );
    },
    async getFriendInvite(id) {
      const res = await q.query<{
        id: string;
        from_id: string;
        to_id: string;
        code: string;
        mode: string;
        cd_ms: number;
        ranked: boolean;
        expires_at: string;
      }>('SELECT * FROM friend_invites WHERE id=$1', [id]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        fromId: r.from_id,
        toId: r.to_id,
        code: r.code,
        mode: r.mode,
        cdMs: Number(r.cd_ms),
        ranked: Boolean(r.ranked),
        expiresAt: Number(r.expires_at),
      };
    },
    async listFriendInvitesFor(playerId) {
      const now = Date.now();
      const res = await q.query<{
        id: string;
        from_id: string;
        to_id: string;
        code: string;
        mode: string;
        cd_ms: number;
        ranked: boolean;
        expires_at: string;
      }>(
        'SELECT * FROM friend_invites WHERE to_id=$1 AND expires_at>$2 ORDER BY expires_at DESC',
        [playerId, now]
      );
      return res.rows.map((r) => ({
        id: r.id,
        fromId: r.from_id,
        toId: r.to_id,
        code: r.code,
        mode: r.mode,
        cdMs: Number(r.cd_ms),
        ranked: Boolean(r.ranked),
        expiresAt: Number(r.expires_at),
      }));
    },
    async deleteFriendInvite(id) {
      await q.query('DELETE FROM friend_invites WHERE id=$1', [id]);
    },
    async getDmThread(aId, bId) {
      const res = await q.query<{ messages: DirectMessage[] }>(
        'SELECT messages FROM dm_threads WHERE pair_key=$1',
        [pairKey(aId, bId)]
      );
      return res.rows[0]?.messages ?? [];
    },
    async appendDmMessage(aId, bId, msg) {
      const pk = pairKey(aId, bId);
      const msgs = await tx.getDmThread(aId, bId);
      const next = [...msgs.slice(-199), msg];
      await q.query(
        'INSERT INTO dm_threads(pair_key,messages) VALUES($1,$2) ON CONFLICT(pair_key) DO UPDATE SET messages=$2',
        [pk, JSON.stringify(next)]
      );
      return next;
    },
    async markDmRead(aId, bId, readerId) {
      const pk = pairKey(aId, bId);
      const msgs = await tx.getDmThread(aId, bId);
      let changed = false;
      const next = msgs.map((m) => {
        if (!m.readBy.includes(readerId)) {
          changed = true;
          return { ...m, readBy: [...m.readBy, readerId] };
        }
        return m;
      });
      if (changed) {
        await q.query('UPDATE dm_threads SET messages=$2 WHERE pair_key=$1', [
          pk,
          JSON.stringify(next),
        ]);
      }
    },
    async saveMatch(m) {
      await q.query(
        `INSERT INTO matches(id,mode,cd_ms,ranked,rated,void_why,winner,why,white_id,black_id,dur_ms,ts,replay_json)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT(id) DO UPDATE SET replay_json=$13`,
        [
          m.id,
          m.mode,
          m.cdMs,
          m.ranked,
          m.rated,
          m.voidWhy,
          m.winner,
          m.why,
          m.whiteId,
          m.blackId,
          m.durMs,
          m.ts,
          JSON.stringify(m.replayJson),
        ]
      );
    },
    async getMatch(id) {
      const res = await q.query<{
        id: string;
        mode: string;
        cd_ms: number;
        ranked: boolean;
        rated: boolean;
        void_why: string | null;
        winner: Color | null;
        why: string;
        white_id: string;
        black_id: string;
        dur_ms: string;
        ts: string;
        replay_json: unknown;
      }>('SELECT * FROM matches WHERE id=$1', [id]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        mode: r.mode,
        cdMs: Number(r.cd_ms),
        ranked: Boolean(r.ranked),
        rated: Boolean(r.rated),
        voidWhy: r.void_why,
        winner: r.winner,
        why: r.why,
        whiteId: r.white_id,
        blackId: r.black_id,
        durMs: Number(r.dur_ms),
        ts: Number(r.ts),
        replayJson: r.replay_json,
      };
    },
    async listMatchesForPlayer(playerId, limit = 30) {
      const res = await q.query<{
        id: string;
        mode: string;
        cd_ms: number;
        ranked: boolean;
        rated: boolean;
        void_why: string | null;
        winner: Color | null;
        why: string;
        white_id: string;
        black_id: string;
        dur_ms: string;
        ts: string;
        replay_json: unknown;
      }>(
        'SELECT * FROM matches WHERE white_id=$1 OR black_id=$1 ORDER BY ts DESC LIMIT $2',
        [playerId, Math.max(1, Math.min(100, limit))]
      );
      return res.rows.map((r) => ({
        id: r.id,
        mode: r.mode,
        cdMs: Number(r.cd_ms),
        ranked: Boolean(r.ranked),
        rated: Boolean(r.rated),
        voidWhy: r.void_why,
        winner: r.winner,
        why: r.why,
        whiteId: r.white_id,
        blackId: r.black_id,
        durMs: Number(r.dur_ms),
        ts: Number(r.ts),
        replayJson: r.replay_json,
      }));
    },
    async saveReport(r) {
      await q.query(
        'INSERT INTO reports(id,by_id,target_id,room_code,reason,ts) VALUES($1,$2,$3,$4,$5,$6)',
        [r.id, r.byId, r.targetId ?? null, r.roomCode ?? null, r.reason, r.ts]
      );
    },
    async getPairTimestamps(aId, bId) {
      const res = await q.query<{ timestamps: number[] }>(
        'SELECT timestamps FROM pair_limits WHERE pair_key=$1',
        [pairKey(aId, bId)]
      );
      return res.rows[0]?.timestamps ?? [];
    },
    async savePairTimestamps(aId, bId, timestamps) {
      await q.query(
        'INSERT INTO pair_limits(pair_key,timestamps) VALUES($1,$2) ON CONFLICT(pair_key) DO UPDATE SET timestamps=$2',
        [pairKey(aId, bId), JSON.stringify(timestamps)]
      );
    },
    async getDailyPuzzleRun(utcDay, playerId) {
      const res = await q.query<{
        utc_day: string;
        player_id: string;
        puzzle_id: string;
        solved: boolean;
        time_ms: number;
        mistakes: number;
        used_hint: boolean;
        score: number;
        attempts: number;
        completed_at: string | number;
      }>('SELECT * FROM daily_puzzle_runs WHERE utc_day=$1 AND player_id=$2', [utcDay, playerId]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        utcDay: r.utc_day,
        playerId: r.player_id,
        puzzleId: r.puzzle_id,
        solved: Boolean(r.solved),
        timeMs: Number(r.time_ms),
        mistakes: Number(r.mistakes),
        usedHint: Boolean(r.used_hint),
        score: Number(r.score),
        attempts: Number(r.attempts),
        completedAt: Number(r.completed_at),
      };
    },
    async saveDailyPuzzleRun(run) {
      await q.query(
        `INSERT INTO daily_puzzle_runs(
          utc_day,player_id,puzzle_id,solved,time_ms,mistakes,used_hint,score,attempts,completed_at
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(utc_day,player_id) DO UPDATE SET
          puzzle_id=EXCLUDED.puzzle_id, solved=EXCLUDED.solved, time_ms=EXCLUDED.time_ms,
          mistakes=EXCLUDED.mistakes, used_hint=EXCLUDED.used_hint, score=EXCLUDED.score,
          attempts=EXCLUDED.attempts, completed_at=EXCLUDED.completed_at`,
        [
          run.utcDay,
          run.playerId,
          run.puzzleId,
          run.solved,
          run.timeMs,
          run.mistakes,
          run.usedHint,
          run.score,
          run.attempts,
          run.completedAt,
        ]
      );
    },
    async listDailyPuzzleRuns(utcDay, limit = 25) {
      const res = await q.query<{
        utc_day: string;
        player_id: string;
        puzzle_id: string;
        solved: boolean;
        time_ms: number;
        mistakes: number;
        used_hint: boolean;
        score: number;
        attempts: number;
        completed_at: string | number;
      }>(
        `SELECT * FROM daily_puzzle_runs
         WHERE utc_day=$1 AND solved=true
         ORDER BY time_ms ASC, score DESC, completed_at ASC
         LIMIT $2`,
        [utcDay, Math.max(1, Math.min(100, limit))]
      );
      return res.rows.map((r) => ({
        utcDay: r.utc_day,
        playerId: r.player_id,
        puzzleId: r.puzzle_id,
        solved: Boolean(r.solved),
        timeMs: Number(r.time_ms),
        mistakes: Number(r.mistakes),
        usedHint: Boolean(r.used_hint),
        score: Number(r.score),
        attempts: Number(r.attempts),
        completedAt: Number(r.completed_at),
      }));
    },
    async getDailyPuzzleStats(playerId) {
      const res = await q.query<{
        player_id: string;
        solved_count: number;
        current_streak: number;
        best_streak: number;
        last_solved_day: string | null;
        best_time_ms: number | null;
        total_time_ms: string | number;
        total_mistakes: number;
        total_moves: number;
        history: DailyPuzzleStatsRecord['history'];
      }>('SELECT * FROM daily_puzzle_stats WHERE player_id=$1', [playerId]);
      const r = res.rows[0];
      if (!r) return defaultDailyPuzzleStats(playerId);
      return {
        playerId: r.player_id,
        solvedCount: Number(r.solved_count),
        currentStreak: Number(r.current_streak),
        bestStreak: Number(r.best_streak),
        lastSolvedDay: r.last_solved_day,
        bestTimeMs: r.best_time_ms !== null ? Number(r.best_time_ms) : null,
        totalTimeMs: Number(r.total_time_ms),
        totalMistakes: Number(r.total_mistakes),
        totalMoves: Number(r.total_moves),
        history: Array.isArray(r.history) ? r.history : [],
      };
    },
    async saveDailyPuzzleStats(st) {
      await q.query(
        `INSERT INTO daily_puzzle_stats(
          player_id,solved_count,current_streak,best_streak,last_solved_day,
          best_time_ms,total_time_ms,total_mistakes,total_moves,history
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(player_id) DO UPDATE SET
          solved_count=EXCLUDED.solved_count, current_streak=EXCLUDED.current_streak,
          best_streak=EXCLUDED.best_streak, last_solved_day=EXCLUDED.last_solved_day,
          best_time_ms=EXCLUDED.best_time_ms, total_time_ms=EXCLUDED.total_time_ms,
          total_mistakes=EXCLUDED.total_mistakes, total_moves=EXCLUDED.total_moves,
          history=EXCLUDED.history`,
        [
          st.playerId,
          st.solvedCount,
          st.currentStreak,
          st.bestStreak,
          st.lastSolvedDay,
          st.bestTimeMs,
          st.totalTimeMs,
          st.totalMistakes,
          st.totalMoves,
          JSON.stringify((st.history || []).slice(0, 60)),
        ]
      );
    },
  };
  return tx;
}

export async function openDb(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === '0' ? false : { rejectUnauthorized: false },
    });
    await pool.query(PG_SCHEMA_SQL);
    const rootTx = createPgTx(pool);

    return {
      kind: 'pg',
      ...rootTx,
      async close() {
        await pool.end();
      },
      async withTransaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(createPgTx(client));
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
    };
  }

  // Local atomic JSON fallback (serialized transactions via promise queue)
  const file = process.env.DATA_FILE || './data.json';
  let data: JsonSnapshot = emptySnapshot();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<JsonSnapshot>;
    data = { ...emptySnapshot(), ...parsed };
  } catch {
    data = emptySnapshot();
  }

  const flush = (): void => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);
  };

  let txChain: Promise<unknown> = Promise.resolve();

  const jsonTx: DbTx = {
    async getPlayer(id) {
      return data.players[id] ? clone(data.players[id]) : null;
    },
    async getPlayerByGoogleSub(sub) {
      const pid = data.googleSubs[sub];
      if (pid && data.players[pid]) return clone(data.players[pid]);
      const found = Object.values(data.players).find((p) => p.googleSub === sub);
      return found ? clone(found) : null;
    },
    async listPlayers() {
      return Object.values(data.players).map((p) => clone(p));
    },
    async savePlayer(p) {
      data.players[p.id] = clone(p);
      flush();
    },
    async updatePlayer(id, updater) {
      const cur = data.players[id];
      if (!cur) return null;
      const working = clone(cur);
      const next = updater(working) || working;
      data.players[id] = clone(next);
      flush();
      return clone(next);
    },
    async setGuestSecretHash(playerId, secretHash) {
      data.guestSecrets[playerId] = secretHash;
      flush();
    },
    async getGuestSecretHash(playerId) {
      return data.guestSecrets[playerId] ?? null;
    },
    async linkGoogleSub(sub, playerId) {
      const existing = data.googleSubs[sub];
      if (existing) return existing === playerId;
      data.googleSubs[sub] = playerId;
      flush();
      return true;
    },
    async saveSession(s) {
      data.sessions[s.tokenHash] = clone(s);
      flush();
    },
    async getSession(tokenHash) {
      return data.sessions[tokenHash] ? clone(data.sessions[tokenHash]) : null;
    },
    async deleteSession(tokenHash) {
      delete data.sessions[tokenHash];
      flush();
    },
    async getFriendState(playerId) {
      const raw = data.friends[playerId];
      if (!raw) return { friends: [], incoming: [], outgoing: [] };
      return {
        friends: Array.isArray(raw.friends) ? [...raw.friends] : [],
        incoming: normalizeReqs(raw.incoming),
        outgoing: normalizeReqs(raw.outgoing),
      };
    },
    async saveFriendState(playerId, st) {
      data.friends[playerId] = clone(st);
      flush();
    },
    async saveFriendInvite(inv) {
      data.invites[inv.id] = clone(inv);
      flush();
    },
    async getFriendInvite(id) {
      return data.invites[id] ? clone(data.invites[id]) : null;
    },
    async listFriendInvitesFor(playerId) {
      const now = Date.now();
      return Object.values(data.invites)
        .filter((inv) => inv.toId === playerId && inv.expiresAt > now)
        .sort((a, b) => b.expiresAt - a.expiresAt)
        .map((inv) => clone(inv));
    },
    async deleteFriendInvite(id) {
      delete data.invites[id];
      flush();
    },
    async getDmThread(aId, bId) {
      const pk = pairKey(aId, bId);
      return data.dms[pk] ? clone(data.dms[pk]) : [];
    },
    async appendDmMessage(aId, bId, msg) {
      const pk = pairKey(aId, bId);
      const next = [...(data.dms[pk] || []).slice(-199), clone(msg)];
      data.dms[pk] = next;
      flush();
      return clone(next);
    },
    async markDmRead(aId, bId, readerId) {
      const pk = pairKey(aId, bId);
      const list = data.dms[pk];
      if (!list) return;
      let changed = false;
      for (const m of list) {
        if (!m.readBy.includes(readerId)) {
          m.readBy.push(readerId);
          changed = true;
        }
      }
      if (changed) flush();
    },
    async saveMatch(m) {
      data.matches[m.id] = clone(m);
      flush();
    },
    async getMatch(id) {
      return data.matches[id] ? clone(data.matches[id]) : null;
    },
    async listMatchesForPlayer(playerId, limit = 30) {
      return Object.values(data.matches)
        .filter((m) => m.whiteId === playerId || m.blackId === playerId)
        .sort((a, b) => b.ts - a.ts)
        .slice(0, Math.max(1, Math.min(100, limit)))
        .map((m) => clone(m));
    },
    async saveReport(r) {
      data.reports[r.id] = clone(r);
      flush();
    },
    async getPairTimestamps(aId, bId) {
      const pk = pairKey(aId, bId);
      return data.pairLimits[pk] ? clone(data.pairLimits[pk]) : [];
    },
    async savePairTimestamps(aId, bId, timestamps) {
      const pk = pairKey(aId, bId);
      data.pairLimits[pk] = clone(timestamps);
      flush();
    },
    async getDailyPuzzleRun(utcDay, playerId) {
      const key = `${utcDay}:${playerId}`;
      return data.dailyPuzzleRuns[key] ? clone(data.dailyPuzzleRuns[key]) : null;
    },
    async saveDailyPuzzleRun(run) {
      const key = `${run.utcDay}:${run.playerId}`;
      data.dailyPuzzleRuns[key] = clone(run);
      flush();
    },
    async listDailyPuzzleRuns(utcDay, limit = 25) {
      return Object.values(data.dailyPuzzleRuns)
        .filter((r) => r.utcDay === utcDay && r.solved)
        .sort(
          (a, b) =>
            a.timeMs - b.timeMs || b.score - a.score || a.completedAt - b.completedAt
        )
        .slice(0, Math.max(1, Math.min(100, limit)))
        .map((r) => clone(r));
    },
    async getDailyPuzzleStats(playerId) {
      return data.dailyPuzzleStats[playerId]
        ? clone(data.dailyPuzzleStats[playerId])
        : defaultDailyPuzzleStats(playerId);
    },
    async saveDailyPuzzleStats(st) {
      const copy = clone(st);
      copy.history = (copy.history || []).slice(0, 60);
      data.dailyPuzzleStats[st.playerId] = copy;
      flush();
    },
  };

  return {
    kind: 'json',
    ...jsonTx,
    async close() {
      flush();
    },
    withTransaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
      const run = txChain.then(async () => {
        const backup = clone(data);
        try {
          return await fn(jsonTx);
        } catch (err) {
          data = backup;
          flush();
          throw err;
        }
      });
      txChain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
  };
}
