// CHESSER Authoritative Multiplayer Server
// HTTP (guest & Google auth, profiles, leaderboard, friends, invites, DMs, matches/replays, static web)
// + WebSocket /ws (rooms, adaptive matchmaking, Classic & Chesser Supreme, freeze/reprieve, sync, chat).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer, RawData } from 'ws';
import { evaluateAtmosphere, type AtmospherePhase } from '../shared/atmosphere';
import { freshCombos, recordComboMove, type MatchCombos } from '../shared/combo';
import { fresh, resolveSupremeFreezeEnd, sqn, tryMove } from '../shared/engine';
import {
  captureReplayFrame,
  createInitialReplayFrame,
  type MatchReplayRecord,
  type ReplayEventTag,
  type ReplayFrame,
} from '../shared/replay';
import {
  ClientMsg,
  Color,
  FriendEntry,
  FriendRequestEntry,
  FriendStatus,
  FriendsListResponse,
  GameEndReason,
  GameMode,
  GameState,
  GuestCreateResponse,
  LastMoveInfo,
  LeaderboardResponse,
  LeaderboardRow,
  NM,
  PlayerLite,
  PlayerPublic,
  RatingChange,
  RecentMatch,
  RoomPlayerInfo,
  ServerMsg,
  isAvatarId,
  isPromoPiece,
} from '../shared/types';
import {
  createGuestAccount,
  randomHex,
  sanitizeName,
  verifyGuestCredentials,
  verifyPersistentSession,
} from './auth';
import { openDb, type PlayerRecord } from './db';
import * as G from './glicko';
import {
  MatchQueue,
  MoveDeduplicator,
  normalizeCooldown,
  normalizeGameMode,
} from './matchmaking';
import { handleDailyPuzzleRoutes } from './daily-puzzle';
import { extractBearerToken, handleSocialAndAuthRoutes } from './social';

const GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 60000;
const MIN_RATED_MOVES = 6;
const PAIR_LIMIT = 5;
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

interface AuthedWebSocket extends WebSocket {
  pid?: string | null;
  rate?: number[];
}

interface Seat {
  id: string;
  ws: AuthedWebSocket | null;
  name: string;
  avatar: PlayerRecord['avatar'];
  rating: number;
  chat: number[];
  color?: Color;
  timer?: ReturnType<typeof setTimeout>;
}

interface ChatRecord {
  t: 'chat';
  from: string;
  avatar: PlayerRecord['avatar'];
  id: string;
  text: string;
  ts: number;
}

interface Room {
  code: string;
  ranked: boolean;
  mode: GameMode;
  cdMs: number;
  seats: Seat[];
  status: 'wait' | 'play' | 'over';
  chat: ChatRecord[];
  rm: Set<string>;
  seq: number;
  S?: GameState | null;
  combos: MatchCombos;
  atmo: AtmospherePhase;
  replayFrames: ReplayFrame[];
  freezeTimer?: ReturnType<typeof setTimeout>;
  bothDcTimer?: ReturnType<typeof setTimeout>;
  swap?: boolean;
  flip?: boolean;
}

const clean = (s: unknown, n: number): string => sanitizeName(s, n);

const pub = (p: PlayerRecord): PlayerPublic => ({
  id: p.id,
  name: p.name,
  avatar: p.avatar,
  rating: Math.round(p.rating),
  rd: Math.round(p.rd),
  provisional: p.rd > 110 || p.ranked < 10,
  peak: Math.round(p.peak),
  ranked: p.ranked,
  games: p.games,
  wins: p.wins,
  losses: p.losses,
  draws: p.draws,
  captures: p.captures,
  avgDurMs: p.games ? Math.round(p.dur / p.games) : 0,
  recent: p.recent || [],
  created: p.created,
});

const lite = (p: PlayerRecord): PlayerLite => {
  const { recent: _recent, ...rest } = pub(p);
  return rest;
};

const json = (res: ServerResponse, code: number, payload: unknown): void => {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': process.env.CORS_ORIGIN || '*',
    'access-control-allow-headers': 'content-type,authorization',
    'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
  });
  res.end(JSON.stringify(payload));
};

const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    let d = '';
    req.on('data', (chunk: Buffer | string) => {
      d += chunk.toString();
      if (d.length > 16384) req.destroy();
    });
    req.on('end', () => {
      try {
        const parsed: unknown = JSON.parse(d || '{}');
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {}
        );
      } catch {
        resolve({});
      }
    });
  });

const out = (ws: AuthedWebSocket | null | undefined, msg: ServerMsg): void => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function findWebDistDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'dist', 'web'),
    path.resolve(__dirname, '..', '..', 'web'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

function tryServeStatic(webDir: string | null, reqPath: string, res: ServerResponse): boolean {
  if (!webDir) return false;
  if (reqPath.startsWith('/api/') || reqPath === '/ws') return false;
  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const safePath = path.resolve(webDir, rel);
  if (!safePath.startsWith(webDir)) return false;

  const target =
    fs.existsSync(safePath) && fs.statSync(safePath).isFile()
      ? safePath
      : !path.extname(rel)
        ? path.join(webDir, 'index.html')
        : null;
  if (!target || !fs.existsSync(target)) return false;

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
  });
  fs.createReadStream(target).pipe(res);
  return true;
}

