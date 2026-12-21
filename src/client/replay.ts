import { getAtmosphereInfo } from '../shared/atmosphere';
import { formatEndReason } from '../shared/engine';
import { clampReplayStep, decodeBoard, type MatchReplayRecord } from '../shared/replay';
import { F, type PieceType } from '../shared/types';
import { sfx } from './audio';
import { pc } from './data';
import { modal, openStats } from './modals';
import { app, escHtml, fmtTime } from './state';

const SPEEDS = [0.5, 1, 2, 4] as const;

let activeReplay: MatchReplayRecord | null = null;
let curStep = 0;
let playing = false;
let speedIdx = 1; // 1x default
let flipBoard = false;
let playTimer: ReturnType<typeof setTimeout> | null = null;

export function isReplayOpen(): boolean {
  return activeReplay !== null;
}

export function stopReplayPlayback(): void {
  playing = false;
  if (playTimer !== null) {
    clearTimeout(playTimer);
    playTimer = null;
  }
}

export function closeReplay(): void {
  stopReplayPlayback();
  activeReplay = null;
}

export function openReplayByIndex(recentIdx: number): void {
  const match = (app.PROF.recent || [])[recentIdx];
  if (!match || !match.replay || !match.replay.frames.length) return;
  openReplayRecord(match.replay);
}

