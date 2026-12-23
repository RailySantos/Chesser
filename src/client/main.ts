import './styles.css';
import { resolveSupremeFreezeEnd, runSelfTest, sqn } from '../shared/engine';
import { captureReplayFrame } from '../shared/replay';
import { isAvatarId, isPromoPiece, type Color, type GameMode } from '../shared/types';
import { aiPick } from './ai';
import { AU, sfx, type SfxName } from './audio';
import { BGM } from './music';
import {
  aiStep,
  applyOnlineState,
  bindBoardControls,
  cancelPremove,
  execMove,
  finishLocalGame,
  handleOnlineOver,
  returnToMainMenu,
  rollbackOptimisticMove,
  setGameLoopHook,
  startMatch,
} from './controls';
import { pc } from './data';
import {
  closeModal,
  closePromoPicker,
  getSupremeTarget,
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
  setSettingsTab,
  setSetupMode,
  setSupremeTarget,
  shareMatchResult,
  updateMenuProfilePill,
  type SettingsTab,
  type SetupMode,
  type SupremeTarget,
} from './modals';
import {
  applyNativeAuthToken,
  connectOnline,
  consumeAuthHashFromUrl,
  ensureServerIdentity,
  getAuthBody,
  getAuthHeaders,
  getConnStatus,
  getPingMs,
  isGuestSession,
  isOnlineConnected,
  sendCreateRoom,
  sendJoinRoom,
  sendOnlineRematch,
  sendOnlineResign,
  sendQueue,
  setOnlineCallbacks,
  type ConnStatus,
} from './net';
import {
  appendMatchChat,
  handleIncomingDm,
  onlinePrefs,
  openAccountModal,
  openDmModal,
  openOnlineLobby,
  refreshOnlineLobbyIfOpen,
  sendFriendChallenge,
  setOnlinePref,
  showIncomingInviteToast,
  type DmEntry,
} from './online-ui';
import {
  closeDailyPuzzle,
  initDailyPuzzleMenuBadge,
  isDailyPuzzleOpen,
  openDailyPuzzle,
} from './puzzle';
import {
  flashBoard,
  getRecDomEntry,
  getSquareEl,
  getTickDomCache,
  render,
  renderSelectionOnly,
} from './render';
import { app, $, applyVisualPrefs, cardElFor, fmtTime, say, toast } from './state';
import { loadStorage, saveProfile, saveSettings } from './storage';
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
import type {
  AnimMode,
  BoardOrientationPref,
  BoardTheme,
  Difficulty,
  PieceTheme,
  ThreatMode,
} from './types';

/* ============================================================================
   ON-DEMAND 60FPS GAME LOOP (0% IDLE CPU ON MAIN MENU, ZERO PER-FRAME QUERIES)
   ============================================================================ */
let rafId = 0;
let lastAiPoll = 0;
let lastFrameTs = 0;
let fpsFrames = 0;
let fpsAccumMs = 0;
let lowFpsStreak = 0;
const recDashCache = new Map<number, string>();
const lastBarScale: Record<Color, number> = { w: -1, b: -1 };
const lastBarBg: Record<Color, string> = { w: '', b: '' };
const lastCardState: Record<Color, string> = { w: '', b: '' };

function resetTickState(): void {
  lastBarScale.w = -1;
  lastBarScale.b = -1;
  lastBarBg.w = '';
  lastBarBg.b = '';
  lastCardState.w = '';
  lastCardState.b = '';
  lastAiPoll = 0;
  lastFrameTs = 0;
  fpsFrames = 0;
  fpsAccumMs = 0;
  lowFpsStreak = 0;
  recDashCache.clear();
}

export function stopGameLoop(): void {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  resetTickState();
}

export function ensureGameLoop(): void {
  if (rafId || !app.S) return;
  resetTickState();
  rafId = requestAnimationFrame(tick);
}

