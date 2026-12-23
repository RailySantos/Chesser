import { evaluateAtmosphere, getAtmosphereInfo } from '../shared/atmosphere';
import { freshCombos, getComboInfo, recordComboMove } from '../shared/combo';
import { fresh, freezeDurationForCd, legal, sqn, tryMove } from '../shared/engine';
import {
  captureReplayFrame,
  createInitialReplayFrame,
  type MatchReplayRecord,
  type ReplayEventTag,
} from '../shared/replay';
import { NM, type Color, type GameState, type PromoPiece } from '../shared/types';
import { aiPick } from './ai';
import type { AiWorkerRequest, AiWorkerResponse } from './ai.worker';
import { calcMaterial } from './analysis';
import { AU, playComboSfx, sfx } from './audio';
import { recordMatchMissions } from './missions';
import {
  closePromoPicker,
  openPromoPicker,
  showMatchSummary,
  showOnlineMatchSummary,
  updateMenuProfilePill,
} from './modals';
import { leaveOnlineMatch, sendOnlineMove, type OverMsg, type StateMsg } from './net';
import { resetMatchChat } from './online-ui';
import { MAX_PREMOVES, projectQueue } from './premove';
import {
  fxMove,
  getSquareEl,
  render,
  renderSelectionOnly,
  resetRenderCaches,
  showComboCallout,
} from './render';
import { app, $, canInteractSide, cardElFor, say, setInMatchLayout } from './state';
import { saveStorage } from './storage';

/* ============================================================================
   ON-DEMAND GAME LOOP HOOK (0% IDLE CPU ON MAIN MENU)
   ============================================================================ */
let gameLoopHook: ((running: boolean) => void) | null = null;

export function setGameLoopHook(fn: (running: boolean) => void): void {
  gameLoopHook = fn;
}

/* ============================================================================
   OFF-MAIN-THREAD AI WEB WORKER RUNNER (0ms UI BLOCKING ON MEDIUM / HARD)
   ============================================================================ */
let aiWorker: Worker | null = null;
let aiWorkerBroken = false;
let aiReqSeq = 0;
let aiBusy = false;

function getAiWorker(): Worker | null {
  if (aiWorkerBroken || typeof Worker === 'undefined') return null;
  if (aiWorker) return aiWorker;
  try {
    const w = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<AiWorkerResponse>) => {
      const { reqId, move } = e.data;
      if (reqId !== aiReqSeq) return;
      aiBusy = false;
      const S = app.S;
      const m = $('m');
      if (!move || !S || S.status !== 'play' || app.MODE.online || !app.MODE.ai || (m && !m.hidden)) {
        return;
      }
      execMove(app.MODE.ai, move[0], move[1], 'Q', false);
    };
    w.onerror = () => {
      aiWorkerBroken = true;
      aiBusy = false;
      try {
        w.terminate();
      } catch {
        // ignore
      }
      aiWorker = null;
    };
    aiWorker = w;
    return w;
  } catch {
    aiWorkerBroken = true;
    return null;
  }
}

/* ============================================================================
   OPTIMISTIC ONLINE MOVE PREDICTION + SAFE AUTHORITATIVE ROLLBACK
   ============================================================================ */
interface OptimisticBackup {
  b: GameState['b'];
  rights: GameState['rights'];
  ep: GameState['ep'];
  ready: Record<Color, number>;
  rec: Record<number, number>;
  cap: GameState['cap'];
  histLen: number;
  check: Record<Color, boolean>;
  checks: Record<Color, number>;
  last: number[];
  status: GameState['status'];
  winner: GameState['winner'];
  why: GameState['why'];
}

interface OptimisticPending {
  moveId: string;
  c: Color;
  from: number;
  to: number;
  backup: OptimisticBackup;
}

let optimisticPending: OptimisticPending | null = null;

export function rollbackOptimisticMove(clientMoveId?: string): void {
  if (!optimisticPending || !app.S) return;
  if (clientMoveId && optimisticPending.moveId !== clientMoveId) return;

  const S = app.S;
  const bk = optimisticPending.backup;
  S.b = bk.b;
  S.rights = bk.rights;
  S.ep = bk.ep;
  S.ready = bk.ready;
  S.rec = bk.rec;
  S.cap = bk.cap;
  S.hist.length = bk.histLen;
  S.check = bk.check;
  S.checks = bk.checks;
  S.last = bk.last;
  S.status = bk.status;
  S.winner = bk.winner;
  S.why = bk.why;

  optimisticPending = null;
  app.AN = {};
  render();
}

export function isPromoMove(c: Color, from: number, to: number): boolean {
  const p = app.S?.b[from];
  return !!(p && p[0] === c && p[1] === 'P' && (to < 8 || to > 55));
}

