import './styles.css';
import { resolveSupremeFreezeEnd, runSelfTest, sqn } from '../shared/engine';
import { captureReplayFrame } from '../shared/replay';
import { isAvatarId, isPromoPiece, type Color, type GameMode } from '../shared/types';
import { aiPick } from './ai';
import { AU, sfx, type SfxName } from './audio';
import {
  aiStep,
  applyOnlineState,
  bindBoardControls,
  cancelPremove,
  execMove,
  finishLocalGame,
  handleOnlineOver,
  startMatch,
} from './controls';
import { pc } from './data';
import {
  closeModal,
  closePromoPicker,
  modal,
  openAbout,
  openHow,
  openLeaderboard,
  openProfile,
  openRankLadder,
  openSettings,
  openSetup,
  openStats,
  refreshLeaderboardBody,
  shareMatchResult,
  updateMenuProfilePill,
} from './modals';
import {
  clearActiveRoom,
  connectOnline,
  consumeAuthHashFromUrl,
  getAuthBody,
  getAuthHeaders,
  isGuestSession,
  sendCancelOnline,
  sendJoinRoom,
  sendOnlineRematch,
  sendOnlineResign,
  setOnlineCallbacks,
  type ConnStatus,
} from './net';
import {
  appendMatchChat,
  handleIncomingDm,
  openAccountModal,
  openDmModal,
  openOnlineLobby,
  refreshOnlineLobbyIfOpen,
  sendFriendChallenge,
  showIncomingInviteToast,
  type DmEntry,
} from './online-ui';
import { render } from './render';
import { app, $, applyVisualPrefs, cardElFor, fmtTime, say, toast } from './state';
import { loadStorage, saveStorage } from './storage';
import {
  openFriends,
  removeFriend,
  respondFriendRequest,
  sendFriendRequest,
  viewFriendProfile,
} from './friends';
import {
  handleClaimMission,
  openMissions,
  syncServerDay,
  updateMissionBadge,
} from './missions';
import {
  closeReplay,
  isReplayOpen,
  openReplayByIndex,
  openReplayByServerId,
  replayBackToHistory,
  replayCycleSpeed,
  replayGoTo,
  replayStepBy,
  replayToggleFlip,
  replayTogglePlay,
} from './replay';
import { getTutorialStep, runCooldownDemo } from './tutorial';
import type { AnimMode, BoardTheme, Difficulty, PieceTheme, ThreatMode } from './types';

