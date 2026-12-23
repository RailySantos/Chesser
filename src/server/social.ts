// Social, Authentication, Direct Messages, Friend Invites, Blocking, and Saved Matches HTTP Router.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PlayerPublic } from '../shared/types';
import {
  buildGoogleAuthUrl,
  createOAuthStateToken,
  exchangeGoogleCodeAndVerify,
  findOrCreateGooglePlayer,
  isGoogleAuthConfigured,
  issuePersistentSession,
  randomHex,
  revokePersistentSession,
  sanitizeName,
  upgradeGuestToGoogle,
  verifyOAuthStateToken,
} from './auth';
import type { Db, DirectMessage, FriendInvite, PlayerRecord } from './db';
import { normalizeCooldown, normalizeGameMode, type GameMode } from './matchmaking';

export interface SocialRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  u: URL;
  db: Db;
  readBody: () => Promise<Record<string, unknown>>;
  json: (res: ServerResponse, code: number, payload: unknown) => void;
  authenticate: (bodyOrQuery: {
    id?: unknown;
    secret?: unknown;
    token?: unknown;
  }) => Promise<string | null>;
  notifyPlayer: (playerId: string, payload: Record<string, unknown>) => void;
  createInviteRoom: (
    hostId: string,
    opts: { mode: GameMode; cdMs: number; ranked: boolean }
  ) => Promise<string | null>;
  pubPlayer: (p: PlayerRecord) => PlayerPublic;
}

interface OAuthStateEntry {
  upgradeGuestId?: string;
  expiresAt: number;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const INVITE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DM_RATE_WINDOW_MS = 10 * 1000; // 10 seconds
const DM_RATE_LIMIT = 10; // max 10 messages per 10s per sender

const oauthStates = new Map<string, OAuthStateEntry>();
const dmRateMap = new Map<string, number[]>();

function sweepOAuthStates(now: number): void {
  for (const [k, v] of oauthStates.entries()) {
    if (v.expiresAt <= now) {
      oauthStates.delete(k);
    }
  }
}

export function extractBearerToken(req: IncomingMessage): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || undefined;
  }
  return undefined;
}

function frontendRedirectBase(): string {
  const raw = process.env.CORS_ORIGIN || process.env.PUBLIC_URL || 'http://localhost:3001';
  return raw.split(',')[0].trim().replace(/\/+$/, '');
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location });
  res.end();
}

function checkDmRateLimit(senderId: string, now: number): boolean {
  const recent = (dmRateMap.get(senderId) || []).filter((ts) => now - ts < DM_RATE_WINDOW_MS);
  if (recent.length >= DM_RATE_LIMIT) {
    dmRateMap.set(senderId, recent);
    return false;
  }
  recent.push(now);
  dmRateMap.set(senderId, recent);
  return true;
}

function sanitizeDmText(raw: unknown): string {
  return sanitizeName(raw, 300);
}

function isBlockedEitherWay(a: PlayerRecord, b: PlayerRecord): boolean {
  return (a.blockedIds || []).includes(b.id) || (b.blockedIds || []).includes(a.id);
}

