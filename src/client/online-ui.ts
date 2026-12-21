// Online Lobby, Account / Google Auth Modal, In-Game Match Chat,
// Friend Direct Messaging, and Friend Match Invitations UI.
import type { GameMode } from '../shared/types';
import { renderRankPillHtml } from '../shared/ranks';
import { sfx } from './audio';
import { avSvg } from './data';
import { closeModal, modal, updateMenuProfilePill } from './modals';
import {
  connectOnline,
  fetchAuthStatus,
  getActiveRoomCode,
  getAuthBody,
  getAuthHeaders,
  getAuthQuery,
  getConnStatus,
  getGoogleAuthUrl,
  isGuestSession,
  isOnlineConnected,
  isQueuedOnline,
  logoutAccount,
  sendCancelOnline,
  sendCreateRoom,
  sendJoinRoom,
  sendMatchChat,
  sendOnlineReport,
  sendQueue,
  type IncomingInvite,
  type OnlineChatMsg,
} from './net';
import { app, $, escHtml, toast } from './state';

export interface OnlineLobbyPrefs {
  mode: GameMode;
  cdMs: number;
  ranked: boolean;
}

export interface DmEntry {
  id: string;
  fromId: string;
  text: string;
  ts: number;
  readBy?: string[];
}

export const onlinePrefs: OnlineLobbyPrefs = {
  mode: 'classic',
  cdMs: 1000,
  ranked: true,
};

export function setOnlinePref<K extends keyof OnlineLobbyPrefs>(
  k: K,
  v: OnlineLobbyPrefs[K]
): void {
  onlinePrefs[k] = v;
}

const SPEED_OPTIONS = [500, 1000, 1500, 2000, 3000] as const;
const QUICK_EMOJIS = ['👏', '🔥', '😅', '🤝', '👑'] as const;

let matchChatMsgs: OnlineChatMsg[] = [];
let matchChatCollapsed = false;
let matchChatMuted = false;
let matchChatUnread = 0;

let activeDmFriendId: string | null = null;
let activeDmMessages: DmEntry[] = [];

function fmtClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function connBadgeHtml(): string {
  const st = getConnStatus();
  const label =
    st === 'connected'
      ? 'Connected'
      : st === 'connecting' || st === 'reconnecting'
        ? 'Connecting...'
        : 'Offline';
  const color =
    st === 'connected'
      ? 'var(--ok)'
      : st === 'connecting' || st === 'reconnecting'
        ? 'var(--gold)'
        : 'var(--bad)';
  return `<span id="lobby-conn-pill" style="display:inline-flex;align-items:center;gap:6px;font-size:.78rem;font-weight:700;padding:3px 10px;border-radius:999px;background:#2a170c;border:1px solid #754e2e;color:${color}">
    <i style="width:8px;height:8px;border-radius:50%;background:${color};display:inline-block"></i>${label}
  </span>`;
}

export function refreshOnlineLobbyIfOpen(): void {
  if ($('lobby-conn-pill') && !$('m')?.hidden) {
    openOnlineLobby({
      queued: isQueuedOnline(),
      roomCode: getActiveRoomCode() ?? undefined,
    });
  }
}

/* ============================================================================
   1. ONLINE LOBBY
   ============================================================================ */