function tick(): void {
  const S = app.S;
  if (S) {
    const now = performance.now();
    // Pause premove auto-execution & timer display while a human pawn promotion picker is open
    const promoPaused = app.PENDING_PROMO !== null;

    if (S.status === 'play' && !app.MODE.online && S.mode === 'supreme' && S.supreme?.freeze) {
      const fz = S.supreme.freeze;
      const fzLeft = Math.max(0, fz.until - now);
      const hud = $('supreme-hud');
      if (hud) {
        const pct = Math.max(0, Math.min(100, (fzLeft / fz.durMs) * 100));
        const txtEl = hud.querySelector('.sup-time');
        const fillEl = hud.querySelector<HTMLElement>('.sup-fill');
        const nextSec = `${(fzLeft / 1000).toFixed(1)}s`;
        if (txtEl && txtEl.textContent !== nextSec) txtEl.textContent = nextSec;
        if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
      }
      if (fzLeft <= 0 && !promoPaused) {
        const outcome = resolveSupremeFreezeEnd(S, now);
        if (outcome === 'reprieve' && S.supreme.lastReprieve) {
          const lr = S.supreme.lastReprieve;
          app.REPLAY_FRAMES.push(
            captureReplayFrame(S, {
              step: app.REPLAY_FRAMES.length,
              now,
              kind: 'reprieve',
              c: lr.c,
              from: lr.from,
              to: lr.to,
              label: `✨ Royal Reprieve ${sqn(lr.from).toUpperCase()}→${sqn(lr.to).toUpperCase()}`,
              atmo: app.ATMO,
              eventTag: 'reprieve',
              eventText: `✨ Royal Reprieve! ${app.P[lr.c]}'s King escaped to ${sqn(lr.to).toUpperCase()}`,
            })
          );
          sfx('reprieve', app.OPT.uiSfx);
          toast(`Royal Reprieve! ${app.P[lr.c]}'s King escaped to ${sqn(lr.to).toUpperCase()}!`);
          const shell = $('board-shell');
          if (shell && app.OPT.anim !== 'off') {
            shell.animate(
              [{ boxShadow: '0 0 0 17px #f3cd63, 0 0 70px 18px #f3cd63aa', offset: 0 }],
              { duration: 760 }
            );
          }
          render();
        } else if (outcome === 'unfrozen') {
          sfx('rdy', app.OPT.uiSfx);
          toast(`Freeze ended — ${app.P[fz.frozen]} is back in the fight!`);
          render();
        } else if (outcome === 'ko' || outcome === 'stalled' || outcome === 'elimination') {
          render();
          finishLocalGame();
        }
      }
    }

    if (S.status === 'play' && !promoPaused) {
      const tEl = $('match-timer');
      const ft = fmtTime(now - S.t0);
      if (tEl && tEl.textContent !== ft) tEl.textContent = ft;
    }

    for (const c of ['w', 'b'] as const) {
      const e = $(`st-${c}`);
      const bar = $(`bar-${c}`);
      const l = Math.max(0, S.ready[c] - now);

      if (e) {
        const isFrozenSide =
          S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;
        const t = isFrozenSide
          ? `FROZEN ${((S.supreme!.freeze!.until - now) / 1000).toFixed(1)}s`
          : l > 0
            ? `COOLDOWN ${(l / 1000).toFixed(1)}s`
            : 'READY';
        if (e.textContent !== t) e.textContent = t;
        e.className = `st ${isFrozenSide ? 'fz' : l > 0 ? 'cd' : 'rdy'}`;
      }
      if (bar) {
        const isFrozenSide =
          S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;
        bar.style.width = isFrozenSide
          ? '100%'
          : `${l > 0 ? 100 * (1 - l / S.cd) : 100}%`;
        bar.style.background = isFrozenSide ? '#68c8ff' : l > 0 ? 'var(--cap)' : 'var(--ok)';
      }

      if (l <= 0 && !app.RD[c]) {
        app.RD[c] = 1;
        const cardEl = cardElFor(c);
        if (cardEl && app.OPT.anim !== 'off') {
          cardEl.animate(
            [{ boxShadow: '0 0 0 0 #4dc76d' }, { boxShadow: '0 0 0 10px #4dc76d00' }],
            { duration: 420 }
          );
        }
      }
      if (l > 0) app.RD[c] = 0;

      // Clear & crisp card state classes (cooling vs ready vs frozen)
      const isFrozenNow =
        !!S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;
      const stateCard = cardElFor(c);
      if (stateCard) {
        stateCard.classList.toggle('card-cd', !isFrozenNow && l > 0 && S.status === 'play');
        stateCard.classList.toggle('card-rdy', !isFrozenNow && l <= 0 && S.status === 'play');
        stateCard.classList.toggle('is-frozen', isFrozenNow && S.status === 'play');
      }

      if (S.status === 'play' && !promoPaused && !isFrozenNow && l <= 0 && app.Q[c].length > 0) {
        const next = app.Q[c][0];
        if (next && (S.rec[next.from] || 0) <= now) {
          app.Q[c].shift();
          const ok = execMove(c, next.from, next.to, next.promo || 'Q', true);
          // If the head premove became illegal on the updated board, cancel all dependent premoves!
          if (!ok && app.Q[c].length > 0) {
            app.Q[c] = [];
            render();
          }
        }
      }
    }

    let recFinished = false;
    const board = $('board');
    for (const k of Object.keys(S.rec)) {
      const sq = Number(k);
      const left = S.rec[sq] - now;
      if (left <= 0) {
        delete S.rec[sq];
        recFinished = true;
        sfx('recEnd', app.OPT.uiSfx);
        const sqEl = board?.querySelector<HTMLElement>(`[data-i="${sq}"]`);
        if (sqEl && app.OPT.anim !== 'off') {
          sqEl.insertAdjacentHTML('beforeend', '<i class="fx ring blue"></i>');
          setTimeout(() => {
            sqEl.querySelectorAll('.fx.blue').forEach((n) => n.remove());
          }, 600);
        }
      } else {
        const ring = board?.querySelector<SVGCircleElement>(
          `svg[data-rec="${sq}"] circle.fg`
        );
        if (ring) {
          const dash = 251.2;
          const pct = Math.max(0, Math.min(1, left / S.rcd));
          ring.setAttribute('stroke-dashoffset', (dash * (1 - pct)).toFixed(1));
        }
        const rt = board?.querySelector<HTMLElement>(`[data-rectime="${sq}"]`);
        if (rt) {
          const nextTxt = (left / 1000).toFixed(1) + 's';
          if (rt.textContent !== nextTxt) rt.textContent = nextTxt;
        }
      }
    }
    if (recFinished) render();
  }
  requestAnimationFrame(tick);
}

