import { renderRankPillHtml } from '../shared/ranks';
import type {
  FriendsListResponse,
  GuestCreateResponse,
  PlayerPublic,
} from '../shared/types';
import { sfx } from './audio';
import { avSvg, getAvatarDef } from './data';
import { modal } from './modals';
import { ensureServerIdentity, getAuthBody, getAuthHeaders, getAuthQuery } from './net';
import { app, $, escHtml, fmtTime, toast } from './state';
import { saveStorage } from './storage';

export type FriendsTab = 'friends' | 'requests';

let activeTab: FriendsTab = 'friends';
let onlineAvailable = true;
let friendsData: FriendsListResponse = { friends: [], incoming: [], outgoing: [] };
let lastError = '';

async function ensureGuestAccount(): Promise<boolean> {
  if (app.PROF.id && app.PROF.secret) return true;
  try {
    const resp = await fetch('/api/guest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: app.PROF.name, avatar: app.PROF.avatar }),
    });
    if (!resp.ok) throw new Error('offline');
    const data = (await resp.json()) as GuestCreateResponse;
    app.PROF.id = data.id;
    app.PROF.secret = data.secret;
    saveStorage();
    onlineAvailable = true;
    return true;
  } catch {
    onlineAvailable = false;
    return false;
  }
}

export async function refreshFriendsBody(): Promise<void> {
  const bodyEl = $('fr-body');
  if (!bodyEl) return;

  const hasAccount = (await ensureServerIdentity()).ok;
  if (!hasAccount) {
    bodyEl.innerHTML = `<div class="lb-empty">
      <b>Friends connects when online play is enabled.</b><br>
      <small>Your server-side friend requests, online status, and mutual friends list are already built and tested — they’ll light up automatically once connected to your CHESSER server.</small>
    </div>`;
    updateRequestBadge();
    return;
  }

  try {
    const q = getAuthQuery();
    const url = `/api/friends${q ? '?' + q : ''}`;
    const resp = await fetch(url, { headers: { accept: 'application/json', ...getAuthHeaders() } });
    if (!resp.ok) throw new Error('offline');
    friendsData = (await resp.json()) as FriendsListResponse;
    onlineAvailable = true;
    lastError = '';
    const myIdEl = $('fr-my-id');
    if (myIdEl && app.PROF.id) myIdEl.innerHTML = `Your Player ID: <b>${escHtml(app.PROF.id)}</b>`;
  } catch {
    onlineAvailable = false;
    bodyEl.innerHTML = `<div class="lb-empty">
      <b>Could not reach the online server right now.</b><br>
      <small>Friend lists are stored on your server so they stay synced across sessions.</small>
    </div>`;
    updateRequestBadge();
    return;
  }

  updateRequestBadge();
  renderFriendsBodyContent(bodyEl);
}

function updateRequestBadge(): void {
  const badge = $('fr-req-count');
  if (!badge) return;
  const n = friendsData.incoming.length;
  badge.textContent = n > 0 ? String(n) : '';
  badge.hidden = n === 0;
}

function statusMeta(st: 'online' | 'searching' | 'in-match' | 'offline'): { label: string; cls: string } {
  if (st === 'online') return { label: 'Online', cls: 'st-on' };
  if (st === 'searching') return { label: 'Searching', cls: 'st-play' };
  if (st === 'in-match') return { label: 'In Match', cls: 'st-play' };
  return { label: 'Offline', cls: 'st-off' };
}