export function openOnlineLobby(state?: { queued?: boolean; roomCode?: string }): void {
  const queued = state?.queued ?? isQueuedOnline();
  const roomCode = state?.roomCode;
  const connected = isOnlineConnected();

  if (!connected && getConnStatus() === 'offline') {
    void connectOnline();
  }

  const modeBtn = (m: GameMode, label: string): string =>
    `<button type="button" class="${onlinePrefs.mode === m ? 'on' : 'ghost-btn'}" data-ol-mode="${m}">${label}</button>`;

  const speedBtn = (cd: number): string =>
    `<button type="button" class="${onlinePrefs.cdMs === cd ? 'on' : 'ghost-btn'} sm" data-ol-cd="${cd}">${cd / 1000}s</button>`;

  const rankedBtn = (r: boolean, label: string): string =>
    `<button type="button" class="${onlinePrefs.ranked === r ? 'on' : 'ghost-btn'}" data-ol-ranked="${r ? '1' : '0'}">${label}</button>`;

  const inviteUrl = roomCode
    ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomCode)}`
    : '';

  let actionArea = '';
  if (queued) {
    actionArea = `
      <div style="background:#2b190d;border:2px solid var(--gold);border-radius:14px;padding:14px;text-align:center;margin:10px 0">
        <div style="font-weight:700;color:var(--gold);margin-bottom:4px">Searching for an opponent...</div>
        <small style="color:var(--mu)">${onlinePrefs.mode === 'supreme' ? 'CHESSER SUPREME' : 'Classic Chesser'} · ${onlinePrefs.cdMs / 1000}s · ${onlinePrefs.ranked ? 'Ranked Elo' : 'Casual'}</small>
        <div class="row" style="justify-content:center;margin:10px 0 0">
          <button type="button" class="danger sm" data-ol="cancel">Cancel Search</button>
        </div>
      </div>`;
  } else if (roomCode) {
    actionArea = `
      <div style="background:#2b190d;border:2px solid var(--gold);border-radius:14px;padding:14px;text-align:center;margin:10px 0">
        <small style="color:var(--mu);text-transform:uppercase;letter-spacing:.08em">Private Room Code</small>
        <div id="waiting-room-code" style="font:400 2rem/1.1 Bungee,Impact,sans-serif;letter-spacing:.18em;color:#fff4da;margin:6px 0">${escHtml(roomCode)}</div>
        <input type="text" id="invite-link-val" value="${escHtml(inviteUrl)}" readonly style="text-align:center;font-size:.78rem;opacity:.9">
        <div class="row" style="justify-content:center;margin:8px 0 0">
          <button type="button" class="pri sm" data-ol="copy-invite" data-code="${escHtml(roomCode)}">Copy Invite Link</button>
          <button type="button" class="danger sm" data-ol="cancel">Cancel Room</button>
        </div>
      </div>`;
  } else {
    actionArea = `
      <div class="row" style="margin:12px 0 8px">
        <button type="button" class="pri" style="flex:1;padding:.85em 1.2em;font-family:Bungee,sans-serif;letter-spacing:.04em" data-ol="find">Find Match</button>
      </div>
      <h3>Private Match &amp; Friends</h3>
      <div class="row" style="margin:6px 0">
        <button type="button" class="ghost-btn" style="flex:1" data-ol="create">Create Private Room</button>
        <button type="button" class="ghost-btn" style="flex:1" data-a="friends">Challenge a Friend</button>
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
        <input id="join-code" type="text" maxlength="5" placeholder="Enter 5-letter room code" style="margin:0;text-transform:uppercase;letter-spacing:.14em;font-weight:700">
        <button type="button" class="pri sm" data-ol="join" style="white-space:nowrap">Join Code</button>
      </div>`;
  }

  modal(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px">
      <h2 style="margin:0">Play Online</h2>
      ${connBadgeHtml()}
    </div>
    <h3>Game Mode</h3>
    <div class="row">${modeBtn('classic', 'Classic Chesser')}${modeBtn('supreme', 'CHESSER SUPREME')}</div>
    <h3>Move Speed (Cooldown)</h3>
    <div class="row">${SPEED_OPTIONS.map(speedBtn).join('')}</div>
    <h3>Match Type</h3>
    <div class="row">${rankedBtn(true, 'Ranked Elo')}${rankedBtn(false, 'Casual')}</div>
    ${actionArea}
    <div style="border-top:1px solid #ffffff22;margin-top:14px;padding-top:10px">
      <small style="color:var(--mu);display:block;margin-bottom:6px;text-transform:uppercase;letter-spacing:.06em">Offline Practice</small>
      <div class="row" style="margin:0">
        <button type="button" class="ghost-btn sm" style="flex:1" data-a="quick-local">Local 2P (Same Screen)</button>
        <button type="button" class="ghost-btn sm" style="flex:1" data-a="quick-ai">Play Against AI</button>
      </div>
    </div>
    <div class="row" style="margin-top:14px">
      <button type="button" class="ghost-btn sm" data-a="close">Close</button>
    </div>
  `);
}

/* ============================================================================
   2. ACCOUNT / GUEST / GOOGLE AUTH MODAL
   ============================================================================ */

