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
import { MODE_CARD_ART, pxIcon } from './icons';
import { getAuthHeaders, getAuthQuery, type OverMsg } from './net';
import { onlinePrefs } from './online-ui';
import { getDailyPuzzleSummary } from './puzzle';
import { app, $, escHtml, fmtTime, toast } from './state';
import { renderTutorialHtml, setTutorialStep } from './tutorial';
import type { AvatarCategory } from './types';

export type SetupMode = 'online' | 'supreme' | 'ai' | 'local';
export type SettingsTab = 'gameplay' | 'board' | 'visuals' | 'audio';
export type SupremeTarget = 'ai' | 'local' | 'online';

let currentSetupMode: SetupMode = 'online';
let currentSupremeTarget: SupremeTarget = 'ai';
let currentSettingsTab: SettingsTab = 'gameplay';

export function getSetupMode(): SetupMode {
  return currentSetupMode;
}

export function setSetupMode(m: SetupMode): void {
  currentSetupMode = m;
}

export function getSupremeTarget(): SupremeTarget {
  return currentSupremeTarget;
}

export function setSupremeTarget(t: SupremeTarget): void {
  currentSupremeTarget = t;
}

export function getSettingsTab(): SettingsTab {
  return currentSettingsTab;
}

export function setSettingsTab(t: SettingsTab): void {
  currentSettingsTab = t;
}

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
    sfx('modalOpen', app.OPT.uiSfx);
    modal(`<h2>Promote Pawn</h2>
      <div class="promo-grid">
        ${PROMO_PIECES.map((t) => `<button class="promo-btn pri" data-promo="${t}"><span class="p ${c}">${pc(t)}</span><span>${NM[t]}</span></button>`).join('')}
      </div>
      <button class="ghost-btn sm" data-a="promo-cancel">Cancel</button>`);
    return;
  }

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

/* ============================================================================
   PLAY CHESSER MODAL (4 LARGE PIXEL-ART MODE CARDS + QUICK-OPTIONS TRAY)
   ============================================================================ */