function renderFriendsBodyContent(bodyEl: HTMLElement): void {
  if (activeTab === 'friends') {
    if (!friendsData.friends.length) {
      bodyEl.innerHTML = `<div class="lb-empty">
        <b>No friends added yet.</b><br>
        <small>Type a player’s username or ID above to send a friend request. Your Player ID: <b>${escHtml(app.PROF.id || '—')}</b></small>
      </div>`;
      return;
    }
    bodyEl.innerHTML = `<div class="fr-list">${friendsData.friends
      .map((f) => {
        const st = statusMeta(f.status);
        return `<div class="fr-row">
          <span class="fr-av">${avSvg(f.avatar, 36)}</span>
          <div class="fr-meta">
            <b>${escHtml(f.name)}</b>
            <small><span class="fr-dot ${st.cls}"></span>${st.label} · ${renderRankPillHtml(f.rating, true)} ★ ${f.rating}${f.provisional ? '?' : ''}</small>
          </div>
          <div class="fr-acts">
            <button type="button" class="pri sm" data-fr-chal="${escHtml(f.id)}" title="Challenge to Online Match">Play</button>
            <button type="button" class="ghost-btn sm" data-fr-dm="${escHtml(f.id)}" data-fr-name="${escHtml(f.name)}" title="Direct Message">DM</button>
            <button type="button" class="ghost-btn sm" data-fr-view="${escHtml(f.id)}">Profile</button>
            <button type="button" class="danger sm" data-fr-rm="${escHtml(f.id)}" title="Remove Friend">×</button>
          </div>
        </div>`;
      })
      .join('')}</div>`;
    return;
  }

  // Requests tab
  const inHtml = friendsData.incoming.length
    ? friendsData.incoming
        .map(
          (r) => `<div class="fr-row">
            <span class="fr-av">${avSvg(r.avatar, 34)}</span>
            <div class="fr-meta">
              <b>${escHtml(r.name)}</b>
              <small>Incoming request · ★ ${r.rating}</small>
            </div>
            <div class="fr-acts">
              <button type="button" class="pri sm" data-fr-accept="${escHtml(r.id)}">Accept</button>
              <button type="button" class="ghost-btn sm" data-fr-decline="${escHtml(r.id)}">Decline</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="fr-muted">No incoming friend requests.</p>';

  const outHtml = friendsData.outgoing.length
    ? friendsData.outgoing
        .map(
          (r) => `<div class="fr-row">
            <span class="fr-av">${avSvg(r.avatar, 34)}</span>
            <div class="fr-meta">
              <b>${escHtml(r.name)}</b>
              <small>Waiting for reply · ★ ${r.rating}</small>
            </div>
            <div class="fr-acts">
              <button type="button" class="ghost-btn sm" data-fr-rm="${escHtml(r.id)}">Cancel</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="fr-muted">No outgoing requests.</p>';

  bodyEl.innerHTML = `
    <h3>Incoming</h3>
    <div class="fr-list">${inHtml}</div>
    <h3>Sent</h3>
    <div class="fr-list">${outHtml}</div>`;
}

export function openFriends(tab?: FriendsTab): void {
  if (tab) activeTab = tab;
  modal(`<h2>Friends</h2>
    <div class="fr-add-row">
      <input id="fr-input" type="text" maxlength="24" placeholder="Add by username or player ID...">
      <button type="button" class="pri sm" data-a="fr-send">Add Friend</button>
    </div>
    ${lastError ? `<div class="fr-err" id="fr-err">${escHtml(lastError)}</div>` : '<div class="fr-err" id="fr-err" hidden></div>'}
    <div class="av-tabs" role="tablist" aria-label="Friends Sections">
      <button type="button" class="sm ${activeTab === 'friends' ? 'on' : 'ghost-btn'}" data-frtab="friends" role="tab">Friends</button>
      <button type="button" class="sm ${activeTab === 'requests' ? 'on' : 'ghost-btn'}" data-frtab="requests" role="tab">Requests <span class="fr-badge" id="fr-req-count" hidden></span></button>
    </div>
    <div id="fr-body"><div class="lb-empty">Checking friends list...</div></div>
    <div class="fr-foot">
      <small id="fr-my-id">${app.PROF.id ? `Your Player ID: <b>${escHtml(app.PROF.id)}</b>` : 'Player ID assigned when online connects'}</small>
      <button type="button" class="ghost-btn sm" data-a="close">Close</button>
    </div>`);
  void refreshFriendsBody();
}

export async function sendFriendRequest(): Promise<void> {
  const input = $<HTMLInputElement>('fr-input');
  const errEl = $('fr-err');
  const target = input?.value.trim() ?? '';
  if (!target) {
    if (errEl) {
      errEl.textContent = 'Enter a username or player ID first.';
      errEl.hidden = false;
    }
    return;
  }
  const hasAccount = (await ensureServerIdentity()).ok;
  if (!hasAccount || !onlineAvailable) {
    if (errEl) {
      errEl.textContent = 'Online server is not connected yet.';
      errEl.hidden = false;
    }
    return;
  }
  try {
    const resp = await fetch('/api/friends/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), target }),
    });
    const data = (await resp.json()) as { ok?: boolean; accepted?: boolean; name?: string; error?: string };
    if (!resp.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Could not send request';
        errEl.hidden = false;
      }
      sfx('deny', app.OPT.uiSfx);
      return;
    }
    if (errEl) errEl.hidden = true;
    if (input) input.value = '';
    sfx('confirm', app.OPT.uiSfx);
    toast(data.accepted ? `You and ${data.name} are now friends!` : `Friend request sent to ${data.name}!`);
    await refreshFriendsBody();
  } catch {
    if (errEl) {
      errEl.textContent = 'Could not reach server.';
      errEl.hidden = false;
    }
  }
}

