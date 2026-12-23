// Dedicated Daily Speed Puzzle Mode (Phase 1)
// Supports 00:00 UTC server-scheduled puzzles, HMAC server-verified timing & leaderboard,
// click-to-move + smooth GPU drag-and-drop, promotion picker, hints, streaks, and offline fallback.
import { apply, legal, sqn, type BoardSnapshot } from '../shared/engine';
import {
  checkPuzzleStep,
  cloneSnap,
  computePuzzleScore,
  formatUci,
  getDailyPuzzleForDay,
  getPuzzleById,
  nextUtcMidnightMs,
  parsePuzzleFen,
  toPublicPuzzle,
  utcDayFromMs,
  type DailyLeaderboardRow,
  type DailyPuzzlePublic,
  type DailyPuzzleRunRecord,
  type DailyPuzzleStatsRecord,
  type PuzzleDef,
} from '../shared/puzzles';
import {
  F,
  NM,
  PROMO_PIECES,
  type Color,
  type PieceType,
  type PromoPiece,
} from '../shared/types';
import { AU, sfx } from './audio';
import { avSvg, pc } from './data';
import { pxIcon } from './icons';
import {
  ensureServerIdentity,
  getAuthBody,
  getAuthHeaders,
  getAuthQuery,
} from './net';
import { app, $, escHtml, setInMatchLayout, toast } from './state';
import { clearBoardTrails, spawnBoardTrail } from './trails';

const LOCAL_PZ_KEY = 'chesser_daily_puzzle_v1';

interface LocalDailyCache {
  lastDay?: string;
  solvedDays?: Record<
    string,
    {
      puzzleId: string;
      timeMs: number;
      mistakes: number;
      usedHint: boolean;
      score: number;
      completedAt: number;
    }
  >;
  currentStreak?: number;
  bestStreak?: number;
  lastSolvedDay?: string | null;
  bestTimeMs?: number | null;
}

interface DailyApiResponse {
  utcDay: string;
  serverNow: number;
  resetAtMs: number;
  puzzle: DailyPuzzlePublic;
  myRun: DailyPuzzleRunRecord | null;
  myStats: DailyPuzzleStatsRecord | null;
  myRank: number | null;
  leaderboard: DailyLeaderboardRow[];
}

interface DailySubmitResponse {
  ok: boolean;
  verified: boolean;
  isFirstSolveToday: boolean;
  thisAttempt: {
    timeMs: number;
    mistakes: number;
    usedHint: boolean;
    score: number;
  };
  run: DailyPuzzleRunRecord;
  stats: DailyPuzzleStatsRecord;
  myRank: number | null;
  leaderboard: DailyLeaderboardRow[];
}

interface PuzzleDrag {
  from: number;
  x: number;
  y: number;
  id: number;
  on: boolean;
  touch: boolean;
  rect: DOMRect;
  sqSize: number;
  legSet: Set<number>;
  lastSq: number;
  hoverEl: HTMLElement | null;
  hoverCls: string;
  ghost: HTMLDivElement | null;
}

interface PuzzleSession {
  open: boolean;
  utcDay: string;
  resetAtMs: number;
  puzzleDef: PuzzleDef;
  pub: DailyPuzzlePublic;
  snap: BoardSnapshot;
  flip: boolean;
  stepIdx: number;
  submittedMoves: string[];
  selectedSq: number | null;
  lastFrom: number;
  lastTo: number;
  lastByOpp: boolean;
  wrongSq: number;
  okSq: number;
  hintShown: boolean;
  usedHint: boolean;
  mistakes: number;
  startedAtPerf: number;
  elapsedMs: number;
  solved: boolean;
  waitingReply: boolean;
  attemptToken: string | null;
  pendingPromo: { from: number; to: number } | null;
  myRun: DailyPuzzleRunRecord | null;
  myStats: DailyPuzzleStatsRecord | null;
  myRank: number | null;
  leaderboard: DailyLeaderboardRow[];
  lastAttemptResult: {
    timeMs: number;
    score: number;
    mistakes: number;
    usedHint: boolean;
    verified: boolean;
    isFirstSolveToday: boolean;
  } | null;
}

let pz: PuzzleSession | null = null;
let pzSqEls: HTMLDivElement[] = [];
let pzRaf = 0;
let pzResetTimer: ReturnType<typeof setInterval> | null = null;
let pzReplyTimer: ReturnType<typeof setTimeout> | null = null;
let pzFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
let pzDrag: PuzzleDrag | null = null;
let pzDragEndAt = 0;
let pzEventsBound = false;
let latestServerStats: DailyPuzzleStatsRecord | null = null;
let latestServerRun: { utcDay: string; run: DailyPuzzleRunRecord | null } = {
  utcDay: '',
  run: null,
};

export interface DailyPuzzleSummary {
  utcDay: string;
  solvedToday: boolean;
  todayTimeMs: number | null;
  todayScore: number | null;
  solvedCount: number;
  currentStreak: number;
  bestStreak: number;
  bestTimeMs: number | null;
  avgTimeMs: number | null;
  accuracy: number;
  recent: Array<{
    utcDay: string;
    puzzleId: string;
    title: string;
    theme: string;
    timeMs: number;
    score: number;
    mistakes: number;
    usedHint: boolean;
  }>;
}