export function openSetup(initialMode?: SetupMode): void {
  if (initialMode) currentSetupMode = initialMode;

  const speeds = [500, 1000, 1500, 2000, 3000];
  const card = (
    id: SetupMode,
    badge: string,
    badgeCls: string,
    title: string,
    desc: string
  ): string => `
    <button type="button" class="mode-card ${currentSetupMode === id ? 'is-active' : ''}" data-setup-mode="${id}">
      <span class="mode-art">${MODE_CARD_ART[id]}</span>
      <span class="mode-copy">
        <span class="pill ${badgeCls}">${badge}</span>
        <strong>${title}</strong>
        <small>${desc}</small>
      </span>
    </button>`;

  let trayHtml = '';
  if (currentSetupMode === 'online') {
    trayHtml = `
      <div class="qt-head">
        <div>
          <b>Play Online · Live 1v1</b>
          <div><small>Match with players worldwide or invite a friend with a private code.</small></div>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Ruleset</span>
        <div class="seg">
          <button type="button" class="${onlinePrefs.mode === 'classic' ? 'on' : ''}" data-setup-ol-mode="classic">Classic</button>
          <button type="button" class="${onlinePrefs.mode === 'supreme' ? 'on' : ''}" data-setup-ol-mode="supreme">CHESSER SUPREME</button>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Match Type</span>
        <div class="seg">
          <button type="button" class="${onlinePrefs.ranked ? 'on' : ''}" data-setup-ol-ranked="1">Ranked Elo</button>
          <button type="button" class="${!onlinePrefs.ranked ? 'on' : ''}" data-setup-ol-ranked="0">Casual</button>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Cooldown</span>
        <div class="seg">
          ${speeds.map((cd) => `<button type="button" class="${onlinePrefs.cdMs === cd ? 'on' : ''}" data-setup-ol-cd="${cd}">${cd / 1000}s</button>`).join('')}
        </div>
      </div>
      <div class="qt-foot">
        <div class="row" style="margin:0">
          <button type="button" class="ghost-btn sm" data-setup-launch="online-create">Create Private Room</button>
          <button type="button" class="ghost-btn sm" data-a="online-lobby">Join Room Code</button>
        </div>
        <button type="button" class="pri" data-setup-launch="online-find">${pxIcon('swords')} Find Online Match</button>
      </div>`;
  } else if (currentSetupMode === 'supreme') {
    trayHtml = `
      <div class="qt-head">
        <div>
          <b>CHESSER SUPREME · Survival Mode</b>
          <div><small>Checkmate freezes the trapped side (4s at 1s cooldown) before a Royal Reprieve escape!</small></div>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Play Mode</span>
        <div class="seg">
          <button type="button" class="${currentSupremeTarget === 'ai' ? 'on' : ''}" data-setup-sup-target="ai">vs AI</button>
          <button type="button" class="${currentSupremeTarget === 'local' ? 'on' : ''}" data-setup-sup-target="local">Local 2P</button>
          <button type="button" class="${currentSupremeTarget === 'online' ? 'on' : ''}" data-setup-sup-target="online">Online 1v1</button>
        </div>
      </div>
      ${
        currentSupremeTarget === 'ai'
          ? `<div class="qt-row">
               <span class="qt-lbl">AI Difficulty</span>
               <div class="seg">
                 <button type="button" class="${app.SET.lv === 'easy' ? 'on' : ''}" data-set="lv:easy">Easy</button>
                 <button type="button" class="${app.SET.lv === 'medium' ? 'on' : ''}" data-set="lv:medium">Medium</button>
                 <button type="button" class="${app.SET.lv === 'hard' ? 'on' : ''}" data-set="lv:hard">Hard</button>
               </div>
             </div>
             <div class="qt-row">
               <span class="qt-lbl">Your Side</span>
               <div class="seg">
                 <button type="button" class="${app.SET.me === 'w' ? 'on' : ''}" data-set="me:w">White</button>
                 <button type="button" class="${app.SET.me === 'b' ? 'on' : ''}" data-set="me:b">Black</button>
               </div>
             </div>`
          : currentSupremeTarget === 'online'
            ? `<div class="qt-row">
                 <span class="qt-lbl">Match Type</span>
                 <div class="seg">
                   <button type="button" class="${onlinePrefs.ranked ? 'on' : ''}" data-setup-ol-ranked="1">Ranked Elo</button>
                   <button type="button" class="${!onlinePrefs.ranked ? 'on' : ''}" data-setup-ol-ranked="0">Casual</button>
                 </div>
               </div>`
            : ''
      }
      <div class="qt-row">
        <span class="qt-lbl">Cooldown</span>
        <div class="seg">
          ${speeds
            .map((cd) => {
              const active = currentSupremeTarget === 'online' ? onlinePrefs.cdMs === cd : app.CD === cd;
              return `<button type="button" class="${active ? 'on' : ''}" data-setup-cd="${cd}">${cd / 1000}s</button>`;
            })
            .join('')}
        </div>
      </div>
      <div class="qt-foot">
        <button type="button" class="ghost-btn sm" data-a="close">Cancel</button>
        <button type="button" class="pri" data-setup-launch="supreme">${pxIcon('crown')} Start CHESSER SUPREME</button>
      </div>`;
  } else if (currentSetupMode === 'ai') {
    trayHtml = `
      <div class="qt-head">
        <div>
          <b>Play Against AI · Offline Practice</b>
          <div><small>Battle a real-time chess engine with independent move cooldowns.</small></div>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">AI Difficulty</span>
        <div class="seg">
          <button type="button" class="${app.SET.lv === 'easy' ? 'on' : ''}" data-set="lv:easy">Easy</button>
          <button type="button" class="${app.SET.lv === 'medium' ? 'on' : ''}" data-set="lv:medium">Medium</button>
          <button type="button" class="${app.SET.lv === 'hard' ? 'on' : ''}" data-set="lv:hard">Hard</button>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Your Side</span>
        <div class="seg">
          <button type="button" class="${app.SET.me === 'w' ? 'on' : ''}" data-set="me:w">Ivory (White)</button>
          <button type="button" class="${app.SET.me === 'b' ? 'on' : ''}" data-set="me:b">Iron (Black)</button>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Cooldown</span>
        <div class="seg">
          ${speeds.map((cd) => `<button type="button" class="${app.CD === cd ? 'on' : ''}" data-setup-cd="${cd}">${cd / 1000}s</button>`).join('')}
        </div>
      </div>
      <div class="qt-foot">
        <button type="button" class="ghost-btn sm" data-a="close">Cancel</button>
        <button type="button" class="pri" data-setup-launch="ai">${pxIcon('swords')} Start AI Match</button>
      </div>`;
  } else {
    trayHtml = `
      <div class="qt-head">
        <div>
          <b>Local 2 Players · Same Screen</b>
          <div><small>Both sides share one board with independent selections and cooldowns.</small></div>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Ruleset</span>
        <div class="seg">
          <button type="button" class="${app.SET.gameMode === 'classic' ? 'on' : ''}" data-set="gameMode:classic">Classic Chesser</button>
          <button type="button" class="${app.SET.gameMode === 'supreme' ? 'on' : ''}" data-set="gameMode:supreme">CHESSER SUPREME</button>
        </div>
      </div>
      <div class="qt-row">
        <span class="qt-lbl">Cooldown</span>
        <div class="seg">
          ${speeds.map((cd) => `<button type="button" class="${app.CD === cd ? 'on' : ''}" data-setup-cd="${cd}">${cd / 1000}s</button>`).join('')}
        </div>
      </div>
      <div class="qt-foot">
        <button type="button" class="ghost-btn sm" data-a="close">Cancel</button>
        <button type="button" class="pri" data-setup-launch="local">${pxIcon('swords')} Start Local 2P</button>
      </div>`;
  }

  modal(
    `<div class="modal-head">
       <div>
         <h2>${pxIcon('swords')} Play Chesser</h2>
         <p class="modal-sub">Pick a mode card below, adjust your speed, and step onto the board.</p>
       </div>
       <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
     </div>
     <div class="mode-grid">
       ${card('online', 'Global 1v1', 'pill-pine', 'Play Online', 'Live matchmaking, Ranked Elo, or private friend rooms.')}
       ${card('supreme', 'Survival', 'pill-terra', 'CHESSER SUPREME', '4s Checkmate Freeze & Royal Reprieve survival rules.')}
       ${card('ai', 'Offline AI', 'pill-wood', 'Play Against AI', 'Sharpen your speed against Easy, Medium, or Hard AI.')}
       ${card('local', 'Same Screen', 'pill-ivory', 'Local 2 Players', 'Side-by-side real-time chess on one wooden board.')}
     </div>
     <div class="quick-tray">${trayHtml}</div>`,
    'box box-wide'
  );
}