export function queuePremove(
  c: Color,
  from: number,
  to: number,
  promo: PromoPiece = 'Q'
): void {
  const S = app.S;
  if (!S || S.status !== 'play') return;
  if (app.Q[c].length >= MAX_PREMOVES) {
    sfx('deny', app.OPT.uiSfx);
    say(`${app.P[c]}: max ${MAX_PREMOVES} premoves queued`);
    return;
  }
  app.Q[c].push({ from, to, promo });
  S.sel[c] = null;
  sfx('premoveQueue', app.OPT.uiSfx);
  const now = performance.now();
  const waitMs = Math.max(0, (S.ready[c] || 0) - now, (S.rec[from] || 0) - now);
  const cardEl = cardElFor(c);
  if (cardEl && app.OPT.anim !== 'off') {
    cardEl.animate(
      [
        { transform: 'translate3d(0,0,0)' },
        { transform: 'translate3d(-5px,0,0)', offset: 0.25 },
        { transform: 'translate3d(5px,0,0)', offset: 0.75 },
        { transform: 'translate3d(0,0,0)' },
      ],
      { duration: 220, easing: 'ease-out' }
    );
  }
  const idx = app.Q[c].length;
  say(
    `${app.P[c]}: premove #${idx} queued (${sqn(from).toUpperCase()} → ${sqn(to).toUpperCase()}${waitMs > 0 ? ' · ' + (waitMs / 1000).toFixed(1) + 's' : ''})`
  );
  render();
}

export function cancelPremove(c: Color, silent = false): void {
  if (!app.Q[c].length) return;
  app.Q[c] = [];
  if (!silent) {
    sfx('premoveCancel', app.OPT.uiSfx);
    say(`${app.P[c]}: premove queue cleared`);
  }
  render();
}

export function execMove(
  c: Color,
  from: number,
  to: number,
  promo: PromoPiece = 'Q',
  wasPremove = false
): boolean {
  const S = app.S;
  if (!S || S.status !== 'play') return false;

  if (app.MODE.online) {
    if (app.MODE.myColor !== c) return false;
    S.sel[c] = null;
    const moveId = sendOnlineMove(from, to, promo);
    if (!moveId) return false;
    if (wasPremove) sfx('premoveExec', app.OPT.uiSfx);

    const now = performance.now();
    const isFrozen =
      !!S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;
    if (!optimisticPending && !isFrozen && now >= S.ready[c] && (S.rec[from] || 0) <= now) {
      const backup: OptimisticBackup = {
        b: S.b.slice(),
        rights: { ...S.rights },
        ep: S.ep,
        ready: { ...S.ready },
        rec: { ...S.rec },
        cap: { w: S.cap.w.slice(), b: S.cap.b.slice() },
        histLen: S.hist.length,
        check: { ...S.check },
        checks: { ...S.checks },
        last: S.last.slice(),
        status: S.status,
        winner: S.winner,
        why: S.why,
      };
      const prevCheck = { ...S.check };
      const res = tryMove(S, c, from, to, now, promo);
      if (res.ok) {
        optimisticPending = { moveId, c, from, to, backup };
        fxMove(c, from, to, prevCheck, wasPremove);
        render();
        return true;
      }
    }
    renderSelectionOnly();
    return true;
  }

  const hadFreeze = !!S.supreme?.freeze;
  const c0: Record<Color, boolean> = { ...S.check };
  const now = performance.now();
  const r = tryMove(S, c, from, to, now, promo);
  if (!r.ok) {
    if (r.why === 'frozen') {
      sfx('deny', app.OPT.uiSfx);
      say(`${app.P[c]} is FROZEN during Checkmate Freeze!`);
      return false;
    }
    if (wasPremove) {
      sfx('premoveCancel', app.OPT.uiSfx);
      say(`${app.P[c]}: queued premove became illegal`);
    }
    return false;
  }
  if (wasPremove) sfx('premoveExec', app.OPT.uiSfx);
  const mySide: Color = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : 'w';
  const curMat = calcMaterial(S);
  const myDiff = mySide === 'w' ? curMat.diff : -curMat.diff;
  if (myDiff < app.MATCH_MIN_DIFF) app.MATCH_MIN_DIFF = myDiff;
  const lastEntry = S.hist[S.hist.length - 1];
  const comboInfo = recordComboMove(app.COMBO, c, !!lastEntry?.cap, now, S.cd);
  const totalCaps = S.cap.w.length + S.cap.b.length;
  let piecesLeft = 0;
  for (let i = 0; i < 64; i++) {
    if (S.b[i] !== null) piecesLeft++;
  }
  const nextAtmo = evaluateAtmosphere(totalCaps, piecesLeft, app.ATMO);
  if (nextAtmo !== app.ATMO) {
    app.ATMO = nextAtmo;
    document.body.dataset.atmo = nextAtmo;
    const info = getAtmosphereInfo(nextAtmo);
    say(`${info.ico} Atmosphere shifted to ${info.label.toUpperCase()}!`);
  }
  fxMove(c, from, to, c0, wasPremove);
  if (comboInfo) {
    showComboCallout(c, comboInfo);
    setTimeout(() => playComboSfx(comboInfo.count, app.OPT.uiSfx), 90);
  }
  let evTag: ReplayEventTag | undefined;
  let evText: string | undefined;
  if (!hadFreeze && S.supreme?.freeze) {
    const fz = S.supreme.freeze;
    app.Q[fz.frozen] = [];
    closePromoPicker();
    sfx('freeze', app.OPT.uiSfx);
    say(`❄ CHECKMATE FREEZE! ${app.P[fz.attacker]} gets ${(fz.durMs / 1000).toFixed(0)}s to capture!`);
    evTag = 'freeze';
    evText = `❄ ${(fz.durMs / 1000).toFixed(0)}s Checkmate Freeze — ${app.P[fz.attacker]} capture window!`;
  } else if (comboInfo) {
    evTag = 'combo';
    evText = `🔥 ${comboInfo.label} (${comboInfo.count}×) by ${app.P[c]}!`;
  } else if (lastEntry?.promo) {
    evTag = 'promo';
    evText = `♛ Promoted pawn to ${NM[lastEntry.promo]}!`;
  } else if (S.check[c === 'w' ? 'b' : 'w']) {
    evTag = 'check';
    evText = `Check on ${c === 'w' ? 'Black' : 'White'} King!`;
  }
  if ((S.status as string) === 'over') {
    evTag = 'end';
    evText = S.winner ? `${app.P[S.winner]} wins (${S.why || 'over'})` : `Draw (${S.why || 'over'})`;
  }
  if (lastEntry) {
    const mvLabel = `${c === 'w' ? 'W' : 'B'} ${NM[lastEntry.t]} ${lastEntry.from.toUpperCase()}→${lastEntry.to.toUpperCase()}${lastEntry.cap ? ' ×' + NM[lastEntry.cap] : ''}${lastEntry.promo ? ' =' + NM[lastEntry.promo] : ''}${lastEntry.castle ? ' (O-O' + (lastEntry.castle === 'Q' ? '-O' : '') + ')' : ''}`;
    app.REPLAY_FRAMES.push(
      captureReplayFrame(S, {
        step: app.REPLAY_FRAMES.length,
        now,
        kind: 'move',
        c,
        from,
        to,
        label: mvLabel,
        cap: lastEntry.cap,
        atmo: app.ATMO,
        eventTag: evTag,
        eventText: evText,
      })
    );
  }
  S.sel[c] = null;
  render();
  if ((S.status as string) === 'over') finishLocalGame();
  return true;
}