function saveOpponentNameIfPresent(): void {
  const n2 = $<HTMLInputElement>('n2');
  if (n2) {
    app.player2Name = n2.value.trim().slice(0, 16) || 'Player 2';
    if (!app.MODE.ai) {
      app.P.b = app.player2Name;
    }
  }
}

function bindGlobalEvents(): void {
  const m = $('m');
  m?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.id === 'm' && !app.PENDING_PROMO) {
      closeReplay();
      saveOpponentNameIfPresent();
      saveStorage();
      closeModal();
      if (app.S) render();
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const t = target?.closest<HTMLButtonElement>('button');
    if (!t) return;
    AU.init();

    if (t.dataset.snd) {
      sfx(t.dataset.snd as SfxName, app.OPT.uiSfx);
      return;
    }

    if (t.dataset.promo && app.PENDING_PROMO) {
      const promo = isPromoPiece(t.dataset.promo) ? t.dataset.promo : 'Q';
      const { c, from, to } = app.PENDING_PROMO;
      closePromoPicker();
      if (m) m.hidden = true;
      execMove(c, from, to, promo, false);
      return;
    }

    if (t.dataset.frtab === 'friends' || t.dataset.frtab === 'requests') {
      sfx('tab', app.OPT.uiSfx);
      openFriends(t.dataset.frtab);
      return;
    }

    if (t.dataset.frAccept) {
      void respondFriendRequest(t.dataset.frAccept, true);
      return;
    }

    if (t.dataset.frDecline) {
      void respondFriendRequest(t.dataset.frDecline, false);
      return;
    }

    if (t.dataset.frRm) {
      void removeFriend(t.dataset.frRm);
      return;
    }

    if (t.dataset.frView) {
      sfx('modalOpen', app.OPT.uiSfx);
      void viewFriendProfile(t.dataset.frView);
      return;
    }

    if (t.dataset.frDm) {
      sfx('modalOpen', app.OPT.uiSfx);
      void openDmModal(t.dataset.frDm, t.dataset.frName || 'Friend');
      return;
    }

    if (t.dataset.frChal) {
      void sendFriendChallenge(t.dataset.frChal);
      return;
    }

    if (t.dataset.replayServerId) {
      sfx('modalOpen', app.OPT.uiSfx);
      void openReplayByServerId(t.dataset.replayServerId);
      return;
    }

    if (t.dataset.tutStep !== undefined) {
      sfx('tab', app.OPT.uiSfx);
      openHow(Number(t.dataset.tutStep));
      return;
    }

    if (t.dataset.tutNav === 'prev' || t.dataset.tutNav === 'next') {
      sfx('tab', app.OPT.uiSfx);
      openHow(getTutorialStep() + (t.dataset.tutNav === 'next' ? 1 : -1));
      return;
    }

    if (t.dataset.tutDemo === 'cd') {
      sfx('move', app.OPT.uiSfx);
      runCooldownDemo();
      return;
    }

    if (t.dataset.replayIdx !== undefined) {
      sfx('modalOpen', app.OPT.uiSfx);
      openReplayByIndex(Number(t.dataset.replayIdx));
      return;
    }

    if (t.dataset.rpStep !== undefined) {
      replayGoTo(Number(t.dataset.rpStep));
      return;
    }

    if (t.dataset.rpSpd !== undefined) {
      replayCycleSpeed(Number(t.dataset.rpSpd));
      return;
    }

    if (t.dataset.rp) {
      if (t.dataset.rp === 'first') replayGoTo(0);
      else if (t.dataset.rp === 'prev') replayStepBy(-1);
      else if (t.dataset.rp === 'next') replayStepBy(1);
      else if (t.dataset.rp === 'last') replayGoTo(999999);
      else if (t.dataset.rp === 'play') replayTogglePlay();
      else if (t.dataset.rp === 'flip') replayToggleFlip();
      else if (t.dataset.rp === 'history') replayBackToHistory();
      return;
    }

    if (t.dataset.mistab === 'daily' || t.dataset.mistab === 'career' || t.dataset.mistab === 'achievements') {
      sfx('tab', app.OPT.uiSfx);
      openMissions(t.dataset.mistab);
      return;
    }

    if (t.dataset.claim) {
      handleClaimMission(t.dataset.claim);
      return;
    }

    if (t.dataset.title !== undefined) {
      const nextTitle = t.dataset.title || null;
      if (!nextTitle || app.PROF.missions.unlockedTitles.includes(nextTitle)) {
        app.PROF.missions.equippedTitle = nextTitle;
        saveStorage();
        sfx('avatarPick', app.OPT.uiSfx);
        updateMenuProfilePill();
        openProfile(true);
      }
      return;
    }

    if (t.dataset.avtab === 'legends' || t.dataset.avtab === 'pieces' || t.dataset.avtab === 'speed') {
      const nm = $<HTMLInputElement>('prof-name');
      if (nm) app.PROF.name = nm.value.trim().slice(0, 16) || app.PROF.name;
      app.AV_TAB = t.dataset.avtab;
      sfx('tab', app.OPT.uiSfx);
      openProfile(true);
      return;
    }

    if (t.dataset.av && isAvatarId(t.dataset.av)) {
      app.PROF.avatar = t.dataset.av;
      const nm = $<HTMLInputElement>('prof-name');
      if (nm) app.PROF.name = nm.value.trim().slice(0, 16) || app.PROF.name;
      saveStorage();
      sfx('avatarPick', app.OPT.uiSfx);
      updateMenuProfilePill();
      openProfile(true);
      return;
    }

    if (t.dataset.lbsort === 'rating' || t.dataset.lbsort === 'peak') {
      app.LB_SORT = t.dataset.lbsort;
      sfx('tab', app.OPT.uiSfx);
      document
        .querySelectorAll<HTMLButtonElement>('[data-lbsort]')
        .forEach((btn) => btn.classList.toggle('on', btn.dataset.lbsort === app.LB_SORT));
      void refreshLeaderboardBody();
      return;
    }

    if (t.dataset.set) {
      const [k, v] = t.dataset.set.split(':');
      if (k === 'vs') app.SET.vs = Number(v) === 1 ? 1 : 0;
      else if (k === 'lv') app.SET.lv = v as Difficulty;
      else if (k === 'me') app.SET.me = v === 'b' ? 'b' : 'w';
      else if (k === 'gameMode') app.SET.gameMode = v === 'supreme' ? 'supreme' : ('classic' as GameMode);
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.opt) {
      const [k, v] = t.dataset.opt.split(':');
      if (k === 'board') app.OPT.board = v as BoardTheme;
      else if (k === 'pieces') app.OPT.pieces = v as PieceTheme;
      else if (k === 'threatInd') app.OPT.threatInd = v as ThreatMode;
      else if (k === 'anim') app.OPT.anim = v as AnimMode;
      else if (k === 'legalInd') app.OPT.legalInd = v === 'true';
      else if (k === 'autoQueen') app.OPT.autoQueen = v === 'true';
      else if (k === 'cursor') app.OPT.cursor = v === 'true';
      else if (k === 'uiSfx') app.OPT.uiSfx = v === 'true';
      applyVisualPrefs();
      saveStorage();
      sfx('settingChange', app.OPT.uiSfx);
      if (app.S) render();
      openSettings();
      return;
    }

    if (t.dataset.mute) {
      AU.mute = !AU.mute;
      AU.apply();
      saveStorage();
      sfx('settingChange', app.OPT.uiSfx);
      openSettings();
      return;
    }

    if (t.dataset.cd) {
      app.CD = Number(t.dataset.cd);
      if (app.S) app.S.cd = app.CD;
      saveStorage();
      sfx('settingChange', app.OPT.uiSfx);
      openSettings();
      return;
    }

    const a = t.dataset.a;
    if (!a) return;

    if (a === 'setup') {
      sfx('modalOpen', app.OPT.uiSfx);
      openSetup();
    } else if (a === 'online-lobby') {
      sfx('modalOpen', app.OPT.uiSfx);
      openOnlineLobby();
    } else if (a === 'account') {
      sfx('modalOpen', app.OPT.uiSfx);
      void openAccountModal();
    } else if (a === 'online-rematch') {
      sendOnlineRematch();
      toast('Rematch request sent!');
    } else if (a === 'quick-local') {
      app.SET.gameMode = 'classic';
      app.SET.vs = 0;
      saveStorage();
      startMatch();
    } else if (a === 'quick-ai') {
      app.SET.gameMode = 'classic';
      app.SET.vs = 1;
      saveStorage();
      startMatch();
    } else if (a === 'quick-supreme') {
      app.SET.gameMode = 'supreme';
      sfx('modalOpen', app.OPT.uiSfx);
      openSetup();
    } else if (a === 'play') {
      saveStorage();
      startMatch();
    } else if (a === 'profile') {
      sfx('modalOpen', app.OPT.uiSfx);
      openProfile();
    } else if (a === 'save-prof') {
      const nm = $<HTMLInputElement>('prof-name');
      if (nm) app.PROF.name = nm.value.trim().slice(0, 16) || 'Player 1';
      if (app.MODE.ai === 'w') app.P.b = app.PROF.name;
      else app.P.w = app.PROF.name;
      saveStorage();
      updateMenuProfilePill();
      if (app.PROF.id) {
        void fetch('/api/guest', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({
            ...getAuthBody(),
            name: app.PROF.name,
            avatar: app.PROF.avatar,
            missionsJson: app.PROF.missions,
          }),
        }).catch(() => undefined);
      }
      sfx('confirm', app.OPT.uiSfx);
      toast('Profile saved!');
      closeModal();
      if (app.S) render();
    } else if (a === 'stats') {
      sfx('modalOpen', app.OPT.uiSfx);
      openStats();
    } else if (a === 'missions') {
      sfx('modalOpen', app.OPT.uiSfx);
      openMissions();
    } else if (a === 'friends') {
      sfx('modalOpen', app.OPT.uiSfx);
      openFriends();
    } else if (a === 'fr-send') {
      void sendFriendRequest();
    } else if (a === 'leaderboard') {
      sfx('modalOpen', app.OPT.uiSfx);
      openLeaderboard();
    } else if (a === 'ranks') {
      sfx('modalOpen', app.OPT.uiSfx);
      openRankLadder();
    } else if (a === 'about') {
      sfx('modalOpen', app.OPT.uiSfx);
      openAbout();
    } else if (a === 'set') {
      sfx('modalOpen', app.OPT.uiSfx);
      openSettings();
    } else if (a === 'how') {
      sfx('modalOpen', app.OPT.uiSfx);
      openHow();
    } else if (a === 'flip') {
      app.FLIP = !app.FLIP;
      sfx('ui', app.OPT.uiSfx);
      render();
    } else if (a === 'resign-ask') {
      if (!app.S || app.S.status !== 'play') return;
      sfx('modalOpen', app.OPT.uiSfx);
      modal(`<h2>Resign Match?</h2><p>Are you sure you want to resign the current game?</p>
        <div class="row" style="margin-top:14px"><button class="danger" data-a="resign-do">Yes, Resign</button><button class="ghost-btn" data-a="close">Keep Playing</button></div>`);
    } else if (a === 'resign-do') {
      if (!app.S || app.S.status !== 'play') return;
      if (app.MODE.online) {
        sendOnlineResign();
        if (m) m.hidden = true;
        return;
      }
      const loser: Color = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : 'w';
      app.S.status = 'over';
      app.S.winner = loser === 'w' ? 'b' : 'w';
      app.S.why = 'resign';
      if (m) m.hidden = true;
      render();
      finishLocalGame();
    } else if (a === 'menu-ask') {
      if (app.S && app.S.status === 'play' && app.S.hist.length > 0) {
        sfx('modalOpen', app.OPT.uiSfx);
        modal(`<h2>Return to Main Menu?</h2><p>Your current match is still in progress and will be ended.</p>
          <div class="row" style="margin-top:14px"><button class="danger" data-a="menu">Leave Match</button><button class="ghost-btn" data-a="close">Stay</button></div>`);
      } else {
        document.body.classList.remove('mode-supreme');
        delete document.body.dataset.atmo;
        app.ATMO = 'calm';
        app.S = null;
        const game = $('game');
        const menu = $('menu');
        if (game) game.hidden = true;
        if (menu) menu.hidden = false;
        if (m) m.hidden = true;
        sfx('ui', app.OPT.uiSfx);
      }
    } else if (a === 'menu') {
      closePromoPicker();
      if (app.MODE.online) {
        sendCancelOnline();
        clearActiveRoom();
        app.MODE.online = false;
        const chatBox = $('online-chat-box');
        if (chatBox) chatBox.hidden = true;
      }
      document.body.classList.remove('mode-supreme');
      delete document.body.dataset.atmo;
      app.ATMO = 'calm';
      app.S = null;
      const game = $('game');
      const menu = $('menu');
      if (game) game.hidden = true;
      if (menu) menu.hidden = false;
      if (m) m.hidden = true;
      sfx('ui', app.OPT.uiSfx);
    } else if (a === 'promo-cancel') {
      closePromoPicker();
      if (m && !m.hidden) closeModal();
      sfx('desel', app.OPT.uiSfx);
    } else if (a === 'share-result') {
      sfx('confirm', app.OPT.uiSfx);
      shareMatchResult();
    } else if (a === 'close') {
      closeReplay();
      saveOpponentNameIfPresent();
      saveStorage();
      closeModal();
      if (app.S) render();
    } else if (a === 'test') {
      const r = runSelfTest((state) => aiPick(state, 'w', 'hard'));
      sfx('confirm', app.OPT.uiSfx);
      openSettings(
        r.map((x) => `<div class="${x[1] ? 'ok' : 'no'}">${x[1] ? '✔' : '✘'} ${x[0]}</div>`).join('')
      );
    }
  });

  document.addEventListener(
    'pointerenter',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'BUTTON' && e.pointerType === 'mouse') {
        const now = performance.now();
        if (now - app.LAST_HOVER_SFX > 140) {
          app.LAST_HOVER_SFX = now;
          sfx('hover', app.OPT.uiSfx);
        }
      }
    },
    true
  );

  let lbSearchTimer: ReturnType<typeof setTimeout> | null = null;
  addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement | null;
    if (!target) return;
    if (target.id === 'vm') {
      AU.set('m', Number(target.value) / 100);
      saveStorage();
    } else if (target.id === 'vs') {
      AU.set('s', Number(target.value) / 100);
      saveStorage();
    } else if (target.id === 'lb-q') {
      app.LB_QUERY = target.value;
      if (lbSearchTimer !== null) clearTimeout(lbSearchTimer);
      lbSearchTimer = setTimeout(() => {
        void refreshLeaderboardBody();
      }, 250);
    }
  });

  addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement | null;
    if (target && (target.id === 'vm' || target.id === 'vs')) {
      AU.init();
      sfx('move', app.OPT.uiSfx);
    }
  });

  addEventListener('keydown', (e) => {
    const mEl = $('m');
    // Fast keyboard promotion shortcuts: Q / R / B / N (Esc cancels)
    if (app.PENDING_PROMO) {
      const keyUp = e.key.toUpperCase();
      if (isPromoPiece(keyUp)) {
        const { c, from, to } = app.PENDING_PROMO;
        closePromoPicker();
        if (mEl) mEl.hidden = true;
        execMove(c, from, to, keyUp, false);
        e.preventDefault();
        return;
      }
      if (isReplayOpen() && mEl && !mEl.hidden) {
      if (e.key === 'ArrowLeft') {
        replayStepBy(-1);
        e.preventDefault();
        return;
      }
      if (e.key === 'ArrowRight') {
        replayStepBy(1);
        e.preventDefault();
        return;
      }
      if (e.key === 'Home') {
        replayGoTo(0);
        e.preventDefault();
        return;
      }
      if (e.key === 'End') {
        replayGoTo(999999);
        e.preventDefault();
        return;
      }
      if (e.key === ' ') {
        replayTogglePlay();
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        closeReplay();
        closeModal();
        e.preventDefault();
        return;
      }
    }
    if (e.key === 'Escape') {
        closePromoPicker();
        if (mEl && !mEl.hidden) closeModal();
        sfx('desel', app.OPT.uiSfx);
        e.preventDefault();
        return;
      }
    }
    if (isReplayOpen() && mEl && !mEl.hidden) {
      if (e.key === 'ArrowLeft') {
        replayStepBy(-1);
        e.preventDefault();
        return;
      }
      if (e.key === 'ArrowRight') {
        replayStepBy(1);
        e.preventDefault();
        return;
      }
      if (e.key === 'Home') {
        replayGoTo(0);
        e.preventDefault();
        return;
      }
      if (e.key === 'End') {
        replayGoTo(999999);
        e.preventDefault();
        return;
      }
      if (e.key === ' ') {
        replayTogglePlay();
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        closeReplay();
        closeModal();
        e.preventDefault();
        return;
      }
    }
    if (e.key === 'Escape') {
      if (mEl && !mEl.hidden && !app.PENDING_PROMO) {
        closeModal();
        return;
      }
      if (app.S && !app.PENDING_PROMO) {
        for (const c of ['w', 'b'] as const) {
          if (app.Q[c].length) cancelPremove(c);
        }
        app.S.sel.w = null;
        app.S.sel.b = null;
        render();
      }
    } else if (
      (e.key === 'f' || e.key === 'F') &&
      app.S &&
      mEl?.hidden &&
      (document.activeElement?.tagName ?? '') !== 'INPUT'
    ) {
      app.FLIP = !app.FLIP;
      sfx('ui', app.OPT.uiSfx);
      render();
    }
  });
}

