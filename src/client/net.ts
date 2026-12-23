// Browser-native WebSocket + fetch client for CHESSER Online Multiplayer.
// Handles guest/Google session auth, resilient reconnect with backoff, keepalive pings,
// sequence-guarded authoritative state updates, and deduplicated move packets.
import type {
  ClientMsg,
  GameMode,
  GuestCreateResponse,
  PlayerPublic,
  PromoPiece,
  ServerMsg,
} from '../shared/types';
import { app, say, toast } from './state';
import { saveStorage } from './storage';

export type ConnStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting';

export interface OnlineChatMsg {
  from: string;
  avatar: string;
  id: string;
  text: string;
  ts: number;
}

export interface IncomingInvite {
  id: string;
  fromId: string;
  fromName: string;
  fromAvatar: string;
  fromRating: number;
  code: string;
  mode: GameMode;
  cdMs: number;
  ranked: boolean;
  expiresAt: number;
}

export type StateMsg = Extract<ServerMsg, { t: 'state' }>;
export type RejectMsg = Extract<ServerMsg, { t: 'reject' }>;
export type OverMsg = Extract<ServerMsg, { t: 'over' }>;
export type DmMsg = Extract<ServerMsg, { t: 'dm' }>;

export interface OnlineCallbacks {
  onConnChange(st: ConnStatus): void;
  onPingUpdate(ms: number | null): void;
  onAuthUpdate(you: PlayerPublic, isGuest: boolean): void;
  onQueued(info: { mode: GameMode; cdMs: number; ranked: boolean }): void;
  onRoomCreated(info: { code: string; mode: GameMode; cdMs: number; ranked: boolean }): void;
  onState(msg: StateMsg): void;
  onReject(msg: RejectMsg): void;
  onChat(msg: OnlineChatMsg): void;
  onOver(msg: OverMsg): void;
  onOppStatus(online: boolean, graceMs?: number): void;
  onRematchOffer(): void;
  onDm(msg: DmMsg): void;
  onFriendInvite(inv: IncomingInvite): void;
  onFriendInviteDeclined(inviteId: string): void;
  onError(error: string): void;
}

const AUTH_TOKEN_KEY = 'chesser_auth_token_v1';
const KEEPALIVE_INTERVAL_MS = 12_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;

let callbacks: Partial<OnlineCallbacks> = {};
let ws: WebSocket | null = null;
let connStatus: ConnStatus = 'offline';
let lastPingMs: number | null = null;
let intentionalClose = false;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;

let activeRoomCode: string | null = null;
let waitingRoomCode: string | null = null;
let queuedOnline = false;
let lastSeq = -1;
let moveCounter = 0;
let currentIsGuest = true;
let connectedWaiters: Array<(ok: boolean) => void> = [];

let pendingQueueInfo: { mode: GameMode; cdMs: number; ranked: boolean } = {
  mode: 'classic',
  cdMs: 1000,
  ranked: true,
};
let pendingRoomInfo: { mode: GameMode; cdMs: number; ranked: boolean } = {
  mode: 'classic',
  cdMs: 1000,
  ranked: false,
};