export async function respondFriendRequest(targetId: string, accept: boolean): Promise<void> {
  try {
    const resp = await fetch('/api/friends/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), targetId, accept }),
    });
    if (!resp.ok) throw new Error('failed');
    sfx(accept ? 'confirm' : 'ui', app.OPT.uiSfx);
    toast(accept ? 'Friend request accepted!' : 'Friend request declined.');
    await refreshFriendsBody();
  } catch {
    toast('Could not update request.');
  }
}

export async function removeFriend(targetId: string): Promise<void> {
  try {
    const resp = await fetch('/api/friends/remove', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody(), targetId }),
    });
    if (!resp.ok) throw new Error('failed');
    sfx('ui', app.OPT.uiSfx);
    toast('Removed from list.');
    await refreshFriendsBody();
  } catch {
    toast('Could not remove friend.');
  }
}

export async function viewFriendProfile(playerId: string): Promise<void> {
  try {
    const resp = await fetch(`/api/player/${encodeURIComponent(playerId)}`);
    if (!resp.ok) throw new Error('not found');
    const p = (await resp.json()) as PlayerPublic;
    const av = getAvatarDef(p.avatar);
    const wr = p.games ? Math.round((p.wins / p.games) * 100) : 0;
    modal(`<h2>${escHtml(p.name)}</h2>
      <div class="prof-hero">
        <div class="prof-hero-av">${avSvg(p.avatar, 74)}</div>
        <div class="prof-hero-meta">
          <div class="prof-hero-badges">
            <span class="prof-rank-pill">★ ${p.rating}${p.provisional ? ' (Provisional)' : ''}</span>
            <span class="prof-char-pill">${escHtml(av.name)} · ${escHtml(av.title)}</span>
          </div>
          <small style="color:var(--mu)">Player ID: ${escHtml(p.id)}</small>
        </div>
      </div>
      <div class="kpi-grid">
        <div class="kpi"><small>Peak Rating</small><b>${p.peak}</b></div>
        <div class="kpi"><small>Win Rate</small><b>${wr}%</b></div>
        <div class="kpi"><small>Record (W-L-D)</small><b>${p.wins}-${p.losses}-${p.draws}</b></div>
        <div class="kpi"><small>Games</small><b>${p.games}</b></div>
        <div class="kpi"><small>Captures</small><b>${p.captures}</b></div>
        <div class="kpi"><small>Avg Match</small><b>${fmtTime(p.avgDurMs)}</b></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="pri sm" data-a="friends">← Back to Friends</button>
        <button type="button" class="ghost-btn sm" data-a="close">Close</button>
      </div>`);
  } catch {
    toast('Could not load player profile.');
  }
}