export function attemptMove(c: Color, from: number, to: number): boolean {
  const S = app.S;
  if (!S || S.status !== 'play') return false;
  const now = performance.now();
  if (S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until) {
    sfx('deny', app.OPT.uiSfx);
    say(`${app.P[c]} is FROZEN — wait for Royal Reprieve!`);
    return false;
  }
  const onCd = now < S.ready[c];
  const onRec = (S.rec[from] || 0) > now;
  const hasQueue = app.Q[c].length > 0;

  if (onCd || onRec || hasQueue) {
    const proj = projectQueue(S, c, app.Q[c]).snap;
    const isProjLeg = legal(proj, from).some((m) => m.to === to);
    if (!isProjLeg) {
      sfx('returnSnap', app.OPT.uiSfx);
      if (S.check[c] && !hasQueue) {
        say(`${app.P[c]}: king is in check — block, capture, or move the king`);
      }
      return false;
    }
    queuePremove(c, from, to, 'Q');
    return true;
  }

  const isLeg = legal(S, from).some((m) => m.to === to);
  if (!isLeg) {
    sfx('returnSnap', app.OPT.uiSfx);
    if (S.check[c]) say(`${app.P[c]}: king is in check — block, capture, or move the king`);
    return false;
  }

  if (isPromoMove(c, from, to) && canInteractSide(c) && !app.OPT.autoQueen) {
    openPromoPicker(c, to);
    app.PENDING_PROMO = { c, from, to };
    return true;
  }

  return execMove(c, from, to, 'Q', false);
}

export function aiStep(): void {
  const S = app.S;
  const m = $('m');
  if (!S || S.status !== 'play' || app.MODE.online || !app.MODE.ai || (m && !m.hidden)) return;
  if (aiBusy) return;

  const c = app.MODE.ai;
  const now = performance.now();
  if (S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until) {
    app.AI.t = 0;
    return;
  }
  if (now < S.ready[c]) {
    app.AI.t = 0;
    return;
  }
  const isFreezeAttacker = S.supreme?.freeze?.attacker === c && now < S.supreme.freeze.until;
  if (!isFreezeAttacker) {
    if (!app.AI.t) {
      app.AI.t = now + app.AI.d();
      return;
    }
    if (now < app.AI.t) return;
  }
  app.AI.t = 0;

  const worker = getAiWorker();
  if (worker) {
    aiBusy = true;
    const reqId = ++aiReqSeq;
    const req: AiWorkerRequest = {
      reqId,
      state: {
        ...S,
        b: S.b.slice(),
        rights: { ...S.rights },
        ready: { ...S.ready },
        rec: { ...S.rec },
        cap: { w: [], b: [] },
        hist: [],
        check: { ...S.check },
        checks: { ...S.checks },
        sel: { w: null, b: null },
        selAt: { w: 0, b: 0 },
        last: [],
      },
      color: c,
      lv: app.MODE.lv,
      mainNow: now,
    };
    worker.postMessage(req);
    return;
  }

  const mv = aiPick(S, c, app.MODE.lv);
  if (mv) execMove(c, mv[0], mv[1], 'Q', false);
}

let matchSessionId = 0;
let pendingSummaryTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSnapTimer: ReturnType<typeof setTimeout> | null = null;