function tick(): void {
  const S = app.S;
  if (!S) {
    rafId = 0;
    return;
  }

  const now = performance.now();

  // Lightweight 60 FPS frame-time telemetry + automatic graceful degradation on very slow phones
  if (lastFrameTs > 0) {
    const dt = now - lastFrameTs;
    if (dt > 0 && dt < 250) {
      fpsFrames += 1;
      fpsAccumMs += dt;
      if (fpsAccumMs >= 1000) {
        const avgMs = fpsAccumMs / fpsFrames;
        const fps = Math.min(120, Math.round(1000 / Math.max(1, avgMs)));
        const gameEl = $('game');
        if (gameEl) {
          gameEl.dataset.fps = String(fps);
          gameEl.dataset.framems = avgMs.toFixed(1);
        }
        if (fps < 38) {
          lowFpsStreak += 1;
          if (lowFpsStreak >= 3) document.body.classList.add('perf-lite');
        } else if (fps >= 52) {
          lowFpsStreak = 0;
          document.body.classList.remove('perf-lite');
        }
        fpsFrames = 0;
        fpsAccumMs = 0;
      }
    }
  }
  lastFrameTs = now;

  const dom = getTickDomCache();
  const promoPaused = app.PENDING_PROMO !== null;

  // Drive AI inside the active match loop (throttled ~60ms, zero background setInterval on menus!)
  if (S.status === 'play' && app.MODE.ai && !app.MODE.online && now - lastAiPoll >= 60) {
    lastAiPoll = now;
    aiStep();
  }

  if (S.status === 'play' && !app.MODE.online && S.mode === 'supreme' && S.supreme?.freeze) {
    const fz = S.supreme.freeze;
    const fzLeft = Math.max(0, fz.until - now);
    if (dom.supTime) {
      const nextSec = `${(fzLeft / 1000).toFixed(1)}s`;
      if (dom.supTime.textContent !== nextSec) dom.supTime.textContent = nextSec;
    }
    if (dom.supFill) {
      const scale = Math.max(0, Math.min(1, fzLeft / fz.durMs));
      dom.supFill.style.transform = `scaleX(${scale.toFixed(3)})`;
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
        flashBoard('#f3cd63', 680);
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

  if (S.status === 'play' && !promoPaused && dom.timer) {
    const ft = fmtTime(now - S.t0);
    if (dom.timer.textContent !== ft) dom.timer.textContent = ft;
  }

  for (const c of ['w', 'b'] as const) {
    const e = c === 'w' ? dom.stW : dom.stB;
    const bar = c === 'w' ? dom.barW : dom.barB;
    const l = Math.max(0, S.ready[c] - now);
    const isFrozenSide =
      !!S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;

    if (e) {
      const t = isFrozenSide
        ? `FROZEN ${((S.supreme!.freeze!.until - now) / 1000).toFixed(1)}s`
        : l > 0
          ? `COOLDOWN ${(l / 1000).toFixed(1)}s`
          : 'READY';
      if (e.textContent !== t) e.textContent = t;
      const nextCls = `st ${isFrozenSide ? 'fz' : l > 0 ? 'cd' : 'rdy'}`;
      if (e.className !== nextCls) e.className = nextCls;
    }

    if (bar) {
      const rawScale = isFrozenSide ? 1 : l > 0 ? Math.max(0, 1 - l / S.cd) : 1;
      const quantized = Math.round(rawScale * 200) / 200;
      if (quantized !== lastBarScale[c]) {
        lastBarScale[c] = quantized;
        bar.style.transform = `scaleX(${quantized})`;
      }
      const nextBg = isFrozenSide ? '#68c8ff' : l > 0 ? 'var(--cap)' : 'var(--ok)';
      if (nextBg !== lastBarBg[c]) {
        lastBarBg[c] = nextBg;
        bar.style.background = nextBg;
      }
    }

    if (l <= 0 && !app.RD[c]) {
      app.RD[c] = 1;
      const cardEl = cardElFor(c);
      if (cardEl && app.OPT.anim === 'full' && !document.body.classList.contains('perf-lite')) {
        cardEl.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.016)', offset: 0.4 }, { transform: 'scale(1)' }],
          { duration: 220, easing: 'ease-out' }
        );
      }
    }
    if (l > 0) app.RD[c] = 0;

    const cardKey = `${S.status === 'play' ? 1 : 0}|${isFrozenSide ? 1 : 0}|${l > 0 ? 1 : 0}`;
    if (cardKey !== lastCardState[c]) {
      lastCardState[c] = cardKey;
      const stateCard = cardElFor(c);
      if (stateCard) {
        stateCard.classList.toggle('card-cd', !isFrozenSide && l > 0 && S.status === 'play');
        stateCard.classList.toggle('card-rdy', !isFrozenSide && l <= 0 && S.status === 'play');
        stateCard.classList.toggle('is-frozen', isFrozenSide && S.status === 'play');
      }
    }

    if (S.status === 'play' && !promoPaused && !isFrozenSide && l <= 0 && app.Q[c].length > 0) {
      const next = app.Q[c][0];
      if (next && (S.rec[next.from] || 0) <= now) {
        app.Q[c].shift();
        const ok = execMove(c, next.from, next.to, next.promo || 'Q', true);
        if (!ok && app.Q[c].length > 0) {
          app.Q[c] = [];
          render();
        }
      }
    }
  }

  let recFinished = false;
  let hasAnyRec = false;
  for (const k in S.rec) {
    hasAnyRec = true;
    const sq = Number(k);
    const left = S.rec[sq] - now;
    if (left <= 0) {
      delete S.rec[sq];
      recDashCache.delete(sq);
      recFinished = true;
      sfx('recEnd', app.OPT.uiSfx);
      const sqEl = getSquareEl(sq);
      if (sqEl && app.OPT.anim !== 'off') {
        sqEl.insertAdjacentHTML('beforeend', '<i class="fx ring blue"></i>');
        setTimeout(() => {
          sqEl.querySelectorAll('.fx.blue').forEach((n) => n.remove());
        }, 550);
      }
    } else {
      const entry = getRecDomEntry(sq);
      if (entry?.fg) {
        const dash = 251.2;
        const pct = Math.max(0, Math.min(1, left / S.rcd));
        const offStr = (Math.round(dash * (1 - pct) * 2) / 2).toFixed(1);
        if (recDashCache.get(sq) !== offStr) {
          recDashCache.set(sq, offStr);
          entry.fg.setAttribute('stroke-dashoffset', offStr);
        }
      }
      if (entry?.rt) {
        const nextTxt = (left / 1000).toFixed(1) + 's';
        if (entry.rt.textContent !== nextTxt) entry.rt.textContent = nextTxt;
      }
    }
  }
  if (recFinished) render();

  // Pause rAF automatically once a match is over and all recovery animations have settled
  if (S.status === 'over' && !hasAnyRec) {
    rafId = 0;
    return;
  }
  rafId = requestAnimationFrame(tick);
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

async function savePlayerProfile(
  inputId: string,
  statusId: string,
  closeAfter: boolean
): Promise<void> {
  const nm = $<HTMLInputElement>(inputId);
  const statusEl = $(statusId);
  const setStatus = (msg: string, isErr = false): void => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.classList.toggle('is-err', isErr);
  };

  if (nm) {
    const cleaned = nm.value.trim().slice(0, 16);
    if (!cleaned) {
      setStatus('Please enter a username (1–16 characters).', true);
      sfx('deny', app.OPT.uiSfx);
      nm.focus();
      return;
    }
    app.PROF.name = cleaned;
    nm.value = cleaned;
  }

  if (app.MODE.ai === 'w') app.P.b = app.PROF.name;
  else if (!app.MODE.online) app.P.w = app.PROF.name;
  else if (app.MODE.myColor) app.P[app.MODE.myColor] = app.PROF.name;

  saveProfile();
  updateMenuProfilePill();
  if (app.S) render();
  setStatus('Saving...');

  try {
    if (!app.PROF.id) {
      await ensureServerIdentity();
    }
    if (app.PROF.id) {
      const resp = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          ...getAuthBody(),
          name: app.PROF.name,
          avatar: app.PROF.avatar,
          missionsJson: app.PROF.missions,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        setStatus(errData.error || 'Could not save to server.', true);
        sfx('deny', app.OPT.uiSfx);
        toast('Could not save username to server.');
        return;
      }
      const data = (await resp.json().catch(() => ({}))) as { name?: string };
      if (data.name) {
        app.PROF.name = data.name;
        if (nm) nm.value = data.name;
        if (app.MODE.online && app.MODE.myColor) app.P[app.MODE.myColor] = data.name;
        saveProfile();
        updateMenuProfilePill();
        if (app.S) render();
      }
      setStatus('Username saved!');
      sfx('confirm', app.OPT.uiSfx);
      toast('Username saved!');
    } else {
      setStatus('Saved locally (offline).');
      sfx('confirm', app.OPT.uiSfx);
      toast('Profile saved locally!');
    }
    if (closeAfter) closeModal();
  } catch {
    setStatus('Saved locally (server offline).');
    sfx('confirm', app.OPT.uiSfx);
    toast('Saved locally (offline).');
    if (closeAfter) closeModal();
  }
}