/* ============================================================================
   PLAYER PROFILE (WITH WORKING INLINE USERNAME EDIT + SAVE)
   ============================================================================ */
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
  const dp = getDailyPuzzleSummary();
  const fmtPzSec = (ms: number | null): string =>
    ms !== null ? `${(ms / 1000).toFixed(1)}s` : '—';
  const dpCardHtml = `
    <div class="dp-stat-card">
      <div class="dp-stat-head">
        <b>Daily Speed Puzzle Stats</b>
        <button type="button" class="sm ${dp.solvedToday ? 'ghost-btn' : 'pri'}" data-a="daily-puzzle" style="padding:4px 10px;min-height:auto;font-size:.75rem">${dp.solvedToday ? `✔ Solved Today (${fmtPzSec(dp.todayTimeMs)})` : 'Play Today’s Puzzle'}</button>
      </div>
      <div class="kpi-grid dp-kpi-grid">
        <div class="kpi"><small>Puzzles Solved</small><b>${dp.solvedCount}</b></div>
        <div class="kpi"><small>Daily Streak</small><b>🔥 ${dp.currentStreak}d</b></div>
        <div class="kpi"><small>Best Streak</small><b>${dp.bestStreak}d</b></div>
        <div class="kpi"><small>Personal Best</small><b>${fmtPzSec(dp.bestTimeMs)}</b></div>
        <div class="kpi"><small>Avg Time</small><b>${fmtPzSec(dp.avgTimeMs)}</b></div>
        <div class="kpi"><small>Accuracy</small><b>${dp.accuracy}%</b></div>
      </div>
    </div>`;
  const titleSection = `<h3>Profile Title</h3>
    <div class="title-chips">
      <button type="button" class="sm ${!equippedTitle ? 'on' : 'ghost-btn'}" data-title="">Character Default (${escHtml(curAv.title)})</button>
      ${unlockedTitles.map((t) => `<button type="button" class="sm ${equippedTitle === t ? 'on' : 'ghost-btn'}" data-title="${escHtml(t)}">★ ${escHtml(t)}</button>`).join('')}
      ${!unlockedTitles.length ? '<small class="prof-note" style="margin:4px 0 0">Complete Career Missions to earn cosmetic titles!</small>' : ''}
    </div>`;

  modal(`<div class="modal-head">
      <h2>${pxIcon('profile')} Player Profile</h2>
      <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
    </div>
    <div class="prof-hero">
      <div class="prof-hero-av">${avSvg(app.PROF.avatar, 74)}</div>
      <div class="prof-hero-meta">
        <div class="prof-hero-badges">
          <span class="prof-rank-pill">${escHtml(rankBadge)}</span>
          <span class="prof-char-pill">${escHtml(curAv.name)} · ${escHtml(shownTitle)}</span>
        </div>
        <label class="prof-label" for="prof-name">Username</label>
        <div class="inline-name-row">
          <input id="prof-name" type="text" value="${escHtml(app.PROF.name)}" maxlength="16" placeholder="Enter your username">
          <button type="button" class="pri sm" data-a="save-prof-inline">Save</button>
        </div>
        <div class="prof-status" id="prof-save-status" aria-live="polite"></div>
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
    ${dpCardHtml}
    <div class="row" style="margin-top:14px">
      <button type="button" class="pri" data-a="save-prof">Save &amp; Close</button>
      <button type="button" class="ghost-btn" data-a="close">Close</button>
    </div>`);
}