export function cleanupMatchSession(opts?: { keepOnline?: boolean }): void {
  matchSessionId += 1;
  aiReqSeq += 1;
  aiBusy = false;
  optimisticPending = null;

  if (pendingSummaryTimer !== null) {
    clearTimeout(pendingSummaryTimer);
    pendingSummaryTimer = null;
  }
  if (pendingSnapTimer !== null) {
    clearTimeout(pendingSnapTimer);
    pendingSnapTimer = null;
  }
  if (app.DR) {
    clearDragHover(app.DR);
    app.DR.g?.remove();
    app.DR = null;
  }
  document.body.classList.remove('is-dragging');
  document.querySelectorAll('.drag, .fly-cap').forEach((el) => el.remove());

  app.AN = {};
  app.RD = { w: 1, b: 1 };
  app.Q = { w: [], b: [] };
  app.AI.t = 0;
  app.MATCH_MIN_DIFF = 0;
  app.COMBO = freshCombos();
  closePromoPicker();
  resetRenderCaches();

  const cfx = $('combo-fx');
  if (cfx) cfx.innerHTML = '';
  const bd = $('board');
  if (bd) bd.innerHTML = '';
  const ov = $('board-overlay');
  if (ov) ov.innerHTML = '';
  const hist = $('hist');
  if (hist) hist.innerHTML = '';
  const supHud = $('supreme-hud');
  if (supHud) {
    supHud.hidden = true;
    supHud.innerHTML = '';
  }
  const shell = $('board-shell');
  if (shell) shell.classList.remove('is-frozen');

  if (!opts?.keepOnline) {
    if (app.MODE.online || app.MODE.roomCode) {
      leaveOnlineMatch();
    }
    app.MODE.online = false;
    app.MODE.myColor = null;
    app.MODE.roomCode = null;
    app.MODE.oppAvatar = null;
    app.MODE.oppRating = null;
    app.MODE.oppOnline = true;
    app.MODE.rematchOffered = false;
    resetMatchChat();
    const chatBox = $('online-chat-box');
    if (chatBox) chatBox.hidden = true;
  }
}

export function returnToMainMenu(): void {
  cleanupMatchSession();
  setInMatchLayout(false);
  document.body.classList.remove('mode-supreme');
  delete document.body.dataset.atmo;
  app.ATMO = 'calm';
  app.S = null;
  gameLoopHook?.(false);
  const game = $('game');
  const menu = $('menu');
  const m = $('m');
  if (game) game.hidden = true;
  if (menu) menu.hidden = false;
  if (m) m.hidden = true;
}

export function startMatch(): void {
  cleanupMatchSession();
  app.ATMO = 'calm';
  document.body.dataset.atmo = 'calm';
  app.MODE = {
    ai: app.SET.vs ? (app.SET.me === 'w' ? 'b' : 'w') : null,
    lv: app.SET.lv,
    ranked: false,
    gameMode: app.SET.gameMode,
    online: false,
    myColor: null,
    roomCode: null,
    oppAvatar: null,
    oppRating: null,
    oppOnline: true,
    rematchOffered: false,
  };

  const p1 = app.PROF.name || 'Player 1';
  const p2 = app.player2Name || 'Player 2';
  if (app.MODE.ai === 'w') {
    app.P.w = `CPU · ${app.SET.lv.toUpperCase()}`;
    app.P.b = p1;
  } else if (app.MODE.ai === 'b') {
    app.P.w = p1;
    app.P.b = `CPU · ${app.SET.lv.toUpperCase()}`;
  } else {
    app.P.w = p1;
    app.P.b = p2;
  }

  app.FLIP = app.OPT.orientation === 'white' ? false : app.MODE.ai === 'w';
  app.S = fresh(performance.now(), app.CD, app.SET.gameMode);
  app.REPLAY_FRAMES = [createInitialReplayFrame(app.S)];
  document.body.classList.toggle('mode-supreme', app.SET.gameMode === 'supreme');
  if (app.SET.gameMode === 'supreme') {
    const fzSec = (freezeDurationForCd(app.CD) / 1000).toFixed(0);
    say(`CHESSER SUPREME — Capture all opposing pieces! (${fzSec}s Checkmate Freeze)`);
  }

  const menu = $('menu');
  const game = $('game');
  const m = $('m');
  if (menu) menu.hidden = true;
  if (game) game.hidden = false;
  if (m) m.hidden = true;
  setInMatchLayout(true);
  const netPill = $('match-net-pill');
  if (netPill) netPill.hidden = true;

  render();
  gameLoopHook?.(true);
  sfx('start', app.OPT.uiSfx);
}