async function main(): Promise<void> {
  const db = await openDb();
  const webDir = findWebDistDir();
  const rooms = new Map<string, Room>();
  const byPlayer = new Map<string, string>();
  const socks = new Map<string, AuthedWebSocket>();
  const blockedCache = new Map<string, Set<string>>();
  const matchQueue = new MatchQueue();
  const moveDedup = new MoveDeduplicator(64);
  const httpRate = new Map<string, number[]>();

  // Preload block sets for fast matchmaking compatibility checks
  for (const p of await db.listPlayers()) {
    if (p.blockedIds?.length) blockedCache.set(p.id, new Set(p.blockedIds));
  }

  const isBlockedPair = (aId: string, bId: string): boolean =>
    Boolean(blockedCache.get(aId)?.has(bId) || blockedCache.get(bId)?.has(aId));

  const authenticate = async (creds: {
    id?: unknown;
    secret?: unknown;
    token?: unknown;
  }): Promise<string | null> => {
    if (typeof creds.token === 'string' && creds.token) {
      const pid = await verifyPersistentSession(db, creds.token);
      if (pid) return pid;
    }
    if (typeof creds.id === 'string' && typeof creds.secret === 'string') {
      const ok = await verifyGuestCredentials(db, creds.id, creds.secret);
      if (ok) return creds.id;
    }
    return null;
  };

  const notifyPlayer = (playerId: string, payload: Record<string, unknown>): void => {
    const ws = socks.get(playerId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const seatOf = (r: Room, id: string): Seat | undefined => r.seats.find((s) => s.id === id);
  const other = (r: Room, id: string): Seat | undefined => r.seats.find((s) => s.id !== id);
  const roomOf = (id: string): Room | undefined => {
    const code = byPlayer.get(id);
    return code ? rooms.get(code) : undefined;
  };

  const presenceOf = (pid: string): FriendStatus => {
    const r = roomOf(pid);
    if (r && r.status === 'play') return 'in-match';
    if (matchQueue.has(pid)) return 'searching';
    return socks.has(pid) ? 'online' : 'offline';
  };

  const mkSeat = async (pid: string, ws: AuthedWebSocket | null): Promise<Seat | null> => {
    const p = await db.getPlayer(pid);
    if (!p) return null;
    if (p.blockedIds?.length) blockedCache.set(p.id, new Set(p.blockedIds));
    else blockedCache.delete(p.id);
    return {
      id: p.id,
      ws,
      name: p.name,
      avatar: p.avatar,
      rating: Math.round(p.rating),
      chat: [],
    };
  };

  const genRoomCode = (): string => {
    let code: string;
    do {
      code = Array.from({ length: 5 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
    } while (rooms.has(code));
    return code;
  };

  const createWaitingRoom = async (
    hostId: string,
    opts: { mode: GameMode; cdMs: number; ranked: boolean }
  ): Promise<Room | null> => {
    const existing = roomOf(hostId);
    if (existing && existing.status !== 'over') return null;
    const hostWs = socks.get(hostId) ?? null;
    const hostSeat = await mkSeat(hostId, hostWs);
    if (!hostSeat) return null;

    const code = genRoomCode();
    const room: Room = {
      code,
      ranked: opts.ranked,
      mode: normalizeGameMode(opts.mode),
      cdMs: normalizeCooldown(opts.cdMs),
      seats: [hostSeat],
      status: 'wait',
      chat: [],
      rm: new Set(),
      seq: 0,
      combos: freshCombos(),
      atmo: 'calm',
      replayFrames: [],
    };
    rooms.set(code, room);
    byPlayer.set(hostId, code);
    out(hostWs, { t: 'room', code, ranked: room.ranked, mode: room.mode, cdMs: room.cdMs });
    return room;
  };

  const snap = (r: Room, s: Seat, last?: LastMoveInfo): ServerMsg => {
    const S = r.S!;
    const now = Date.now();
    const recIn: Record<number, number> = {};
    for (const k of Object.keys(S.rec)) {
      const sq = Number(k);
      if (S.rec[sq] > now) {
        recIn[sq] = S.rec[sq] - now;
      }
    }
    const players: Partial<Record<Color, RoomPlayerInfo>> = {};
    for (const x of r.seats) {
      if (x.color) {
        players[x.color] = {
          id: x.id,
          name: x.name,
          avatar: x.avatar,
          rating: x.rating,
          online: !!x.ws,
        };
      }
    }
    const fz = S.supreme?.freeze;
    const supremeFreeze =
      fz && fz.until > now
        ? {
            frozen: fz.frozen,
            attacker: fz.attacker,
            leftMs: Math.max(0, fz.until - now),
            durMs: fz.durMs,
            kingSq: fz.kingSq,
          }
        : null;

    return {
      t: 'state',
      seq: r.seq,
      room: r.code,
      ranked: r.ranked,
      mode: r.mode,
      you: s.color,
      serverNow: now,
      status: r.status,
      b: S.b,
      rights: S.rights,
      ep: S.ep,
      cd: S.cd,
      readyIn: {
        w: Math.max(0, S.ready.w - now),
        b: Math.max(0, S.ready.b - now),
      },
      recIn,
      cap: S.cap,
      hist: S.hist,
      check: S.check,
      checks: S.checks,
      winner: S.winner,
      why: S.why,
      elapsed: now - S.t0,
      last,
      atmo: r.atmo,
      combos: {
        w: { count: r.combos.w.count, best: r.combos.w.best },
        b: { count: r.combos.b.count, best: r.combos.b.best },
      },
      supremeFreeze,
      lastReprieve: S.supreme?.lastReprieve ?? null,
      players,
    };
  };

  const bcast = (r: Room, fn: (s: Seat) => ServerMsg): void => {
    for (const s of r.seats) {
      out(s.ws, fn(s));
    }
  };

  const clearRoomTimers = (r: Room): void => {
    if (r.freezeTimer) {
      clearTimeout(r.freezeTimer);
      r.freezeTimer = undefined;
    }
    if (r.bothDcTimer) {
      clearTimeout(r.bothDcTimer);
      r.bothDcTimer = undefined;
    }
    for (const s of r.seats) {
      if (s.timer) {
        clearTimeout(s.timer);
        s.timer = undefined;
      }
    }
  };

  const scheduleSupremeFreezeEnd = (r: Room): void => {
    if (r.freezeTimer) {
      clearTimeout(r.freezeTimer);
      r.freezeTimer = undefined;
    }
    const fz = r.S?.supreme?.freeze;
    if (!fz || r.status !== 'play') return;
    const delay = Math.max(20, fz.until - Date.now() + 15);
    r.freezeTimer = setTimeout(() => {
      void (async () => {
        if (!r.S || r.status !== 'play') return;
        const now = Date.now();
        const outcome = resolveSupremeFreezeEnd(r.S, now);
        if (outcome === 'none') return;
        if (outcome === 'reprieve' && r.S.supreme?.lastReprieve) {
          const lr = r.S.supreme.lastReprieve;
          r.replayFrames.push(
            captureReplayFrame(r.S, {
              step: r.replayFrames.length,
              now,
              kind: 'reprieve',
              c: lr.c,
              from: lr.from,
              to: lr.to,
              label: `Royal Reprieve ${sqn(lr.from).toUpperCase()}→${sqn(lr.to).toUpperCase()}`,
              atmo: r.atmo,
              eventTag: 'reprieve',
              eventText: `Royal Reprieve! King escaped to ${sqn(lr.to).toUpperCase()}`,
            })
          );
        }
        r.seq++;
        bcast(r, (s) => snap(r, s));
        if ((r.S.status as string) === 'over') {
          await finish(r, r.S.winner, r.S.why ?? 'survival-ko');
        }
      })();
    }, delay);
  };

  const startRoom = (r: Room): void => {
    clearRoomTimers(r);
    const [a, b] = r.seats;
    const wFirst = r.swap ? !!r.flip : Math.random() < 0.5;
    a.color = wFirst ? 'w' : 'b';
    b.color = wFirst ? 'b' : 'w';
    const now = Date.now();
    r.S = fresh(now, r.cdMs, r.mode);
    r.status = 'play';
    r.rm = new Set();
    r.seq = (r.seq || 0) + 1;
    r.combos = freshCombos();
    r.atmo = 'calm';
    r.replayFrames = [createInitialReplayFrame(r.S)];
    moveDedup.clearRoom(r.code);
    bcast(r, (s) => snap(r, s));
  };

  const finish = async (
    r: Room,
    winner: Color | null,
    why: GameEndReason
  ): Promise<void> => {
    if (r.status === 'over' || !r.S) return;
    r.status = 'over';
    r.S.status = 'over';
    r.S.winner = winner;
    r.S.why = why;
    clearRoomTimers(r);

    const S = r.S;
    const endTs = Date.now();
    const dur = Math.max(1000, endTs - S.t0);
    const moves = S.hist.length;
    const matchId = `m_${endTs.toString(36)}_${r.code.toLowerCase()}`;

    const ratings: Record<Color, RatingChange> = {
      w: { before: 0, after: 0, delta: 0, provisional: true },
      b: { before: 0, after: 0, delta: 0, provisional: true },
    };
    let rated = r.ranked && moves >= MIN_RATED_MOVES;
    let voidWhy: string | null = r.ranked && !rated ? 'too few moves' : null;

    await db.withTransaction(async (tx) => {
      const loaded = await Promise.all(r.seats.map((s) => tx.getPlayer(s.id)));
      const by: Partial<Record<Color, { s: Seat; p: PlayerRecord }>> = {};
      r.seats.forEach((s, i) => {
        const p = loaded[i];
        if (s.color && p) by[s.color] = { s, p };
      });
      if (!by.w || !by.b) return;
      const byAll: Record<Color, { s: Seat; p: PlayerRecord }> = { w: by.w, b: by.b };

      if (rated) {
        const existing = await tx.getPairTimestamps(by.w.p.id, by.b.p.id);
        const recent = existing.filter((t) => endTs - t < 864e5);
        if (recent.length >= PAIR_LIMIT) {
          rated = false;
          voidWhy = 'pair limit (24h)';
        } else {
          recent.push(endTs);
          await tx.savePairTimestamps(by.w.p.id, by.b.p.id, recent);
        }
      }

      const pre: Record<Color, G.GlickoRating> = {
        w: G.prep(by.w.p),
        b: G.prep(by.b.p),
      };

      for (const c of ['w', 'b'] as const) {
        const o: Color = c === 'w' ? 'b' : 'w';
        const p = byAll[c].p;
        const oppP = byAll[o].p;
        const sc = winner ? (winner === c ? 1 : 0) : 0.5;

        p.games++;
        if (winner === c) p.wins++;
        else if (!winner) p.draws++;
        else p.losses++;

        p.captures += S.cap[c].length;
        p.dur += dur;

        let delta = 0;
        if (rated) {
          const next = G.update(pre[c], pre[o], sc);
          delta = Math.round(next.rating) - Math.round(p.rating);
          p.rating = next.rating;
          p.rd = next.rd;
          p.peak = Math.max(p.peak, p.rating);
          p.ranked++;
          p.last = endTs;
        }

        const entry: RecentMatch = {
          opp: oppP.name,
          res: winner ? (winner === c ? 'W' : 'L') : 'D',
          delta,
          rated,
          ranked: r.ranked,
          why,
          ts: endTs,
          durMs: dur,
        };
        p.recent = [entry, ...(p.recent || [])].slice(0, 30);

        ratings[c] = {
          before: Math.round(pre[c].rating),
          after: Math.round(p.rating),
          delta,
          provisional: p.rd > 110 || p.ranked < 10,
        };
      }

      await tx.savePlayer(by.w.p);
      await tx.savePlayer(by.b.p);

      const modeLabel = `${r.mode === 'supreme' ? 'Supreme' : 'Classic'} · ${r.ranked ? 'Ranked' : 'Casual'}`;
      const replayObj: MatchReplayRecord = {
        id: matchId,
        white: by.w.p.name,
        black: by.b.p.name,
        mySide: 'w',
        mode: r.mode,
        modeLabel,
        cdMs: r.cdMs,
        winner,
        why,
        durMs: dur,
        ts: endTs,
        eloDelta: ratings.w.delta,
        frames: r.replayFrames,
      };

      await tx.saveMatch({
        id: matchId,
        mode: r.mode,
        cdMs: r.cdMs,
        ranked: r.ranked,
        rated,
        voidWhy,
        winner,
        why,
        whiteId: by.w.p.id,
        blackId: by.b.p.id,
        durMs: dur,
        ts: endTs,
        replayJson: replayObj,
      });
    });

    r.seq++;
    bcast(r, () => ({
      t: 'over',
      matchId,
      winner,
      why,
      rated,
      voidWhy,
      ratings,
      stats: {
        moves,
        durMs: dur,
        captures: { w: S.cap.w.length, b: S.cap.b.length },
      },
    }));
    bcast(r, (s) => snap(r, s));

    setTimeout(() => {
      rooms.delete(r.code);
      moveDedup.clearRoom(r.code);
      for (const s of r.seats) {
        if (byPlayer.get(s.id) === r.code) {
          byPlayer.delete(s.id);
        }
      }
    }, 300000);
  };

  const pairMatchedPlayers = async (aId: string, bId: string, opts: { mode: GameMode; cdMs: number; ranked: boolean }): Promise<void> => {
    const wsA = socks.get(aId);
    const wsB = socks.get(bId);
    if (!wsA || wsA.readyState !== WebSocket.OPEN || !wsB || wsB.readyState !== WebSocket.OPEN) {
      return;
    }
    const room = await createWaitingRoom(aId, opts);
    if (!room) return;
    const seatB = await mkSeat(bId, wsB);
    if (!seatB) {
      rooms.delete(room.code);
      byPlayer.delete(aId);
      return;
    }
    room.seats.push(seatB);
    byPlayer.set(bId, room.code);
    out(wsB, { t: 'room', code: room.code, ranked: room.ranked, mode: room.mode, cdMs: room.cdMs });
    startRoom(room);
  };

  // Periodic adaptive Elo matchmaking sweep (matches players as their Elo range widens)
  const sweepTimer = setInterval(() => {
    const pairs = matchQueue.sweep(Date.now(), isBlockedPair);
    for (const [a, b] of pairs) {
      void pairMatchedPlayers(a.id, b.id, { mode: a.mode, cdMs: a.cdMs, ranked: a.ranked });
    }
  }, 2000);

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://x');

      if (req.method === 'OPTIONS') {
        json(res, 204, {});
        return;
      }

      // Basic per-IP HTTP rate limiting for API endpoints (120 req / 10s)
      if (u.pathname.startsWith('/api/')) {
        const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local')
          .split(',')[0]
          .trim();
        const now = Date.now();
        const hits = (httpRate.get(ip) || []).filter((t) => now - t < 10000);
        if (hits.length >= 120) {
          json(res, 429, { error: 'rate_limit' });
          return;
        }
        hits.push(now);
        httpRate.set(ip, hits);
      }

      if ((u.pathname === '/privacy' || u.pathname === '/terms') && req.method === 'GET') {
        const isPrivacy = u.pathname === '/privacy';
        const title = isPrivacy ? 'Privacy Policy — CHESSER' : 'Terms of Service — CHESSER';
        const bodyHtml = isPrivacy
          ? `<h1>CHESSER Privacy Policy</h1>
             <p><b>CHESSER — Real-Time Battle Chess</b> respects your privacy and collects only the minimum data needed to run online multiplayer accounts.</p>
             <h2>What We Collect</h2>
             <ul>
               <li><b>Google Sign-In (Optional):</b> When you sign in with Google, we request only <code>openid</code>, <code>email</code>, and <code>profile</code> to create and sync your Chesser player account. We never access Gmail, Drive, Contacts, or any other Google data.</li>
               <li><b>Gameplay Data:</b> Your chosen Chesser username, avatar, Elo rating, match history, replays, friends list, and in-game direct messages.</li>
             </ul>
             <h2>How Your Data Is Used</h2>
             <p>Your information is used solely to authenticate your session, match you with opponents, track ratings and leaderboards, and keep your profile synced across devices. We never sell or share your personal data with third parties.</p>
             <h2>Contact &amp; Account Deletion</h2>
             <p>To request account deletion or ask privacy questions, contact Colam at <a href="mailto:colamilkft@gmail.com">colamilkft@gmail.com</a>.</p>`
          : `<h1>CHESSER Terms of Service</h1>
             <p>Welcome to <b>CHESSER — Real-Time Battle Chess</b>. By playing Chesser online or signing in with an account, you agree to these simple community terms.</p>
             <h2>Fair Play &amp; Conduct</h2>
             <ul>
               <li>Play fairly without bots, scripts, or exploits during online matches.</li>
               <li>Keep usernames, in-game chat, and direct messages respectful.</li>
             </ul>
             <h2>Service Availability</h2>
             <p>CHESSER is an independent community game provided "as is". Match ratings, leaderboards, and availability may be updated as the game evolves.</p>
             <h2>Contact</h2>
             <p>Questions or reports: <a href="mailto:colamilkft@gmail.com">colamilkft@gmail.com</a>.</p>`;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;padding:32px 16px;background:#3A2416;color:#24160E;font:16px/1.6 system-ui,-apple-system,sans-serif}.card{max-width:700px;margin:0 auto;background:#FAF7F1;border:4px solid #8A5D3B;border-radius:12px;padding:28px 30px;box-shadow:0 10px 30px #0006}h1{margin-top:0}h2{margin-top:22px;color:#4E734B}a{color:#3E5F3C;font-weight:700}.back{display:inline-block;margin-top:18px;padding:8px 14px;background:#4E734B;color:#FAF7F1;text-decoration:none;border-radius:8px}</style></head><body><div class="card">${bodyHtml}<a class="back" href="/">← Back to CHESSER</a></div></body></html>`);
        return;
      }

      if (u.pathname === '/health' && req.method === 'GET') {
        json(res, 200, {
          ok: 1,
          db: db.kind,
          rooms: rooms.size,
          online: socks.size,
          queued: matchQueue.size(),
        });
        return;
      }

      if (u.pathname === '/api/time' && req.method === 'GET') {
        const serverNow = Date.now();
        json(res, 200, { serverNow, utcDay: new Date(serverNow).toISOString().slice(0, 10) });
        return;
      }

      const handledDailyPuzzle = await handleDailyPuzzleRoutes({
        req,
        res,
        u,
        db,
        readBody: () => readBody(req),
        json,
        authenticate,
      });
      if (handledDailyPuzzle) return;

      // Delegate Phase 1 Auth, DM, Friend Invites, Block, and Matches/Replay routes to social.ts
      const handledSocial = await handleSocialAndAuthRoutes({
        req,
        res,
        u,
        db,
        readBody: () => readBody(req),
        json,
        authenticate,
        notifyPlayer,
        createInviteRoom: async (hostId, opts) => {
          const room = await createWaitingRoom(hostId, opts);
          return room ? room.code : null;
        },
        pubPlayer: pub,
      });
      if (handledSocial) {
        // Refresh block cache if /api/block succeeded
        if (u.pathname === '/api/block') {
          for (const p of await db.listPlayers()) {
            if (p.blockedIds?.length) blockedCache.set(p.id, new Set(p.blockedIds));
            else blockedCache.delete(p.id);
          }
        }
        return;
      }

      if (u.pathname === '/api/guest' && req.method === 'POST') {
        const b = await readBody(req);
        const { player, secret } = await createGuestAccount(db, b.name, b.avatar);
        const response: GuestCreateResponse = { id: player.id, secret, profile: pub(player) };
        json(res, 200, response);
        return;
      }

      if ((u.pathname === '/api/guest' || u.pathname === '/api/profile') && req.method === 'PATCH') {
        const b = await readBody(req);
        const token = extractBearerToken(req) || b.token;
        const pid = await authenticate({ id: b.id, secret: b.secret, token });
        if (!pid) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const updated = await db.updatePlayer(pid, (p) => {
          if (b.name !== undefined) p.name = clean(b.name, 16) || p.name;
          if (isAvatarId(b.avatar)) p.avatar = b.avatar;
          if (b.missionsJson && typeof b.missionsJson === 'object') {
            p.missionsJson = b.missionsJson as Record<string, unknown>;
          }
          p.last = Date.now();
          return p;
        });
        if (!updated) {
          json(res, 404, { error: 'not found' });
          return;
        }
        // Keep any active room seat name/avatar in sync immediately
        const activeR = roomOf(pid);
        if (activeR) {
          const seat = seatOf(activeR, pid);
          if (seat) {
            seat.name = updated.name;
            seat.avatar = updated.avatar;
          }
        }
        json(res, 200, pub(updated));
        return;
      }

      if (u.pathname === '/api/leaderboard' && req.method === 'GET') {
        const all = (await db.listPlayers()).filter((p) => p.ranked > 0);
        const sortKey: 'rating' | 'peak' =
          u.searchParams.get('sort') === 'peak' ? 'peak' : 'rating';
        all.sort((a, b) => b[sortKey] - a[sortKey] || b.ranked - a.ranked);

        const rankedAll = all.map((p, idx) => ({ ...p, rank: idx + 1 }));
        const q = clean(u.searchParams.get('q'), 16).toLowerCase();
        const filtered = q
          ? rankedAll.filter((p) => p.name.toLowerCase().includes(q))
          : rankedAll;

        const rawSize = Number(u.searchParams.get('size')) || 25;
        const size = Math.max(1, Math.min(100, rawSize));
        const rawPage = Number(u.searchParams.get('page')) || 0;
        const page = Math.max(0, rawPage);
        const meId = u.searchParams.get('me');
        const mi = meId ? rankedAll.findIndex((p) => p.id === meId) : -1;

        const rows: LeaderboardRow[] = filtered
          .slice(page * size, page * size + size)
          .map((p) => ({ rank: p.rank, ...lite(p) }));

        const payload: LeaderboardResponse = {
          total: filtered.length,
          page,
          size,
          sort: sortKey,
          rows,
          me:
            mi < 0
              ? null
              : {
                  rank: mi + 1,
                  pointsToNextRank:
                    mi > 0 ? Math.max(1, Math.round(rankedAll[mi - 1].rating - rankedAll[mi].rating)) : 0,
                },
        };
        json(res, 200, payload);
        return;
      }

      if (u.pathname.startsWith('/api/player/') && req.method === 'GET') {
        const pid = clean(u.pathname.slice(12), 24);
        const p = await db.getPlayer(pid);
        if (!p) {
          json(res, 404, { error: 'not found' });
          return;
        }
        json(res, 200, pub(p));
        return;
      }

      if (u.pathname === '/api/friends' && req.method === 'GET') {
        const token = extractBearerToken(req) || u.searchParams.get('token') || undefined;
        const myId = await authenticate({
          id: u.searchParams.get('id') || undefined,
          secret: u.searchParams.get('secret') || undefined,
          token,
        });
        if (!myId) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const f = await db.getFriendState(myId);
        const friends: FriendEntry[] = [];
        for (const fid of f.friends) {
          const fp = await db.getPlayer(fid);
          if (!fp) continue;
          friends.push({
            id: fp.id,
            name: fp.name,
            avatar: fp.avatar,
            rating: Math.round(fp.rating),
            provisional: fp.rd > 110 || fp.ranked < 10,
            status: presenceOf(fp.id),
          });
        }
        const incoming: FriendRequestEntry[] = [];
        for (const rq of f.incoming) {
          const fp = await db.getPlayer(rq.id);
          if (!fp) continue;
          incoming.push({
            id: fp.id,
            name: fp.name,
            avatar: fp.avatar,
            rating: Math.round(fp.rating),
            direction: 'in',
            ts: rq.ts,
          });
        }
        const outgoing: FriendRequestEntry[] = [];
        for (const rq of f.outgoing) {
          const fp = await db.getPlayer(rq.id);
          if (!fp) continue;
          outgoing.push({
            id: fp.id,
            name: fp.name,
            avatar: fp.avatar,
            rating: Math.round(fp.rating),
            direction: 'out',
            ts: rq.ts,
          });
        }
        const payload: FriendsListResponse = { friends, incoming, outgoing };
        json(res, 200, payload);
        return;
      }

      if (u.pathname === '/api/friends/request' && req.method === 'POST') {
        const b = await readBody(req);
        const token = extractBearerToken(req) || b.token;
        const myId = await authenticate({ id: b.id, secret: b.secret, token });
        if (!myId) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const query = clean(b.target, 24);
        if (!query) {
          json(res, 400, { error: 'Enter a username or player ID' });
          return;
        }

        let targetPlayer = await db.getPlayer(query);
        if (!targetPlayer) {
          const qLow = query.toLowerCase();
          const all = await db.listPlayers();
          targetPlayer = all.find((p) => p.name.toLowerCase() === qLow) || null;
        }
        if (!targetPlayer) {
          json(res, 404, { error: 'Player not found' });
          return;
        }
        if (targetPlayer.id === myId) {
          json(res, 400, { error: 'You cannot add yourself as a friend' });
          return;
        }
        if (isBlockedPair(myId, targetPlayer.id)) {
          json(res, 403, { error: 'Cannot send request to this player' });
          return;
        }

        const result = await db.withTransaction(async (tx) => {
          const mine = await tx.getFriendState(myId);
          const theirs = await tx.getFriendState(targetPlayer!.id);
          if (mine.friends.includes(targetPlayer!.id)) {
            return { code: 409, payload: { error: 'Already friends with this player' } };
          }
          if (mine.outgoing.some((x) => x.id === targetPlayer!.id)) {
            return { code: 409, payload: { error: 'Friend request already sent' } };
          }
          if (mine.incoming.some((x) => x.id === targetPlayer!.id)) {
            mine.incoming = mine.incoming.filter((x) => x.id !== targetPlayer!.id);
            theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);
            if (!mine.friends.includes(targetPlayer!.id)) mine.friends.push(targetPlayer!.id);
            if (!theirs.friends.includes(myId)) theirs.friends.push(myId);
            await tx.saveFriendState(myId, mine);
            await tx.saveFriendState(targetPlayer!.id, theirs);
            return { code: 200, payload: { ok: true, accepted: true, name: targetPlayer!.name } };
          }
          const ts = Date.now();
          mine.outgoing.push({ id: targetPlayer!.id, ts });
          theirs.incoming.push({ id: myId, ts });
          await tx.saveFriendState(myId, mine);
          await tx.saveFriendState(targetPlayer!.id, theirs);
          return { code: 200, payload: { ok: true, accepted: false, name: targetPlayer!.name } };
        });

        json(res, result.code, result.payload);
        return;
      }

      if (u.pathname === '/api/friends/respond' && req.method === 'POST') {
        const b = await readBody(req);
        const token = extractBearerToken(req) || b.token;
        const myId = await authenticate({ id: b.id, secret: b.secret, token });
        if (!myId) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const targetId = clean(b.targetId, 24);
        const accept = Boolean(b.accept);

        const result = await db.withTransaction(async (tx) => {
          const mine = await tx.getFriendState(myId);
          const theirs = await tx.getFriendState(targetId);
          if (!mine.incoming.some((x) => x.id === targetId)) {
            return { code: 404, payload: { error: 'Request not found' } };
          }
          mine.incoming = mine.incoming.filter((x) => x.id !== targetId);
          theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);
          if (accept) {
            if (!mine.friends.includes(targetId)) mine.friends.push(targetId);
            if (!theirs.friends.includes(myId)) theirs.friends.push(myId);
          }
          await tx.saveFriendState(myId, mine);
          await tx.saveFriendState(targetId, theirs);
          return { code: 200, payload: { ok: true, accepted: accept } };
        });

        json(res, result.code, result.payload);
        return;
      }

      if (u.pathname === '/api/friends/remove' && req.method === 'POST') {
        const b = await readBody(req);
        const token = extractBearerToken(req) || b.token;
        const myId = await authenticate({ id: b.id, secret: b.secret, token });
        if (!myId) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const targetId = clean(b.targetId, 24);

        await db.withTransaction(async (tx) => {
          const mine = await tx.getFriendState(myId);
          const theirs = await tx.getFriendState(targetId);
          mine.friends = mine.friends.filter((x) => x !== targetId);
          mine.outgoing = mine.outgoing.filter((x) => x.id !== targetId);
          mine.incoming = mine.incoming.filter((x) => x.id !== targetId);
          theirs.friends = theirs.friends.filter((x) => x !== myId);
          theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);
          theirs.incoming = theirs.incoming.filter((x) => x.id !== myId);
          await tx.saveFriendState(myId, mine);
          await tx.saveFriendState(targetId, theirs);
        });
        json(res, 200, { ok: true });
        return;
      }

      // Serve built static frontend on Render when not an API path
      if (req.method === 'GET' && tryServeStatic(webDir, u.pathname, res)) {
        return;
      }

      json(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      json(res, 500, { error: 'server' });
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  const handle = async (ws: AuthedWebSocket, m: ClientMsg): Promise<void> => {
    if (m.t === 'ping') {
      out(ws, { t: 'pong', serverNow: Date.now(), ts: m.ts });
      return;
    }

    if (m.t === 'hello') {
      const pid = await authenticate({ id: m.id, secret: m.secret, token: m.token });
      if (!pid) {
        out(ws, { t: 'error', error: 'auth' });
        return;
      }
      const p = await db.getPlayer(pid);
      if (!p) {
        out(ws, { t: 'error', error: 'auth' });
        return;
      }
      ws.pid = pid;
      const old = socks.get(pid);
      if (old && old !== ws) {
        old.pid = null;
        old.close();
      }
      socks.set(pid, ws);
      out(ws, { t: 'hello', you: pub(p), isGuest: p.isGuest });

      // Restore interrupted match session ONLY if player is in an actively playing room
      // (Never push an already-finished 'over' match back onto the player's screen!)
      const r = roomOf(pid);
      if (r && r.status === 'play') {
        const s = seatOf(r, pid);
        if (s) {
          s.ws = ws;
          if (s.timer) {
            clearTimeout(s.timer);
            s.timer = undefined;
          }
          if (r.bothDcTimer) {
            clearTimeout(r.bothDcTimer);
            r.bothDcTimer = undefined;
          }
          if (r.S) out(ws, snap(r, s));
        }
        const o = other(r, pid);
        if (o) out(o.ws, { t: 'opp', online: true });
      } else if (r && r.status === 'over') {
        byPlayer.delete(pid);
      }
      return;
    }

    if (!ws.pid) {
      out(ws, { t: 'error', error: 'auth' });
      return;
    }
    const id = ws.pid;
    const r = roomOf(id);
    const seat = r ? seatOf(r, id) : undefined;

    if (m.t === 'create') {
      if (r && r.status !== 'over') {
        out(ws, { t: 'error', error: 'already in a room' });
        return;
      }
      if (r && r.status === 'over') byPlayer.delete(id);
      matchQueue.remove(id);
      const room = await createWaitingRoom(id, {
        mode: normalizeGameMode(m.mode),
        cdMs: normalizeCooldown(m.cdMs),
        ranked: !!m.ranked,
      });
      if (!room) {
        out(ws, { t: 'error', error: 'could not create room' });
      }
      return;
    }

    if (m.t === 'queue') {
      if (r && r.status !== 'over') {
        out(ws, { t: 'error', error: 'already in a room' });
        return;
      }
      if (r && r.status === 'over') byPlayer.delete(id);
      const p = await db.getPlayer(id);
      if (!p) return;
      const mode = normalizeGameMode(m.mode);
      const cdMs = normalizeCooldown(m.cdMs);
      const ranked = m.ranked === undefined ? true : Boolean(m.ranked);

      const matched = matchQueue.enqueue(
        { id, rating: p.rating, mode, cdMs, ranked, joinedAt: Date.now() },
        isBlockedPair
      );
      if (!matched) {
        out(ws, { t: 'queued', mode, cdMs, ranked });
        return;
      }
      const [e1, e2] = matched;
      await pairMatchedPlayers(e1.id, e2.id, { mode, cdMs, ranked });
      return;
    }

    if (m.t === 'cancel') {
      matchQueue.remove(id);
      if (r) {
        if (r.status === 'wait') {
          rooms.delete(r.code);
          byPlayer.delete(id);
        } else if (r.status === 'over') {
          byPlayer.delete(id);
          const stillAttached = r.seats.some((s) => byPlayer.get(s.id) === r.code);
          if (!stillAttached) {
            rooms.delete(r.code);
            moveDedup.clearRoom(r.code);
          }
        } else if (r.status === 'play' && seat?.color) {
          await finish(r, seat.color === 'w' ? 'b' : 'w', 'resign');
          byPlayer.delete(id);
        }
      }
      return;
    }

    if (m.t === 'join') {
      const code = clean(m.code, 5).toUpperCase();
      const room = rooms.get(code);
      if (r && r.status !== 'over') {
        out(ws, { t: 'error', error: 'already in a room' });
        return;
      }
      if (r && r.status === 'over') byPlayer.delete(id);
      if (!room || room.status !== 'wait' || room.seats[0].id === id) {
        out(ws, { t: 'error', error: 'room unavailable' });
        return;
      }
      if (isBlockedPair(room.seats[0].id, id)) {
        out(ws, { t: 'error', error: 'room unavailable' });
        return;
      }
      matchQueue.remove(id);
      const joinSeat = await mkSeat(id, ws);
      if (!joinSeat) return;
      room.seats.push(joinSeat);
      byPlayer.set(id, room.code);
      out(ws, { t: 'room', code: room.code, ranked: room.ranked, mode: room.mode, cdMs: room.cdMs });
      startRoom(room);
      return;
    }

    if (!r || !seat) {
      out(ws, { t: 'error', error: 'not in room' });
      return;
    }

    if (m.t === 'move') {
      if (r.status !== 'play' || !r.S || !seat.color) return;
      const from = m.from | 0;
      const to = m.to | 0;
      if (from < 0 || from > 63 || to < 0 || to > 63) return;

      // Reject duplicate/retried move packets so the same move can never apply twice
      const dedupKey = moveDedup.makeKey(r.code, id);
      if (moveDedup.checkAndRecord(dedupKey, m.clientMoveId)) {
        out(ws, { t: 'reject', why: 'duplicate', clientMoveId: m.clientMoveId });
        return;
      }

      const now = Date.now();
      const hadFreeze = !!r.S.supreme?.freeze;
      const promo = isPromoPiece(m.promo) ? m.promo : undefined;
      const res = tryMove(r.S, seat.color, from, to, now, promo);
      if (!res.ok) {
        out(ws, { t: 'reject', why: res.why, left: res.left, clientMoveId: m.clientMoveId });
        return;
      }

      const lastEntry = r.S.hist[r.S.hist.length - 1];
      const comboInfo = recordComboMove(r.combos, seat.color, !!lastEntry?.cap, now, r.S.cd);
      const totalCaps = r.S.cap.w.length + r.S.cap.b.length;
      const piecesLeft = r.S.b.filter((x) => x !== null).length;
      r.atmo = evaluateAtmosphere(totalCaps, piecesLeft, r.atmo);

      let evTag: ReplayEventTag | undefined;
      let evText: string | undefined;
      if (!hadFreeze && r.S.supreme?.freeze) {
        const fz = r.S.supreme.freeze;
        evTag = 'freeze';
        evText = `${Math.round(fz.durMs / 1000)}s Checkmate Freeze!`;
        scheduleSupremeFreezeEnd(r);
      } else if (comboInfo) {
        evTag = 'combo';
        evText = `${comboInfo.label} (${comboInfo.count}×)!`;
      } else if (lastEntry?.promo) {
        evTag = 'promo';
        evText = `Promoted to ${NM[lastEntry.promo]}!`;
      } else if (r.S.check[seat.color === 'w' ? 'b' : 'w']) {
        evTag = 'check';
        evText = 'Check!';
      }

      if (lastEntry) {
        const mvLabel = `${seat.color === 'w' ? 'W' : 'B'} ${NM[lastEntry.t]} ${lastEntry.from.toUpperCase()}→${lastEntry.to.toUpperCase()}${lastEntry.cap ? ' ×' + NM[lastEntry.cap] : ''}${lastEntry.promo ? ' =' + NM[lastEntry.promo] : ''}${lastEntry.castle ? ' (O-O' + (lastEntry.castle === 'Q' ? '-O' : '') + ')' : ''}`;
        r.replayFrames.push(
          captureReplayFrame(r.S, {
            step: r.replayFrames.length,
            now,
            kind: 'move',
            c: seat.color,
            from,
            to,
            label: mvLabel,
            cap: lastEntry.cap,
            atmo: r.atmo,
            eventTag: evTag,
            eventText: evText,
          })
        );
      }

      r.seq++;
      const lastMove: LastMoveInfo = { c: seat.color, from, to };
      bcast(r, (s) => snap(r, s, lastMove));
      if (r.S.status === 'over') {
        await finish(r, r.S.winner, r.S.why ?? 'stale');
      }
      return;
    }

    if (m.t === 'chat') {
      const now = Date.now();
      seat.chat = seat.chat.filter((x) => now - x < 10000);
      const text = clean(m.text, 200);
      if (
        !text ||
        seat.chat.length >= 6 ||
        now - (seat.chat[seat.chat.length - 1] || 0) < 700
      ) {
        out(ws, { t: 'error', error: 'slow down' });
        return;
      }
      seat.chat.push(now);
      const msg: ChatRecord = {
        t: 'chat',
        from: seat.name,
        avatar: seat.avatar,
        id,
        text,
        ts: now,
      };
      r.chat = [...r.chat.slice(-99), msg];
      bcast(r, () => msg);
      return;
    }

    if (m.t === 'report') {
      const opp = other(r, id);
      await db.saveReport({
        id: 'r_' + Date.now().toString(36) + randomHex(3),
        byId: id,
        targetId: opp?.id,
        roomCode: r.code,
        reason: clean(m.reason, 200),
        ts: Date.now(),
      });
      out(ws, { t: 'reported' });
      return;
    }

    if (m.t === 'resign' && r.status === 'play' && seat.color) {
      await finish(r, seat.color === 'w' ? 'b' : 'w', 'resign');
      return;
    }

    if (m.t === 'rematch' && r.status === 'over') {
      r.rm.add(id);
      if (r.rm.size === 2) {
        r.swap = true;
        r.flip = r.seats[0].color === 'b';
        r.S = null;
        startRoom(r);
      } else {
        out(other(r, id)?.ws, { t: 'rematch-offer' });
      }
    }
  };

  wss.on('connection', (rawWs: WebSocket) => {
    const ws = rawWs as AuthedWebSocket;
    ws.rate = [];

    ws.on('message', async (raw: RawData) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || typeof (parsed as { t?: unknown }).t !== 'string') {
        return;
      }
      const now = Date.now();
      ws.rate = (ws.rate || []).filter((t) => now - t < 1000);
      if (ws.rate.length >= 30) return;
      ws.rate.push(now);
      try {
        await handle(ws, parsed as ClientMsg);
      } catch (e) {
        console.error(e);
      }
    });

    ws.on('close', () => {
      const id = ws.pid;
      if (!id) return;
      matchQueue.remove(id);
      if (socks.get(id) !== ws) return;
      socks.delete(id);

      const r = roomOf(id);
      if (!r) return;
      const s = seatOf(r, id);
      if (!s) return;
      s.ws = null;

      if (r.status === 'wait') {
        rooms.delete(r.code);
        byPlayer.delete(id);
      } else if (r.status === 'play' && s.color) {
        const opp = other(r, id);
        if (opp && !opp.ws) {
          // Both-players-disconnected policy: cancel single timers, draw cleanly if neither reconnects
          clearRoomTimers(r);
          r.bothDcTimer = setTimeout(() => {
            void finish(r, null, 'abandoned');
          }, GRACE_MS);
        } else {
          out(opp?.ws, { t: 'opp', online: false, graceMs: GRACE_MS });
          const oppColor: Color = s.color === 'w' ? 'b' : 'w';
          s.timer = setTimeout(() => {
            void finish(r, oppColor, 'abandoned');
          }, GRACE_MS);
        }
      }
    });
  });

  const port = Number(process.env.PORT) || 3001;
  server.listen(port, () => console.log('CHESSER server listening on ' + port));

  // Graceful production shutdown (Render SIGTERM / SIGINT)
  const shutdown = async (sig: string): Promise<void> => {
    console.log(`Received ${sig}, shutting down cleanly...`);
    clearInterval(sweepTimer);
    for (const r of rooms.values()) clearRoomTimers(r);
    for (const ws of socks.values()) ws.close(1001, 'server_restarting');
    wss.close();
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