/* ============================================================================
   MATCH HISTORY & STATS
   ============================================================================ */
export function openStats(): void {
  const wr = app.PROF.games ? Math.round((app.PROF.wins / app.PROF.games) * 100) : 0;
  const avgSec = app.PROF.games ? fmtTime(app.PROF.durMs / app.PROF.games) : '00:00';
  const achs = getAchievements(app.PROF, fmtTime);
  const dp = getDailyPuzzleSummary();
  const fmtPzSec = (ms: number | null): string =>
    ms !== null ? `${(ms / 1000).toFixed(1)}s` : '—';
  const dpHistHtml = dp.recent.length
    ? dp.recent
        .map(
          (r) => `<div class="recent-row recent-rich">
            <span class="badge-w">SOLVED</span>
            <div class="rec-info">
              <div><b>${escHtml(r.title)}</b> <small class="rec-mode">${escHtml(r.theme)} · ${escHtml(r.utcDay)}</small></div>
              <small class="rec-sub">Time: ${fmtPzSec(r.timeMs)} · Score: ${r.score} pts${r.usedHint ? ' · Used Hint' : ' · No Hint'}</small>
            </div>
            <button type="button" class="ghost-btn sm" data-a="daily-puzzle">Open Daily</button>
          </div>`
        )
        .join('')
    : '<p style="color:var(--mu);font-size:.84rem;margin:4px 0">No Daily Speed Puzzles completed yet. Try today’s 10-second challenge!</p>';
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

  modal(`<div class="modal-head">
      <h2>${pxIcon('history')} Match History &amp; Stats</h2>
      <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><small>Total Games</small><b>${app.PROF.games}</b></div>
      <div class="kpi"><small>Wins / Losses</small><b>${app.PROF.wins} / ${app.PROF.losses}</b></div>
      <div class="kpi"><small>Win Rate</small><b>${wr}%</b></div>
      <div class="kpi"><small>Total Captures</small><b>${app.PROF.captures}</b></div>
      <div class="kpi"><small>Best Streak</small><b>${app.PROF.bestStreak || 0}</b></div>
      <div class="kpi"><small>Avg Match</small><b>${avgSec}</b></div>
    </div>
    <h3>Daily Speed Puzzle History (${dp.solvedCount} Solved · 🔥 ${dp.currentStreak}d Streak · Best ${fmtPzSec(dp.bestTimeMs)})</h3>
    <div class="recent-list">${dpHistHtml}</div>
    <h3>Online Matches (Cloud History)</h3>
    <div class="recent-list" id="cloud-matches"><small style="color:var(--mu)">Checking online match history...</small></div>
    <h3>Local Matches (Click Replay to Review Board)</h3>
    <div class="recent-list">${recHtml}</div>
    <h3>Achievements (${achs.filter((a) => a.ok).length} / ${achs.length})</h3>
    <div class="ach-grid">
      ${achs.map((a) => `<div class="ach ${a.ok ? 'unlocked' : ''}"><span class="a-ico">${a.ico}</span><div><b>${a.name}</b><small>${a.desc}</small></div></div>`).join('')}
    </div>
    <div class="row" style="margin-top:12px"><button type="button" class="pri" data-a="close">Done</button></div>`);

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

/* ============================================================================
   LEADERBOARD & SPEED RANKS
   ============================================================================ */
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
  modal(`<div class="modal-head">
      <h2>${pxIcon('trophy')} Global Ranks</h2>
      <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
    </div>
    <div class="row">
      <button type="button" data-lbsort="rating" class="${app.LB_SORT === 'rating' ? 'on' : ''}">Current Rating</button>
      <button type="button" data-lbsort="peak" class="${app.LB_SORT === 'peak' ? 'on' : ''}">Peak Rating</button>
      <button type="button" class="ghost-btn" data-a="ranks">Speed Rank Tiers (1–10)</button>
    </div>
    <input id="lb-q" type="text" value="${escHtml(app.LB_QUERY)}" placeholder="Search player username...">
    <div id="lb-body"><div class="lb-empty">Checking leaderboard data...</div></div>
    <div class="row" style="margin-top:12px"><button type="button" class="pri" data-a="close">Close</button></div>`);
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

  modal(`<div class="modal-head">
      <h2>${pxIcon('trophy')} Chesser Speed Ranks</h2>
      <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
    </div>
    <p style="font-size:.86rem;margin-top:0">Chesser replaces traditional chess titles (IM / GM) with 10 speed-based ranks calibrated to your Glicko Elo — climbing from <b>Turtle</b> up to <b>Light Speed Master (2400+)</b>.</p>
    <div class="rk-ladder">${rowsHtml}</div>
    <div class="row" style="margin-top:14px">
      <button type="button" class="ghost-btn" data-a="leaderboard">Back to Leaderboard</button>
      <button type="button" class="pri" data-a="close">Close</button>
    </div>`);
}