export async function handleSocialAndAuthRoutes(
  ctx: SocialRouteContext
): Promise<boolean> {
  const {
    req,
    res,
    u,
    db,
    readBody,
    json,
    authenticate,
    notifyPlayer,
    createInviteRoom,
    pubPlayer,
  } = ctx;
  const method = req.method || 'GET';
  const path = u.pathname;

  /* ---------------- 1. GET /api/auth/status ---------------- */
  if (path === '/api/auth/status' && method === 'GET') {
    json(res, 200, { googleEnabled: isGoogleAuthConfigured() });
    return true;
  }

  /* ---------------- 2. GET /api/auth/google ---------------- */
  if (path === '/api/auth/google' && method === 'GET') {
    if (!isGoogleAuthConfigured()) {
      json(res, 503, { error: 'google_oauth_not_configured' });
      return true;
    }

    const now = Date.now();
    sweepOAuthStates(now);

    let upgradeGuestId: string | undefined;
    const rawGuestId = u.searchParams.get('upgradeGuestId');
    const rawGuestSecret = u.searchParams.get('secret');
    if (rawGuestId && rawGuestSecret) {
      const verifiedId = await authenticate({
        id: rawGuestId,
        secret: rawGuestSecret,
      });
      if (verifiedId && verifiedId === rawGuestId) {
        upgradeGuestId = verifiedId;
      }
    }

    const appReturn = u.searchParams.get('platform') === 'android' ? 'android' : undefined;
    const state = createOAuthStateToken(upgradeGuestId, appReturn);
    const url = buildGoogleAuthUrl(state);
    redirect(res, url);
    return true;
  }

  /* ---------------- 3. GET /api/auth/google/callback ---------------- */
  if (path === '/api/auth/google/callback' && method === 'GET') {
    const base = frontendRedirectBase();
    const finishOAuth = (
      hashPart: string,
      isAndroidApp: boolean
    ): void => {
      if (!isAndroidApp) {
        redirect(res, `${base}/#${hashPart}`);
        return;
      }
      const deepLink = `chesser://auth#${hashPart}`;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Returning to CHESSER…</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#3A2416;color:#FAF7F1;font:16px/1.5 system-ui,sans-serif;padding:20px;text-align:center}.card{max-width:380px;background:#FAF7F1;color:#24160E;border:3px solid #8A5D3B;border-radius:14px;padding:24px;box-shadow:0 12px 30px #0008}a{display:inline-block;margin-top:14px;padding:11px 20px;background:#4E734B;color:#FAF7F1;border-radius:10px;text-decoration:none;font-weight:700}</style></head><body><div class="card"><h2 style="margin:0 0 8px">Signed in to CHESSER</h2><p style="margin:0;color:#6E5A4B">Returning you to the Chesser Android app…</p><a href="${deepLink}">Open CHESSER App</a></div><script>window.location.replace(${JSON.stringify(deepLink)});</script></body></html>`
      );
    };

    const errParam = u.searchParams.get('error');
    const state = u.searchParams.get('state') || '';
    const stored = verifyOAuthStateToken(state);
    const isAndroid = stored?.appReturn === 'android';
    if (errParam) {
      finishOAuth(`auth_error=${encodeURIComponent(errParam)}`, isAndroid);
      return true;
    }

    const code = u.searchParams.get('code') || '';
    if (!stored || !code) {
      finishOAuth('auth_error=invalid_state', false);
      return true;
    }

    try {
      const identity = await exchangeGoogleCodeAndVerify(code);
      let player: PlayerRecord;

      if (stored.upgradeGuestId) {
        const upg = await upgradeGuestToGoogle(db, stored.upgradeGuestId, identity);
        if (upg.ok) {
          player = upg.player;
        } else if (upg.reason === 'already_linked_to_other') {
          const existing = await db.getPlayer(upg.existingPlayerId);
          if (!existing) {
            finishOAuth('auth_error=account_conflict', isAndroid);
            return true;
          }
          player = existing;
        } else {
          player = (await findOrCreateGooglePlayer(db, identity)).player;
        }
      } else {
        player = (await findOrCreateGooglePlayer(db, identity)).player;
      }

      const session = await issuePersistentSession(db, player.id);
      finishOAuth(`auth_token=${encodeURIComponent(session.token)}`, isAndroid);
    } catch (err) {
      console.error('Google OAuth callback error:', err);
      finishOAuth('auth_error=oauth_failed', isAndroid);
    }
    return true;
  }

  /* ---------------- 4. GET /api/auth/me ---------------- */
  if (path === '/api/auth/me' && method === 'GET') {
    const token = extractBearerToken(req) || u.searchParams.get('token') || undefined;
    const pid = await authenticate({
      id: u.searchParams.get('id') || undefined,
      secret: u.searchParams.get('secret') || undefined,
      token,
    });
    if (!pid) {
      json(res, 401, { error: 'auth' });
      return true;
    }
    const p = await db.getPlayer(pid);
    if (!p) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    json(res, 200, { player: pubPlayer(p), isGuest: p.isGuest });
    return true;
  }

  /* ---------------- 5. POST /api/auth/logout ---------------- */
  if (path === '/api/auth/logout' && method === 'POST') {
    const body = await readBody();
    const token =
      extractBearerToken(req) || (typeof body.token === 'string' ? body.token : undefined);
    if (token) {
      await revokePersistentSession(db, token);
    }
    json(res, 200, { ok: true });
    return true;
  }

  /* ---------------- 6. GET /api/dm?with=<friendId> ---------------- */
  if (path === '/api/dm' && method === 'GET') {
    const token = extractBearerToken(req) || u.searchParams.get('token') || undefined;
    const meId = await authenticate({
      id: u.searchParams.get('id') || undefined,
      secret: u.searchParams.get('secret') || undefined,
      token,
    });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const withId = (u.searchParams.get('with') || '').trim();
    if (!withId || withId === meId) {
      json(res, 400, { error: 'invalid_target' });
      return true;
    }

    const [me, other, fs] = await Promise.all([
      db.getPlayer(meId),
      db.getPlayer(withId),
      db.getFriendState(meId),
    ]);
    if (!me || !other) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    if (isBlockedEitherWay(me, other)) {
      json(res, 403, { error: 'blocked' });
      return true;
    }
    if (!fs.friends.includes(withId)) {
      json(res, 403, { error: 'not_friends' });
      return true;
    }

    const messages = await db.getDmThread(meId, withId);
    json(res, 200, { messages });
    return true;
  }

  /* ---------------- 7. POST /api/dm/send ---------------- */
  if (path === '/api/dm/send' && method === 'POST') {
    const body = await readBody();
    const token = extractBearerToken(req) || body.token;
    const meId = await authenticate({ id: body.id, secret: body.secret, token });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const toId = typeof body.to === 'string' ? body.to.trim() : '';
    const text = sanitizeDmText(body.text);
    if (!toId || toId === meId || !text) {
      json(res, 400, { error: 'invalid_message' });
      return true;
    }

    const now = Date.now();
    if (!checkDmRateLimit(meId, now)) {
      json(res, 429, { error: 'slow_down' });
      return true;
    }

    const [me, other, fs] = await Promise.all([
      db.getPlayer(meId),
      db.getPlayer(toId),
      db.getFriendState(meId),
    ]);
    if (!me || !other) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    if (isBlockedEitherWay(me, other)) {
      json(res, 403, { error: 'blocked' });
      return true;
    }
    if (!fs.friends.includes(toId)) {
      json(res, 403, { error: 'not_friends' });
      return true;
    }

    const message: DirectMessage = {
      id: randomHex(8),
      fromId: meId,
      text,
      ts: now,
      readBy: [meId],
    };
    await db.appendDmMessage(meId, toId, message);

    notifyPlayer(toId, {
      t: 'dm',
      fromId: meId,
      fromName: me.name,
      fromAvatar: me.avatar,
      message,
    });

    json(res, 200, { ok: true, message });
    return true;
  }

  /* ---------------- 8. POST /api/dm/read ---------------- */
  if (path === '/api/dm/read' && method === 'POST') {
    const body = await readBody();
    const token = extractBearerToken(req) || body.token;
    const meId = await authenticate({ id: body.id, secret: body.secret, token });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const withId = typeof body.with === 'string' ? body.with.trim() : '';
    if (!withId) {
      json(res, 400, { error: 'invalid_target' });
      return true;
    }

    await db.markDmRead(meId, withId, meId);
    json(res, 200, { ok: true });
    return true;
  }

  /* ---------------- 9. GET /api/invites ---------------- */
  if (path === '/api/invites' && method === 'GET') {
    const token = extractBearerToken(req) || u.searchParams.get('token') || undefined;
    const meId = await authenticate({
      id: u.searchParams.get('id') || undefined,
      secret: u.searchParams.get('secret') || undefined,
      token,
    });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const rawInvites = await db.listFriendInvitesFor(meId);
    const enriched = await Promise.all(
      rawInvites.map(async (inv) => {
        const sender = await db.getPlayer(inv.fromId);
        return {
          ...inv,
          fromName: sender?.name ?? 'Unknown',
          fromAvatar: sender?.avatar ?? 'bolt',
          fromRating: sender ? Math.round(sender.rating) : 1500,
        };
      })
    );

    json(res, 200, { invites: enriched });
    return true;
  }

  /* ---------------- 10. POST /api/invites/send ---------------- */
  if (path === '/api/invites/send' && method === 'POST') {
    const body = await readBody();
    const token = extractBearerToken(req) || body.token;
    const meId = await authenticate({ id: body.id, secret: body.secret, token });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const toId = typeof body.toId === 'string' ? body.toId.trim() : '';
    if (!toId || toId === meId) {
      json(res, 400, { error: 'invalid_target' });
      return true;
    }

    const [me, other, fs] = await Promise.all([
      db.getPlayer(meId),
      db.getPlayer(toId),
      db.getFriendState(meId),
    ]);
    if (!me || !other) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    if (isBlockedEitherWay(me, other)) {
      json(res, 403, { error: 'blocked' });
      return true;
    }
    if (!fs.friends.includes(toId)) {
      json(res, 403, { error: 'not_friends' });
      return true;
    }

    const mode = normalizeGameMode(typeof body.mode === 'string' ? body.mode : undefined);
    const cdMs = normalizeCooldown(typeof body.cdMs === 'number' ? body.cdMs : undefined);
    const ranked = Boolean(body.ranked);

    const code = await createInviteRoom(meId, { mode, cdMs, ranked });
    if (!code) {
      json(res, 409, { error: 'already_in_room' });
      return true;
    }

    const invite: FriendInvite = {
      id: randomHex(8),
      fromId: meId,
      toId,
      code,
      mode,
      cdMs,
      ranked,
      expiresAt: Date.now() + INVITE_TTL_MS,
    };
    await db.saveFriendInvite(invite);

    notifyPlayer(toId, {
      t: 'friend-invite',
      invite: {
        ...invite,
        fromName: me.name,
        fromAvatar: me.avatar,
        fromRating: Math.round(me.rating),
      },
    });

    json(res, 200, { ok: true, invite });
    return true;
  }

  /* ---------------- 11. POST /api/invites/respond ---------------- */
  if (path === '/api/invites/respond' && method === 'POST') {
    const body = await readBody();
    const token = extractBearerToken(req) || body.token;
    const meId = await authenticate({ id: body.id, secret: body.secret, token });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const inviteId = typeof body.inviteId === 'string' ? body.inviteId.trim() : '';
    const accept = Boolean(body.accept);
    if (!inviteId) {
      json(res, 400, { error: 'invalid_invite' });
      return true;
    }

    const inv = await db.getFriendInvite(inviteId);
    if (!inv) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    if (inv.toId !== meId) {
      json(res, 403, { error: 'forbidden' });
      return true;
    }

    await db.deleteFriendInvite(inviteId);

    if (inv.expiresAt <= Date.now()) {
      json(res, 410, { error: 'invite_expired' });
      return true;
    }

    if (!accept) {
      notifyPlayer(inv.fromId, {
        t: 'friend-invite-declined',
        inviteId: inv.id,
        byId: meId,
      });
      json(res, 200, { ok: true, accepted: false });
      return true;
    }

    json(res, 200, { ok: true, accepted: true, code: inv.code });
    return true;
  }

  /* ---------------- 12. POST /api/block ---------------- */
  if (path === '/api/block' && method === 'POST') {
    const body = await readBody();
    const token = extractBearerToken(req) || body.token;
    const meId = await authenticate({ id: body.id, secret: body.secret, token });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const block = Boolean(body.block);
    if (!targetId || targetId === meId) {
      json(res, 400, { error: 'invalid_target' });
      return true;
    }

    const updated = await db.withTransaction(async (tx) => {
      const me = await tx.updatePlayer(meId, (p) => {
        const set = new Set(p.blockedIds || []);
        if (block) set.add(targetId);
        else set.delete(targetId);
        p.blockedIds = Array.from(set);
        return p;
      });
      if (!me) return null;

      if (block) {
        const [myFs, theirFs] = await Promise.all([
          tx.getFriendState(meId),
          tx.getFriendState(targetId),
        ]);

        await tx.saveFriendState(meId, {
          friends: myFs.friends.filter((x) => x !== targetId),
          incoming: myFs.incoming.filter((x) => x.id !== targetId),
          outgoing: myFs.outgoing.filter((x) => x.id !== targetId),
        });
        await tx.saveFriendState(targetId, {
          friends: theirFs.friends.filter((x) => x !== meId),
          incoming: theirFs.incoming.filter((x) => x.id !== meId),
          outgoing: theirFs.outgoing.filter((x) => x.id !== meId),
        });
      }

      return me;
    });

    if (!updated) {
      json(res, 404, { error: 'not_found' });
      return true;
    }

    json(res, 200, { ok: true, blockedIds: updated.blockedIds });
    return true;
  }

  /* ---------------- 13. GET /api/matches ---------------- */
  if (path === '/api/matches' && method === 'GET') {
    const token = extractBearerToken(req) || u.searchParams.get('token') || undefined;
    const meId = await authenticate({
      id: u.searchParams.get('id') || undefined,
      secret: u.searchParams.get('secret') || undefined,
      token,
    });
    if (!meId) {
      json(res, 401, { error: 'auth' });
      return true;
    }

    const limit = Number(u.searchParams.get('limit')) || 30;
    const list = await db.listMatchesForPlayer(meId, limit);

    const summaries = await Promise.all(
      list.map(async (m) => {
        const myColor = m.whiteId === meId ? 'w' : 'b';
        const oppId = myColor === 'w' ? m.blackId : m.whiteId;
        const opp = await db.getPlayer(oppId);
        const result: 'W' | 'L' | 'D' = !m.winner
          ? 'D'
          : m.winner === myColor
            ? 'W'
            : 'L';
        return {
          id: m.id,
          mode: m.mode,
          cdMs: m.cdMs,
          ranked: m.ranked,
          rated: m.rated,
          result,
          winner: m.winner,
          why: m.why,
          oppId,
          oppName: opp?.name ?? 'Unknown',
          oppAvatar: opp?.avatar ?? 'bolt',
          durMs: m.durMs,
          ts: m.ts,
        };
      })
    );

    json(res, 200, { matches: summaries });
    return true;
  }

  /* ---------------- 14. GET /api/matches/<id> ---------------- */
  const matchIdMatch = path.match(/^\/api\/matches\/([^/]+)$/);
  if (matchIdMatch && method === 'GET') {
    const matchId = decodeURIComponent(matchIdMatch[1]);
    const match = await db.getMatch(matchId);
    if (!match) {
      json(res, 404, { error: 'not_found' });
      return true;
    }
    json(res, 200, { match });
    return true;
  }

  return false;
}