function bindGlobalEvents(): void {
  const m = $('m');
  m?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.id === 'm' && !app.PENDING_PROMO) {
      closeReplay();
      saveOpponentNameIfPresent();
      saveSettings();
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

    if (t.dataset.setupMode) {
      setSetupMode(t.dataset.setupMode as SetupMode);
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupOlMode) {
      setOnlinePref('mode', t.dataset.setupOlMode as GameMode);
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupOlRanked !== undefined) {
      setOnlinePref('ranked', t.dataset.setupOlRanked === '1');
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupOlCd) {
      setOnlinePref('cdMs', Number(t.dataset.setupOlCd));
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupSupTarget) {
      setSupremeTarget(t.dataset.setupSupTarget as SupremeTarget);
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupCd) {
      const cdVal = Number(t.dataset.setupCd);
      if (getSupremeTarget() === 'online') {
        setOnlinePref('cdMs', cdVal);
      } else {
        app.CD = cdVal;
        if (app.S) app.S.cd = cdVal;
        saveSettings();
      }
      sfx('tab', app.OPT.uiSfx);
      openSetup();
      return;
    }

    if (t.dataset.setupLaunch) {
      const launch = t.dataset.setupLaunch;
      if (launch === 'online-find') {
        void (async () => {
          if (app.S && app.S.status === 'over') returnToMainMenu();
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
        return;
      }
      if (launch === 'online-create') {
        void (async () => {
          if (app.S && app.S.status === 'over') returnToMainMenu();
          if (!isOnlineConnected()) {
            const ok = await connectOnline();
            if (!ok) {
              toast('Could not connect to online server.');
              return;
            }
          }
          sendCreateRoom(onlinePrefs.mode, onlinePrefs.cdMs, onlinePrefs.ranked);
        })();
        return;
      }
      if (launch === 'supreme') {
        const supTarget = getSupremeTarget();
        if (supTarget === 'online') {
          setOnlinePref('mode', 'supreme');
          void (async () => {
            if (app.S && app.S.status === 'over') returnToMainMenu();
            if (!isOnlineConnected()) {
              const ok = await connectOnline();
              if (!ok) {
                toast('Could not connect to online server.');
                return;
              }
            }
            sendQueue('supreme', onlinePrefs.cdMs, onlinePrefs.ranked);
            openOnlineLobby({ queued: true });
          })();
          return;
        }
        app.SET.gameMode = 'supreme';
        app.SET.vs = supTarget === 'ai' ? 1 : 0;
        saveSettings();
        startMatch();
        return;
      }
      if (launch === 'ai') {
        app.SET.gameMode = 'classic';
        app.SET.vs = 1;
        saveSettings();
        startMatch();
        return;
      }
      if (launch === 'local') {
        app.SET.vs = 0;
        saveSettings();
        startMatch();
        return;
      }
    }

    if (t.dataset.settab) {
      saveOpponentNameIfPresent();
      setSettingsTab(t.dataset.settab as SettingsTab);
      sfx('tab', app.OPT.uiSfx);
      openSettings();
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
        saveProfile();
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
      saveProfile();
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
      else if (k === 'moveTrail') app.OPT.moveTrail = v === 'true';
      else if (k === 'lastMoveHl') app.OPT.lastMoveHl = v === 'true';
      else if (k === 'coords') app.OPT.coords = v === 'true';
      else if (k === 'orientation') app.OPT.orientation = v === 'white' ? 'white' : ('auto' as BoardOrientationPref);
      else if (k === 'highContrast') app.OPT.highContrast = v === 'true';
      else if (k === 'focusMode') app.OPT.focusMode = v === 'true';
      applyVisualPrefs();
      saveSettings();
      sfx('settingChange', app.OPT.uiSfx);
      if (app.S) render();
      openSettings();
      return;
    }

    if (t.dataset.bgmToggle) {
      BGM.toggle();
      saveSettings();
      sfx('settingChange', app.OPT.uiSfx);
      openSettings();
      return;
    }

    if (t.dataset.mute) {
      AU.mute = !AU.mute;
      AU.apply();
      BGM.sync();
      saveSettings();
      sfx('settingChange', app.OPT.uiSfx);
      openSettings();
      return;
    }

    if (t.dataset.cd) {
      app.CD = Number(t.dataset.cd);
      if (app.S) app.S.cd = app.CD;
      saveSettings();
      sfx('settingChange', app.OPT.uiSfx);
      openSettings();
      return;
    }

    const a = t.dataset.a;
    if (!a) return;

    if (a === 'setup') {
      sfx('modalOpen', app.OPT.uiSfx);
      openSetup();
    } else if (a === 'toggle-music') {
      const nowOn = BGM.toggle();
      saveSettings();
      sfx('settingChange', app.OPT.uiSfx);
      toast(nowOn ? 'Cozy Background Music: ON' : 'Background Music muted');
    } else if (a === 'toggle-focus') {
      app.OPT.focusMode = !app.OPT.focusMode;
      applyVisualPrefs();
      saveSettings();
      sfx('tab', app.OPT.uiSfx);
      toast(app.OPT.focusMode ? 'Focus Mode ON (Press Z to exit)' : 'Focus Mode OFF');
    } else if (a === 'daily-puzzle') {
      sfx('modalOpen', app.OPT.uiSfx);
      void openDailyPuzzle();
    } else if (a === 'puzzle-menu') {
      closeDailyPuzzle();
    } else if (a === 'online-lobby') {
      if (app.S && app.S.status === 'over') {
        returnToMainMenu();
      }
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
      saveSettings();
      startMatch();
    } else if (a === 'quick-ai') {
      app.SET.gameMode = 'classic';
      app.SET.vs = 1;
      saveSettings();
      startMatch();
    } else if (a === 'quick-supreme') {
      app.SET.gameMode = 'supreme';
      sfx('modalOpen', app.OPT.uiSfx);
      openSetup('supreme');
    } else if (a === 'play') {
      saveSettings();
      startMatch();
    } else if (a === 'profile') {
      sfx('modalOpen', app.OPT.uiSfx);
      openProfile();
    } else if (a === 'save-prof') {
      void savePlayerProfile('prof-name', 'prof-save-status', true);
    } else if (a === 'save-prof-inline') {
      void savePlayerProfile('prof-name', 'prof-save-status', false);
    } else if (a === 'save-acc-name') {
      void savePlayerProfile('acc-name', 'acc-save-status', false);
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
        <div class="row" style="margin-top:14px"><button type="button" class="danger" data-a="resign-do">Yes, Resign</button><button type="button" class="ghost-btn" data-a="close">Keep Playing</button></div>`);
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
          <div class="row" style="margin-top:14px"><button type="button" class="danger" data-a="menu">Leave Match</button><button type="button" class="ghost-btn" data-a="close">Stay</button></div>`);
      } else {
        returnToMainMenu();
        sfx('ui', app.OPT.uiSfx);
      }
    } else if (a === 'menu') {
      returnToMainMenu();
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
      saveSettings();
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
      if (!app.OPT.uiSfx || e.pointerType !== 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'BUTTON') {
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
      BGM.sync();
      const lbl = $('pct-vm');
      if (lbl) lbl.textContent = `${target.value}%`;
      saveSettings();
    } else if (target.id === 'vs') {
      AU.set('s', Number(target.value) / 100);
      const lbl = $('pct-vs');
      if (lbl) lbl.textContent = `${target.value}%`;
      saveSettings();
    } else if (target.id === 'vb') {
      AU.set('bgmVol', Number(target.value) / 100);
      BGM.sync();
      const lbl = $('pct-vb');
      if (lbl) lbl.textContent = `${target.value}%`;
      saveSettings();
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
    const active = document.activeElement as HTMLElement | null;
    if (e.key === 'Enter' && active?.id === 'prof-name') {
      e.preventDefault();
      void savePlayerProfile('prof-name', 'prof-save-status', false);
      return;
    }
    if (e.key === 'Enter' && active?.id === 'acc-name') {
      e.preventDefault();
      void savePlayerProfile('acc-name', 'acc-save-status', false);
      return;
    }

    const mEl = $('m');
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
      if (isDailyPuzzleOpen()) {
        closeDailyPuzzle();
        return;
      }
      if (app.S && !app.PENDING_PROMO) {
        let hadQ = false;
        for (const c of ['w', 'b'] as const) {
          if (app.Q[c].length) {
            hadQ = true;
            cancelPremove(c);
          }
        }
        app.S.sel.w = null;
        app.S.sel.b = null;
        if (!hadQ) renderSelectionOnly();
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
    } else if (
      (e.key === 'z' || e.key === 'Z') &&
      app.S &&
      mEl?.hidden &&
      (document.activeElement?.tagName ?? '') !== 'INPUT'
    ) {
      app.OPT.focusMode = !app.OPT.focusMode;
      applyVisualPrefs();
      saveSettings();
      sfx('tab', app.OPT.uiSfx);
      toast(app.OPT.focusMode ? 'Focus Mode ON (Press Z to exit)' : 'Focus Mode OFF');
    }
  });
}