/* ============================================================================
   ABOUT & CREDITS (WITH PRIVACY & TERMS LINKS)
   ============================================================================ */
export function openAbout(): void {
  modal(`<div class="modal-head">
      <h2>About Chesser</h2>
      <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
    </div>
    <div class="about-card">
      <div class="about-row"><span>Created by</span><b>Colam</b></div>
      <div class="about-row"><span>Contact</span><a href="mailto:colamilkft@gmail.com">colamilkft@gmail.com</a></div>
    </div>
    <p style="font-size:.84rem;color:var(--mu);text-align:center;margin-top:10px">Real-Time Battle Chess — No Turns, Just Speed.</p>
    <div class="legal-links">
      <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
      <span>·</span>
      <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
    </div>
    <div class="row" style="justify-content:center;margin-top:14px"><button type="button" class="pri" data-a="close">Close</button></div>`);
}

/* ============================================================================
   4-DRAWER SETTINGS CABINET (GAMEPLAY / BOARD & PIECES / VISUALS / AUDIO)
   ============================================================================ */
export function openSettings(testRes?: string, initialTab?: SettingsTab): void {
  if (initialTab) currentSettingsTab = initialTab;

  const ob = (
    k: keyof typeof app.OPT,
    v: string | boolean,
    label: string
  ): string =>
    `<button type="button" class="sm ${String(app.OPT[k]) === String(v) ? 'on' : 'ghost-btn'}" data-opt="${k}:${v}">${label}</button>`;

  const toggle = (
    k:
      | 'legalInd'
      | 'autoQueen'
      | 'cursor'
      | 'uiSfx'
      | 'moveTrail'
      | 'lastMoveHl'
      | 'coords'
      | 'highContrast'
      | 'focusMode',
    on: boolean
  ): string =>
    `<button type="button" class="px-toggle ${on ? 'is-on' : 'is-off'}" data-opt="${k}:${!on}" role="switch" aria-checked="${on}">${on ? 'ON' : 'OFF'}</button>`;

  const soundPreviews: ReadonlyArray<readonly [string, string]> = [
    ['move', 'Move'],
    ['cap', 'Capture'],
    ['check', 'Check'],
    ['promo', 'Promote'],
    ['defend', 'Defend'],
    ['premoveQueue', 'Premove'],
    ['recEnd', 'Recovered'],
  ];

  const pieceSwatches: ReadonlyArray<{
    id: 'classic' | 'royal' | 'parchment';
    name: string;
    wb: string;
    wt: string;
    we: string;
    bb: string;
    bt: string;
    be: string;
  }> = [
    {
      id: 'classic',
      name: 'Ivory & Iron',
      wb: '#FAF5EA',
      wt: '#CFA046',
      we: '#3F2917',
      bb: '#3E4253',
      bt: '#A4ACD1',
      be: '#12131A',
    },
    {
      id: 'royal',
      name: 'Gold & Obsidian',
      wb: '#FFF9EB',
      wt: '#E0AA35',
      we: '#4B2E12',
      bb: '#2B2533',
      bt: '#D8A348',
      be: '#0B0810',
    },
    {
      id: 'parchment',
      name: 'Parchment',
      wb: '#FBF6EC',
      wt: '#BFA06C',
      we: '#463423',
      bb: '#5B3F2B',
      bt: '#C99E6B',
      be: '#1E120A',
    },
  ];

  let paneHtml = '';
  if (currentSettingsTab === 'gameplay') {
    paneHtml = `
      <div class="set-row">
        <div class="set-info">
          <b>Move Cooldown (Local / AI)</b>
          <small>How long you wait between moves in offline matches.</small>
        </div>
        <div class="row" style="margin:0">
          ${[500, 1000, 1500, 2000, 3000].map((v) => `<button type="button" data-cd="${v}" class="sm ${v === app.CD ? 'on' : 'ghost-btn'}">${v / 1000}s</button>`).join('')}
        </div>
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Auto-Queen Promotion</b>
          <small>Skip the promotion picker and promote pawns to Queen immediately.</small>
        </div>
        ${toggle('autoQueen', app.OPT.autoQueen)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Legal Move Indicators</b>
          <small>Show green dots and orange capture rings for the selected piece.</small>
        </div>
        ${toggle('legalInd', app.OPT.legalInd)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Threat &amp; Defense Badges</b>
          <small>Highlight hanging pieces (!) and defended pieces on the board.</small>
        </div>
        <div class="row" style="margin:0">
          ${ob('threatInd', 'off', 'Off')}${ob('threatInd', 'basic', 'Basic')}${ob('threatInd', 'full', 'Full')}
        </div>
      </div>
      <div class="set-row" style="flex-direction:column;align-items:stretch;gap:6px">
        <div class="set-info">
          <b>Local 2P Opponent Name</b>
          <small>Displayed on the second player card in same-screen games.</small>
        </div>
        <input id="n2" type="text" value="${escHtml(app.player2Name)}" maxlength="16" style="margin-bottom:0">
      </div>
      <div class="set-row" style="flex-direction:column;align-items:stretch;gap:6px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div class="set-info">
            <b>Chess Rules Self-Test</b>
            <small>Verify castling, en passant, promotions, checkmate, and AI.</small>
          </div>
          <button type="button" class="ghost-btn sm" data-a="test">Run Self-Test</button>
        </div>
        ${testRes ? `<div class="res">${testRes}</div>` : ''}
      </div>`;
  } else if (currentSettingsTab === 'board') {
    paneHtml = `
      <div>
        <h3 style="margin-top:0">Wooden Board Finish</h3>
        <div class="swatch-grid">
          <button type="button" class="swatch-card ${app.OPT.board === 'oak' ? 'on' : ''}" data-opt="board:oak">
            <span class="mini-checker"><i class="sw-oak-l"></i><i class="sw-oak-d"></i><i class="sw-oak-d"></i><i class="sw-oak-l"></i></span>
            <b>Classic Oak</b>
          </button>
          <button type="button" class="swatch-card ${app.OPT.board === 'walnut' ? 'on' : ''}" data-opt="board:walnut">
            <span class="mini-checker"><i class="sw-wal-l"></i><i class="sw-wal-d"></i><i class="sw-wal-d"></i><i class="sw-wal-l"></i></span>
            <b>Dark Walnut</b>
          </button>
          <button type="button" class="swatch-card ${app.OPT.board === 'maple' ? 'on' : ''}" data-opt="board:maple">
            <span class="mini-checker"><i class="sw-map-l"></i><i class="sw-map-d"></i><i class="sw-map-d"></i><i class="sw-map-l"></i></span>
            <b>Royal Maple</b>
          </button>
        </div>
      </div>
      <div>
        <h3>Handcrafted Piece Set</h3>
        <div class="swatch-grid">
          ${pieceSwatches
            .map(
              (s) => `
            <button type="button" class="swatch-card ${app.OPT.pieces === s.id ? 'on' : ''}" data-opt="pieces:${s.id}">
              <span class="swatch-pieces">
                <span class="p w" style="--b:${s.wb};--t:${s.wt};--e:${s.we}">${pc('K')}</span>
                <span class="p b" style="--b:${s.bb};--t:${s.bt};--e:${s.be}">${pc('K')}</span>
              </span>
              <b>${s.name}</b>
            </button>`
            )
            .join('')}
        </div>
      </div>
      <div class="set-row" style="margin-top:4px">
        <div class="set-info">
          <b>Board Coordinates (a–h, 1–8)</b>
          <small>Show rank and file letters along the wooden board edges.</small>
        </div>
        ${toggle('coords', app.OPT.coords !== false)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Default Board Orientation</b>
          <small>Auto places your pieces at the bottom; White keeps White at bottom.</small>
        </div>
        <div class="row" style="margin:0">
          ${ob('orientation', 'auto', 'Auto (My Side)')}${ob('orientation', 'white', 'White Bottom')}
        </div>
      </div>`;
  } else if (currentSettingsTab === 'visuals') {
    paneHtml = `
      <div class="set-row">
        <div class="set-info">
          <b>Animation Style</b>
          <small>Choose full board polish, subtle effects, or reduced motion.</small>
        </div>
        <div class="row" style="margin:0">
          ${ob('anim', 'full', 'Full')}${ob('anim', 'subtle', 'Subtle')}${ob('anim', 'off', 'Reduced')}
        </div>
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Fast-Move Trail Glow</b>
          <small>Soft fading ribbon behind moving pieces (gold for yours, coral for opponent).</small>
        </div>
        ${toggle('moveTrail', app.OPT.moveTrail)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Latest Move Highlights</b>
          <small>Highlight origin &amp; landing squares differently for your vs. opponent moves.</small>
        </div>
        ${toggle('lastMoveHl', app.OPT.lastMoveHl)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Focus Mode (Minimal Board)</b>
          <small>Hide side panels and maximize the chessboard during matches (shortcut: Z).</small>
        </div>
        ${toggle('focusMode', !!app.OPT.focusMode)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>High-Contrast Highlights</b>
          <small>Bolder borders on check, captures, legal targets, and hanging pieces.</small>
        </div>
        ${toggle('highContrast', !!app.OPT.highContrast)}
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Custom Wooden Cursor</b>
          <small>Use handcrafted ivory &amp; wood pointers on desktop mice.</small>
        </div>
        ${toggle('cursor', app.OPT.cursor)}
      </div>`;
  } else {
    paneHtml = `
      <div class="set-row">
        <div class="set-info">
          <b>Mute All Audio</b>
          <small>Silence all background music, board effects, and menu sounds instantly.</small>
        </div>
        <button type="button" class="px-toggle ${AU.mute ? 'is-on' : 'is-off'}" data-mute="1" role="switch" aria-checked="${AU.mute}">${AU.mute ? 'MUTED' : 'ACTIVE'}</button>
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Cozy Background Music</b>
          <small>Gentle wooden-parlour acoustic waltz (independent of board sound effects).</small>
        </div>
        <button type="button" class="px-toggle ${AU.bgmOn ? 'is-on' : 'is-off'}" data-bgm-toggle="1" role="switch" aria-checked="${AU.bgmOn}">${AU.bgmOn ? 'ON' : 'OFF'}</button>
      </div>
      <div class="set-row">
        <div class="set-info">
          <b>Wooden UI Clicks</b>
          <small>Soft board-game ticks for menus, drawers, and buttons.</small>
        </div>
        ${toggle('uiSfx', app.OPT.uiSfx)}
      </div>
      <div>
        <div class="slider-head">
          <span>Background Music Volume</span>
          <span class="slider-pct" id="pct-vb">${Math.round(AU.bgmVol * 100)}%</span>
        </div>
        <input type="range" id="vb" min="0" max="100" value="${Math.round(AU.bgmVol * 100)}">
        <div class="slider-head">
          <span>Board Effects Volume</span>
          <span class="slider-pct" id="pct-vs">${Math.round(AU.s * 100)}%</span>
        </div>
        <input type="range" id="vs" min="0" max="100" value="${Math.round(AU.s * 100)}">
        <div class="slider-head">
          <span>Master Volume</span>
          <span class="slider-pct" id="pct-vm">${Math.round(AU.m * 100)}%</span>
        </div>
        <input type="range" id="vm" min="0" max="100" value="${Math.round(AU.m * 100)}">
      </div>
      <div>
        <h3 style="margin-top:4px">Preview Board Sounds</h3>
        <div class="row" style="margin-bottom:0">
          ${soundPreviews.map(([k, label]) => `<button type="button" class="ghost-btn sm" data-snd="${k}">${label}</button>`).join('')}
        </div>
      </div>`;
  }

  const navTab = (id: SettingsTab, ico: 'swords' | 'board' | 'eye' | 'sound', label: string): string =>
    `<button type="button" class="cab-tab ${currentSettingsTab === id ? 'on' : ''}" data-settab="${id}">${pxIcon(ico)} <span>${label}</span></button>`;

  modal(
    `<div class="modal-head">
       <h2>${pxIcon('gear')} Settings</h2>
       <button type="button" class="ghost-btn close-x" data-a="close" aria-label="Close">×</button>
     </div>
     <div class="cabinet">
       <nav class="cab-nav" aria-label="Settings Categories">
         ${navTab('gameplay', 'swords', 'Gameplay')}
         ${navTab('board', 'board', 'Board & Pieces')}
         ${navTab('visuals', 'eye', 'Visuals')}
         ${navTab('audio', 'sound', 'Audio')}
       </nav>
       <div class="cab-pane">${paneHtml}</div>
     </div>
     <div class="row" style="justify-content:flex-end;margin-top:14px;margin-bottom:0">
       <button type="button" class="pri" data-a="close">Done</button>
     </div>`,
    'box box-wide'
  );
}

