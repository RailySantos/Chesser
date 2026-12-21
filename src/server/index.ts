// CHESSER server: HTTP (guest profiles, leaderboard) + WebSocket (rooms, moves, chat).
// Server-authoritative: every move is validated by the shared rules engine using the SERVER clock.
import http, { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import { WebSocket, WebSocketServer, RawData } from 'ws';
import {
  AVATAR_IDS,
  AvatarId,
  ClientMsg,
  Color,
  FriendEntry,
  FriendRequestEntry,
  FriendStatus,
  FriendsListResponse,
  GameEndReason,
  GameState,
  GuestCreateResponse,
  LastMoveInfo,
  LeaderboardResponse,
  LeaderboardRow,
  PlayerLite,
  PlayerPublic,
  RatingChange,
  RecentMatch,
  RoomPlayerInfo,
  ServerMsg,
  isAvatarId,
  isPromoPiece,
} from '../shared/types';
import { fresh, tryMove } from '../shared/engine';
import * as G from './glicko';
import { openStore } from './store';

const CD = 1000;
const GRACE = 60000;
const MIN_RATED_MOVES = 6;
const PAIR_LIMIT = 5;
const QUEUE_RANGE = 250;
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

interface AuthedWebSocket extends WebSocket {
  pid?: string | null;
  rate?: number[];
}

interface StoredPlayer {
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
}

interface Seat {
  id: string;
  ws: AuthedWebSocket | null;
  name: string;
  avatar: AvatarId;
  rating: number;
  chat: number[];
  color?: Color;
  timer?: ReturnType<typeof setTimeout>;
}

interface ChatRecord {
  t: 'chat';
  from: string;
  avatar: AvatarId;
  id: string;
  text: string;
  ts: number;
}

interface Room {
  code: string;
  ranked: boolean;
  seats: Seat[];
  status: 'wait' | 'play' | 'over';
  chat: ChatRecord[];
  rm: Set<string>;
  S?: GameState | null;
  swap?: boolean;
  flip?: boolean;
}

interface QueueEntry {
  id: string;
  ws: AuthedWebSocket;
  rating: number;
}

interface StoredFriendReq {
  id: string;
  ts: number;
}

interface StoredFriends {
  friends: string[];
  incoming: StoredFriendReq[];
  outgoing: StoredFriendReq[];
}

const emptyFriends = (): StoredFriends => ({ friends: [], incoming: [], outgoing: [] });

const hashSecret = (s: string): string =>
  crypto.createHash('sha256').update(s).digest('hex');

const rid = (n: number): string => crypto.randomBytes(n).toString('hex');

const clean = (s: unknown, n: number): string =>
  String(s ?? '')
    .replace(/[\u0000-\u001f<>&"'`]/g, '')
    .trim()
    .slice(0, n);

const pub = (p: StoredPlayer): PlayerPublic => ({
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

const lite = (p: StoredPlayer): PlayerLite => {
  const { recent: _recent, ...rest } = pub(p);
  return rest;
};

const newPlayer = (name: unknown, avatar: unknown): StoredPlayer => ({
  id: rid(6),
  name: clean(name, 16) || 'Guest' + rid(2),
  avatar: isAvatarId(avatar) ? avatar : AVATAR_IDS[0],
  rating: G.INIT.rating,
  rd: G.INIT.rd,
  peak: G.INIT.rating,
  ranked: 0,
  games: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  captures: 0,
  dur: 0,
  recent: [],
  created: Date.now(),
  last: Date.now(),
});

const json = (res: ServerResponse, code: number, payload: unknown): void => {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': process.env.CORS_ORIGIN || '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
  });
  res.end(JSON.stringify(payload));
};

const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    let d = '';
    req.on('data', (chunk: Buffer | string) => {
      d += chunk.toString();
      if (d.length > 4096) req.destroy();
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

async function main(): Promise<void> {
  const db = await openStore();
  const rooms = new Map<string, Room>();
  const byPlayer = new Map<string, string>();
  const socks = new Map<string, AuthedWebSocket>();
  let queue: QueueEntry[] = [];

  const auth = async (id: unknown, secret: unknown): Promise<boolean> => {
    if (typeof id !== 'string' || typeof secret !== 'string' || !id || !secret) {
      return false;
    }
    const h = await db.get<string>('s:' + id);
    return !!(h && h === hashSecret(secret));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://x');

      if (req.method === 'OPTIONS') {
        json(res, 204, {});
        return;
      }

      if (u.pathname === '/health' && req.method === 'GET') {
        json(res, 200, { ok: 1 });
        return;
      }

      if (u.pathname === '/api/time' && req.method === 'GET') {
        const serverNow = Date.now();
        json(res, 200, { serverNow, utcDay: new Date(serverNow).toISOString().slice(0, 10) });
        return;
      }

      if (u.pathname === '/api/guest' && req.method === 'POST') {
        const b = await readBody(req);
        const p = newPlayer(b.name, b.avatar);
        const secret = rid(16);
        await db.set('p:' + p.id, p);
        await db.set('s:' + p.id, hashSecret(secret));
        const response: GuestCreateResponse = { id: p.id, secret, profile: pub(p) };
        json(res, 200, response);
        return;
      }

      if (u.pathname === '/api/guest' && req.method === 'PATCH') {
        const b = await readBody(req);
        if (!(await auth(b.id, b.secret))) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const id = b.id as string;
        const p = await db.get<StoredPlayer>('p:' + id);
        if (!p) {
          json(res, 404, { error: 'not found' });
          return;
        }
        if (b.name !== undefined) {
          p.name = clean(b.name, 16) || p.name;
        }
        if (isAvatarId(b.avatar)) {
          p.avatar = b.avatar;
        }
        await db.set('p:' + p.id, p);
        json(res, 200, pub(p));
        return;
      }

      if (u.pathname === '/api/leaderboard' && req.method === 'GET') {
        const all = (await db.list<StoredPlayer>('p:')).filter((p) => p.ranked > 0);
        const sortKey: 'rating' | 'peak' =
          u.searchParams.get('sort') === 'peak' ? 'peak' : 'rating';
        all.sort((a, b) => b[sortKey] - a[sortKey] || b.ranked - a.ranked);

        const rankedAll: Array<StoredPlayer & { rank: number }> = all.map((p, idx) => ({
          ...p,
          rank: idx + 1,
        }));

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
          .map((p) => ({
            rank: p.rank,
            ...lite(p),
          }));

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
                    mi > 0 ? Math.ceil(rankedAll[mi - 1][sortKey] - rankedAll[mi][sortKey]) : 0,
                },
        };
        json(res, 200, payload);
        return;
      }

      const m = u.pathname.match(/^\/api\/player\/(\w+)$/);
      if (m && req.method === 'GET') {
        const p = await db.get<StoredPlayer>('p:' + m[1]);
        if (p) {
          json(res, 200, pub(p));
        } else {
          json(res, 404, { error: 'not found' });
        }
        return;
      }

      const loadFriends = async (pid: string): Promise<StoredFriends> => {
        const cur = await db.get<StoredFriends>('f:' + pid);
        return cur
          ? {
              friends: Array.isArray(cur.friends) ? cur.friends : [],
              incoming: Array.isArray(cur.incoming) ? cur.incoming : [],
              outgoing: Array.isArray(cur.outgoing) ? cur.outgoing : [],
            }
          : emptyFriends();
      };

      const friendStatus = (fid: string): FriendStatus => {
        const r = roomOf(fid);
        if (r && r.status === 'play') return 'in-match';
        return socks.has(fid) ? 'online' : 'offline';
      };

      if (u.pathname === '/api/friends' && req.method === 'GET') {
        const id = u.searchParams.get('id');
        const secret = u.searchParams.get('secret');
        if (!(await auth(id, secret))) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const f = await loadFriends(id!);
        const friends: FriendEntry[] = [];
        for (const fid of f.friends) {
          const p = await db.get<StoredPlayer>('p:' + fid);
          if (!p) continue;
          friends.push({
            id: p.id,
            name: p.name,
            avatar: p.avatar,
            rating: Math.round(p.rating),
            provisional: p.rd > 110 || p.ranked < 10,
            status: friendStatus(p.id),
          });
        }
        const incoming: FriendRequestEntry[] = [];
        for (const reqItem of f.incoming) {
          const p = await db.get<StoredPlayer>('p:' + reqItem.id);
          if (!p) continue;
          incoming.push({
            id: p.id,
            name: p.name,
            avatar: p.avatar,
            rating: Math.round(p.rating),
            direction: 'in',
            ts: reqItem.ts,
          });
        }
        const outgoing: FriendRequestEntry[] = [];
        for (const reqItem of f.outgoing) {
          const p = await db.get<StoredPlayer>('p:' + reqItem.id);
          if (!p) continue;
          outgoing.push({
            id: p.id,
            name: p.name,
            avatar: p.avatar,
            rating: Math.round(p.rating),
            direction: 'out',
            ts: reqItem.ts,
          });
        }
        const payload: FriendsListResponse = { friends, incoming, outgoing };
        json(res, 200, payload);
        return;
      }

      if (u.pathname === '/api/friends/request' && req.method === 'POST') {
        const b = await readBody(req);
        if (!(await auth(b.id, b.secret))) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const myId = b.id as string;
        const targetRaw = clean(b.target, 24);
        if (!targetRaw) {
          json(res, 400, { error: 'Enter a player username or ID' });
          return;
        }

        // Lookup by exact ID first, then case-insensitive username
        let targetPlayer = await db.get<StoredPlayer>('p:' + targetRaw);
        if (!targetPlayer) {
          const allPlayers = await db.list<StoredPlayer>('p:');
          const lower = targetRaw.toLowerCase();
          targetPlayer =
            allPlayers.find((p) => p.name.toLowerCase() === lower && p.id !== myId) ?? null;
        }
        if (!targetPlayer) {
          json(res, 404, { error: 'Player not found' });
          return;
        }
        if (targetPlayer.id === myId) {
          json(res, 400, { error: 'You cannot add yourself' });
          return;
        }

        const mine = await loadFriends(myId);
        const theirs = await loadFriends(targetPlayer.id);

        if (mine.friends.includes(targetPlayer.id)) {
          json(res, 409, { error: 'Already friends' });
          return;
        }
        if (mine.outgoing.some((x) => x.id === targetPlayer!.id)) {
          json(res, 409, { error: 'Friend request already sent' });
          return;
        }

        // If they already sent us a request, accept automatically!
        if (mine.incoming.some((x) => x.id === targetPlayer!.id)) {
          mine.incoming = mine.incoming.filter((x) => x.id !== targetPlayer!.id);
          theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);
          if (!mine.friends.includes(targetPlayer.id)) mine.friends.push(targetPlayer.id);
          if (!theirs.friends.includes(myId)) theirs.friends.push(myId);
          await Promise.all([
            db.set('f:' + myId, mine),
            db.set('f:' + targetPlayer.id, theirs),
          ]);
          json(res, 200, { ok: true, accepted: true, name: targetPlayer.name });
          return;
        }

        const ts = Date.now();
        mine.outgoing.push({ id: targetPlayer.id, ts });
        theirs.incoming.push({ id: myId, ts });
        await Promise.all([
          db.set('f:' + myId, mine),
          db.set('f:' + targetPlayer.id, theirs),
        ]);
        json(res, 200, { ok: true, accepted: false, name: targetPlayer.name });
        return;
      }

      if (u.pathname === '/api/friends/respond' && req.method === 'POST') {
        const b = await readBody(req);
        if (!(await auth(b.id, b.secret))) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const myId = b.id as string;
        const targetId = clean(b.targetId, 24);
        const accept = Boolean(b.accept);
        const mine = await loadFriends(myId);
        const theirs = await loadFriends(targetId);

        const hadReq = mine.incoming.some((x) => x.id === targetId);
        if (!hadReq) {
          json(res, 404, { error: 'Request not found' });
          return;
        }
        mine.incoming = mine.incoming.filter((x) => x.id !== targetId);
        theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);

        if (accept) {
          if (!mine.friends.includes(targetId)) mine.friends.push(targetId);
          if (!theirs.friends.includes(myId)) theirs.friends.push(myId);
        }
        await Promise.all([
          db.set('f:' + myId, mine),
          db.set('f:' + targetId, theirs),
        ]);
        json(res, 200, { ok: true, accepted: accept });
        return;
      }

      if (u.pathname === '/api/friends/remove' && req.method === 'POST') {
        const b = await readBody(req);
        if (!(await auth(b.id, b.secret))) {
          json(res, 403, { error: 'auth' });
          return;
        }
        const myId = b.id as string;
        const targetId = clean(b.targetId, 24);
        const mine = await loadFriends(myId);
        const theirs = await loadFriends(targetId);

        mine.friends = mine.friends.filter((x) => x !== targetId);
        mine.outgoing = mine.outgoing.filter((x) => x.id !== targetId);
        mine.incoming = mine.incoming.filter((x) => x.id !== targetId);
        theirs.friends = theirs.friends.filter((x) => x !== myId);
        theirs.outgoing = theirs.outgoing.filter((x) => x.id !== myId);
        theirs.incoming = theirs.incoming.filter((x) => x.id !== myId);

        await Promise.all([
          db.set('f:' + myId, mine),
          db.set('f:' + targetId, theirs),
        ]);
        json(res, 200, { ok: true });
        return;
      }

      json(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      json(res, 500, { error: 'server' });
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  const seatOf = (r: Room, id: string): Seat | undefined =>
    r.seats.find((s) => s.id === id);

  const other = (r: Room, id: string): Seat | undefined =>
    r.seats.find((s) => s.id !== id);

  const roomOf = (id: string): Room | undefined => {
    const code = byPlayer.get(id);
    return code ? rooms.get(code) : undefined;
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
    return {
      t: 'state',
      room: r.code,
      ranked: r.ranked,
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
      players,
    };
  };

  const bcast = (r: Room, fn: (s: Seat) => ServerMsg): void => {
    for (const s of r.seats) {
      out(s.ws, fn(s));
    }
  };

  const mkSeat = async (ws: AuthedWebSocket): Promise<Seat | null> => {
    if (!ws.pid) return null;
    const p = await db.get<StoredPlayer>('p:' + ws.pid);
    if (!p) return null;
    return {
      id: p.id,
      ws,
      name: p.name,
      avatar: p.avatar,
      rating: Math.round(p.rating),
      chat: [],
    };
  };

  const startRoom = (r: Room): void => {
    const [a, b] = r.seats;
    const wFirst = r.swap ? !!r.flip : Math.random() < 0.5;
    a.color = wFirst ? 'w' : 'b';
    b.color = wFirst ? 'b' : 'w';
    r.S = fresh(Date.now(), CD);
    r.status = 'play';
    r.rm = new Set();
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
    for (const s of r.seats) {
      if (s.timer) clearTimeout(s.timer);
    }

    const S = r.S;
    const dur = Date.now() - S.t0;
    const moves = S.hist.length;

    const loaded = await Promise.all(
      r.seats.map((s) => db.get<StoredPlayer>('p:' + s.id))
    );
    const by: Partial<Record<Color, { s: Seat; p: StoredPlayer }>> = {};
    r.seats.forEach((s, i) => {
      const p = loaded[i];
      if (s.color && p) {
        by[s.color] = { s, p };
      }
    });
    if (!by.w || !by.b) return;
    const byAll: Record<Color, { s: Seat; p: StoredPlayer }> = { w: by.w, b: by.b };

    let rated = r.ranked && moves >= MIN_RATED_MOVES;
    let voidWhy: string | null = r.ranked && !rated ? 'too few moves' : null;

    if (rated) {
      const pk = 'pair:' + r.seats.map((s) => s.id).sort().join(':');
      const existing = (await db.get<number[]>(pk)) || [];
      const recent = existing.filter((t) => Date.now() - t < 864e5);
      if (recent.length >= PAIR_LIMIT) {
        rated = false;
        voidWhy = 'pair limit (24h)';
      } else {
        recent.push(Date.now());
        await db.set(pk, recent);
      }
    }

    const pre: Record<Color, G.GlickoRating> = {
      w: G.prep(by.w.p),
      b: G.prep(by.b.p),
    };
    const ratings: Record<Color, RatingChange> = {
      w: { before: 0, after: 0, delta: 0, provisional: true },
      b: { before: 0, after: 0, delta: 0, provisional: true },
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
        p.last = Date.now();
      }

      const entry: RecentMatch = {
        opp: oppP.name,
        res: winner ? (winner === c ? 'W' : 'L') : 'D',
        delta,
        rated,
        ranked: r.ranked,
        why,
        ts: Date.now(),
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

    await Promise.all([
      db.set('p:' + by.w.p.id, by.w.p),
      db.set('p:' + by.b.p.id, by.b.p),
    ]);
    await db.set('m:' + Date.now() + r.code, {
      code: r.code,
      ranked: r.ranked,
      rated,
      voidWhy,
      winner,
      why,
      moves,
      durMs: dur,
      w: by.w.p.id,
      b: by.b.p.id,
      hist: S.hist,
    });

    bcast(r, () => ({
      t: 'over',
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
      for (const s of r.seats) {
        if (byPlayer.get(s.id) === r.code) {
          byPlayer.delete(s.id);
        }
      }
    }, 300000);
  };

  const handle = async (ws: AuthedWebSocket, m: ClientMsg): Promise<void> => {
    if (m.t === 'hello') {
      if (!(await auth(m.id, m.secret))) {
        out(ws, { t: 'error', error: 'auth' });
        return;
      }
      const p = await db.get<StoredPlayer>('p:' + m.id);
      if (!p) {
        out(ws, { t: 'error', error: 'auth' });
        return;
      }
      ws.pid = m.id;
      const old = socks.get(m.id);
      if (old && old !== ws) {
        old.pid = null;
        old.close();
      }
      socks.set(m.id, ws);
      out(ws, { t: 'hello', you: pub(p) });

      const r = roomOf(m.id);
      if (r) {
        const s = seatOf(r, m.id);
        if (s) {
          s.ws = ws;
          if (s.timer) clearTimeout(s.timer);
          if (r.S) out(ws, snap(r, s));
        }
        const o = other(r, m.id);
        if (o) out(o.ws, { t: 'opp', online: true });
      }
      return;
    }

    if (!ws.pid) return;
    const id = ws.pid;
    const r = roomOf(id);
    const seat = r ? seatOf(r, id) : undefined;

    if (m.t === 'create' || m.t === 'queue') {
      if (r && r.status !== 'over') {
        out(ws, { t: 'error', error: 'already in a room' });
        return;
      }
      let ranked = m.t === 'create' ? !!m.ranked : true;
      let pair: QueueEntry | undefined;

      if (m.t === 'queue') {
        const p = await db.get<StoredPlayer>('p:' + id);
        if (!p) return;
        queue = queue.filter((q) => q.id !== id && q.ws.readyState === WebSocket.OPEN);
        const match = queue.find((q) => Math.abs(q.rating - p.rating) <= QUEUE_RANGE);
        if (!match) {
          queue.push({ id, ws, rating: p.rating });
          out(ws, { t: 'queued' });
          return;
        }
        queue = queue.filter((x) => x !== match);
        ranked = true;
        pair = match;
      }

      const hostSeat = await mkSeat(ws);
      if (!hostSeat) return;

      let code: string;
      do {
        code = Array.from({ length: 5 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
      } while (rooms.has(code));

      const room: Room = {
        code,
        ranked,
        seats: [hostSeat],
        status: 'wait',
        chat: [],
        rm: new Set(),
      };
      rooms.set(code, room);
      byPlayer.set(id, code);
      out(ws, { t: 'room', code, ranked: room.ranked });

      if (pair) {
        const pairSeat = await mkSeat(pair.ws);
        if (pairSeat) {
          room.seats.push(pairSeat);
          byPlayer.set(pair.id, code);
          startRoom(room);
        }
      }
      return;
    }

    if (m.t === 'cancel') {
      queue = queue.filter((q) => q.id !== id);
      if (r && r.status === 'wait') {
        rooms.delete(r.code);
        byPlayer.delete(id);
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
      if (!room || room.status !== 'wait' || room.seats[0].id === id) {
        out(ws, { t: 'error', error: 'room unavailable' });
        return;
      }
      const joinSeat = await mkSeat(ws);
      if (!joinSeat) return;
      room.seats.push(joinSeat);
      byPlayer.set(id, room.code);
      startRoom(room);
      return;
    }

    if (!r || !seat) return;

    if (m.t === 'move') {
      if (r.status !== 'play' || !r.S || !seat.color) return;
      const from = m.from | 0;
      const to = m.to | 0;
      if (from < 0 || from > 63 || to < 0 || to > 63) return;
      const promo = isPromoPiece(m.promo) ? m.promo : undefined;
      const res = tryMove(r.S, seat.color, from, to, Date.now(), promo);
      if (!res.ok) {
        out(ws, { t: 'reject', why: res.why, left: res.left });
        return;
      }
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
      await db.set('r:' + Date.now() + rid(2), {
        by: id,
        room: r.code,
        reason: clean(m.reason, 200),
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
      queue = queue.filter((q) => q.ws !== ws);
      const id = ws.pid;
      if (!id || socks.get(id) !== ws) return;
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
        out(other(r, id)?.ws, { t: 'opp', online: false, graceMs: GRACE });
        const oppColor: Color = s.color === 'w' ? 'b' : 'w';
        s.timer = setTimeout(() => {
          void finish(r, oppColor, 'abandoned');
        }, GRACE);
      }
    });
  });

  const port = Number(process.env.PORT) || 3001;
  server.listen(port, () => console.log('CHESSER server listening on ' + port));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
