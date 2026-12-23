// Authentication foundation: Guest accounts, HMAC-SHA256 signed session tokens,
// standard Google OAuth 2.0 / OpenID Connect flow, and safe Guest-to-Google upgrade.
import crypto from 'node:crypto';
import { AVATAR_IDS, isAvatarId } from '../shared/types';
import * as G from './glicko';
import { normalizePlayer, type Db, type PlayerRecord } from './db';

const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export const hashToken = (raw: string): string =>
  crypto.createHash('sha256').update(raw).digest('hex');

export const randomHex = (bytes: number): string =>
  crypto.randomBytes(bytes).toString('hex');

export const sanitizeName = (s: unknown, maxLen = 16): string =>
  String(s ?? '')
    .replace(/[\u0000-\u001f<>&"'`]/g, '')
    .trim()
    .slice(0, maxLen);

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || FALLBACK_SESSION_SECRET;
}

function getGoogleRedirectUri(): string {
  const base = (process.env.PUBLIC_URL || 'http://localhost:3001').replace(/\/+$/, '');
  return `${base}/api/auth/google/callback`;
}

export function createOAuthStateToken(
  upgradeGuestId?: string,
  appReturn?: 'android'
): string {
  const payload = {
    upg: upgradeGuestId || undefined,
    app: appReturn || undefined,
    exp: Date.now() + 10 * 60 * 1000,
    n: randomHex(8),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update('oauth_state:' + body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyOAuthStateToken(
  state: unknown
): { upgradeGuestId?: string; appReturn?: 'android' } | null {
  if (typeof state !== 'string') return null;
  const dot = state.indexOf('.');
  if (dot <= 0) return null;
  const body = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update('oauth_state:' + body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      upg?: string;
      app?: string;
      exp?: number;
    };
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return {
      upgradeGuestId: typeof parsed.upg === 'string' ? parsed.upg : undefined,
      appReturn: parsed.app === 'android' ? 'android' : undefined,
    };
  } catch {
    return null;
  }
}

export interface PuzzleAttemptPayload {
  utcDay: string;
  puzzleId: string;
  playerId: string;
  startedAt: number;
  nonce: string;
}

export function createPuzzleAttemptToken(p: Omit<PuzzleAttemptPayload, 'nonce'>): string {
  const payload: PuzzleAttemptPayload = { ...p, nonce: randomHex(6) };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update('puzzle_attempt:' + body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyPuzzleAttemptToken(token: unknown): PuzzleAttemptPayload | null {
  if (typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update('puzzle_attempt:' + body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as Partial<PuzzleAttemptPayload>;
    if (
      !parsed ||
      typeof parsed.utcDay !== 'string' ||
      typeof parsed.puzzleId !== 'string' ||
      typeof parsed.playerId !== 'string' ||
      typeof parsed.startedAt !== 'number' ||
      typeof parsed.nonce !== 'string'
    ) {
      return null;
    }
    // Attempt tokens expire after 30 minutes
    if (Date.now() - parsed.startedAt > 30 * 60 * 1000) return null;
    return parsed as PuzzleAttemptPayload;
  } catch {
    return null;
  }
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/* ---------- Guest Accounts ---------- */

export async function createGuestAccount(
  db: Db,
  name: unknown,
  avatar: unknown
): Promise<{ player: PlayerRecord; secret: string }> {
  const now = Date.now();
  const id = randomHex(6);
  const secret = randomHex(16);
  const player = normalizePlayer({
    id,
    name: sanitizeName(name, 16) || `Guest${randomHex(2)}`,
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
    created: now,
    last: now,
    isGuest: true,
    blockedIds: [],
  });

  await db.withTransaction(async (tx) => {
    await tx.savePlayer(player);
    await tx.setGuestSecretHash(player.id, hashToken(secret));
  });

  return { player, secret };
}

export async function verifyGuestCredentials(
  db: Db,
  id: unknown,
  secret: unknown
): Promise<boolean> {
  if (typeof id !== 'string' || typeof secret !== 'string' || !id || !secret) {
    return false;
  }
  const storedHash = await db.getGuestSecretHash(id);
  if (!storedHash) return false;
  const candidate = Buffer.from(hashToken(secret), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

/* ---------- HMAC-SHA256 Signed Session Tokens ---------- */

export interface SessionPayload {
  pid: string;
  iat: number;
  exp: number;
  jti: string;
}

export function createSessionToken(
  playerId: string,
  ttlMs: number = DEFAULT_SESSION_TTL_MS
): { token: string; payload: SessionPayload } {
  const now = Date.now();
  const payload: SessionPayload = {
    pid: playerId,
    iat: now,
    exp: now + ttlMs,
    jti: randomHex(8),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return { token: `${body}.${sig}`, payload };
}

export function verifySessionToken(token: unknown): SessionPayload | null {
  if (typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.pid !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function issuePersistentSession(
  db: Db,
  playerId: string,
  ttlMs: number = DEFAULT_SESSION_TTL_MS
): Promise<{ token: string; expiresAt: number }> {
  const { token, payload } = createSessionToken(playerId, ttlMs);
  await db.saveSession({
    tokenHash: hashToken(token),
    playerId,
    createdAt: payload.iat,
    expiresAt: payload.exp,
  });
  return { token, expiresAt: payload.exp };
}

export async function verifyPersistentSession(
  db: Db,
  token: unknown
): Promise<string | null> {
  const payload = verifySessionToken(token);
  if (!payload || typeof token !== 'string') return null;
  const rec = await db.getSession(hashToken(token));
  if (!rec || rec.playerId !== payload.pid || rec.expiresAt <= Date.now()) {
    return null;
  }
  return rec.playerId;
}

export async function revokePersistentSession(db: Db, token: unknown): Promise<void> {
  if (typeof token !== 'string' || !token) return;
  await db.deleteSession(hashToken(token));
}

/* ---------- Google OAuth 2.0 / OpenID Connect ---------- */

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export function buildGoogleAuthUrl(state: string): string {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error('GOOGLE_CLIENT_ID is not configured');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getGoogleRedirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCodeAndVerify(
  code: string
): Promise<VerifiedGoogleIdentity> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth environment variables are not configured');
  }

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: getGoogleRedirectUri(),
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenResp.ok) {
    throw new Error(`Google token exchange failed (${tokenResp.status})`);
  }

  const tokens = (await tokenResp.json()) as {
    id_token?: string;
    access_token?: string;
  };

  if (tokens.id_token) {
    const infoResp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`
    );
    if (!infoResp.ok) {
      throw new Error(`Google tokeninfo verification failed (${infoResp.status})`);
    }
    const info = (await infoResp.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };
    if (info.aud !== clientId || !info.sub || !info.email) {
      throw new Error('Google ID token audience or claims mismatch');
    }
    return {
      sub: info.sub,
      email: info.email,
      emailVerified: info.email_verified === true || info.email_verified === 'true',
      name: info.name,
    };
  }

  if (tokens.access_token) {
    const userResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!userResp.ok) {
      throw new Error(`Google userinfo fetch failed (${userResp.status})`);
    }
    const info = (await userResp.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    if (!info.sub || !info.email) {
      throw new Error('Google userinfo missing required claims');
    }
    return {
      sub: info.sub,
      email: info.email,
      emailVerified: Boolean(info.email_verified),
      name: info.name,
    };
  }

  throw new Error('Google token response contained neither id_token nor access_token');
}

/* ---------- Safe Guest-to-Google Account Upgrade ---------- */

export type UpgradeResult =
  | { ok: true; mode: 'upgraded'; player: PlayerRecord }
  | { ok: true; mode: 'already_linked_to_self'; player: PlayerRecord }
  | { ok: false; reason: 'already_linked_to_other'; existingPlayerId: string }
  | { ok: false; reason: 'guest_not_found' };

/**
 * Safely upgrades a guest account to a Google-linked account, preserving the guest's
 * username, avatar, Elo, stats, history, and missions ONLY if that Google `sub` is not
 * already linked to a different existing player (never overwrites an existing account).
 */
export async function upgradeGuestToGoogle(
  db: Db,
  guestPlayerId: string,
  identity: VerifiedGoogleIdentity
): Promise<UpgradeResult> {
  return db.withTransaction(async (tx) => {
    const existingForSub = await tx.getPlayerByGoogleSub(identity.sub);
    if (existingForSub) {
      if (existingForSub.id === guestPlayerId) {
        return { ok: true, mode: 'already_linked_to_self', player: existingForSub };
      }
      return {
        ok: false,
        reason: 'already_linked_to_other',
        existingPlayerId: existingForSub.id,
      };
    }

    const guest = await tx.getPlayer(guestPlayerId);
    if (!guest) {
      return { ok: false, reason: 'guest_not_found' };
    }

    const linked = await tx.linkGoogleSub(identity.sub, guest.id);
    if (!linked) {
      const winner = await tx.getPlayerByGoogleSub(identity.sub);
      return {
        ok: false,
        reason: 'already_linked_to_other',
        existingPlayerId: winner?.id ?? '',
      };
    }

    const updated = await tx.updatePlayer(guest.id, (p) => {
      p.googleSub = identity.sub;
      p.email = identity.email;
      p.isGuest = false;
      p.last = Date.now();
      return p;
    });

    if (!updated) {
      return { ok: false, reason: 'guest_not_found' };
    }

    return { ok: true, mode: 'upgraded', player: updated };
  });
}

/** Finds an existing Google-linked player or creates a new registered player cleanly. */
export async function findOrCreateGooglePlayer(
  db: Db,
  identity: VerifiedGoogleIdentity
): Promise<{ player: PlayerRecord; created: boolean }> {
  return db.withTransaction(async (tx) => {
    const existing = await tx.getPlayerByGoogleSub(identity.sub);
    if (existing) {
      existing.last = Date.now();
      await tx.savePlayer(existing);
      return { player: existing, created: false };
    }
    const now = Date.now();
    const player = normalizePlayer({
      id: randomHex(6),
      name: sanitizeName(identity.name || identity.email.split('@')[0], 16) || `Player${randomHex(2)}`,
      avatar: AVATAR_IDS[0],
      googleSub: identity.sub,
      email: identity.email,
      isGuest: false,
      created: now,
      last: now,
    });
    await tx.savePlayer(player);
    await tx.linkGoogleSub(identity.sub, player.id);
    return { player, created: true };
  });
}