export function finishLocalGame(): void {
  const S = app.S;
  if (!S) return;
  aiReqSeq += 1;
  aiBusy = false;
  app.Q = { w: [], b: [] };
  closePromoPicker();
  const dur = Math.max(1000, Math.round(performance.now() - S.t0));
  S.durMs = dur;

  const mySide: Color = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : 'w';
  const oppSide: Color = mySide === 'w' ? 'b' : 'w';
  const res: 'W' | 'L' | 'D' = !S.winner ? 'D' : S.winner === mySide ? 'W' : 'L';

  app.PROF.games++;
  app.PROF.captures += S.cap[mySide].length;
  app.PROF.durMs += dur;
  if (res === 'W') {
    app.PROF.wins++;
    app.PROF.streak = (app.PROF.streak || 0) + 1;
    app.PROF.bestStreak = Math.max(app.PROF.bestStreak || 0, app.PROF.streak);
    if (S.why === 'mate') app.PROF.mates = (app.PROF.mates || 0) + 1;
    if (!app.PROF.fastestWinMs || dur < app.PROF.fastestWinMs) {
      app.PROF.fastestWinMs = dur;
    }
  } else if (res === 'L') {
    app.PROF.losses++;
    app.PROF.streak = 0;
  } else {
    app.PROF.draws++;
    app.PROF.streak = 0;
  }

  const modeLabel = `${app.MODE.gameMode === 'supreme' ? 'Supreme · ' : 'Classic · '}${app.MODE.ai ? `AI (${app.MODE.lv})` : 'Local 2P'}`;
  const replayRecord: MatchReplayRecord = {
    id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    white: app.P.w,
    black: app.P.b,
    mySide,
    mode: app.MODE.gameMode,
    modeLabel,
    cdMs: S.cd,
    winner: S.winner,
    why: S.why,
    durMs: dur,
    ts: Date.now(),
    eloDelta: null,
    frames: app.REPLAY_FRAMES.slice(),
  };

  const nextRecent = [
    {
      opp: app.P[oppSide],
      res,
      why: S.why,
      moves: S.hist.length,
      caps: S.cap[mySide].length,
      durMs: dur,
      mode: modeLabel,
      cdMs: S.cd,
      eloDelta: null,
      ts: replayRecord.ts,
      replay: replayRecord,
    },
    ...(app.PROF.recent || []),
  ].slice(0, 30);
  for (let i = 20; i < nextRecent.length; i++) {
    if (nextRecent[i].replay) delete nextRecent[i].replay;
  }
  app.PROF.recent = nextRecent;

  const endMat = calcMaterial(S);
  const endDiff = mySide === 'w' ? endMat.diff : -endMat.diff;
  recordMatchMissions({
    won: res === 'W',
    isSupreme: S.mode === 'supreme',
    captures: S.cap[mySide].length,
    checks: S.checks[mySide] || 0,
    piecesLost: S.cap[oppSide].length,
    minMatDiff: app.MATCH_MIN_DIFF,
    endMatDiff: endDiff,
    freezesTriggered: S.supreme?.freezesCount[mySide] || 0,
  });

  saveStorage();
  updateMenuProfilePill();

  const finishedSession = matchSessionId;
  if (pendingSummaryTimer !== null) clearTimeout(pendingSummaryTimer);
  pendingSummaryTimer = setTimeout(
    () => {
      pendingSummaryTimer = null;
      if (finishedSession !== matchSessionId || !app.S || app.S.status !== 'over') return;
      sfx(res === 'L' ? 'loss' : 'end', app.OPT.uiSfx);
      showMatchSummary(dur);
    },
    app.OPT.anim === 'off' ? 50 : 720
  );
}

export function applyOnlineState(msg: StateMsg): void {
  if (msg.status === 'over' && (!app.MODE.online || app.MODE.roomCode !== msg.room)) {
    return;
  }

  const now = performance.now();
  const pendingOpt = optimisticPending;
  optimisticPending = null;

  const isNewMatch =
    !app.MODE.online ||
    app.MODE.roomCode !== msg.room ||
    !app.S ||
    (app.S.status === 'over' && msg.status === 'play') ||
    (msg.hist.length === 0 && app.S.hist.length > 0 && !pendingOpt);

  const myColor: Color = msg.you || 'w';
  const oppColor: Color = myColor === 'w' ? 'b' : 'w';
  const oppInfo = msg.players[oppColor];
  const prevCheck: Record<Color, boolean> =
    app.S && !isNewMatch ? { ...app.S.check } : { w: false, b: false };
  const prevFreeze = !isNewMatch && !!app.S?.supreme?.freeze;
  const prevRepAt = !isNewMatch ? (app.S?.supreme?.lastReprieve?.at ?? 0) : 0;
  const prevComboCnt = !isNewMatch && msg.last ? app.COMBO[msg.last.c].count : 0;

  if (isNewMatch) {
    cleanupMatchSession({ keepOnline: true });
    app.ATMO = msg.atmo || 'calm';
    resetMatchChat();
    sfx('start', app.OPT.uiSfx);
  }

  const matchedOptimistic =
    !isNewMatch &&
    !!pendingOpt &&
    !!msg.last &&
    msg.last.c === pendingOpt.c &&
    msg.last.from === pendingOpt.from &&
    msg.last.to === pendingOpt.to;

  app.MODE = {
    ai: null,
    lv: app.SET.lv,
    ranked: msg.ranked,
    gameMode: msg.mode || 'classic',
    online: true,
    myColor,
    roomCode: msg.room,
    oppAvatar: oppInfo?.avatar ?? null,
    oppRating: oppInfo?.rating ?? null,
    oppOnline: oppInfo?.online ?? true,
    rematchOffered: isNewMatch ? false : app.MODE.rematchOffered,
  };

  app.P.w = msg.players.w?.name || 'White';
  app.P.b = msg.players.b?.name || 'Black';
  if (isNewMatch) {
    app.FLIP = app.OPT.orientation === 'white' ? false : myColor === 'b';
  }

  const rec: Record<number, number> = {};
  for (const k of Object.keys(msg.recIn)) {
    const sq = Number(k);
    if (msg.recIn[sq] > 0) rec[sq] = now + msg.recIn[sq];
  }

  const nextS = fresh(now - msg.elapsed, msg.cd, msg.mode || 'classic');
  nextS.b = msg.b.slice();
  nextS.rights = { ...msg.rights };
  nextS.ep = msg.ep;
  nextS.ready = {
    w: now + Math.max(0, msg.readyIn.w),
    b: now + Math.max(0, msg.readyIn.b),
  };
  nextS.rec = rec;
  nextS.cap = { w: msg.cap.w.slice(), b: msg.cap.b.slice() };
  nextS.hist = msg.hist.slice();
  nextS.status = msg.status === 'over' ? 'over' : 'play';
  nextS.winner = msg.winner;
  nextS.why = msg.why;
  nextS.check = { ...msg.check };
  nextS.checks = { ...msg.checks };
  nextS.sel = app.S && !isNewMatch ? { ...app.S.sel } : { w: null, b: null };
  nextS.selAt = app.S && !isNewMatch ? { ...app.S.selAt } : { w: 0, b: 0 };
  nextS.last = msg.last ? [msg.last.from, msg.last.to] : [];

  if (nextS.mode === 'supreme' && nextS.supreme) {
    nextS.supreme.freeze = msg.supremeFreeze
      ? {
          frozen: msg.supremeFreeze.frozen,
          attacker: msg.supremeFreeze.attacker,
          until: now + msg.supremeFreeze.leftMs,
          durMs: msg.supremeFreeze.durMs,
          capsAtStart: 0,
          kingSq: msg.supremeFreeze.kingSq,
        }
      : null;
    nextS.supreme.lastReprieve = msg.lastReprieve
      ? {
          ...msg.lastReprieve,
          at:
            msg.lastReprieve.at !== prevRepAt
              ? now
              : app.S?.supreme?.lastReprieve?.at || now,
        }
      : null;
  }

  app.S = nextS;
  if (msg.atmo && msg.atmo !== app.ATMO) {
    app.ATMO = msg.atmo;
    const info = getAtmosphereInfo(msg.atmo);
    say(`${info.ico} Atmosphere shifted to ${info.label.toUpperCase()}!`);
  }
  document.body.dataset.atmo = app.ATMO;
  document.body.classList.toggle('mode-supreme', nextS.mode === 'supreme');

  if (msg.combos) {
    app.COMBO.w.count = msg.combos.w.count;
    app.COMBO.w.best = msg.combos.w.best;
    app.COMBO.b.count = msg.combos.b.count;
    app.COMBO.b.best = msg.combos.b.best;
    if (
      msg.last &&
      msg.combos[msg.last.c].count >= 2 &&
      msg.combos[msg.last.c].count > prevComboCnt
    ) {
      const ci = getComboInfo(msg.combos[msg.last.c].count);
      if (ci) {
        showComboCallout(msg.last.c, ci);
        setTimeout(() => playComboSfx(ci.count, app.OPT.uiSfx), 90);
      }
    }
  }

  const menu = $('menu');
  const game = $('game');
  const m = $('m');
  const chatBox = $('online-chat-box');
  if (menu) menu.hidden = true;
  if (game) game.hidden = false;
  if (isNewMatch && m) m.hidden = true;
  if (chatBox) chatBox.hidden = false;
  setInMatchLayout(true);

  if (msg.last && !matchedOptimistic) {
    fxMove(msg.last.c, msg.last.from, msg.last.to, prevCheck, false);
  }
  if (!prevFreeze && nextS.supreme?.freeze) {
    sfx('freeze', app.OPT.uiSfx);
    say(`❄ CHECKMATE FREEZE! ${app.P[nextS.supreme.freeze.attacker]} captures!`);
  }
  if (msg.lastReprieve && msg.lastReprieve.at !== prevRepAt) {
    sfx('reprieve', app.OPT.uiSfx);
    say(`✨ Royal Reprieve! King escaped to ${sqn(msg.lastReprieve.to).toUpperCase()}!`);
  }

  render();
  gameLoopHook?.(true);
}