/** Returns merged server + local Daily Speed Puzzle statistics for Profile, History & Match Summary. */
export function getDailyPuzzleSummary(): DailyPuzzleSummary {
  const utcDay = latestServerRun.utcDay || utcDayFromMs();
  const local = readLocalCache();
  const solvedDays = local.solvedDays || {};
  const localToday = solvedDays[utcDay];
  const st = pz?.myStats ?? latestServerStats;
  const runToday = (pz?.utcDay === utcDay ? pz.myRun : latestServerRun.utcDay === utcDay ? latestServerRun.run : null);

  const solvedToday = Boolean(runToday?.solved || localToday);
  const todayTimeMs = runToday?.solved ? runToday.timeMs : localToday?.timeMs ?? null;
  const todayScore = runToday?.solved ? runToday.score : localToday?.score ?? null;

  const localEntries = Object.entries(solvedDays)
    .map(([day, rec]) => {
      const def = getPuzzleById(rec.puzzleId) || getDailyPuzzleForDay(day);
      return {
        utcDay: day,
        puzzleId: rec.puzzleId,
        title: def.title,
        theme: def.theme,
        timeMs: rec.timeMs,
        score: rec.score,
        mistakes: rec.mistakes,
        usedHint: rec.usedHint,
      };
    })
    .sort((a, b) => (a.utcDay < b.utcDay ? 1 : -1));

  if (runToday?.solved && !localEntries.some((r) => r.utcDay === utcDay)) {
    const def = getPuzzleById(runToday.puzzleId) || getDailyPuzzleForDay(utcDay);
    localEntries.unshift({
      utcDay,
      puzzleId: runToday.puzzleId,
      title: def.title,
      theme: def.theme,
      timeMs: runToday.timeMs,
      score: runToday.score,
      mistakes: runToday.mistakes,
      usedHint: runToday.usedHint,
    });
  }

  const solvedCount = Math.max(st?.solvedCount ?? 0, localEntries.length);
  const currentStreak = st?.currentStreak ?? local.currentStreak ?? 0;
  const bestStreak = Math.max(st?.bestStreak ?? 0, local.bestStreak ?? 0, currentStreak);
  const bestTimeMs = st?.bestTimeMs ?? local.bestTimeMs ?? (localEntries.length ? Math.min(...localEntries.map((r) => r.timeMs)) : null);

  const totalTimeLocal = localEntries.reduce((acc, r) => acc + r.timeMs, 0);
  const avgTimeMs =
    st && st.solvedCount > 0 && st.totalTimeMs > 0
      ? Math.round(st.totalTimeMs / st.solvedCount)
      : localEntries.length > 0
        ? Math.round(totalTimeLocal / localEntries.length)
        : null;

  const localMistakes = localEntries.reduce((acc, r) => acc + (r.mistakes || 0), 0);
  const accuracy =
    st && st.totalMoves > 0
      ? Math.max(0, Math.round(((st.totalMoves - st.totalMistakes) / st.totalMoves) * 100))
      : localEntries.length > 0
        ? Math.max(0, Math.round((localEntries.length / (localEntries.length + localMistakes)) * 100))
        : 100;

  return {
    utcDay,
    solvedToday,
    todayTimeMs,
    todayScore,
    solvedCount,
    currentStreak,
    bestStreak,
    bestTimeMs,
    avgTimeMs,
    accuracy,
    recent: localEntries.slice(0, 7),
  };
}

function readLocalCache(): LocalDailyCache {
  try {
    const raw = localStorage.getItem(LOCAL_PZ_KEY);
    return raw ? (JSON.parse(raw) as LocalDailyCache) : {};
  } catch {
    return {};
  }
}