export function openHow(stepIdx?: number): void {
  if (typeof stepIdx === 'number') setTutorialStep(stepIdx);
  modal(renderTutorialHtml());
}

/* ============================================================================
   MATCH SUMMARIES (OFFLINE & ONLINE)
   ============================================================================ */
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
  const mySide: Color = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : 'w';
  const toneCls = !w ? 'win-draw' : w === mySide ? 'win-victory' : 'win-defeat';
  const paceMpm = dur > 0 ? Math.round((S.hist.length / Math.max(1, dur / 1000)) * 60) : 0;
  const dp = getDailyPuzzleSummary();

  modal(`<div class="win-banner ${toneCls}"><p class="win">${title}</p></div>
    <p style="text-align:center">${sub}</p>
    <div class="kpi-grid">
      <div class="kpi"><small>Duration</small><b>${fmtTime(dur)}</b></div>
      <div class="kpi"><small>Total Moves</small><b>${S.hist.length}</b></div>
      <div class="kpi"><small>Match Pace</small><b>${paceMpm} / min</b></div>
      <div class="kpi"><small>Captures (W/B)</small><b>${S.cap.w.length} / ${S.cap.b.length}</b></div>
      <div class="kpi"><small>Pieces Left</small><b>${wLeft} / ${bLeft}</b></div>
      <div class="kpi"><small>Material (W/B)</small><b>${mat.w} / ${mat.b}</b></div>
    </div>
    ${
      Math.max(app.COMBO.w.best, app.COMBO.b.best) >= 2
        ? `<p style="font-size:.84rem;color:var(--wood-dk);font-weight:700;text-align:center;margin:4px 0 0">Best Capture Combo — White: <b>${getComboInfo(app.COMBO.w.best)?.label || '—'}</b> · Black: <b>${getComboInfo(app.COMBO.b.best)?.label || '—'}</b></p>`
        : ''
    }
    <p style="font-size:.82rem;color:var(--mu);text-align:center">Local &amp; AI games are unrated. Global rating changes apply to online ranked matches.</p>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button type="button" class="pri" data-a="play">Rematch</button>
      <button type="button" class="ghost-btn" data-replay-idx="0">▶ Replay Match</button>
      ${!dp.solvedToday ? '<button type="button" class="ghost-btn" data-a="daily-puzzle">Daily Puzzle</button>' : ''}
      <button type="button" class="ghost-btn" data-a="share-result">Share Result</button>
      <button type="button" class="ghost-btn" data-a="menu">Main Menu</button>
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
  const deltaColor = !msg.rated ? 'var(--mu)' : myR.delta >= 0 ? 'var(--pine-dk)' : 'var(--bad)';
  const title = !w ? 'DRAW' : w === mySide ? 'VICTORY!' : 'DEFEAT';
  const toneCls = !w ? 'win-draw' : w === mySide ? 'win-victory' : 'win-defeat';
  const paceMpm =
    msg.stats.durMs > 0
      ? Math.round((msg.stats.moves / Math.max(1, msg.stats.durMs / 1000)) * 60)
      : 0;
  const dp = getDailyPuzzleSummary();

  modal(`<div class="win-banner ${toneCls}"><p class="win">${title}</p></div>
    <p style="text-align:center">
      <b>${escHtml(app.P[mySide])}</b> vs <b>${escHtml(app.P[oppSide])}</b><br>
      <small style="color:var(--mu)">${escHtml(formatEndReason(msg.why))}</small>
    </p>
    <div class="summary-elo-bar">
      ${renderRankPillHtml(myR.after)}
      <b>★ ${myR.after}</b>
      <span style="font-weight:800;color:${deltaColor}">(${escHtml(deltaStr)})</span>
      <small style="color:var(--mu)">Opp: ★ ${oppR.after}</small>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><small>Duration</small><b>${fmtTime(msg.stats.durMs)}</b></div>
      <div class="kpi"><small>Total Moves</small><b>${msg.stats.moves}</b></div>
      <div class="kpi"><small>Match Pace</small><b>${paceMpm} / min</b></div>
      <div class="kpi"><small>Captures (W/B)</small><b>${msg.stats.captures.w} / ${msg.stats.captures.b}</b></div>
    </div>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button type="button" class="pri" data-a="online-rematch">${app.MODE.rematchOffered ? 'Accept Rematch!' : 'Request Rematch'}</button>
      ${msg.matchId ? `<button type="button" class="ghost-btn" data-replay-server-id="${escHtml(msg.matchId)}">▶ Replay Match</button>` : ''}
      ${!dp.solvedToday ? '<button type="button" class="ghost-btn" data-a="daily-puzzle">Daily Puzzle</button>' : ''}
      <button type="button" class="ghost-btn" data-a="online-lobby">Find New Match</button>
      <button type="button" class="ghost-btn" data-a="menu">Main Menu</button>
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
