import { getComboInfo } from '../shared/combo';
import { formatEndReason } from '../shared/engine';
import {
  SPEED_RANKS,
  formatRankRange,
  getRankProgress,
  getSpeedRankForElo,
  renderRankPillHtml,
} from '../shared/ranks';
import {
  NM,
  PROMO_PIECES,
  type Color,
  type LeaderboardResponse,
} from '../shared/types';
import { calcMaterial } from './analysis';
import { AU, sfx } from './audio';
import { AVATARS, avSvg, getAchievements, getAvatarDef, pc } from './data';
import { getAuthHeaders, getAuthQuery, type OverMsg } from './net';
import { app, $, escHtml, fmtTime, toast } from './state';
import { renderTutorialHtml, setTutorialStep } from './tutorial';
import type { AvatarCategory } from './types';

export function modal(html: string, boxClass = 'box'): void {
  const mb = $('mb');
  const m = $('m');
  if (mb) {
    mb.className = boxClass;
    mb.innerHTML = html;
  }
  if (m) m.hidden = false;
}

export function closeModal(): void {
  const m = $('m');
  if (m) m.hidden = true;
  app.PENDING_PROMO = null;
  sfx('modalClose', app.OPT.uiSfx);
}

export function updateMenuProfilePill(): void {
  const el = $('menu-profile-pill');
  if (!el) return;
  const wr = app.PROF.games ? Math.round((app.PROF.wins / app.PROF.games) * 100) : 0;
  const av = getAvatarDef(app.PROF.avatar);
  const titleLabel = app.PROF.missions?.equippedTitle || av.title;
  const rankMeta = app.PROF.rating
    ? `${getSpeedRankForElo(app.PROF.rating).ico} ${getSpeedRankForElo(app.PROF.rating).name} (${app.PROF.rating})`
    : `${app.PROF.wins}W-${app.PROF.losses}L (${wr}%)`;
  el.innerHTML = `<span class="av-wrap">${avSvg(app.PROF.avatar, 32)}</span><span><div class="pname">${escHtml(app.PROF.name)}</div><div class="pmeta">${escHtml(titleLabel)} · ${escHtml(rankMeta)}</div></span>`;
}

export function closePromoPicker(): void {
  const existing = $('promo-pop');
  if (existing) existing.remove();
  app.PENDING_PROMO = null;
}

export function openPromoPicker(c: Color, targetSq?: number): void {
  closePromoPicker();
  const shell = $('board-shell');
  const sq = targetSq ?? app.PENDING_PROMO?.to ?? (c === 'w' ? 0 : 56);
  if (!shell) {
    // Safe fallback if board shell is missing
    sfx('modalOpen', app.OPT.uiSfx);
    modal(`<h2>Promote Pawn</h2>
      <div class="promo-grid">
        ${PROMO_PIECES.map((t) => `<button class="promo-btn pri" data-promo="${t}"><span class="p ${c}">${pc(t)}</span><span>${NM[t]}</span></button>`).join('')}
      </div>
      <button class="ghost-btn sm" data-a="promo-cancel">Cancel</button>`);
    return;
  }

  // Re-store pending promo since closePromoPicker cleared it
  const visIdx = app.FLIP ? 63 - sq : sq;
  const col = visIdx & 7;
  const isTopEdge = (visIdx >> 3) < 4;

  const pop = document.createElement('div');
  pop.id = 'promo-pop';
  pop.className = `promo-pop ${isTopEdge ? 'at-top' : 'at-bot'}`;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Choose Promotion Piece');
  pop.style.left = `${col * 12.5}%`;
  pop.innerHTML =
    PROMO_PIECES.map(
      (t) =>
        `<button type="button" class="promo-item" data-promo="${t}" title="${NM[t]} (${t})">
          <span class="p ${c}">${pc(t)}</span>
          <kbd>${t}</kbd>
        </button>`
    ).join('') +
    `<button type="button" class="promo-cancel" data-a="promo-cancel" title="Cancel (Esc)">×</button>`;

  shell.appendChild(pop);
  sfx('sel', app.OPT.uiSfx);
}