function readAuthToken(): string | null {
  try {
    const val = localStorage.getItem(AUTH_TOKEN_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeAuthToken(token: string | null): void {
  try {
    if (token && token.trim()) {
      localStorage.setItem(AUTH_TOKEN_KEY, token.trim());
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function resolveConnectedWaiters(ok: boolean): void {
  const list = connectedWaiters;
  connectedWaiters = [];
  for (const fn of list) fn(ok);
}

function setStatus(next: ConnStatus): void {
  if (connStatus === next) return;
  connStatus = next;
  callbacks.onConnChange?.(next);
  if (next === 'connected') resolveConnectedWaiters(true);
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer !== null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function makeClientMoveId(): string {
  moveCounter += 1;
  return `${Date.now().toString(36)}-${moveCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function syncProfileFromServer(you: PlayerPublic): void {
  app.PROF.id = you.id;
  app.PROF.name = you.name;
  app.PROF.avatar = you.avatar;
  app.PROF.rating = you.rating;
  app.PROF.peak = you.peak;
  app.PROF.provisional = you.provisional;
  if (!app.MODE.ai && !app.MODE.online) app.P.w = you.name;
  saveStorage();
}

function sendRaw(msg: Record<string, unknown>): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

/* ---------- Account & Session Helpers ---------- */

export function isGuestSession(): boolean {
  return currentIsGuest;
}

export function getAuthBody(): { id?: string; secret?: string; token?: string } {
  const token = readAuthToken();
  if (token) return { token };
  return {
    id: app.PROF.id || undefined,
    secret: app.PROF.secret || undefined,
  };
}

export function getAuthQuery(): string {
  const token = readAuthToken();
  if (token) return `token=${encodeURIComponent(token)}`;
  if (app.PROF.id && app.PROF.secret) {
    return `id=${encodeURIComponent(app.PROF.id)}&secret=${encodeURIComponent(app.PROF.secret)}`;
  }
  return '';
}

export function consumeAuthHashFromUrl(): { token?: string; error?: string } {
  const hash = window.location.hash;
  if (!hash || hash.length < 2) return {};

  const params = new URLSearchParams(hash.slice(1));
  const token = params.get('auth_token') ?? undefined;
  const error = params.get('auth_error') ?? undefined;

  if (!token && !error) return {};

  if (token) {
    writeAuthToken(token);
  }

  try {
    window.history.replaceState(
      null,
      document.title,
      window.location.pathname + window.location.search
    );
  } catch {
    // Ignore history API restrictions
  }

  return { token, error };
}

export function getAuthHeaders(): Record<string, string> {
  const token = readAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchAuthStatus(): Promise<{ googleEnabled: boolean }> {
  try {
    const resp = await fetch('/api/auth/status', {
      headers: { accept: 'application/json' },
    });
    if (!resp.ok) return { googleEnabled: false };
    const data = (await resp.json()) as { googleEnabled?: boolean };
    return { googleEnabled: Boolean(data.googleEnabled) };
  } catch {
    return { googleEnabled: false };
  }
}

export async function ensureServerIdentity(): Promise<{ ok: boolean; isGuest: boolean }> {
  const token = readAuthToken();

  // 1. Existing session token (Google / persistent session)
  if (token) {
    try {
      const resp = await fetch('/api/auth/me', {
        headers: {
          accept: 'application/json',
          ...getAuthHeaders(),
        },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { player: PlayerPublic; isGuest: boolean };
        currentIsGuest = data.isGuest;
        syncProfileFromServer(data.player);
        callbacks.onAuthUpdate?.(data.player, data.isGuest);
        return { ok: true, isGuest: data.isGuest };
      }
      if (resp.status === 401 || resp.status === 403) {
        writeAuthToken(null);
      }
    } catch {
      return { ok: false, isGuest: true };
    }
  }

  // 2. Existing guest credentials stored in app.PROF
  if (app.PROF.id && app.PROF.secret) {
    try {
      const url = `/api/auth/me?id=${encodeURIComponent(
        app.PROF.id
      )}&secret=${encodeURIComponent(app.PROF.secret)}`;
      const resp = await fetch(url, {
        headers: { accept: 'application/json' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { player: PlayerPublic; isGuest: boolean };
        currentIsGuest = data.isGuest;
        syncProfileFromServer(data.player);
        callbacks.onAuthUpdate?.(data.player, data.isGuest);
        return { ok: true, isGuest: data.isGuest };
      }
    } catch {
      return { ok: false, isGuest: true };
    }
  }

  // 3. Create a fresh guest account on the server
  try {
    const resp = await fetch('/api/guest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: app.PROF.name || 'Player 1',
        avatar: app.PROF.avatar || 'cagnus',
      }),
    });
    if (!resp.ok) return { ok: false, isGuest: true };
    const created = (await resp.json()) as GuestCreateResponse;
    app.PROF.id = created.id;
    app.PROF.secret = created.secret;
    currentIsGuest = true;
    syncProfileFromServer(created.profile);
    callbacks.onAuthUpdate?.(created.profile, true);
    return { ok: true, isGuest: true };
  } catch {
    return { ok: false, isGuest: true };
  }
}

export async function logoutAccount(): Promise<void> {
  const token = readAuthToken();
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(token ? { token } : {}),
    });
  } catch {
    // Proceed with local cleanup even if network call fails
  }
  writeAuthToken(null);
  currentIsGuest = true;
  disconnectOnline();
}

export function isAndroidAppShell(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    /ChesserAndroidApp/i.test(navigator.userAgent || '')
  );
}

export function applyNativeAuthToken(token: string): void {
  if (!token || !token.trim()) return;
  writeAuthToken(token.trim());
  currentIsGuest = false;
  disconnectOnline();
  void connectOnline();
}

export function getGoogleAuthUrl(upgradeGuest: boolean): string {
  const params = new URLSearchParams();
  if (upgradeGuest && app.PROF.id && app.PROF.secret) {
    params.set('upgradeGuestId', app.PROF.id);
    params.set('secret', app.PROF.secret);
  }
  if (isAndroidAppShell()) {
    params.set('platform', 'android');
  }
  const qs = params.toString();
  return qs ? `/api/auth/google?${qs}` : '/api/auth/google';
}

/* ---------- Resilient WebSocket Controller ---------- */

export function setOnlineCallbacks(cb: Partial<OnlineCallbacks>): void {
  callbacks = { ...callbacks, ...cb };
}

export function getConnStatus(): ConnStatus {
  return connStatus;
}

export function getPingMs(): number | null {
  return lastPingMs;
}

export function isOnlineConnected(): boolean {
  return ws !== null && ws.readyState === WebSocket.OPEN && connStatus === 'connected';
}

export function getActiveRoomCode(): string | null {
  return activeRoomCode;
}

export function getWaitingRoomCode(): string | null {
  return waitingRoomCode;
}

export function clearActiveRoom(): void {
  activeRoomCode = null;
  waitingRoomCode = null;
  queuedOnline = false;
  lastSeq = -1;
}

export function leaveOnlineMatch(): void {
  sendCancelOnline();
  clearActiveRoom();
}

export function isQueuedOnline(): boolean {
  return queuedOnline;
}

export function getLastSeq(): number {
  return lastSeq;
}

function handleServerMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case 'hello': {
      const isGuest = msg.isGuest ?? !readAuthToken();
      currentIsGuest = isGuest;
      syncProfileFromServer(msg.you);
      callbacks.onAuthUpdate?.(msg.you, isGuest);
      setStatus('connected');
      sendRaw({ t: 'ping', ts: Date.now() });
      return;
    }

    case 'pong': {
      if (typeof msg.ts === 'number' && msg.ts > 0) {
        const rtt = Math.max(1, Math.min(9999, Math.round(Date.now() - msg.ts)));
        lastPingMs = rtt;
        callbacks.onPingUpdate?.(rtt);
      }
      return;
    }

    case 'queued': {
      queuedOnline = true;
      callbacks.onQueued?.({
        mode: msg.mode ?? pendingQueueInfo.mode,
        cdMs: msg.cdMs ?? pendingQueueInfo.cdMs,
        ranked: msg.ranked ?? pendingQueueInfo.ranked,
      });
      return;
    }

    case 'room': {
      queuedOnline = false;
      activeRoomCode = msg.code;
      waitingRoomCode = msg.code;
      lastSeq = -1;
      callbacks.onRoomCreated?.({
        code: msg.code,
        mode: msg.mode ?? pendingRoomInfo.mode,
        cdMs: msg.cdMs ?? pendingRoomInfo.cdMs,
        ranked: msg.ranked,
      });
      return;
    }

    case 'state': {
      const incomingSeq = msg.seq;
      const isFreshRestart = msg.status === 'play' && msg.hist.length === 0;
      if (
        !isFreshRestart &&
        typeof incomingSeq === 'number' &&
        msg.room === activeRoomCode &&
        incomingSeq < lastSeq
      ) {
        return;
      }
      if (msg.room !== activeRoomCode || isFreshRestart) {
        activeRoomCode = msg.room;
        lastSeq = typeof incomingSeq === 'number' ? incomingSeq : -1;
      } else if (typeof incomingSeq === 'number') {
        lastSeq = incomingSeq;
      }
      queuedOnline = false;
      waitingRoomCode = null;
      callbacks.onState?.(msg);
      return;
    }

    case 'reject': {
      callbacks.onReject?.(msg);
      return;
    }

    case 'chat': {
      callbacks.onChat?.({
        from: msg.from,
        avatar: msg.avatar,
        id: msg.id,
        text: msg.text,
        ts: msg.ts,
      });
      return;
    }

    case 'over': {
      queuedOnline = false;
      waitingRoomCode = null;
      lastSeq = -1;
      callbacks.onOver?.(msg);
      return;
    }

    case 'opp': {
      callbacks.onOppStatus?.(msg.online, msg.graceMs);
      return;
    }

    case 'rematch-offer': {
      callbacks.onRematchOffer?.();
      return;
    }

    case 'dm': {
      callbacks.onDm?.(msg);
      return;
    }

    case 'friend-invite': {
      callbacks.onFriendInvite?.(msg.invite as IncomingInvite);
      return;
    }

    case 'friend-invite-declined': {
      callbacks.onFriendInviteDeclined?.(msg.inviteId);
      return;
    }

    case 'error': {
      callbacks.onError?.(msg.error);
      if (msg.error === 'auth') {
        toast('Session expired. Please sign in again.');
      } else {
        say(msg.error);
      }
      return;
    }

    default:
      return;
  }
}

function scheduleReconnect(): void {
  if (intentionalClose || reconnectTimer !== null) return;
  const delay = Math.min(
    RECONNECT_MAX_MS,
    RECONNECT_BASE_MS * Math.pow(2, reconnectAttempt)
  );
  reconnectAttempt += 1;
  setStatus('reconnecting');
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!intentionalClose) {
      void connectOnline();
    }
  }, delay);
}

export async function connectOnline(): Promise<boolean> {
  if (isOnlineConnected()) return true;
  if (ws && ws.readyState === WebSocket.CONNECTING) {
    return waitForConnected(5000);
  }

  intentionalClose = false;
  setStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

  const ident = await ensureServerIdentity();
  if (!ident.ok) {
    resolveConnectedWaiters(false);
    scheduleReconnect();
    return false;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socketUrl = `${proto}//${window.location.host}/ws`;

  let socket: WebSocket;
  try {
    socket = new WebSocket(socketUrl);
  } catch {
    resolveConnectedWaiters(false);
    scheduleReconnect();
    return false;
  }

  ws = socket;

  socket.addEventListener('open', () => {
    if (ws !== socket) return;
    reconnectAttempt = 0;

    const token = readAuthToken();
    if (token) {
      sendRaw({ t: 'hello', token });
    } else if (app.PROF.id && app.PROF.secret) {
      const hello: ClientMsg = {
        t: 'hello',
        id: app.PROF.id,
        secret: app.PROF.secret,
      };
      sendRaw(hello as unknown as Record<string, unknown>);
    }

    if (pingTimer !== null) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendRaw({ t: 'ping', ts: Date.now() });
      }
    }, KEEPALIVE_INTERVAL_MS);
  });

  socket.addEventListener('message', (evt) => {
    if (ws !== socket) return;
    try {
      const parsed = JSON.parse(String(evt.data)) as ServerMsg;
      if (parsed && typeof parsed === 'object' && typeof parsed.t === 'string') {
        handleServerMessage(parsed);
      }
    } catch {
      // Ignore malformed server packets
    }
  });

  socket.addEventListener('close', () => {
    if (ws !== socket) return;
    ws = null;
    lastPingMs = null;
    callbacks.onPingUpdate?.(null);
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    resolveConnectedWaiters(false);
    if (intentionalClose) {
      setStatus('offline');
    } else {
      scheduleReconnect();
    }
  });

  socket.addEventListener('error', () => {
    // Error is followed by close; reconnect is handled there
  });

  return waitForConnected(5000);
}

export function waitForConnected(timeoutMs = 5000): Promise<boolean> {
  if (isOnlineConnected()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      connectedWaiters = connectedWaiters.filter((fn) => fn !== done);
      resolve(isOnlineConnected());
    }, timeoutMs);
    const done = (ok: boolean): void => {
      clearTimeout(t);
      resolve(ok);
    };
    connectedWaiters.push(done);
  });
}

export function disconnectOnline(): void {
  intentionalClose = true;
  reconnectAttempt = 0;
  clearTimers();
  activeRoomCode = null;
  waitingRoomCode = null;
  queuedOnline = false;
  lastSeq = -1;
  resolveConnectedWaiters(false);

  if (ws) {
    const old = ws;
    ws = null;
    try {
      old.close(1000, 'client_disconnect');
    } catch {
      // Ignore close errors
    }
  }
  setStatus('offline');
}

/* ---------- Outbound Online Match Actions ---------- */

export function sendQueue(mode: GameMode, cdMs: number, ranked: boolean): boolean {
  pendingQueueInfo = { mode, cdMs, ranked };
  return sendRaw({ t: 'queue', mode, cdMs, ranked });
}

export function sendCreateRoom(mode: GameMode, cdMs: number, ranked: boolean): boolean {
  pendingRoomInfo = { mode, cdMs, ranked };
  return sendRaw({ t: 'create', mode, cdMs, ranked });
}

export function sendJoinRoom(code: string): boolean {
  const cleanCode = code.trim().toUpperCase().slice(0, 5);
  if (!cleanCode) return false;
  return sendRaw({ t: 'join', code: cleanCode });
}

export function sendCancelOnline(): boolean {
  queuedOnline = false;
  return sendRaw({ t: 'cancel' });
}

export function sendOnlineMove(
  from: number,
  to: number,
  promo?: PromoPiece
): string | null {
  const clientMoveId = makeClientMoveId();
  const payload: Record<string, unknown> = {
    t: 'move',
    from,
    to,
    clientMoveId,
  };
  if (promo) payload.promo = promo;
  return sendRaw(payload) ? clientMoveId : null;
}

export function sendMatchChat(text: string): boolean {
  const trimmed = text.trim().slice(0, 200);
  if (!trimmed) return false;
  return sendRaw({ t: 'chat', text: trimmed });
}

export function sendOnlineResign(): boolean {
  return sendRaw({ t: 'resign' });
}

export function sendOnlineRematch(): boolean {
  return sendRaw({ t: 'rematch' });
}

export function sendOnlineReport(reason: string): boolean {
  const trimmed = reason.trim().slice(0, 200);
  if (!trimmed) return false;
  return sendRaw({ t: 'report', reason: trimmed });
}

export const onlineNet = {
  setOnlineCallbacks,
  consumeAuthHashFromUrl,
  getAuthHeaders,
  getAuthBody,
  getAuthQuery,
  isGuestSession,
  fetchAuthStatus,
  ensureServerIdentity,
  logoutAccount,
  getGoogleAuthUrl,
  connectOnline,
  waitForConnected,
  disconnectOnline,
  getConnStatus,
  isOnlineConnected,
  getActiveRoomCode,
  clearActiveRoom,
  isQueuedOnline,
  getLastSeq,
  sendQueue,
  sendCreateRoom,
  sendJoinRoom,
  sendCancelOnline,
  sendOnlineMove,
  sendMatchChat,
  sendOnlineResign,
  sendOnlineRematch,
  sendOnlineReport,
};