export function handleOnlineOver(msg: OverMsg): void {
  optimisticPending = null;
  const S = app.S;
  const mySide: Color = app.MODE.myColor || 'w';
  const oppSide: Color = mySide === 'w' ? 'b' : 'w';
  const res: 'W' | 'L' | 'D' = !msg.winner ? 'D' : msg.winner === mySide ? 'W' : 'L';

  app.Q = { w: [], b: [] };
  closePromoPicker();

  const myRating = msg.ratings[mySide];
  if (myRating && myRating.after > 0) {
    app.PROF.rating = myRating.after;
    app.PROF.provisional = myRating.provisional;
    app.PROF.peak = Math.max(app.PROF.peak || 0, myRating.after);
  }

  app.PROF.games++;
  app.PROF.captures += msg.stats.captures[mySide];
  app.PROF.durMs += msg.stats.durMs;
  if (res === 'W') {
    app.PROF.wins++;
    app.PROF.streak = (app.PROF.streak || 0) + 1;
    app.PROF.bestStreak = Math.max(app.PROF.bestStreak || 0, app.PROF.streak);
    if (msg.why === 'mate') app.PROF.mates = (app.PROF.mates || 0) + 1;
  } else if (res === 'L') {
    app.PROF.losses++;
    app.PROF.streak = 0;
  } else {
    app.PROF.draws++;
    app.PROF.streak = 0;
  }

  const endMat = S ? calcMaterial(S) : { w: 0, b: 0, diff: 0 };
  const endDiff = mySide === 'w' ? endMat.diff : -endMat.diff;
  recordMatchMissions({
    won: res === 'W',
    isSupreme: app.MODE.gameMode === 'supreme',
    captures: msg.stats.captures[mySide],
    checks: S?.checks[mySide] || 0,
    piecesLost: msg.stats.captures[oppSide],
    minMatDiff: app.MATCH_MIN_DIFF,
    endMatDiff: endDiff,
    freezesTriggered: 0,
  });

  saveStorage();
  updateMenuProfilePill();

  const finishedSession = matchSessionId;
  if (pendingSummaryTimer !== null) clearTimeout(pendingSummaryTimer);
  pendingSummaryTimer = setTimeout(
    () => {
      pendingSummaryTimer = null;
      if (finishedSession !== matchSessionId || !app.MODE.online) return;
      sfx(res === 'L' ? 'loss' : 'end', app.OPT.uiSfx);
      showOnlineMatchSummary(msg);
    },
    app.OPT.anim === 'off' ? 50 : 600
  );
}