export function openSetup(): void {
  const b = (k: 'vs' | 'lv' | 'me' | 'gameMode', v: string | number, label: string): string =>
    `<button data-set="${k}:${v}" class="${String(app.SET[k]) === String(v) ? 'on' : ''}">${label}</button>`;
  modal(`<h2>New Match</h2>
    <h3>Ruleset</h3>
    <div class="row">${b('gameMode', 'classic', 'Classic Chesser')}${b('gameMode', 'supreme', 'CHESSER SUPREME (Survival)')}</div>
    ${
      app.SET.gameMode === 'supreme'
        ? `<p style="font-size:.82rem;color:var(--gold-hi);margin:2px 0 6px"><b>Capture everything. Survive the board.</b> Checkmate triggers a <b>Checkmate Freeze</b> capture window (3s–8s by speed, <b>4s</b> at 1s cooldown), followed by <b>Royal Reprieve</b>.</p>`
        : ''
    }
    <h3>Play Online</h3>
    <div class="row"><button type="button" class="pri" style="flex:1" data-a="online-lobby">Play Online (Global 1v1 &amp; Private Rooms)</button></div>
    <h3>Offline Practice</h3>
    <div class="row">${b('vs', 0, 'Local 2 Players (Same Screen)')}${b('vs', 1, 'Play Against AI')}</div>
    ${
      app.SET.vs
        ? `<h3>AI Difficulty</h3><div class="row">${b('lv', 'easy', 'Easy')}${b('lv', 'medium', 'Medium')}${b('lv', 'hard', 'Hard')}</div>
    <h3>Your Side</h3><div class="row">${b('me', 'w', 'Ivory Order (White)')}${b('me', 'b', 'Iron Legion (Black)')}</div>`
        : ''
    }
    <div class="row" style="margin-top:16px">
      <button class="pri" data-a="play">Start Offline Battle</button>
      <button class="ghost-btn" data-a="close">Cancel</button>
    </div>`);
}