export async function openReplayByServerId(matchId: string): Promise<void> {
  try {
    const resp = await fetch(`/api/matches/${encodeURIComponent(matchId)}`, {
      headers: { accept: 'application/json' },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { match?: { replayJson?: MatchReplayRecord } };
    const rec = data.match?.replayJson;
    if (rec && Array.isArray(rec.frames) && rec.frames.length) {
      openReplayRecord(rec);
    }
  } catch {
    // Ignore offline error
  }
}

export function openReplayRecord(record: MatchReplayRecord): void {
  stopReplayPlayback();
  activeReplay = record;
  curStep = 0;
  flipBoard = record.mySide === 'b';
  renderReplayModal();
}

export function replayGoTo(step: number): void {
  if (!activeReplay) return;
  curStep = clampReplayStep(activeReplay, step);
  if (curStep >= activeReplay.frames.length - 1) {
    stopReplayPlayback();
  }
  sfx('sel', app.OPT.uiSfx);
  renderReplayModal();
}

export function replayStepBy(delta: number): void {
  if (!activeReplay) return;
  stopReplayPlayback();
  const next = clampReplayStep(activeReplay, curStep + delta);
  if (next !== curStep) {
    curStep = next;
    const f = activeReplay.frames[curStep];
    sfx(f?.cap ? 'cap' : f?.kind === 'reprieve' ? 'reprieve' : 'move', app.OPT.uiSfx);
    renderReplayModal();
  }
}

export function replayTogglePlay(): void {
  if (!activeReplay) return;
  if (playing) {
    stopReplayPlayback();
    renderReplayModal();
    return;
  }
  if (curStep >= activeReplay.frames.length - 1) {
    curStep = 0;
  }
  playing = true;
  renderReplayModal();
  scheduleNextTick();
}

export function replayCycleSpeed(nextIdx?: number): void {
  if (typeof nextIdx === 'number' && nextIdx >= 0 && nextIdx < SPEEDS.length) {
    speedIdx = nextIdx;
  } else {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
  }
  sfx('tab', app.OPT.uiSfx);
  if (playing) {
    if (playTimer !== null) clearTimeout(playTimer);
    scheduleNextTick();
  }
  renderReplayModal();
}

export function replayToggleFlip(): void {
  flipBoard = !flipBoard;
  sfx('ui', app.OPT.uiSfx);
  renderReplayModal();
}

export function replayBackToHistory(): void {
  closeReplay();
  sfx('tab', app.OPT.uiSfx);
  openStats();
}

function scheduleNextTick(): void {
  if (!playing || !activeReplay) return;
  if (curStep >= activeReplay.frames.length - 1) {
    stopReplayPlayback();
    renderReplayModal();
    return;
  }
  const cur = activeReplay.frames[curStep];
  const nxt = activeReplay.frames[curStep + 1];
  const rawDelta = nxt ? Math.max(250, Math.min(2400, nxt.at - cur.at)) : 800;
  const speed = SPEEDS[speedIdx] || 1;
  const delay = Math.max(160, Math.round(rawDelta / speed));
  playTimer = setTimeout(() => {
    if (!playing || !activeReplay) return;
    curStep = clampReplayStep(activeReplay, curStep + 1);
    const f = activeReplay.frames[curStep];
    sfx(f?.cap ? 'cap' : f?.kind === 'reprieve' ? 'reprieve' : 'move', app.OPT.uiSfx);
    if (curStep >= activeReplay.frames.length - 1) {
      stopReplayPlayback();
    }
    renderReplayModal();
    if (playing) scheduleNextTick();
  }, delay);
}

function renderReplayModal(): void {
  const rec = activeReplay;
  if (!rec || !rec.frames.length) return;
  const f = rec.frames[curStep] || rec.frames[0];
  const board = decodeBoard(f.board);
  const totalSteps = rec.frames.length - 1;
  const atmo = getAtmosphereInfo(f.atmo);
  const diff = f.matW - f.matB;
  const totMat = Math.max(1, f.matW + f.matB);
  const wPct = Math.round((f.matW / totMat) * 100);
  const leadTxt = diff === 0 ? 'EVEN' : diff > 0 ? `WHITE +${diff}` : `BLACK +${-diff}`;

  let sqs = '';
  for (let n = 0; n < 64; n++) {
    const i = flipBoard ? 63 - n : n;
    const p = board[i];
    const r = i >> 3;
    const fl = i & 7;
    let cls = `sq ${(r + fl) % 2 ? 'd' : 'l'}`;
    if (f.from === i || f.to === i) cls += ' last';
    if (p && p[1] === 'K' && ((p[0] === 'w' && f.checkW) || (p[0] === 'b' && f.checkB))) {
      cls += ' chk';
    }
    if (f.eventTag === 'freeze' && p && p[1] === 'K' && p[0] !== f.c) {
      cls += ' frozen-king';
    }
    if (f.kind === 'reprieve' && f.to === i) {
      cls += ' reprieve-king';
    }
    const pieceHtml = p ? `<span class="p ${p[0]}">${pc(p[1] as PieceType)}</span>` : '';
    const rk = fl === (flipBoard ? 7 : 0) ? `<em class="rk">${8 - r}</em>` : '';
    const flEl = r === (flipBoard ? 0 : 7) ? `<em class="fl">${F[fl]}</em>` : '';
    sqs += `<div class="${cls}">${pieceHtml}${rk}${flEl}</div>`;
  }

  const resTxt = !rec.winner
    ? 'DRAW'
    : `${rec.winner === 'w' ? rec.white : rec.black} Won`;
  const speedStr = `${(rec.cdMs / 1000).toFixed(rec.cdMs % 1000 ? 1 : 0)}s cd`;
  const timelineHtml = rec.frames
    .map((fr, idx) => {
      const evDot = fr.eventTag ? `<span class="rp-ev rp-ev-${fr.eventTag}">${fr.eventTag === 'freeze' ? '❄' : fr.eventTag === 'reprieve' ? '✨' : fr.eventTag === 'combo' ? '🔥' : fr.eventTag === 'promo' ? '♛' : fr.eventTag === 'check' ? '!' : '★'}</span>` : '';
      return `<button type="button" class="rp-step ${idx === curStep ? 'on' : ''}" data-rp-step="${idx}">
        <span class="rp-num">#${idx}</span>
        <span class="rp-lbl">${escHtml(fr.label)}</span>
        ${evDot}
        <time>${(fr.at / 1000).toFixed(1)}s</time>
      </button>`;
    })
    .join('');

  modal(
    `<div class="rp-wrap">
      <div class="rp-head">
        <div>
          <h2>Match Replay</h2>
          <div class="rp-sub">
            <b>${escHtml(rec.white)}</b> (W) vs <b>${escHtml(rec.black)}</b> (B) ·
            <span>${escHtml(rec.modeLabel)}</span> · <span>${speedStr}</span> · <b>${escHtml(resTxt)}</b>
          </div>
        </div>
        <div class="rp-head-acts">
          <button type="button" class="ghost-btn sm" data-rp="flip" title="Flip Board">⇄ Flip</button>
          <button type="button" class="ghost-btn sm" data-rp="history">← History</button>
        </div>
      </div>

      <div class="rp-grid">
        <div class="rp-board-col">
          <div class="rp-meta-bar">
            <span class="rp-clock">⏱ ${(f.at / 1000).toFixed(1)}s / ${fmtTime(rec.durMs)}</span>
            <span class="cl-pill atmo-pill atmo-${f.atmo}">${atmo.ico} ${atmo.label}</span>
            <span class="rp-pos-txt">Move ${curStep} / ${totalSteps}</span>
          </div>
          ${
            f.eventText
              ? `<div class="rp-event-banner rp-ev-${f.eventTag || 'end'}">${escHtml(f.eventText)}</div>`
              : ''
          }
          <div class="rp-board-frame">
            <div class="rp-board" role="grid" aria-label="Replay Chessboard">${sqs}</div>
          </div>

          <div class="rp-controls">
            <button type="button" class="ghost-btn sm" data-rp="first" ${curStep === 0 ? 'disabled' : ''} title="First (Home)">⏮</button>
            <button type="button" class="ghost-btn sm" data-rp="prev" ${curStep === 0 ? 'disabled' : ''} title="Previous (←)">◀</button>
            <button type="button" class="pri sm rp-play-btn" data-rp="play" title="Play / Pause (Space)">${playing ? '⏸ Pause' : '▶ Play'}</button>
            <button type="button" class="ghost-btn sm" data-rp="next" ${curStep >= totalSteps ? 'disabled' : ''} title="Next (→)">▶</button>
            <button type="button" class="ghost-btn sm" data-rp="last" ${curStep >= totalSteps ? 'disabled' : ''} title="Last (End)">⏭</button>
            <div class="rp-speeds" role="group" aria-label="Playback Speed">
              ${SPEEDS.map((sp, i) => `<button type="button" class="sm ${i === speedIdx ? 'on' : 'ghost-btn'}" data-rp-spd="${i}">${sp}×</button>`).join('')}
            </div>
          </div>
        </div>

        <div class="rp-side-col">
          <div class="rp-info-box">
            <div class="mat-head"><h4>Material</h4><span class="mat-lead ${diff === 0 ? 'even' : diff > 0 ? 'w' : 'b'}">${leadTxt}</span></div>
            <div class="mat-bar"><div class="mat-w" style="width:${wPct}%"></div><div class="mat-b" style="width:${100 - wPct}%"></div><i class="mat-mid"></i></div>
            <div class="rp-stats-mini">
              <span>Caps W/B: <b>${f.capsW}/${f.capsB}</b></span>
              <span>CD W/B: <b>${(f.cdLeftW / 1000).toFixed(1)}s/${(f.cdLeftB / 1000).toFixed(1)}s</b></span>
              <span>Rec: <b>${f.recCount}</b></span>
            </div>
            <small class="rp-end-note">${escHtml(formatEndReason(rec.why))}</small>
          </div>
          <h3>Move Timeline</h3>
          <div class="rp-timeline" id="rp-timeline">${timelineHtml}</div>
        </div>
      </div>
    </div>`,
    'box box-replay'
  );

  // Scroll active step into view cleanly inside the timeline
  const activeBtn = document.querySelector<HTMLElement>('.rp-step.on');
  activeBtn?.scrollIntoView({ block: 'nearest' });
}