function updateMatchNetPill(): void {
  const pill = $('match-net-pill');
  if (!pill) return;
  if (!app.MODE.online) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  const st = getConnStatus();
  const ms = getPingMs();
  pill.classList.remove('is-ok', 'is-warn', 'is-bad');
  if (st === 'connected') {
    const isSlow = ms !== null && ms >= 220;
    pill.classList.add(isSlow ? 'is-warn' : 'is-ok');
    pill.innerHTML = `<i class="net-dot"></i>${ms !== null ? `${ms}ms` : 'Online'}`;
    pill.title = ms !== null ? `Connected to Chesser server (${ms}ms latency)` : 'Connected to Chesser server';
  } else if (st === 'reconnecting' || st === 'connecting') {
    pill.classList.add('is-warn');
    pill.innerHTML = `<i class="net-dot"></i>Reconnecting…`;
    pill.title = 'Reconnecting to Chesser server...';
  } else {
    pill.classList.add('is-bad');
    pill.innerHTML = `<i class="net-dot"></i>Offline`;
    pill.title = 'Disconnected from Chesser server';
  }
}

function updateConnChip(st: ConnStatus): void {
  const dot = $('conn-dot');
  const lbl = $('conn-label');
  if (dot) {
    dot.style.background =
      st === 'connected' ? '#6BC978' : st === 'offline' ? '#B39B84' : '#DFBA78';
    dot.style.boxShadow =
      st === 'connected' ? '0 0 8px #6BC978AA' : 'none';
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
  updateMatchNetPill();
}

/* Boot */
loadStorage();
applyVisualPrefs();
const authHash = consumeAuthHashFromUrl();
if (authHash.error) toast(`Sign-in note: ${authHash.error}`);
if (authHash.token) toast('Signed in with Google!');

setGameLoopHook((run) => {
  if (run) ensureGameLoop();
  else stopGameLoop();
});

setOnlineCallbacks({
  onConnChange(st) {
    updateConnChip(st);
    refreshOnlineLobbyIfOpen();
  },
  onPingUpdate() {
    updateMatchNetPill();
  },
  onAuthUpdate() {
    updateMenuProfilePill();
    updateConnChip('connected');
    void initDailyPuzzleMenuBadge();
  },
  onQueued() {
    openOnlineLobby({ queued: true });
  },
  onRoomCreated(info) {
    openOnlineLobby({ roomCode: info.code });
  },
  onState(msg) {
    applyOnlineState(msg);
    updateMatchNetPill();
  },
  onReject(msg) {
    rollbackOptimisticMove(msg.clientMoveId);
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
function updateMusicFab(): void {
  const btn = $('music-fab');
  if (!btn) return;
  const active = BGM.isEnabled();
  const playing = BGM.isPlaying();
  btn.classList.toggle('is-on', active);
  btn.classList.toggle('is-off', !active);
  btn.setAttribute('aria-pressed', String(active));
  btn.dataset.playing = playing ? '1' : '0';
  btn.textContent = active ? '♪' : '♪';
  btn.title = AU.mute
    ? 'All Audio is Muted (open Settings -> Audio to unmute)'
    : active
      ? 'Cozy Background Music: ON (Click to mute)'
      : 'Cozy Background Music: OFF (Click to turn on)';
}

updateMenuProfilePill();
updateMissionBadge();
BGM.subscribe(updateMusicFab);
BGM.bootstrap();
updateMusicFab();
void initDailyPuzzleMenuBadge();
void syncServerDay();
bindBoardControls();
bindGlobalEvents();

// Android APK native bridge: handles hardware Back button & Chrome Custom Tab Google Sign-In callback
type ChesserNativeWindow = Window & {
  __chesserAndroidBack?: () => boolean;
  __chesserApplyAuthHash?: (hash: string) => void;
};
const nativeWin = window as ChesserNativeWindow;
nativeWin.__chesserAndroidBack = (): boolean => {
  const mEl = $('m');
  if (mEl && !mEl.hidden && !app.PENDING_PROMO) {
    closeReplay();
    saveOpponentNameIfPresent();
    saveSettings();
    closeModal();
    if (app.S) render();
    return true;
  }
  if (isDailyPuzzleOpen()) {
    closeDailyPuzzle();
    return true;
  }
  const gameEl = $('game');
  if (gameEl && !gameEl.hidden) {
    if (app.S && app.S.status === 'play' && app.S.hist.length > 0) {
      sfx('modalOpen', app.OPT.uiSfx);
      modal(`<h2>Return to Main Menu?</h2><p>Your current match is still in progress and will be ended.</p>
        <div class="row" style="margin-top:14px"><button type="button" class="danger" data-a="menu">Leave Match</button><button type="button" class="ghost-btn" data-a="close">Stay</button></div>`);
    } else {
      returnToMainMenu();
      sfx('ui', app.OPT.uiSfx);
    }
    return true;
  }
  return false;
};
nativeWin.__chesserApplyAuthHash = (rawHash: string): void => {
  const cleaned = String(rawHash || '').replace(/^#/, '');
  const p = new URLSearchParams(cleaned);
  const tok = p.get('auth_token');
  const err = p.get('auth_error');
  if (tok) {
    applyNativeAuthToken(tok);
    toast('Signed in with Google!');
  } else if (err) {
    toast(`Google Sign-In failed (${err}).`);
  }
};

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