export function openProfile(preserveTab = false): void {
  const curAv = getAvatarDef(app.PROF.avatar);
  if (!preserveTab) app.AV_TAB = curAv.cat;
  const wr = app.PROF.games ? Math.round((app.PROF.wins / app.PROF.games) * 100) : 0;
  const avgSec = app.PROF.games ? fmtTime(app.PROF.durMs / app.PROF.games) : '00:00';
  const fastest = app.PROF.fastestWinMs ? fmtTime(app.PROF.fastestWinMs) : '—';
  const achs = getAchievements(app.PROF, fmtTime);
  const unlockedCount = achs.filter((a) => a.ok).length;
  const prog = app.PROF.rating ? getRankProgress(app.PROF.rating) : null;
  const rankBadge = prog
    ? `${prog.rank.ico} ${prog.rank.name} · ★ ${app.PROF.rating}${app.PROF.provisional ? '?' : ''}`
    : 'Unrated · Local Challenger';
  const rankCardHtml = prog
    ? `<div class="rank-card${prog.rank.tier >= 10 ? ' is-lsm' : ''}" style="--rk-c:${prog.rank.color};--rk-bg:${prog.rank.bg}">
        <div class="rk-ico">${prog.rank.ico}</div>
        <div class="rk-body">
          <div class="rk-top"><b>Tier ${prog.rank.tier} · ${escHtml(prog.rank.name)}</b><span>★ ${app.PROF.rating}</span></div>
          <small>${escHtml(prog.rank.tagline)}</small>
          <div class="mis-bar"><i style="width:${prog.pct}%"></i></div>
          <div class="rk-foot">${prog.next ? `${prog.toNext} Elo to <b>${escHtml(prog.next.name)}</b> (${prog.next.minElo})` : 'Maximum Speed Rank achieved!'}</div>
        </div>
      </div>`
    : `<div class="rank-card rk-card-unrated">
        <div class="rk-ico">💨</div>
        <div class="rk-body">
          <div class="rk-top"><b>Speed Rank: Unrated</b><button type="button" class="ghost-btn sm" data-a="ranks" style="padding:3px 9px;min-height:auto;font-size:.72rem">View 10 Ranks</button></div>
          <small>Online ranked players start at <b>1500 Elo (Speedster)</b> and climb from Turtle to Light Speed Master (2400+).</small>
        </div>
      </div>`;
  const tabs: ReadonlyArray<readonly [AvatarCategory, string]> = [
    ['legends', 'Chess Legends'],
    ['pieces', 'Piece Heroes'],
    ['speed', 'Speed Emblems'],
  ];
  const visibleAvatars = AVATARS.filter((a) => a.cat === app.AV_TAB);

  const unlockedTitles = app.PROF.missions?.unlockedTitles || [];
  const equippedTitle = app.PROF.missions?.equippedTitle || null;
  const shownTitle = equippedTitle || curAv.title;
  const titleSection = `<h3>Profile Title</h3>
    <div class="title-chips">
      <button type="button" class="sm ${!equippedTitle ? 'on' : 'ghost-btn'}" data-title="">Character Default (${escHtml(curAv.title)})</button>
      ${unlockedTitles.map((t) => `<button type="button" class="sm ${equippedTitle === t ? 'on' : 'ghost-btn'}" data-title="${escHtml(t)}">★ ${escHtml(t)}</button>`).join('')}
      ${!unlockedTitles.length ? '<small class="prof-note" style="margin:4px 0 0">Complete Career Missions to earn cosmetic titles!</small>' : ''}
    </div>`;

  modal(`<h2>Player Profile</h2>
    <div class="prof-hero">
      <div class="prof-hero-av">${avSvg(app.PROF.avatar, 74)}</div>
      <div class="prof-hero-meta">
        <div class="prof-hero-badges">
          <span class="prof-rank-pill">${escHtml(rankBadge)}</span>
          <span class="prof-char-pill">${escHtml(curAv.name)} · ${escHtml(shownTitle)}</span>
        </div>
        <label class="prof-label" for="prof-name">Username</label>
        <input id="prof-name" type="text" value="${escHtml(app.PROF.name)}" maxlength="16" placeholder="Enter your name">
      </div>
    </div>
    <h3>Choose Avatar</h3>
    <div class="av-tabs" role="tablist" aria-label="Avatar Categories">
      ${tabs.map(([id, label]) => `<button type="button" class="sm ${app.AV_TAB === id ? 'on' : 'ghost-btn'}" data-avtab="${id}" role="tab" aria-selected="${app.AV_TAB === id}">${label}</button>`).join('')}
    </div>
    <div class="av-grid">
      ${visibleAvatars.map((a) => `<button type="button" class="av-tile ${app.PROF.avatar === a.id ? 'on' : ''}" data-av="${a.id}">${avSvg(a.id, 46)}<span class="av-name">${escHtml(a.name)}</span><small class="av-sub">${escHtml(a.title)}</small></button>`).join('')}
    </div>
    ${rankCardHtml}
    ${titleSection}
    <div class="prof-ach-bar">
      <span>Achievements: <b>${unlockedCount} / ${achs.length}</b> · Medal Pts: <b>★ ${app.PROF.missions?.points || 0}</b></span>
      <button type="button" class="ghost-btn sm" data-a="missions">Missions &amp; Badges</button>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><small>Rating</small><b>${app.PROF.rating ? app.PROF.rating : 'Unrated'}</b></div>
      <div class="kpi"><small>Peak Rating</small><b>${app.PROF.peak ? app.PROF.peak : '—'}</b></div>
      <div class="kpi"><small>Win Rate</small><b>${wr}%</b></div>
      <div class="kpi"><small>Record (W-L-D)</small><b>${app.PROF.wins}-${app.PROF.losses}-${app.PROF.draws}</b></div>
      <div class="kpi"><small>Captures</small><b>${app.PROF.captures}</b></div>
      <div class="kpi"><small>Fastest Win</small><b>${fastest}</b></div>
    </div>
    <p class="prof-note">Avg match: ${avgSec} · Best win streak: ${app.PROF.bestStreak || 0}</p>
    <div class="row" style="margin-top:12px">
      <button class="pri" data-a="save-prof">Save Profile</button>
      <button class="ghost-btn" data-a="close">Close</button>
    </div>`);
}