function updateConnChip(st: ConnStatus): void {
  const dot = $('conn-dot');
  const lbl = $('conn-label');
  if (dot) {
    dot.style.background =
      st === 'connected' ? 'var(--ok)' : st === 'offline' ? '#a68d70' : 'var(--gold)';
    dot.style.boxShadow =
      st === 'connected' ? '0 0 8px var(--ok)' : 'none';
  }
  if (lbl) {
    lbl.textContent =
      st === 'connected'
        ? isGuestSession()
          ? 'ONLINE · GUEST'
          : 'ONLINE · GOOGLE'
        : st === 'connecting' || st === 'reconnecting'
          ? 'CONNECTING...'
          : 'LOCAL / OFFLINE';
  }
}

/* Boot */
loadStorage();
applyVisualPrefs();
const authHash = consumeAuthHashFromUrl();
if (authHash.error) toast(`Sign-in note: ${authHash.error}`);
if (authHash.token) toast('Signed in with Google!');

setOnlineCallbacks({
  onConnChange(st) {
    updateConnChip(st);
    refreshOnlineLobbyIfOpen();
  },
  onAuthUpdate() {
    updateMenuProfilePill();
    updateConnChip('connected');
  },
  onQueued() {
    openOnlineLobby({ queued: true });
  },
  onRoomCreated(info) {
    openOnlineLobby({ roomCode: info.code });
  },
  onState(msg) {
    applyOnlineState(msg);
  },
  onReject(msg) {
    if (msg.why === 'cooldown') say('Still on cooldown!');
    else if (msg.why === 'recovering') say('Piece is recovering from capture!');
    else if (msg.why === 'frozen') say('FROZEN during Checkmate Freeze!');
    else if (msg.why === 'illegal') {
      sfx('returnSnap', app.OPT.uiSfx);
      say('Illegal move');
    }
  },
  onChat(msg) {
    appendMatchChat(msg);
  },
  onOver(msg) {
    handleOnlineOver(msg);
  },
  onOppStatus(online, graceMs) {
    app.MODE.oppOnline = online;
    toast(
      online
        ? 'Opponent reconnected!'
        : `Opponent disconnected (${Math.round((graceMs || 60000) / 1000)}s grace)`
    );
    render();
  },
  onRematchOffer() {
    app.MODE.rematchOffered = true;
    toast('Opponent offered a rematch!');
  },
  onDm(msg) {
    handleIncomingDm(msg.fromId, msg.fromName, msg.message as DmEntry);
  },
  onFriendInvite(inv) {
    showIncomingInviteToast(inv);
  },
  onFriendInviteDeclined() {
    toast('Friend declined your match challenge.');
  },
  onError(err) {
    toast(err);
  },
});

const heroEl = $('menu-hero');
if (heroEl) {
  heroEl.innerHTML = (['K', 'Q', 'R', 'B', 'N', 'P'] as const)
    .map((t, i) => `<span class="p ${i % 2 ? 'b' : 'w'}">${pc(t)}</span>`)
    .join('');
}
updateMenuProfilePill();
updateMissionBadge();
void syncServerDay();
bindBoardControls();
bindGlobalEvents();
setInterval(aiStep, 100);
tick();

// Auto-connect to multiplayer server silently in the background (and handle ?room=CODE invite links)
void connectOnline().then((ok) => {
  if (!ok) {
    updateConnChip('offline');
    return;
  }
  const params = new URLSearchParams(window.location.search);
  const joinCode = (params.get('room') || params.get('join') || '').trim().toUpperCase();
  if (joinCode.length >= 4) {
    sendJoinRoom(joinCode);
    try {
      window.history.replaceState(null, document.title, window.location.pathname);
    } catch {
      // ignore
    }
  }
});