export async function openAccountModal(): Promise<void> {
  const isGuest = isGuestSession();
  const rating = app.PROF.rating ?? 1500;
  const rankHtml = renderRankPillHtml(rating);

  modal(`
    <h2>Account &amp; Sign In</h2>
    <div style="display:flex;align-items:center;gap:12px;background:#2d1a0e;border:2px solid #7a5230;border-radius:14px;padding:12px;margin-bottom:14px">
      <div style="width:52px;height:52px;border-radius:12px;overflow:hidden;border:2px solid var(--gold);flex-shrink:0">${avSvg(app.PROF.avatar, 48)}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:700;font-size:1.05rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(app.PROF.name)}</div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px">
          ${rankHtml}
          <span style="font-size:.74rem;padding:2px 8px;border-radius:999px;background:${isGuest ? '#4a3319' : '#264d32'};color:${isGuest ? 'var(--gold)' : '#b8ffca'};border:1px solid #ffffff22;font-weight:700">${isGuest ? 'Guest Account' : 'Google Registered'}</span>
        </div>
      </div>
    </div>
    <div id="account-auth-body"><p style="color:var(--mu);font-size:.86rem">Checking sign-in options...</p></div>
    <div class="row" style="margin-top:14px">
      <button type="button" class="ghost-btn sm" data-a="profile">Edit Profile</button>
      <button type="button" class="pri sm" data-a="close">Done</button>
    </div>
  `);

  const { googleEnabled } = await fetchAuthStatus();
  const bodyEl = $('account-auth-body');
  if (!bodyEl) return;

  const googleUrl = getGoogleAuthUrl(isGuest);
  const googleSection = googleEnabled
    ? `<a href="${escHtml(googleUrl)}" style="text-decoration:none;display:block;margin-top:6px">
         <button type="button" class="pri" style="width:100%">${isGuest ? 'Upgrade Guest to Google Account' : 'Switch Google Account'}</button>
       </a>`
    : `<div style="background:#2b190d;border:1px dashed #8a5e39;border-radius:10px;padding:10px;font-size:.82rem;color:var(--mu);margin-top:6px">
         Google Sign-In activates automatically once Google OAuth keys are added to Render.
       </div>`;

  bodyEl.innerHTML = `
    <div style="background:#3a2213;border:1px solid #754e2e;border-radius:12px;padding:12px;margin-bottom:10px">
      <div style="font-weight:700;color:#fff4da;margin-bottom:3px">Option A — Continue as Guest</div>
      <p style="font-size:.82rem;color:var(--mu);margin:0">Guest data is stored in this browser and may be lost if you clear browser data or switch devices.</p>
    </div>
    <div style="background:#3a2213;border:1px solid #754e2e;border-radius:12px;padding:12px">
      <div style="font-weight:700;color:#fff4da;margin-bottom:3px">Option B — ${isGuest ? 'Upgrade Guest to Google Account' : 'Continue with Google'}</div>
      <p style="font-size:.82rem;color:var(--mu);margin:0">${isGuest ? 'Links your Google account while preserving your username, avatar, Elo, and match stats.' : 'Your account is synced and protected with Google Sign-In.'}</p>
      ${googleSection}
    </div>
    ${
      !isGuest
        ? `<div class="row" style="margin-top:12px">
             <button type="button" class="danger sm" data-ol="logout">Sign Out</button>
           </div>`
        : ''
    }
  `;
}

/* ============================================================================
   3. IN-GAME MATCH CHAT (#online-chat-box)
   ============================================================================ */

export function resetMatchChat(): void {
  matchChatMsgs = [];
  matchChatUnread = 0;
  renderMatchChatPanel();
}

export function appendMatchChat(msg: OnlineChatMsg): void {
  if (matchChatMuted && msg.id !== app.PROF.id) return;
  matchChatMsgs = [...matchChatMsgs.slice(-99), msg];
  if (matchChatCollapsed) {
    matchChatUnread += 1;
  }
  renderMatchChatPanel();
}

export function toggleMatchChatCollapsed(): void {
  matchChatCollapsed = !matchChatCollapsed;
  if (!matchChatCollapsed) {
    matchChatUnread = 0;
  }
  sfx('tab', app.OPT.uiSfx);
  renderMatchChatPanel();
}