/* ============================================================================
   ZERO-LAYOUT-THRASH O(1) GPU DRAG-AND-DROP HELPERS
   ============================================================================ */
function clearDragHover(dr: { hoverEl?: HTMLElement | null; hoverCls?: string } | null): void {
  if (dr?.hoverEl && dr.hoverCls) {
    dr.hoverEl.classList.remove(dr.hoverCls);
    dr.hoverEl = null;
    dr.hoverCls = '';
  }
}

function sqIndexFromPoint(rect: DOMRect, sqSize: number, x: number, y: number): number {
  if (sqSize <= 0) return -1;
  const col = Math.floor((x - rect.left) / sqSize);
  const row = Math.floor((y - rect.top) / sqSize);
  if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
  const vis = row * 8 + col;
  return app.FLIP ? 63 - vis : vis;
}

function positionDragGhost(g: HTMLDivElement, x: number, y: number, touch: boolean): void {
  g.style.transform = touch
    ? `translate3d(${x}px,${y}px,0) translate(-50%,-88%) scale(1.22)`
    : `translate3d(${x}px,${y}px,0) translate(-50%,-56%) scale(1.16)`;
}

export function clickSq(i: number): void {
  const S = app.S;
  if (!S || S.status !== 'play' || app.PENDING_PROMO) return;
  AU.init();
  const now = performance.now();
  const p = S.b[i];

  // 1. Check if clicking a legal destination for an already-selected piece
  const cands = (['w', 'b'] as const).filter((c) => {
    const sel = S.sel[c];
    if (sel === null) return false;
    const snap = app.Q[c].length ? projectQueue(S, c, app.Q[c]).snap : S;
    return legal(snap, sel).some((m) => m.to === i);
  });
  if (cands.length) {
    const c = cands.length > 1 ? (S.selAt.w > S.selAt.b ? 'w' : 'b') : cands[0];
    const from = S.sel[c];
    if (from !== null) {
      attemptMove(c, from, i);
      return;
    }
  }

  // 2. Selecting a piece on its PROJECTED position allows chaining multiple premoves
  const projHit = (['w', 'b'] as const).find((c) => {
    if (!app.Q[c].length || !canInteractSide(c)) return false;
    const proj = projectQueue(S, c, app.Q[c]);
    const pp = proj.snap.b[i];
    return !!(pp && pp[0] === c && proj.ghostAt.has(i));
  });
  if (projHit) {
    const was = S.sel[projHit] === i;
    S.sel[projHit] = was ? null : i;
    S.selAt[projHit] = now;
    sfx(was ? 'desel' : 'sel', app.OPT.uiSfx);
    renderSelectionOnly();
    return;
  }

  // 3. Cancel a player's queued premove ONLY when clicking its own vacated origin
  const qHit = (['w', 'b'] as const).find((c) => {
    const queue = app.Q[c];
    if (!queue.length || S.sel[c] !== null || !canInteractSide(c)) return false;
    return queue.some((q) => q.from === i) && (!p || p[0] === c);
  });
  if (qHit) {
    cancelPremove(qHit);
    return;
  }

  // 4. Select or deselect a real piece (instant zero-rebuild path!)
  if (p) {
    const q = p[0] as Color;
    if (!canInteractSide(q)) {
      say('That side is controlled by the computer');
      sfx('deny', app.OPT.uiSfx);
      return;
    }
    const was = S.sel[q] === i;
    S.sel[q] = was ? null : i;
    S.selAt[q] = now;
    sfx(was ? 'desel' : 'sel', app.OPT.uiSfx);
    if (!was && !app.Q[q].length && S.check[q] && !legal(S, i).length) {
      sfx('deny', app.OPT.uiSfx);
      say(`${app.P[q]}: king in check — block, capture, or move the king`);
    }
    renderSelectionOnly();
    return;
  }

  // 5. Clicking empty square clears active selection
  const c: Color = S.selAt.w > S.selAt.b ? 'w' : 'b';
  if (S.sel[c] !== null) {
    S.sel[c] = null;
    sfx('desel', app.OPT.uiSfx);
    renderSelectionOnly();
  }
}