export function openStats(): void {
  const wr = app.PROF.games ? Math.round((app.PROF.wins / app.PROF.games) * 100) : 0;
  const avgSec = app.PROF.games ? fmtTime(app.PROF.durMs / app.PROF.games) : '00:00';
  const achs = getAchievements(app.PROF, fmtTime);
  const recHtml = (app.PROF.recent || []).length
    ? app.PROF.recent
        .map((r, idx) => {
          const dt = r.ts ? new Date(r.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
          const cdTxt = r.cdMs ? `${(r.cdMs / 1000).toFixed(r.cdMs % 1000 ? 1 : 0)}s` : '1s';
          const eloTxt =
            typeof r.eloDelta === 'number'
              ? `${r.eloDelta >= 0 ? '+' : ''}${r.eloDelta} Elo`
              : 'Unrated';
          const hasRp = !!(r.replay && r.replay.frames && r.replay.frames.length > 0);
          return `<div class="recent-row recent-rich">
            <span class="badge-${r.res.toLowerCase()}">${r.res === 'W' ? 'WIN' : r.res === 'L' ? 'LOSS' : 'DRAW'}</span>
            <div class="rec-info">
              <div><b>vs ${escHtml(r.opp)}</b> <small class="rec-mode">${escHtml(r.mode)} · ${cdTxt}</small></div>
              <small class="rec-sub">${r.moves} moves · ${r.caps} caps · ${fmtTime(r.durMs)} · ${eloTxt}${dt ? ` · ${dt}` : ''}</small>
            </div>
            ${
              hasRp
                ? `<button type="button" class="pri sm rec-rp-btn" data-replay-idx="${idx}">▶ Replay</button>`
                : `<small style="color:var(--mu)">Legacy</small>`
            }
          </div>`;
        })
        .join('')
    : '<p style="color:var(--mu);font-size:.86rem">No matches played yet. Finish a game to review &amp; replay it here.</p>';

  modal(`<h2>Match History &amp; Stats</h2>
    <div class="kpi-grid">
      <div class="kpi"><small>Total Games</small><b>${app.PROF.games}</b></div>
      <div class="kpi"><small>Wins / Losses</small><b>${app.PROF.wins} / ${app.PROF.losses}</b></div>
      <div class="kpi"><small>Win Rate</small><b>${wr}%</b></div>
      <div class="kpi"><small>Total Captures</small><b>${app.PROF.captures}</b></div>
      <div class="kpi"><small>Best Streak</small><b>${app.PROF.bestStreak || 0}</b></div>
      <div class="kpi"><small>Avg Match</small><b>${avgSec}</b></div>
    </div>
    <h3>Online Matches (Cloud History)</h3>
    <div class="recent-list" id="cloud-matches"><small style="color:var(--mu)">Checking online match history...</small></div>
    <h3>Local Matches (Click Replay to Review Board)</h3>
    <div class="recent-list">${recHtml}</div>
    <h3>Achievements (${achs.filter((a) => a.ok).length} / ${achs.length})</h3>
    <div class="ach-grid">
      ${achs.map((a) => `<div class="ach ${a.ok ? 'unlocked' : ''}"><span class="a-ico">${a.ico}</span><div><b>${a.name}</b><small>${a.desc}</small></div></div>`).join('')}
    </div>
    <div class="row" style="margin-top:12px"><button class="pri" data-a="close">Done</button></div>`);

  void refreshCloudMatchHistory();
}

async function refreshCloudMatchHistory(): Promise<void> {
  const el = $('cloud-matches');
  if (!el) return;
  try {
    const q = getAuthQuery();
    const resp = await fetch(`/api/matches${q ? '?' + q : ''}`, {
      headers: { accept: 'application/json', ...getAuthHeaders() },
    });
    if (!resp.ok) throw new Error('offline');
    const data = (await resp.json()) as {
      matches?: Array<{
        id: string;
        mode: string;
        cdMs: number;
        ranked: boolean;
        rated: boolean;
        result: 'W' | 'L' | 'D';
        why: string;
        oppName: string;
        durMs: number;
        ts: number;
      }>;
    };
    const curEl = $('cloud-matches');
    if (!curEl) return;
    const rows = data.matches || [];
    if (!rows.length) {
      curEl.innerHTML =
        '<small style="color:var(--mu)">No completed online matches yet. Play Online to build your cloud history!</small>';
      return;
    }
    curEl.innerHTML = rows
      .map((m) => {
        const dt = new Date(m.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        const cdTxt = `${(m.cdMs / 1000).toFixed(m.cdMs % 1000 ? 1 : 0)}s`;
        const modeTxt = `${m.mode === 'supreme' ? 'Supreme' : 'Classic'} · ${m.ranked ? 'Ranked' : 'Casual'}`;
        return `<div class="recent-row recent-rich">
          <span class="badge-${m.result.toLowerCase()}">${m.result === 'W' ? 'WIN' : m.result === 'L' ? 'LOSS' : 'DRAW'}</span>
          <div class="rec-info">
            <div><b>vs ${escHtml(m.oppName)}</b> <small class="rec-mode">${escHtml(modeTxt)} · ${cdTxt}</small></div>
            <small class="rec-sub">${fmtTime(m.durMs)} · ${escHtml(m.why)} · ${dt}</small>
          </div>
          <button type="button" class="pri sm rec-rp-btn" data-replay-server-id="${escHtml(m.id)}">▶ Replay</button>
        </div>`;
      })
      .join('');
  } catch {
    const curEl = $('cloud-matches');
    if (curEl) {
      curEl.innerHTML =
        '<small style="color:var(--mu)">Connect to the Chesser server to view cloud match replays.</small>';
    }
  }
}

let lbFetchSeq = 0;

export async function refreshLeaderboardBody(): Promise<void> {
  const bodyEl = $('lb-body');
  if (!bodyEl) return;
  const seq = ++lbFetchSeq;

  try {
    const mePart = app.PROF.id ? `&me=${encodeURIComponent(app.PROF.id)}` : '';
    const url = `/api/leaderboard?sort=${app.LB_SORT}&q=${encodeURIComponent(app.LB_QUERY)}&size=25${mePart}`;
    const resp = await fetch(url, { headers: { accept: 'application/json' } });
    if (!resp.ok) throw new Error('offline');
    const data = (await resp.json()) as LeaderboardResponse;
    if (seq !== lbFetchSeq) return;

    const latestBody = $('lb-body');
    if (!latestBody) return;

    if (!data.rows || !data.rows.length) {
      latestBody.innerHTML = `<div class="lb-empty"><b>No ranked players yet.</b><br><small>Rankings appear here automatically once players complete online ranked matches. No fake data is shown.</small></div>`;
      return;
    }

    const medals = ['🥇', '🥈', '🥉'];
    latestBody.innerHTML = `<table class="lb-table">
      <thead><tr><th>#</th><th>Player</th><th>Rank</th><th>Rating</th><th>Peak</th><th>Win%</th></tr></thead>
      <tbody>${data.rows
        .map((r) => {
          const wr = r.games ? Math.round((r.wins / r.games) * 100) : 0;
          const cls = r.rank <= 3 ? `lb-top${r.rank}` : '';
          return `<tr class="${cls}"><td><b>${medals[r.rank - 1] || r.rank}</b></td><td style="display:flex;align-items:center;gap:6px">${avSvg(r.avatar, 24)}<span>${escHtml(r.name)}</span></td><td>${renderRankPillHtml(r.rating, false)}</td><td><b>${r.rating}</b>${r.provisional ? '<small title="Provisional">?</small>' : ''}</td><td>${r.peak}</td><td>${wr}%</td></tr>`;
        })
        .join('')}</tbody></table>`;
  } catch {
    if (seq !== lbFetchSeq) return;
    const latestBody = $('lb-body');
    if (latestBody) {
      latestBody.innerHTML = `<div class="lb-empty"><b>Leaderboard awaits online connection.</b><br><small>Your local stats are tracked in Profile &amp; Statistics (${app.PROF.wins}W–${app.PROF.losses}L). Global Glicko ratings will populate automatically once online ranked play is enabled.</small></div>`;
    }
  }
}

export function openLeaderboard(): void {
  modal(`<h2>Global Ranks</h2>
    <div class="row">
      <button data-lbsort="rating" class="${app.LB_SORT === 'rating' ? 'on' : ''}">Current Rating</button>
      <button data-lbsort="peak" class="${app.LB_SORT === 'peak' ? 'on' : ''}">Peak Rating</button>
      <button class="ghost-btn" data-a="ranks">Speed Rank Tiers (1–10)</button>
    </div>
    <input id="lb-q" type="text" value="${escHtml(app.LB_QUERY)}" placeholder="Search player username...">
    <div id="lb-body"><div class="lb-empty">Checking leaderboard data...</div></div>
    <div class="row" style="margin-top:12px"><button class="pri" data-a="close">Close</button></div>`);
  void refreshLeaderboardBody();
}

export function openRankLadder(): void {
  const myTier = app.PROF.rating ? getSpeedRankForElo(app.PROF.rating).tier : null;
  const rowsHtml = SPEED_RANKS.slice()
    .reverse()
    .map((r) => {
      const isMe = myTier === r.tier;
      return `<div class="rk-tier-row${isMe ? ' is-me' : ''}${r.tier === 10 ? ' is-lsm' : ''}" style="--rk-c:${r.color};--rk-bg:${r.bg}">
        <span class="rk-tier-num">#${r.tier}</span>
        <span class="rk-tier-ico">${r.ico}</span>
        <div class="rk-tier-info">
          <b>${escHtml(r.name)}${isMe ? ' <span class="rk-you">YOU</span>' : ''}</b>
          <small>${escHtml(r.tagline)}</small>
        </div>
        <span class="rk-tier-elo">${escHtml(formatRankRange(r))} Elo</span>
      </div>`;
    })
    .join('');

  modal(`<h2>Chesser Speed Ranks</h2>
    <p style="font-size:.84rem;color:var(--mu);margin-top:0">Chesser replaces traditional chess titles (IM / GM) with 10 speed-based ranks calibrated to your Glicko Elo — climbing from <b>Turtle</b> up to <b>Light Speed Master (2400+)</b>.</p>
    <div class="rk-ladder">${rowsHtml}</div>
    <div class="row" style="margin-top:14px">
      <button class="ghost-btn" data-a="leaderboard">Back to Leaderboard</button>
      <button class="pri" data-a="close">Close</button>
    </div>`);
}

export function openAbout(): void {
  modal(`<h2>About Chesser</h2>
    <div class="about-card">
      <div class="about-row"><span>Created by</span><b>Colam</b></div>
      <div class="about-row"><span>Contact</span><a href="mailto:colamilkft@gmail.com">colamilkft@gmail.com</a></div>
    </div>
    <p style="font-size:.82rem;color:var(--mu);text-align:center;margin-top:10px">Real-Time Battle Chess — No Turns, Just Speed.</p>
    <div class="row" style="justify-content:center;margin-top:14px"><button class="pri" data-a="close">Close</button></div>`);
}

export function openSettings(testRes?: string): void {
  const ob = (
    k: keyof typeof app.OPT,
    v: string | boolean,
    label: string
  ): string =>
    `<button data-opt="${k}:${v}" class="${String(app.OPT[k]) === String(v) ? 'on' : ''}">${label}</button>`;
  const soundPreviews: ReadonlyArray<readonly [string, string]> = [
    ['move', 'Move'],
    ['cap', 'Capture'],
    ['check', 'Check'],
    ['promo', 'Promote'],
    ['defend', 'Defend'],
    ['premoveQueue', 'Premove'],
    ['recEnd', 'Recovered'],
  ];

  modal(`<h2>Settings</h2>
    <h3>Move Cooldown (Local / AI)</h3>
    <div class="row">${[500, 1000, 1500, 2000, 3000].map((v) => `<button data-cd="${v}" class="${v === app.CD ? 'on' : ''}">${v / 1000}s</button>`).join('')}</div>
    <h3>Board &amp; Piece Appearance</h3>
    <div class="row">${ob('board', 'oak', 'Classic Oak')}${ob('board', 'walnut', 'Dark Walnut')}${ob('board', 'maple', 'Royal Maple')}</div>
    <div class="row">${ob('pieces', 'classic', 'Ivory & Iron')}${ob('pieces', 'royal', 'Gold & Obsidian')}${ob('pieces', 'parchment', 'Parchment')}</div>
    <h3>Gameplay &amp; Indicators</h3>
    <div class="row">${ob('legalInd', true, 'Legal Moves: On')}${ob('legalInd', false, 'Legal Moves: Off')}</div>
    <div class="row">${ob('threatInd', 'off', 'Threats: Off')}${ob('threatInd', 'basic', 'Threats: Basic')}${ob('threatInd', 'full', 'Threats: Full')}</div>
    <div class="row">${ob('autoQueen', false, 'Promotion Picker')}${ob('autoQueen', true, 'Auto-Queen')}</div>
    <div class="row">${ob('anim', 'full', 'Anim: Full')}${ob('anim', 'subtle', 'Anim: Subtle')}${ob('anim', 'off', 'Reduced Motion')}</div>
    <div class="row">${ob('cursor', true, 'Wood Cursor: On')}${ob('cursor', false, 'System Cursor')}</div>
    <h3>Sound &amp; Audio</h3>
    <div class="row">
      <button data-mute="1" class="${AU.mute ? 'on' : ''}">${AU.mute ? 'Muted' : 'Mute All'}</button>
      ${ob('uiSfx', true, 'UI Sounds: On')}${ob('uiSfx', false, 'UI Sounds: Off')}
    </div>
    <div class="row">${soundPreviews.map(([k, label]) => `<button class="ghost-btn sm" data-snd="${k}">${label}</button>`).join('')}</div>
    <small>Master Volume</small><input type="range" id="vm" min="0" max="100" value="${Math.round(AU.m * 100)}">
    <small>Effects Volume</small><input type="range" id="vs" min="0" max="100" value="${Math.round(AU.s * 100)}">
    <h3>Local 2P Opponent Name</h3>
    <input id="n2" type="text" value="${escHtml(app.player2Name)}" maxlength="16">
    <div class="row"><button class="ghost-btn sm" data-a="test">Run Rules Self-Test</button></div>
    <div class="res">${testRes || ''}</div>
    <div class="row" style="margin-top:12px"><button class="pri" data-a="close">Done</button></div>`);
}

export function openHow(stepIdx?: number): void {
  if (typeof stepIdx === 'number') setTutorialStep(stepIdx);
  modal(renderTutorialHtml());
}

export function showMatchSummary(dur: number): void {
  const S = app.S;
  if (!S) return;
  const w = S.winner;
  const l: Color = w === 'w' ? 'b' : 'w';
  const mat = calcMaterial(S);
  const wLeft = S.b.filter((x) => x && x[0] === 'w').length;
  const bLeft = S.b.filter((x) => x && x[0] === 'b').length;
  const title = !w
    ? S.why === 'stalled-siege'
      ? 'DRAW — STALLED SIEGE'
      : 'DRAW'
    : S.why === 'elimination'
      ? `TOTAL ELIMINATION!<br>${w === 'w' ? 'WHITE' : 'BLACK'} WINS`
      : S.why === 'survival-ko'
        ? `SURVIVAL KNOCKOUT!<br>${w === 'w' ? 'WHITE' : 'BLACK'} WINS`
        : S.why === 'resign' || S.why === 'king-captured'
          ? `${w === 'w' ? 'WHITE' : 'BLACK'} WINS!`
          : `CHECKMATE!<br>${w === 'w' ? 'WHITE' : 'BLACK'} WINS`;
  const sub = !w
    ? escHtml(formatEndReason(S.why))
    : `Winner: <b>${escHtml(app.P[w])}</b> (${w === 'w' ? 'White' : 'Black'}) · Loser: ${escHtml(app.P[l])}<br><small style="color:var(--mu)">${escHtml(formatEndReason(S.why))}</small>`;

  modal(`<p class="win">${title}</p>
    <p style="text-align:center">${sub}</p>
    <div class="kpi-grid">
      <div class="kpi"><small>Duration</small><b>${fmtTime(dur)}</b></div>
      <div class="kpi"><small>Total Moves</small><b>${S.hist.length}</b></div>
      <div class="kpi"><small>Captures (W/B)</small><b>${S.cap.w.length} / ${S.cap.b.length}</b></div>
      <div class="kpi"><small>Pieces Left</small><b>${wLeft} / ${bLeft}</b></div>
      <div class="kpi"><small>Material (W/B)</small><b>${mat.w} / ${mat.b}</b></div>
      <div class="kpi"><small>Checks (W/B)</small><b>${S.checks.w} / ${S.checks.b}</b></div>
    </div>
    ${
      Math.max(app.COMBO.w.best, app.COMBO.b.best) >= 2
        ? `<p style="font-size:.82rem;color:var(--gold-hi);text-align:center;margin:4px 0 0">Best Capture Combo — White: <b>${getComboInfo(app.COMBO.w.best)?.label || '—'}</b> · Black: <b>${getComboInfo(app.COMBO.b.best)?.label || '—'}</b></p>`
        : ''
    }
    <p style="font-size:.82rem;color:var(--mu);text-align:center">Local &amp; AI games are unrated. Global rating changes apply to online ranked matches.</p>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button class="pri" data-a="play">Rematch</button>
      <button class="ghost-btn" data-replay-idx="0">▶ Replay Match</button>
      <button class="ghost-btn" data-a="share-result">Share Result</button>
      <button class="ghost-btn" data-a="stats">Match History</button>
      <button class="ghost-btn" data-a="menu">Main Menu</button>
    </div>`);
}

export function showOnlineMatchSummary(msg: OverMsg): void {
  const mySide: Color = app.MODE.myColor || 'w';
  const oppSide: Color = mySide === 'w' ? 'b' : 'w';
  const w = msg.winner;
  const myR = msg.ratings[mySide];
  const oppR = msg.ratings[oppSide];
  const deltaStr = msg.rated
    ? `${myR.delta >= 0 ? '+' : ''}${myR.delta} Elo`
    : msg.voidWhy
      ? `Unrated (${msg.voidWhy})`
      : 'Casual (Unrated)';
  const deltaColor = !msg.rated ? 'var(--mu)' : myR.delta >= 0 ? 'var(--ok)' : '#ff7878';
  const title = !w
    ? 'DRAW'
    : w === mySide
      ? 'VICTORY!'
      : 'DEFEAT';

  modal(`<p class="win">${title}</p>
    <p style="text-align:center">
      <b>${escHtml(app.P[mySide])}</b> vs <b>${escHtml(app.P[oppSide])}</b><br>
      <small style="color:var(--mu)">${escHtml(formatEndReason(msg.why))}</small>
    </p>
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;background:#2b180c;border:2px solid #8a5c34;border-radius:12px;padding:10px;margin:8px 0">
      ${renderRankPillHtml(myR.after)}
      <b>★ ${myR.after}</b>
      <span style="font-weight:800;color:${deltaColor}">(${escHtml(deltaStr)})</span>
      <small style="color:var(--mu)">Opp: ★ ${oppR.after}</small>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><small>Duration</small><b>${fmtTime(msg.stats.durMs)}</b></div>
      <div class="kpi"><small>Total Moves</small><b>${msg.stats.moves}</b></div>
      <div class="kpi"><small>Captures (W/B)</small><b>${msg.stats.captures.w} / ${msg.stats.captures.b}</b></div>
    </div>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button class="pri" data-a="online-rematch">${app.MODE.rematchOffered ? 'Accept Rematch!' : 'Request Rematch'}</button>
      ${msg.matchId ? `<button class="ghost-btn" data-replay-server-id="${escHtml(msg.matchId)}">▶ Replay Match</button>` : ''}
      <button class="ghost-btn" data-a="online-lobby">Find New Match</button>
      <button class="ghost-btn" data-a="menu">Main Menu</button>
    </div>`);
}

export function shareMatchResult(): void {
  const S = app.S;
  if (!S) return;
  const mat = calcMaterial(S);
  const outcome = S.winner
    ? `${app.P[S.winner]} defeated ${app.P[S.winner === 'w' ? 'b' : 'w']} (${S.why})`
    : formatEndReason(S.why);
  const txt = `CHESSER — Real-Time Battle Chess\n${outcome}\nDuration: ${fmtTime(S.durMs || 0)} | Moves: ${S.hist.length} | Captures: ${S.cap.w.length}-${S.cap.b.length} | Material: ${mat.w}-${mat.b}`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(txt)
      .then(() => toast('Match summary copied to clipboard!'))
      .catch(() => toast('Could not copy summary'));
  } else {
    toast('Result ready: ' + outcome);
  }
}