export function toggleMatchChatMuted(): void {
  matchChatMuted = !matchChatMuted;
  sfx('settingChange', app.OPT.uiSfx);
  toast(matchChatMuted ? 'Match chat muted' : 'Match chat unmuted');
  renderMatchChatPanel();
}

export function submitMatchChatForm(): void {
  const input = $<HTMLInputElement>('chat-in');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  if (sendMatchChat(text)) {
    input.value = '';
    sfx('ui', app.OPT.uiSfx);
  }
}

export function renderMatchChatPanel(): void {
  const box = $('online-chat-box');
  if (!box) return;

  const badge =
    matchChatCollapsed && matchChatUnread > 0
      ? `<span style="background:var(--cap);color:#fff;border-radius:999px;padding:1px 7px;font-size:.72rem;font-weight:800;margin-left:6px">${matchChatUnread}</span>`
      : '';

  const header = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;cursor:pointer" data-ol="chat-toggle">
      <h3 style="margin:0;display:flex;align-items:center">Match Chat${badge}</h3>
      <div style="display:flex;gap:4px">
        <button type="button" class="ghost-btn sm" style="padding:2px 7px;font-size:.72rem;min-height:auto" data-ol="chat-mute" title="${matchChatMuted ? 'Unmute chat' : 'Mute chat'}">${matchChatMuted ? 'Muted' : 'Mute'}</button>
        <button type="button" class="ghost-btn sm" style="padding:2px 7px;font-size:.72rem;min-height:auto" data-ol="report" title="Report player">Report</button>
      </div>
    </div>`;

  if (matchChatCollapsed) {
    box.innerHTML = header;
    return;
  }

  const msgsHtml = matchChatMsgs.length
    ? matchChatMsgs
        .map((m) => {
          const isMe = m.id === app.PROF.id;
          return `<div style="padding:4px 6px;border-radius:8px;background:${isMe ? '#54351e' : '#2d1a0e'};font-size:.82rem;margin-bottom:4px">
            <div style="display:flex;justify-content:space-between;gap:6px;font-size:.72rem;color:var(--mu)">
              <b style="color:${isMe ? 'var(--gold)' : '#fff4da'}">${escHtml(m.from)}</b>
              <span>${fmtClock(m.ts)}</span>
            </div>
            <div style="word-break:break-word">${escHtml(m.text)}</div>
          </div>`;
        })
        .join('')
    : '<div style="color:var(--mu);font-size:.8rem;padding:8px 0">No messages yet. Say GLHF!</div>';

  const emojiRow = QUICK_EMOJIS.map(
    (em) =>
      `<button type="button" class="ghost-btn sm" style="padding:3px 6px;font-size:.9rem;min-height:auto" data-ol-emoji="${em}">${em}</button>`
  ).join('');

  box.innerHTML = `
    ${header}
    <div id="chat-log" style="max-height:140px;overflow-y:auto;margin:8px 0 6px;padding-right:2px">${msgsHtml}</div>
    <div style="display:flex;gap:4px;margin-bottom:6px;flex-wrap:wrap">${emojiRow}</div>
    <div style="display:flex;gap:6px">
      <input id="chat-in" type="text" maxlength="200" placeholder="Type message..." style="flex:1;margin:0;padding:.45em .65em;background:#2b180d;color:var(--cream);border:1px solid #7d5430;border-radius:8px;font:inherit;font-size:.84rem">
      <button type="button" class="pri sm" data-ol="chat-send" style="min-height:auto">Send</button>
    </div>`;

  const log = $('chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}

/* ============================================================================
   4. FRIEND DIRECT MESSAGING & INVITATIONS
   ============================================================================ */

function renderDmThreadHtml(): string {
  if (!activeDmMessages.length) {
    return '<div style="color:var(--mu);font-size:.84rem;text-align:center;padding:18px 0">No messages yet. Start the conversation!</div>';
  }
  return activeDmMessages
    .map((m) => {
      const isMe = m.fromId === app.PROF.id;
      return `<div style="display:flex;flex-direction:column;align-items:${isMe ? 'flex-end' : 'flex-start'};margin-bottom:6px">
        <div style="max-width:85%;padding:6px 10px;border-radius:10px;background:${isMe ? '#6b4423' : '#2d1a0e'};border:1px solid ${isMe ? 'var(--gold)' : '#6e4829'};font-size:.85rem;word-break:break-word">${escHtml(m.text)}</div>
        <small style="color:var(--mu);font-size:.68rem;margin-top:2px">${fmtClock(m.ts)}</small>
      </div>`;
    })
    .join('');
}

export async function openDmModal(friendId: string, friendName: string): Promise<void> {
  activeDmFriendId = friendId;
  activeDmMessages = [];

  const emojiRow = QUICK_EMOJIS.map(
    (em) =>
      `<button type="button" class="ghost-btn sm" style="padding:3px 7px;font-size:.95rem;min-height:auto" data-ol-dm-emoji="${em}">${em}</button>`
  ).join('');

  modal(`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
      <h2 style="margin:0;font-size:1.3rem">Chat · ${escHtml(friendName)}</h2>
      <button type="button" class="danger sm" data-ol="block" data-target="${escHtml(friendId)}">Block</button>
    </div>
    <div id="dm-log" style="max-height:240px;overflow-y:auto;background:#231309;border:1px solid #6e4829;border-radius:12px;padding:10px;margin-bottom:8px">
      <div style="color:var(--mu);font-size:.82rem;text-align:center">Loading messages...</div>
    </div>
    <div style="display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap">${emojiRow}</div>
    <div style="display:flex;gap:6px">
      <input id="dm-in" type="text" maxlength="300" placeholder="Message ${escHtml(friendName)}..." style="flex:1;margin:0">
      <button type="button" class="pri sm" data-ol="dm-send">Send</button>
    </div>
    <div class="row" style="margin-top:12px">
      <button type="button" class="ghost-btn sm" data-a="friends">Back to Friends</button>
      <button type="button" class="ghost-btn sm" data-a="close">Close</button>
    </div>
  `);

  try {
    const q = getAuthQuery();
    const url = `/api/dm?with=${encodeURIComponent(friendId)}${q ? '&' + q : ''}`;
    const resp = await fetch(url, {
      headers: { accept: 'application/json', ...getAuthHeaders() },
    });
    if (!resp.ok) {
      const log = $('dm-log');
      if (log) log.innerHTML = '<div style="color:var(--bad);font-size:.82rem">Could not load conversation.</div>';
      return;
    }
    const data = (await resp.json()) as { messages?: DmEntry[] };
    activeDmMessages = Array.isArray(data.messages) ? data.messages : [];
    const log = $('dm-log');
    if (log) {
      log.innerHTML = renderDmThreadHtml();
      log.scrollTop = log.scrollHeight;
    }
    void fetch('/api/dm/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), with: friendId }),
    });
  } catch {
    const log = $('dm-log');
    if (log) log.innerHTML = '<div style="color:var(--bad);font-size:.82rem">Network error loading messages.</div>';
  }
}

export async function submitDmMessage(): Promise<void> {
  if (!activeDmFriendId) return;
  const input = $<HTMLInputElement>('dm-in');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  try {
    const resp = await fetch('/api/dm/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), to: activeDmFriendId, text }),
    });
    if (!resp.ok) {
      toast('Could not send message');
      return;
    }
    const data = (await resp.json()) as { message?: DmEntry };
    input.value = '';
    if (data.message) {
      activeDmMessages.push(data.message);
      const log = $('dm-log');
      if (log) {
        log.innerHTML = renderDmThreadHtml();
        log.scrollTop = log.scrollHeight;
      }
      sfx('ui', app.OPT.uiSfx);
    }
  } catch {
    toast('Network error sending message');
  }
}

export function handleIncomingDm(friendId: string, fromName: string, msg: DmEntry): void {
  const modalOpen = !$('m')?.hidden;
  if (modalOpen && activeDmFriendId === friendId && $('dm-log')) {
    activeDmMessages.push(msg);
    const log = $('dm-log');
    if (log) {
      log.innerHTML = renderDmThreadHtml();
      log.scrollTop = log.scrollHeight;
    }
    void fetch('/api/dm/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), with: friendId }),
    });
    return;
  }
  toast(`DM from ${fromName}: ${msg.text.slice(0, 48)}`);
}

export async function sendFriendChallenge(friendId: string): Promise<void> {
  if (!isOnlineConnected()) {
    const ok = await connectOnline();
    if (!ok) {
      toast('Could not reach the online server right now.');
      return;
    }
  }
  try {
    const resp = await fetch('/api/invites/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({
        ...getAuthBody(),
        toId: friendId,
        mode: onlinePrefs.mode,
        cdMs: onlinePrefs.cdMs,
        ranked: onlinePrefs.ranked,
      }),
    });
    const data = (await resp.json()) as { ok?: boolean; error?: string; invite?: { code: string } };
    if (!resp.ok || !data.invite?.code) {
      toast(
        data.error === 'already_in_room'
          ? 'You are already in an active room.'
          : 'Could not send challenge.'
      );
      return;
    }
    sfx('confirm', app.OPT.uiSfx);
    openOnlineLobby({ roomCode: data.invite.code });
  } catch {
    toast('Network error sending invite.');
  }
}

export function showIncomingInviteToast(inv: IncomingInvite): void {
  sfx('rdy', app.OPT.uiSfx);
  modal(`
    <h2>Match Challenge!</h2>
    <div style="display:flex;align-items:center;gap:12px;background:#2d1a0e;border:2px solid var(--gold);border-radius:14px;padding:12px;margin:10px 0">
      <div style="width:48px;height:48px;border-radius:12px;overflow:hidden;border:2px solid var(--gold);flex-shrink:0">${avSvg(inv.fromAvatar, 44)}</div>
      <div>
        <div style="font-weight:700;font-size:1.05rem">${escHtml(inv.fromName)}</div>
        <small style="color:var(--mu)">${inv.mode === 'supreme' ? 'CHESSER SUPREME' : 'Classic'} · ${inv.cdMs / 1000}s · ${inv.ranked ? 'Ranked' : 'Casual'}</small>
      </div>
    </div>
    <div class="row" style="justify-content:center;margin-top:12px">
      <button type="button" class="pri" data-inv-accept="${escHtml(inv.id)}">Accept</button>
      <button type="button" class="danger" data-inv-decline="${escHtml(inv.id)}">Decline</button>
    </div>
  `);
}

export async function respondToInvite(inviteId: string, accept: boolean): Promise<void> {
  try {
    const resp = await fetch('/api/invites/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), inviteId, accept }),
    });
    const data = (await resp.json()) as { ok?: boolean; code?: string; error?: string };
    closeModal();
    if (!resp.ok) {
      toast(data.error === 'invite_expired' ? 'Invite expired.' : 'Invite unavailable.');
      return;
    }
    if (accept && data.code) {
      if (!isOnlineConnected()) {
        const ok = await connectOnline();
        if (!ok) {
          toast('Could not reach the online server.');
          return;
        }
      }
      sendJoinRoom(data.code);
      toast(`Joining room ${data.code}...`);
    }
  } catch {
    toast('Network error responding to invite.');
  }
}

export async function toggleBlockPlayer(targetId: string, block: boolean): Promise<void> {
  try {
    const resp = await fetch('/api/block', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), targetId, block }),
    });
    if (!resp.ok) {
      toast('Could not update block status.');
      return;
    }
    sfx('settingChange', app.OPT.uiSfx);
    toast(block ? 'Player blocked.' : 'Player unblocked.');
    closeModal();
  } catch {
    toast('Network error updating block list.');
  }
}

/* ============================================================================
   5. DELEGATED EVENT LISTENERS FOR ONLINE UI CONTROLS
   ============================================================================ */

document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement | null;
  if (!target) return;

  const btn = target.closest<HTMLElement>(
    '[data-ol], [data-ol-mode], [data-ol-cd], [data-ol-ranked], [data-ol-emoji], [data-ol-dm-emoji], [data-inv-accept], [data-inv-decline]'
  );
  if (!btn) return;

  if (btn.dataset.olMode) {
    setOnlinePref('mode', btn.dataset.olMode as GameMode);
    sfx('tab', app.OPT.uiSfx);
    openOnlineLobby();
    return;
  }
  if (btn.dataset.olCd) {
    setOnlinePref('cdMs', Number(btn.dataset.olCd));
    sfx('tab', app.OPT.uiSfx);
    openOnlineLobby();
    return;
  }
  if (btn.dataset.olRanked !== undefined) {
    setOnlinePref('ranked', btn.dataset.olRanked === '1');
    sfx('tab', app.OPT.uiSfx);
    openOnlineLobby();
    return;
  }
  if (btn.dataset.olEmoji) {
    sendMatchChat(btn.dataset.olEmoji);
    sfx('ui', app.OPT.uiSfx);
    return;
  }
  if (btn.dataset.olDmEmoji) {
    const input = $<HTMLInputElement>('dm-in');
    if (input) {
      input.value += btn.dataset.olDmEmoji;
      input.focus();
    }
    return;
  }
  if (btn.dataset.invAccept) {
    void respondToInvite(btn.dataset.invAccept, true);
    return;
  }
  if (btn.dataset.invDecline) {
    void respondToInvite(btn.dataset.invDecline, false);
    return;
  }

  const action = btn.dataset.ol;
  if (!action) return;

  switch (action) {
    case 'find': {
      void (async () => {
        if (!isOnlineConnected()) {
          const ok = await connectOnline();
          if (!ok) {
            toast('Could not connect to online server.');
            return;
          }
        }
        sendQueue(onlinePrefs.mode, onlinePrefs.cdMs, onlinePrefs.ranked);
        openOnlineLobby({ queued: true });
      })();
      break;
    }
    case 'create': {
      void (async () => {
        if (!isOnlineConnected()) {
          const ok = await connectOnline();
          if (!ok) {
            toast('Could not connect to online server.');
            return;
          }
        }
        sendCreateRoom(onlinePrefs.mode, onlinePrefs.cdMs, onlinePrefs.ranked);
      })();
      break;
    }
    case 'join': {
      const code = $<HTMLInputElement>('join-code')?.value.trim().toUpperCase() || '';
      if (code.length < 4) {
        toast('Enter a valid room code.');
        return;
      }
      void (async () => {
        if (!isOnlineConnected()) {
          const ok = await connectOnline();
          if (!ok) {
            toast('Could not connect to online server.');
            return;
          }
        }
        sendJoinRoom(code);
      })();
      break;
    }
    case 'cancel': {
      sendCancelOnline();
      openOnlineLobby({ queued: false });
      break;
    }
    case 'copy-invite': {
      const val = $<HTMLInputElement>('invite-link-val')?.value || btn.dataset.code || '';
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(val).then(() => toast('Invite link copied!'));
      } else {
        toast(`Room code: ${btn.dataset.code || val}`);
      }
      break;
    }
    case 'logout': {
      void (async () => {
        await logoutAccount();
        updateMenuProfilePill();
        toast('Signed out.');
        closeModal();
      })();
      break;
    }
    case 'chat-toggle': {
      toggleMatchChatCollapsed();
      break;
    }
    case 'chat-mute': {
      toggleMatchChatMuted();
      break;
    }
    case 'chat-send': {
      submitMatchChatForm();
      break;
    }
    case 'dm-send': {
      void submitDmMessage();
      break;
    }
    case 'report': {
      sendOnlineReport('inappropriate behavior');
      toast('Report submitted for review.');
      break;
    }
    case 'block': {
      const tid = btn.dataset.target;
      if (tid) void toggleBlockPlayer(tid, true);
      break;
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const active = document.activeElement as HTMLElement | null;
  if (active?.id === 'chat-in') {
    e.preventDefault();
    submitMatchChatForm();
  } else if (active?.id === 'dm-in') {
    e.preventDefault();
    void submitDmMessage();
  } else if (active?.id === 'join-code') {
    e.preventDefault();
    const code = (active as HTMLInputElement).value.trim().toUpperCase();
    if (code.length >= 4) {
      void (async () => {
        if (!isOnlineConnected()) {
          const ok = await connectOnline();
          if (!ok) {
            toast('Could not connect to online server.');
            return;
          }
        }
        sendJoinRoom(code);
      })();
    }
  }
});