export function bindBoardControls(): void {
  const board = $('board');
  if (!board) return;

  board.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const q = target?.closest<HTMLElement>('[data-i]');
    if (q && performance.now() - app.DT > 60) {
      clickSq(Number(q.dataset.i));
    }
  });

  board.addEventListener('contextmenu', (e) => {
    const S = app.S;
    if (!S) return;
    e.preventDefault();
    let hadQueue = false;
    for (const c of ['w', 'b'] as const) {
      if (app.Q[c].length) {
        hadQueue = true;
        cancelPremove(c);
      }
    }
    S.sel.w = null;
    S.sel.b = null;
    if (!hadQueue) renderSelectionOnly();
  });

  board.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement | null;
    const q = target?.closest<HTMLElement>('[data-i]');
    const S = app.S;
    if (
      !q ||
      !S ||
      S.status !== 'play' ||
      app.PENDING_PROMO ||
      (e.pointerType === 'mouse' && e.button !== 0)
    ) {
      return;
    }
    const i = Number(q.dataset.i);
    let dragSide: Color | null = null;
    for (const c of ['w', 'b'] as const) {
      if (!canInteractSide(c)) continue;
      const proj = app.Q[c].length ? projectQueue(S, c, app.Q[c]) : null;
      if (proj && proj.ghostAt.has(i) && proj.snap.b[i]?.[0] === c) {
        dragSide = c;
        break;
      }
    }
    if (!dragSide) {
      const p = S.b[i];
      if (!p || !canInteractSide(p[0] as Color)) return;
      dragSide = p[0] as Color;
    }
    app.DR = {
      i,
      c: dragSide,
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      on: false,
      touch: e.pointerType === 'touch',
      lastSq: i,
      hoverEl: null,
      hoverCls: '',
    };
  });

  addEventListener(
    'pointermove',
    (e) => {
      const DR = app.DR;
      const S = app.S;
      if (!DR || !S || e.pointerId !== DR.id) return;

      if (!DR.on) {
        if (Math.hypot(e.clientX - DR.x, e.clientY - DR.y) < 4) return;
        const dragSnap = app.Q[DR.c].length ? projectQueue(S, DR.c, app.Q[DR.c]).snap : S;
        const piece = dragSnap.b[DR.i];
        if (!piece || piece[0] !== DR.c) {
          app.DR = null;
          return;
        }
        DR.on = true;
        AU.init();
        S.sel[DR.c] = DR.i;
        S.selAt[DR.c] = performance.now();
        sfx('pickup', app.OPT.uiSfx);

        // Cache board geometry ONCE at drag start (zero layout flushes during drag!)
        const rect = board.getBoundingClientRect();
        DR.rect = rect;
        DR.sqSize = rect.width / 8;

        renderSelectionOnly();
        document.body.classList.add('is-dragging');
        const sqEl = getSquareEl(DR.i);
        if (sqEl) sqEl.classList.add('ds');

        const w = (DR.sqSize || 64) * 0.96;
        const ghost = document.createElement('div');
        ghost.className = `drag p ${DR.c}`;
        ghost.style.width = `${w}px`;
        ghost.style.height = `${w}px`;
        ghost.innerHTML = `<svg class="pc" viewBox="0 0 100 100"><use href="#${piece[1] === 'B' ? 'B2' : piece[1]}"/></svg>`;
        positionDragGhost(ghost, e.clientX, e.clientY, DR.touch);
        document.body.appendChild(ghost);
        DR.g = ghost;
        DR.legSet = new Map(legal(dragSnap, DR.i).map((m) => [m.to, m]));
      }

      if (DR.g) {
        positionDragGhost(DR.g, e.clientX, e.clientY, DR.touch);
      }

      const hi =
        DR.rect && DR.sqSize ? sqIndexFromPoint(DR.rect, DR.sqSize, e.clientX, e.clientY) : -1;
      if (hi !== DR.lastSq) {
        clearDragHover(DR);
        DR.lastSq = hi;
        const sq = hi >= 0 ? getSquareEl(hi) : null;
        if (sq && hi !== DR.i) {
          const now = performance.now();
          const willPremove = now < S.ready[DR.c] || (S.rec[DR.i] || 0) > now;
          let cls = 'hover-invalid';
          if (DR.legSet && DR.legSet.has(hi)) {
            cls = willPremove ? 'hover-premove' : S.b[hi] ? 'hover-cap' : 'hover-legal';
            if (now - app.LAST_HOVER_SFX > 65) {
              app.LAST_HOVER_SFX = now;
              sfx('drag', app.OPT.uiSfx);
            }
          }
          sq.classList.add(cls);
          DR.hoverEl = sq;
          DR.hoverCls = cls;
        }
      }
      e.preventDefault();
    },
    { passive: false }
  );

  const endDrag = (e: PointerEvent, cancel: boolean): void => {
    const d = app.DR;
    if (!d || e.pointerId !== d.id) return;
    app.DR = null;
    document.body.classList.remove('is-dragging');
    clearDragHover(d);
    if (!d.on) return;

    app.DT = performance.now();
    const to =
      !cancel && d.rect && d.sqSize
        ? sqIndexFromPoint(d.rect, d.sqSize, e.clientX, e.clientY)
        : -1;
    const S = app.S;
    const origSq = getSquareEl(d.i);
    if (origSq) origSq.classList.remove('ds');

    if (to >= 0 && to !== d.i && S && S.status === 'play' && d.legSet && d.legSet.has(to)) {
      d.g?.remove();
      attemptMove(d.c, d.i, to);
      return;
    }

    if (d.g && origSq && app.OPT.anim !== 'off') {
      const r = origSq.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height * 0.56;
      d.g.style.transition = 'transform .14s cubic-bezier(.2,1.2,.4,1)';
      d.g.style.transform = `translate3d(${tx}px,${ty}px,0) translate(-50%,-56%) scale(1)`;
      sfx(to >= 0 && to !== d.i ? 'returnSnap' : 'desel', app.OPT.uiSfx);
      if (S) S.sel[d.c] = null;
      renderSelectionOnly();
      const ghost = d.g;
      if (pendingSnapTimer !== null) clearTimeout(pendingSnapTimer);
      pendingSnapTimer = setTimeout(() => {
        pendingSnapTimer = null;
        ghost.remove();
      }, 145);
    } else {
      d.g?.remove();
      if (S) S.sel[d.c] = null;
      renderSelectionOnly();
    }
  };

  addEventListener('pointerup', (e) => endDrag(e, false));
  addEventListener('pointercancel', (e) => endDrag(e, true));
}