function writeLocalCache(cache: LocalDailyCache): void {
  try {
    localStorage.setItem(LOCAL_PZ_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function fmtSec(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function isDailyPuzzleOpen(): boolean {
  return Boolean(pz?.open);
}

function clearPuzzleTimers(): void {
  if (pzRaf) {
    cancelAnimationFrame(pzRaf);
    pzRaf = 0;
  }
  if (pzResetTimer !== null) {
    clearInterval(pzResetTimer);
    pzResetTimer = null;
  }
  if (pzReplyTimer !== null) {
    clearTimeout(pzReplyTimer);
    pzReplyTimer = null;
  }
  if (pzFeedbackTimer !== null) {
    clearTimeout(pzFeedbackTimer);
    pzFeedbackTimer = null;
  }
  if (pzDrag) {
    if (pzDrag.hoverEl && pzDrag.hoverCls) {
      pzDrag.hoverEl.classList.remove(pzDrag.hoverCls);
    }
    pzDrag.ghost?.remove();
    pzDrag = null;
    document.body.classList.remove('is-dragging');
  }
}

function updateMenuBadgeFromState(
  utcDay: string,
  pub: DailyPuzzlePublic,
  myRun: DailyPuzzleRunRecord | null,
  myStats: DailyPuzzleStatsRecord | null
): void {
  latestServerRun = { utcDay, run: myRun };
  if (myStats) latestServerStats = myStats;
  const badge = $('daily-puzzle-badge');
  const sub = $('daily-puzzle-sub');
  const local = readLocalCache();
  const localDay = local.solvedDays?.[utcDay];
  const solved = Boolean(myRun?.solved || localDay);
  const timeMs = myRun?.solved ? myRun.timeMs : localDay?.timeMs ?? 0;
  const streak = myStats?.currentStreak ?? local.currentStreak ?? 0;

  if (badge) {
    if (solved) {
      badge.textContent = streak > 0 ? `✔ ${fmtSec(timeMs)} · 🔥 ${streak}d` : `✔ ${fmtSec(timeMs)}`;
      badge.className = 'daily-badge is-solved';
    } else {
      badge.textContent = `NEW · ${pub.parSec}s Target`;
      badge.className = 'daily-badge is-new';
    }
  }
  if (sub) {
    sub.textContent = solved
      ? `${pub.title} (${pub.theme}) · Daily Complete!`
      : `${pub.title} · ${pub.theme} · ${pub.difficulty}`;
  }
}

export async function initDailyPuzzleMenuBadge(): Promise<void> {
  const fallbackDay = utcDayFromMs();
  const fallbackPuzzle = toPublicPuzzle(getDailyPuzzleForDay(fallbackDay));
  updateMenuBadgeFromState(fallbackDay, fallbackPuzzle, null, null);

  try {
    const q = getAuthQuery();
    const resp = await fetch(`/api/daily-puzzle${q ? '?' + q : ''}`, {
      headers: { accept: 'application/json', ...getAuthHeaders() },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as DailyApiResponse;
    updateMenuBadgeFromState(data.utcDay, data.puzzle, data.myRun, data.myStats);
  } catch {
    // Offline fallback badge already shown cleanly
  }
}

async function requestServerAttemptToken(): Promise<string | null> {
  try {
    if (!app.PROF.id) {
      await ensureServerIdentity();
    }
    const resp = await fetch('/api/daily-puzzle/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...getAuthBody() }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { attemptToken?: string };
    return typeof data.attemptToken === 'string' ? data.attemptToken : null;
  } catch {
    return null;
  }
}

function buildPuzzleBoardDom(): void {
  const bd = $('pz-board');
  if (!bd || !pz) return;
  const frag = document.createDocumentFragment();
  pzSqEls = new Array<HTMLDivElement>(64);
  for (let n = 0; n < 64; n++) {
    const i = pz.flip ? 63 - n : n;
    const div = document.createElement('div');
    div.dataset.pzi = String(i);
    pzSqEls[i] = div;
    frag.appendChild(div);
  }
  bd.textContent = '';
  bd.appendChild(frag);
}

function renderPuzzleBoard(): void {
  if (!pz) return;
  const bd = $('pz-board');
  if (!bd) return;
  if (pzSqEls.length !== 64 || bd.childElementCount !== 64) {
    clearBoardTrails('pz-trail-overlay');
  buildPuzzleBoardDom();
  }

  const targets: Record<number, number> = {};
  if (pz.selectedSq !== null && !pz.solved && !pz.waitingReply) {
    for (const m of legal(pz.snap, pz.selectedSq)) {
      targets[m.to] = pz.snap.b[m.to] || (m.cap !== undefined && m.cap !== m.to) ? 2 : 1;
    }
  }

  for (let i = 0; i < 64; i++) {
    const el = pzSqEls[i];
    if (!el) continue;
    const p = pz.snap.b[i];
    const r = i >> 3;
    const f = i & 7;
    let cls = `sq ${(r + f) % 2 ? 'd' : 'l'}`;
    if (pz.selectedSq === i) cls += ' sel';
    if (targets[i]) cls += targets[i] === 2 ? ' cp legal-target' : ' mv legal-target';
    if (app.OPT.lastMoveHl && (i === pz.lastFrom || i === pz.lastTo)) {
      cls += pz.lastByOpp ? ' last last-opp' : ' last last-own';
      cls += i === pz.lastFrom ? ' last-from' : ' last-to';
    }
    if (i === pz.okSq) cls += ' pz-sq-ok';
    if (i === pz.wrongSq) cls += ' pz-sq-bad';
    if (pz.hintShown && !pz.solved && pz.stepIdx === 0 && i === pz.pub.hintSq) {
      cls += ' pz-sq-hint';
    }
    if (!pz.solved && !pz.waitingReply && p && p[0] === pz.pub.side) {
      cls += ' can-grab';
    }
    if (pzDrag?.on && pzDrag.from === i) {
      cls += ' ds';
    }
    el.className = cls;

    const pieceHtml = p ? `<span class="p ${p[0]}">${pc(p[1] as PieceType)}</span>` : '';
    const coordHtml = `${f === (pz.flip ? 7 : 0) ? `<em class="rk">${8 - r}</em>` : ''}${r === (pz.flip ? 0 : 7) ? `<em class="fl">${F[f]}</em>` : ''}`;
    el.innerHTML = `${pieceHtml}${coordHtml}`;
  }
}

function renderPuzzlePromoPicker(): void {
  const existing = $('pz-promo-pop');
  if (existing) existing.remove();
  if (!pz?.pendingPromo) return;

  const shell = $('pz-board-shell');
  if (!shell) return;
  const { to } = pz.pendingPromo;
  const visIdx = pz.flip ? 63 - to : to;
  const col = visIdx & 7;
  const isTopEdge = (visIdx >> 3) < 4;

  const pop = document.createElement('div');
  pop.id = 'pz-promo-pop';
  pop.className = `promo-pop ${isTopEdge ? 'at-top' : 'at-bot'}`;
  pop.style.left = `${col * 12.5}%`;
  pop.innerHTML =
    PROMO_PIECES.map(
      (t) =>
        `<button type="button" class="promo-item" data-pz-promo="${t}" title="${NM[t]} (${t})">
          <span class="p ${pz!.pub.side}">${pc(t)}</span>
          <kbd>${t}</kbd>
        </button>`
    ).join('') +
    `<button type="button" class="promo-cancel" data-pz-action="promo-cancel" title="Cancel">×</button>`;
  shell.appendChild(pop);
}

function renderPuzzleSidebar(): void {
  if (!pz) return;
  const left = $('pz-left');
  const right = $('pz-right');
  const resultHost = $('pz-result-banner');
  const statusEl = $('pz-status');
  const badgeEl = $('pz-mode-badge');

  if (badgeEl) {
    badgeEl.textContent = `${pz.pub.theme} · ${pz.pub.difficulty}`;
  }

  if (statusEl) {
    if (pz.solved) {
      statusEl.textContent = 'PUZZLE SOLVED!';
      statusEl.className = 'status-pill pz-status-ok';
    } else if (pz.waitingReply) {
      statusEl.textContent = 'Great move! Opponent replying...';
      statusEl.className = 'status-pill';
    } else if (pz.stepIdx > 0) {
      statusEl.textContent = 'Finish the combination!';
      statusEl.className = 'status-pill pz-status-ok';
    } else {
      statusEl.textContent = `${pz.pub.side === 'w' ? 'White' : 'Black'} to Move · Goal ${pz.pub.parSec}s`;
      statusEl.className = 'status-pill';
    }
  }

  const st = pz.myStats;
  const local = readLocalCache();
  const streak = st?.currentStreak ?? local.currentStreak ?? 0;
  const bestStreak = st?.bestStreak ?? local.bestStreak ?? 0;
  const solvedCount = st?.solvedCount ?? Object.keys(local.solvedDays || {}).length;
  const bestTime = st?.bestTimeMs ?? local.bestTimeMs ?? null;
  const accuracy =
    st && st.totalMoves > 0
      ? Math.max(0, Math.round(((st.totalMoves - st.totalMistakes) / st.totalMoves) * 100))
      : 100;

  if (left) {
    const diffCls =
      pz.pub.difficulty === 'Easy'
        ? 'pill-pine'
        : pz.pub.difficulty === 'Medium'
          ? 'pill-wood'
          : 'pill-terra';
    const stepLabel =
      pz.pub.stepCount > 1
        ? `Move ${Math.min(pz.stepIdx + 1, pz.pub.stepCount)} of ${pz.pub.stepCount}`
        : '1-Move Speed Sprint';

    left.innerHTML = `
      <section class="panel pz-card">
        <div class="pz-card-top">
          <span class="pill ${diffCls}">${escHtml(pz.pub.difficulty)}</span>
          <span class="pill pill-ivory">${escHtml(pz.pub.theme)}</span>
        </div>
        <h2 class="pz-title">${escHtml(pz.pub.title)}</h2>
        <p class="pz-obj">${escHtml(pz.pub.objective)}</p>
        <div class="pz-meta-line">
          <span>${escHtml(stepLabel)}</span>
          <span>Par: <b>${pz.pub.parSec}s</b></span>
          <span>Mistakes: <b>${pz.mistakes}</b></span>
        </div>
        ${
          pz.hintShown
            ? `<div class="pz-hint-box"><b>Hint:</b> ${escHtml(pz.pub.hintText)}</div>`
            : ''
        }
        <div class="pz-btn-grid">
          <button type="button" class="ghost-btn sm" data-pz-action="hint" ${pz.solved || pz.hintShown ? 'disabled' : ''}>
            ${pxIcon('eye')} Hint
          </button>
          <button type="button" class="ghost-btn sm" data-pz-action="retry">
            Retry
          </button>
        </div>
        <button type="button" class="ghost-btn sm" style="width:100%" data-a="puzzle-menu">
          ← Back to Main Menu
        </button>
      </section>

      <section class="panel pz-card">
        <h3 class="pz-sec-h">Your Daily Progress</h3>
        <div class="pz-stats-grid">
          <div class="stat-cell"><small>Streak</small><b>🔥 ${streak}d</b></div>
          <div class="stat-cell"><small>Best Streak</small><b>${bestStreak}d</b></div>
          <div class="stat-cell"><small>Solved</small><b>${solvedCount}</b></div>
          <div class="stat-cell"><small>Best Time</small><b>${bestTime !== null ? fmtSec(bestTime) : '—'}</b></div>
        </div>
        <div class="pz-acc-line">
          <span>Accuracy: <b>${accuracy}%</b></span>
          <span>UTC Day: <b>${escHtml(pz.utcDay)}</b></span>
        </div>
        <div class="pz-reset-pill">
          Next daily puzzle in <b id="pz-reset-cd">${fmtCountdown(pz.resetAtMs - Date.now())}</b>
        </div>
      </section>`;
  }

  if (resultHost) {
    if (pz.solved && pz.lastAttemptResult) {
      const r = pz.lastAttemptResult;
      const accNow = Math.max(
        0,
        Math.round(
          (pz.pub.stepCount / Math.max(1, pz.pub.stepCount + r.mistakes)) * 100
        )
      );
      const speedTag =
        r.timeMs <= pz.pub.parSec * 1000
          ? `<span class="pill pill-pine">Under ${pz.pub.parSec}s Par!</span>`
          : `<span class="pill pill-ivory">Completed</span>`;
      const hintTag = r.usedHint
        ? '<span class="pill pill-ivory">Hint Used</span>'
        : '<span class="pill pill-wood">No-Hint Bonus</span>';

      resultHost.hidden = false;
      resultHost.innerHTML = `
        <div class="panel pz-result-card">
          <div class="pz-res-head">
            <h3>${pxIcon('trophy')} ${r.isFirstSolveToday ? 'Daily Puzzle Solved!' : 'Practice Clear!'}</h3>
            <div class="pz-res-pills">${speedTag}${hintTag}</div>
          </div>
          <div class="pz-res-kpis">
            <div class="stat-cell"><small>Verified Time</small><b>${fmtSec(r.timeMs)}</b></div>
            <div class="stat-cell"><small>Daily Score</small><b>${r.score}</b></div>
            <div class="stat-cell"><small>Accuracy</small><b>${accNow}%</b></div>
            <div class="stat-cell"><small>Today’s Rank</small><b>${pz.myRank ? `#${pz.myRank}` : 'Local'}</b></div>
          </div>
          ${
            !r.isFirstSolveToday && pz.myRun?.solved
              ? `<p class="pz-res-note">Your official daily leaderboard record remains your first verified clear: <b>${fmtSec(pz.myRun.timeMs)}</b> (${pz.myRun.score} pts).</p>`
              : ''
          }
          <div class="row" style="justify-content:center;margin:10px 0 0">
            <button type="button" class="ghost-btn sm" data-pz-action="retry">Practice Again</button>
            <button type="button" class="pri sm" data-a="puzzle-menu">Back to Main Menu</button>
          </div>
        </div>`;
    } else {
      resultHost.hidden = true;
      resultHost.innerHTML = '';
    }
  }

  if (right) {
    const medals = ['🥇', '🥈', '🥉'];
    const myOfficialBanner = pz.myRun?.solved
      ? `<div class="pz-my-record">
           <span>Your Official Record Today</span>
           <b>${fmtSec(pz.myRun.timeMs)} · ${pz.myRun.score} pts${pz.myRank ? ` (#${pz.myRank})` : ''}</b>
         </div>`
      : `<div class="pz-my-record is-pending">
           <span>Personal Record</span>
           <b>Not solved yet today</b>
         </div>`;

    const rowsHtml = pz.leaderboard.length
      ? pz.leaderboard
          .map(
            (row) => `
          <div class="pz-lb-row ${row.isMe ? 'is-me' : ''}">
            <span class="pz-lb-rk">${medals[row.rank - 1] || `#${row.rank}`}</span>
            <span class="pz-lb-av">${avSvg(row.avatar, 26)}</span>
            <span class="pz-lb-name">${escHtml(row.name)}${row.isMe ? ' <em class="pz-you">YOU</em>' : ''}</span>
            <span class="pz-lb-time">${fmtSec(row.timeMs)}</span>
            <span class="pz-lb-sc">${row.score}${row.usedHint ? '*' : ''}</span>
          </div>`
          )
          .join('')
      : `<div class="lb-empty" style="margin:8px 0;padding:14px">
           <b>Be the first on today’s board!</b><br>
           <small>Fastest verified solves for ${escHtml(pz.utcDay)} appear here automatically.</small>
         </div>`;

    right.innerHTML = `
      <section class="panel pz-card">
        <h3 class="pz-sec-h">${pxIcon('trophy')} Today’s Fastest Solvers</h3>
        ${myOfficialBanner}
        <div class="pz-lb-list">${rowsHtml}</div>
        <small class="pz-lb-foot">Times are verified by the server against today’s 00:00 UTC puzzle.</small>
      </section>`;
  }
}

function tickPuzzleTimer(): void {
  if (!pz || !pz.open || pz.solved) {
    pzRaf = 0;
    return;
  }
  const now = performance.now();
  pz.elapsedMs = Math.max(0, now - pz.startedAtPerf);

  const timerEl = $('pz-timer');
  const parFill = $('pz-par-fill');
  if (timerEl) {
    const txt = fmtSec(pz.elapsedMs);
    if (timerEl.textContent !== txt) timerEl.textContent = txt;
  }
  if (parFill) {
    const parMs = pz.pub.parSec * 1000;
    const leftRatio = Math.max(0, Math.min(1, 1 - pz.elapsedMs / parMs));
    parFill.style.transform = `scaleX(${leftRatio.toFixed(4)})`;
    parFill.style.background =
      leftRatio > 0.35 ? 'var(--ok)' : leftRatio > 0.12 ? 'var(--cap)' : 'var(--bad)';
  }

  pzRaf = requestAnimationFrame(tickPuzzleTimer);
}

function startPuzzleClock(): void {
  if (!pz) return;
  pz.startedAtPerf = performance.now();
  pz.elapsedMs = 0;
  if (pzRaf) cancelAnimationFrame(pzRaf);
  pzRaf = requestAnimationFrame(tickPuzzleTimer);

  if (pzResetTimer !== null) clearInterval(pzResetTimer);
  pzResetTimer = setInterval(() => {
    if (!pz?.open) return;
    const cd = $('pz-reset-cd');
    if (cd) cd.textContent = fmtCountdown(pz.resetAtMs - Date.now());
  }, 1000);
}

async function handlePuzzleSolved(): Promise<void> {
  if (!pz) return;
  pz.solved = true;
  if (pzRaf) {
    cancelAnimationFrame(pzRaf);
    pzRaf = 0;
  }
  const clientTimeMs = Math.max(250, Math.round(performance.now() - pz.startedAtPerf));
  pz.elapsedMs = clientTimeMs;

  const localScore = computePuzzleScore(
    pz.pub.parSec,
    clientTimeMs,
    pz.mistakes,
    pz.usedHint
  );
  sfx('mate', app.OPT.uiSfx);

  // Immediately show responsive local result while server verifies & updates leaderboard
  pz.lastAttemptResult = {
    timeMs: clientTimeMs,
    score: localScore,
    mistakes: pz.mistakes,
    usedHint: pz.usedHint,
    verified: false,
    isFirstSolveToday: !pz.myRun?.solved,
  };
  renderPuzzleBoard();
  renderPuzzleSidebar();

  // Save local guest cache safely
  const cache = readLocalCache();
  cache.solvedDays = cache.solvedDays || {};
  const isFirstLocal = !cache.solvedDays[pz.utcDay];
  if (isFirstLocal) {
    cache.solvedDays[pz.utcDay] = {
      puzzleId: pz.pub.id,
      timeMs: clientTimeMs,
      mistakes: pz.mistakes,
      usedHint: pz.usedHint,
      score: localScore,
      completedAt: Date.now(),
    };
    const prevDay = utcDayFromMs(Date.now() - 86_400_000);
    cache.currentStreak =
      cache.lastSolvedDay === prevDay ? (cache.currentStreak || 0) + 1 : 1;
    cache.bestStreak = Math.max(cache.bestStreak || 0, cache.currentStreak);
    cache.lastSolvedDay = pz.utcDay;
    cache.bestTimeMs =
      cache.bestTimeMs == null
        ? clientTimeMs
        : Math.min(cache.bestTimeMs, clientTimeMs);
    writeLocalCache(cache);
  }

  // Submit to server for authoritative timing, Neon Postgres persistence, and Daily Leaderboard
  if (pz.attemptToken) {
    try {
      const resp = await fetch('/api/daily-puzzle/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          ...getAuthBody(),
          attemptToken: pz.attemptToken,
          moves: pz.submittedMoves,
          clientTimeMs,
          mistakes: pz.mistakes,
          usedHint: pz.usedHint,
        }),
      });
      if (resp.ok && pz) {
        const data = (await resp.json()) as DailySubmitResponse;
        pz.myRun = data.run;
        pz.myStats = data.stats;
        pz.myRank = data.myRank;
        pz.leaderboard = data.leaderboard;
        pz.lastAttemptResult = {
          timeMs: data.thisAttempt.timeMs,
          score: data.thisAttempt.score,
          mistakes: data.thisAttempt.mistakes,
          usedHint: data.thisAttempt.usedHint,
          verified: true,
          isFirstSolveToday: data.isFirstSolveToday,
        };
        updateMenuBadgeFromState(pz.utcDay, pz.pub, pz.myRun, pz.myStats);
        renderPuzzleSidebar();
        toast(
          data.isFirstSolveToday
            ? `Daily Puzzle solved in ${fmtSec(data.thisAttempt.timeMs)}!`
            : `Practice solved in ${fmtSec(data.thisAttempt.timeMs)}!`
        );
        return;
      }
    } catch {
      // Offline fallback remains active cleanly
    }
  }

  updateMenuBadgeFromState(pz.utcDay, pz.pub, pz.myRun, pz.myStats);
  toast(`Puzzle solved in ${fmtSec(clientTimeMs)}!`);
}

function submitPuzzleMove(from: number, to: number, promo?: PromoPiece): void {
  if (!pz || pz.solved || pz.waitingReply) return;

  const piece = pz.snap.b[from];
  if (!piece || piece[0] !== pz.pub.side) return;
  const isLeg = legal(pz.snap, from).some((m) => m.to === to);
  if (!isLeg) {
    sfx('returnSnap', app.OPT.uiSfx);
    return;
  }

  // If moving a pawn to promotion rank without a chosen piece yet, show inline promotion picker!
  const isPawnPromo = piece[1] === 'P' && (to < 8 || to > 55);
  if (isPawnPromo && !promo) {
    pz.pendingPromo = { from, to };
    renderPuzzlePromoPicker();
    sfx('sel', app.OPT.uiSfx);
    return;
  }

  pz.pendingPromo = null;
  renderPuzzlePromoPicker();

  const check = checkPuzzleStep(pz.puzzleDef, pz.snap, pz.stepIdx, from, to, promo);
  if (!check.ok || !check.nextSnap) {
    pz.mistakes += 1;
    pz.selectedSq = null;
    pz.wrongSq = to;
    sfx('deny', app.OPT.uiSfx);
    toast('Not the best move — try again!');
    renderPuzzleBoard();
    renderPuzzleSidebar();
    if (pzFeedbackTimer !== null) clearTimeout(pzFeedbackTimer);
    pzFeedbackTimer = setTimeout(() => {
      pzFeedbackTimer = null;
      if (!pz) return;
      pz.wrongSq = -1;
      renderPuzzleBoard();
    }, 520);
    return;
  }

  // Correct move!
  const wasCapture = !!pz.snap.b[to] || (piece[1] === 'P' && (from & 7) !== (to & 7));
  const chosenUci = formatUci(from, to, check.appliedMove?.promo);
  pz.submittedMoves.push(chosenUci);
  pz.selectedSq = null;
  pz.wrongSq = -1;
  pz.okSq = to;
  pz.lastFrom = from;
  pz.lastTo = to;
  pz.lastByOpp = false;

  spawnBoardTrail('pz-trail-overlay', {
    from,
    to,
    flip: pz.flip,
    isOpponent: false,
    isCapture: wasCapture,
    isKnight: piece[1] === 'N',
  });

  if (check.solved) {
    pz.snap = check.nextSnap;
    void handlePuzzleSolved();
    return;
  }

  // 2-move puzzle: show player's move first, then play forced opponent reply smoothly after 320ms!
  const midSnap = cloneSnap(pz.snap);
  const legMv = legal(midSnap, from).find((m) => m.to === to);
  if (legMv) apply(midSnap, from, { ...legMv, promo: check.appliedMove?.promo });
  pz.snap = midSnap;
  pz.waitingReply = true;
  sfx('cap', app.OPT.uiSfx);
  renderPuzzleBoard();
  renderPuzzleSidebar();

  const reply = check.oppReply;
  const finalSnap = check.nextSnap;
  if (pzReplyTimer !== null) clearTimeout(pzReplyTimer);
  pzReplyTimer = setTimeout(() => {
    pzReplyTimer = null;
    if (!pz || !pz.open) return;
    const replyPiece = reply ? pz.snap.b[reply.from] : null;
    const replyCap = reply ? !!pz.snap.b[reply.to] : false;
    pz.snap = finalSnap;
    pz.stepIdx += 1;
    pz.waitingReply = false;
    pz.okSq = -1;
    if (reply) {
      pz.lastFrom = reply.from;
      pz.lastTo = reply.to;
      pz.lastByOpp = true;
      spawnBoardTrail('pz-trail-overlay', {
        from: reply.from,
        to: reply.to,
        flip: pz.flip,
        isOpponent: true,
        isCapture: replyCap,
        isKnight: replyPiece?.[1] === 'N',
      });
    }
    sfx('move', app.OPT.uiSfx);
    renderPuzzleBoard();
    renderPuzzleSidebar();
  }, 320);
}

function handlePuzzleSquareClick(sq: number): void {
  if (!pz || !pz.open || pz.solved || pz.waitingReply || pz.pendingPromo) return;
  AU.init();

  if (pz.selectedSq !== null) {
    if (pz.selectedSq === sq) {
      pz.selectedSq = null;
      sfx('desel', app.OPT.uiSfx);
      renderPuzzleBoard();
      return;
    }
    const isLegTarget = legal(pz.snap, pz.selectedSq).some((m) => m.to === sq);
    if (isLegTarget) {
      const from = pz.selectedSq;
      submitPuzzleMove(from, sq);
      return;
    }
  }

  const p = pz.snap.b[sq];
  if (p && p[0] === pz.pub.side) {
    pz.selectedSq = sq;
    sfx('sel', app.OPT.uiSfx);
    renderPuzzleBoard();
  } else if (pz.selectedSq !== null) {
    pz.selectedSq = null;
    sfx('desel', app.OPT.uiSfx);
    renderPuzzleBoard();
  }
}

function pzSqFromPoint(rect: DOMRect, sqSize: number, x: number, y: number): number {
  if (!pz || sqSize <= 0) return -1;
  const col = Math.floor((x - rect.left) / sqSize);
  const row = Math.floor((y - rect.top) / sqSize);
  if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
  const vis = row * 8 + col;
  return pz.flip ? 63 - vis : vis;
}

function positionPzGhost(g: HTMLDivElement, x: number, y: number, touch: boolean): void {
  g.style.transform = touch
    ? `translate3d(${x}px,${y}px,0) translate(-50%,-88%) scale(1.22)`
    : `translate3d(${x}px,${y}px,0) translate(-50%,-56%) scale(1.16)`;
}

function bindPuzzleEventsOnce(): void {
  if (pzEventsBound) return;
  pzEventsBound = true;

  const bd = $('pz-board');
  bd?.addEventListener('click', (e) => {
    if (performance.now() - pzDragEndAt < 65) return;
    const sqEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-pzi]');
    if (!sqEl) return;
    handlePuzzleSquareClick(Number(sqEl.dataset.pzi));
  });

  bd?.addEventListener('pointerdown', (e) => {
    if (!pz || !pz.open || pz.solved || pz.waitingReply || pz.pendingPromo) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const sqEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-pzi]');
    if (!sqEl) return;
    const from = Number(sqEl.dataset.pzi);
    const piece = pz.snap.b[from];
    if (!piece || piece[0] !== pz.pub.side) return;
    const rect = bd.getBoundingClientRect();
    pzDrag = {
      from,
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      on: false,
      touch: e.pointerType === 'touch',
      rect,
      sqSize: rect.width / 8,
      legSet: new Set(legal(pz.snap, from).map((m) => m.to)),
      lastSq: from,
      hoverEl: null,
      hoverCls: '',
      ghost: null,
    };
  });

  addEventListener(
    'pointermove',
    (e) => {
      if (!pzDrag || !pz || e.pointerId !== pzDrag.id) return;
      if (!pzDrag.on) {
        if (Math.hypot(e.clientX - pzDrag.x, e.clientY - pzDrag.y) < 4) return;
        const piece = pz.snap.b[pzDrag.from];
        if (!piece) {
          pzDrag = null;
          return;
        }
        pzDrag.on = true;
        AU.init();
        pz.selectedSq = pzDrag.from;
        sfx('pickup', app.OPT.uiSfx);
        renderPuzzleBoard();
        document.body.classList.add('is-dragging');
        const ghost = document.createElement('div');
        ghost.className = `drag p ${pz.pub.side}`;
        const w = pzDrag.sqSize * 0.96;
        ghost.style.width = `${w}px`;
        ghost.style.height = `${w}px`;
        ghost.innerHTML = `<svg class="pc" viewBox="0 0 100 100"><use href="#${piece[1] === 'B' ? 'B2' : piece[1]}"/></svg>`;
        positionPzGhost(ghost, e.clientX, e.clientY, pzDrag.touch);
        document.body.appendChild(ghost);
        pzDrag.ghost = ghost;
      }

      if (pzDrag.ghost) {
        positionPzGhost(pzDrag.ghost, e.clientX, e.clientY, pzDrag.touch);
      }

      const hi = pzSqFromPoint(pzDrag.rect, pzDrag.sqSize, e.clientX, e.clientY);
      if (hi !== pzDrag.lastSq) {
        if (pzDrag.hoverEl && pzDrag.hoverCls) {
          pzDrag.hoverEl.classList.remove(pzDrag.hoverCls);
          pzDrag.hoverEl = null;
          pzDrag.hoverCls = '';
        }
        pzDrag.lastSq = hi;
        const sqEl = hi >= 0 ? pzSqEls[hi] : null;
        if (sqEl && hi !== pzDrag.from) {
          const cls = pzDrag.legSet.has(hi)
            ? pz.snap.b[hi]
              ? 'hover-cap'
              : 'hover-legal'
            : 'hover-invalid';
          sqEl.classList.add(cls);
          pzDrag.hoverEl = sqEl;
          pzDrag.hoverCls = cls;
        }
      }
      e.preventDefault();
    },
    { passive: false }
  );

  const finishPzDrag = (e: PointerEvent, cancel: boolean): void => {
    const d = pzDrag;
    if (!d || e.pointerId !== d.id) return;
    pzDrag = null;
    document.body.classList.remove('is-dragging');
    if (d.hoverEl && d.hoverCls) d.hoverEl.classList.remove(d.hoverCls);
    d.ghost?.remove();
    if (!d.on || !pz) return;
    pzDragEndAt = performance.now();

    const to = !cancel ? pzSqFromPoint(d.rect, d.sqSize, e.clientX, e.clientY) : -1;
    if (to >= 0 && to !== d.from && d.legSet.has(to)) {
      submitPuzzleMove(d.from, to);
    } else {
      pz.selectedSq = null;
      sfx('desel', app.OPT.uiSfx);
      renderPuzzleBoard();
    }
  };

  addEventListener('pointerup', (e) => finishPzDrag(e, false));
  addEventListener('pointercancel', (e) => finishPzDrag(e, true));

  document.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      '[data-pz-action], [data-pz-promo]'
    );
    if (!btn || !pz?.open) return;

    if (btn.dataset.pzPromo && pz.pendingPromo) {
      const p = btn.dataset.pzPromo as PromoPiece;
      const { from, to } = pz.pendingPromo;
      submitPuzzleMove(from, to, p);
      return;
    }

    const act = btn.dataset.pzAction;
    if (act === 'promo-cancel') {
      pz.pendingPromo = null;
      renderPuzzlePromoPicker();
      sfx('desel', app.OPT.uiSfx);
    } else if (act === 'hint') {
      if (!pz.solved && !pz.hintShown) {
        pz.hintShown = true;
        pz.usedHint = true;
        sfx('sel', app.OPT.uiSfx);
        renderPuzzleBoard();
        renderPuzzleSidebar();
      }
    } else if (act === 'retry') {
      void restartDailyPuzzle();
    }
  });
}

async function restartDailyPuzzle(): Promise<void> {
  if (!pz) return;
  clearPuzzleTimers();
  pz.snap = parsePuzzleFen(pz.pub.fen);
  pz.stepIdx = 0;
  pz.submittedMoves = [];
  pz.selectedSq = null;
  pz.lastFrom = -1;
  pz.lastTo = -1;
  pz.wrongSq = -1;
  pz.okSq = -1;
  pz.hintShown = false;
  pz.usedHint = false;
  pz.mistakes = 0;
  pz.solved = false;
  pz.waitingReply = false;
  pz.pendingPromo = null;
  pz.lastByOpp = false;
  pz.lastAttemptResult = null;
  clearBoardTrails('pz-trail-overlay');
  pz.attemptToken = await requestServerAttemptToken();
  renderPuzzlePromoPicker();
  renderPuzzleBoard();
  renderPuzzleSidebar();
  startPuzzleClock();
  sfx('start', app.OPT.uiSfx);
}

export async function openDailyPuzzle(): Promise<void> {
  bindPuzzleEventsOnce();
  clearPuzzleTimers();
  setInMatchLayout(false);

  const menu = $('menu');
  const game = $('game');
  const puzzleMain = $('puzzle');
  const m = $('m');
  if (menu) menu.hidden = true;
  if (game) game.hidden = true;
  if (m) m.hidden = true;
  if (puzzleMain) puzzleMain.hidden = false;

  // Immediate local fallback while authoritative server data loads (~50ms)
  let utcDay = utcDayFromMs();
  let resetAtMs = nextUtcMidnightMs();
  let def = getDailyPuzzleForDay(utcDay);
  let pub = toPublicPuzzle(def);
  let myRun: DailyPuzzleRunRecord | null = null;
  let myStats: DailyPuzzleStatsRecord | null = null;
  let myRank: number | null = null;
  let leaderboard: DailyLeaderboardRow[] = [];

  try {
    if (!app.PROF.id) {
      await ensureServerIdentity();
    }
    const q = getAuthQuery();
    const resp = await fetch(`/api/daily-puzzle${q ? '?' + q : ''}`, {
      headers: { accept: 'application/json', ...getAuthHeaders() },
    });
    if (resp.ok) {
      const data = (await resp.json()) as DailyApiResponse;
      utcDay = data.utcDay;
      resetAtMs = data.resetAtMs;
      pub = data.puzzle;
      def = getPuzzleById(pub.id) || getDailyPuzzleForDay(utcDay);
      myRun = data.myRun;
      myStats = data.myStats;
      myRank = data.myRank;
      leaderboard = data.leaderboard || [];
    }
  } catch {
    // Offline fallback ready
  }

  const attemptToken = await requestServerAttemptToken();

  pz = {
    open: true,
    utcDay,
    resetAtMs,
    puzzleDef: def,
    pub,
    snap: parsePuzzleFen(pub.fen),
    flip: pub.side === 'b',
    stepIdx: 0,
    submittedMoves: [],
    selectedSq: null,
    lastFrom: -1,
    lastTo: -1,
    lastByOpp: false,
    wrongSq: -1,
    okSq: -1,
    hintShown: false,
    usedHint: false,
    mistakes: 0,
    startedAtPerf: performance.now(),
    elapsedMs: 0,
    solved: false,
    waitingReply: false,
    attemptToken,
    pendingPromo: null,
    myRun,
    myStats,
    myRank,
    leaderboard,
    lastAttemptResult: null,
  };

  clearBoardTrails('pz-trail-overlay');
  buildPuzzleBoardDom();
  renderPuzzlePromoPicker();
  renderPuzzleBoard();
  renderPuzzleSidebar();
  startPuzzleClock();
  updateMenuBadgeFromState(utcDay, pub, myRun, myStats);
  sfx('start', app.OPT.uiSfx);
}

export function closeDailyPuzzle(): void {
  clearPuzzleTimers();
  clearBoardTrails('pz-trail-overlay');
  if (pz) {
    pz.open = false;
    pz.pendingPromo = null;
  }
  const pop = $('pz-promo-pop');
  if (pop) pop.remove();

  const puzzleMain = $('puzzle');
  const menu = $('menu');
  if (puzzleMain) puzzleMain.hidden = true;
  if (menu) menu.hidden = false;
  sfx('ui', app.OPT.uiSfx);
}
