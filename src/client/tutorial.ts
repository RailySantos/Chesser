import type { Color, PieceType } from '../shared/types';
import { pc } from './data';
import { $ } from './state';

interface MiniPiece {
  r: number; // 0..3
  c: number; // 0..3
  side: Color;
  t: PieceType;
  cls?: string;
  badge?: string;
  ring?: boolean;
}

interface MiniArrow {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  color: string;
  dashed?: boolean;
}

function miniBoard(
  pieces: MiniPiece[],
  marks: Record<string, string> = {},
  arrows: MiniArrow[] = [],
  size = 4
): string {
  let cells = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const key = `${r},${c}`;
      const cls = `tb-sq ${(r + c) % 2 ? 'd' : 'l'} ${marks[key] || ''}`.trim();
      const piece = pieces.find((p) => p.r === r && p.c === c);
      const pieceHtml = piece
        ? `<span class="p ${piece.side} ${piece.cls || ''}">${pc(piece.t)}</span>${
            piece.ring
              ? '<svg class="tb-rec-ring" viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="40"/><circle class="fg" cx="50" cy="50" r="40" stroke-dasharray="251.2" stroke-dashoffset="90"/></svg>'
              : ''
          }${piece.badge || ''}`
        : '';
      cells += `<div class="${cls}">${pieceHtml}</div>`;
    }
  }

  const unit = 100 / size;
  const arrowSvg = arrows.length
    ? `<svg class="tb-arrows" viewBox="0 0 100 100" aria-hidden="true">
        <defs>${arrows
          .map(
            (a, i) =>
              `<marker id="tb-ah-${i}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 1L10 5L0 9z" fill="${a.color}"/></marker>`
          )
          .join('')}</defs>
        ${arrows
          .map((a, i) => {
            const x1 = a.c1 * unit + unit / 2;
            const y1 = a.r1 * unit + unit / 2;
            const x2 = a.c2 * unit + unit / 2;
            const y2 = a.r2 * unit + unit / 2;
            const dx = x2 - x1;
            const dy = y2 - y1;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            const sx = x1 + ux * 6;
            const sy = y1 + uy * 6;
            const ex = x2 - ux * 6;
            const ey = y2 - uy * 6;
            return `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${a.color}" stroke-width="3.6" stroke-linecap="round"${a.dashed ? ' stroke-dasharray="5 3.5"' : ''} marker-end="url(#tb-ah-${i})"/>`;
          })
          .join('')}
      </svg>`
    : '';

  return `<div class="tb-wrap" style="--tb-n:${size}"><div class="tb-grid">${cells}</div>${arrowSvg}</div>`;
}

interface TutorialStep {
  short: string;
  title: string;
  visual: () => string;
  points: string[];
  tip: string;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    short: 'No Turns',
    title: 'Move Anytime — No Waiting!',
    visual: () =>
      miniBoard(
        [
          { r: 0, c: 2, side: 'b', t: 'P' },
          { r: 3, c: 1, side: 'w', t: 'P' },
          { r: 3, c: 3, side: 'w', t: 'N' },
          { r: 0, c: 0, side: 'b', t: 'R' },
        ],
        { '2,1': 'mv', '1,2': 'mv' },
        [
          { r1: 3, c1: 1, r2: 1, c2: 1, color: '#4ecb71' },
          { r1: 0, c1: 2, r2: 2, c2: 2, color: '#7ea2ff' },
        ]
      ),
    points: [
      'Both players move whenever they want on the same board.',
      'Click-to-move <b>or</b> drag-and-drop any of your ready pieces.',
      'Green dots show empty legal squares; orange rings show captures.',
    ],
    tip: 'On one screen (Local 2P), White and Black keep separate selections!',
  },
  {
    short: 'Cooldown',
    title: '1-Second Player Cooldown',
    visual: () => `
      <div class="tb-cd-demo">
        <div class="tb-cd-card">
          <div class="tb-cd-head"><b>You (White)</b><span class="st rdy" id="tut-cd-st">READY</span></div>
          <div class="barw"><i id="tut-cd-bar" style="width:100%;background:var(--ok)"></i></div>
        </div>
        <div class="tb-cd-card">
          <div class="tb-cd-head"><b>Opponent (Black)</b><span class="st rdy">INDEPENDENT</span></div>
          <div class="barw"><i style="width:100%;background:#6b93ff"></i></div>
        </div>
        <button type="button" class="pri sm" data-tut-demo="cd">Test 1s Cooldown</button>
      </div>`,
    points: [
      'Every move starts <b>your own</b> 1-second cooldown bar.',
      'Your opponent’s cooldown never slows you down.',
      'You can customize the cooldown speed (0.5s – 3s) in <b>Settings</b>.',
    ],
    tip: 'Watch your bar flash green — that means you can strike again!',
  },
  {
    short: 'Recovery',
    title: 'Captures & 1.5s Recovery Ring',
    visual: () =>
      miniBoard(
        [
          { r: 1, c: 2, side: 'w', t: 'R', ring: true },
          { r: 3, c: 0, side: 'w', t: 'N' },
          { r: 0, c: 0, side: 'b', t: 'B' },
        ],
        { '1,2': 'rec', '1,1': 'mv', '2,2': 'mv' },
        [{ r1: 3, c1: 0, r2: 1, c2: 1, color: '#4ecb71' }]
      ),
    points: [
      'A piece that <b>captures</b> freezes for <b>1.5 seconds</b>.',
      'The spinning blue ring shows exactly how much rest is left.',
      'Only <b>that</b> piece rests — all your other pieces stay free to move!',
    ],
    tip: 'Be careful: taking a defended pawn with your Queen traps it for 1.5s!',
  },
  {
    short: 'Premoves',
    title: 'Queue a Move While Waiting',
    visual: () =>
      miniBoard(
        [
          { r: 3, c: 1, side: 'w', t: 'N' },
          { r: 1, c: 2, side: 'b', t: 'P' },
        ],
        { '3,1': 'qd-from', '1,2': 'qd-to' },
        [{ r1: 3, c1: 1, r2: 1, c2: 2, color: '#68b8ff', dashed: true }]
      ),
    points: [
      'Chain up to <b>5 premoves</b> in a row while on cooldown or recovering.',
      'A faded <b>ghost piece</b> with a number (<b>1, 2, 3…</b>) marks where it will land.',
      'Each premove fires automatically when ready — illegal ones cancel safely.',
    ],
    tip: 'Right-click, press Esc, or click your queued square to clear the queue.',
  },
  {
    short: 'Threats',
    title: 'Threat & Protection Badges',
    visual: () =>
      miniBoard(
        [
          {
            r: 2,
            c: 1,
            side: 'w',
            t: 'Q',
            badge: '<span class="ind-badge ind-hang">!</span>',
          },
          {
            r: 2,
            c: 3,
            side: 'w',
            t: 'N',
            badge:
              '<span class="ind-badge ind-atk">⚔</span><span class="ind-badge ind-def">🛡</span>',
          },
          { r: 0, c: 1, side: 'b', t: 'R' },
          { r: 0, c: 3, side: 'b', t: 'R' },
          { r: 3, c: 2, side: 'w', t: 'P' },
        ],
        { '2,1': 'is-hanging' }
      ),
    points: [
      '<b>! (Red):</b> Hanging piece — attacked and undefended!',
      '<b>⚔ (Orange):</b> Under attack (but currently defended).',
      '<b>🛡 (Green):</b> Protected by another friendly piece.',
    ],
    tip: 'Switch between Off, Basic, and Full indicators anytime in Settings.',
  },
  {
    short: 'Special',
    title: 'Special Chess Moves',
    visual: () => `
      <div class="tb-special-grid">
        <div class="tb-spec-card">
          ${miniBoard(
            [
              { r: 2, c: 0, side: 'w', t: 'K' },
              { r: 2, c: 3, side: 'w', t: 'R' },
            ],
            { '2,2': 'mv' },
            [{ r1: 2, c1: 0, r2: 2, c2: 2, color: '#f3cd63' }]
          )}
          <b>Castling</b>
          <small>Move King 2 squares toward an unmoved Rook.</small>
        </div>
        <div class="tb-spec-card">
          ${miniBoard(
            [{ r: 1, c: 1, side: 'w', t: 'P' }],
            { '0,1': 'sel' },
            [{ r1: 1, c1: 1, r2: 0, c2: 1, color: '#f3cd63' }]
          )}
          <b>Promotion</b>
          <small>Pick Q, R, B, or N — or turn on Auto-Queen.</small>
        </div>
      </div>`,
    points: [
      '<b>Castling:</b> Protect your King by sliding it 2 squares beside a Rook.',
      '<b>En Passant:</b> Special pawn capture when an enemy pawn jumps 2 squares past yours.',
      '<b>Promotion:</b> Choose Queen, Rook, Bishop, or Knight on the final rank.',
    ],
    tip: 'In Settings, toggle Auto-Queen for even faster endgame races.',
  },
  {
    short: 'Endings',
    title: 'Winning & Draw Rules',
    visual: () => `
      <div class="tb-end-grid">
        <div class="tb-end-card win-card">
          <b>👑 Checkmate</b>
          <small>Trap the enemy King with no legal escape — instant victory!</small>
        </div>
        <div class="tb-end-card draw-card">
          <b>🤝 Stalemate</b>
          <small>No legal moves left and not in check.</small>
        </div>
        <div class="tb-end-card draw-card">
          <b>⚖ Insufficient Material</b>
          <small>K vs K, K+B/N vs K, or same-color bishops.</small>
        </div>
        <div class="tb-end-card draw-card">
          <b>🔁 3× Repetition / 100 Quiet Moves</b>
          <small>Repeating the board 3 times or 100 moves with no capture/pawn push.</small>
        </div>
      </div>`,
    points: [
      'You <b>cannot</b> leave your King in check or capture an enemy King.',
      'In check? You must <b>block</b>, <b>capture the attacker</b>, or <b>move your King</b>.',
      'Press <b>F</b> to flip the board, or <b>Esc</b> to cancel a selection.',
    ],
    tip: 'Want to double-check all rules? Open Settings → Run Rules Self-Test!',
  },
];

let curStep = 0;
let demoRaf = 0;

export function getTutorialStep(): number {
  return curStep;
}

export function setTutorialStep(idx: number): void {
  curStep = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, idx));
  if (demoRaf) {
    cancelAnimationFrame(demoRaf);
    demoRaf = 0;
  }
}

export function runCooldownDemo(): void {
  if (demoRaf) cancelAnimationFrame(demoRaf);
  const start = performance.now();
  const dur = 1000;
  const frame = (): void => {
    const st = $('tut-cd-st');
    const bar = $('tut-cd-bar');
    if (!st || !bar) {
      demoRaf = 0;
      return;
    }
    const left = Math.max(0, dur - (performance.now() - start));
    if (left > 0) {
      st.textContent = `COOLDOWN ${(left / 1000).toFixed(1)}s`;
      st.className = 'st cd';
      bar.style.width = `${100 * (1 - left / dur)}%`;
      bar.style.background = 'var(--cap)';
      demoRaf = requestAnimationFrame(frame);
    } else {
      st.textContent = 'READY!';
      st.className = 'st rdy';
      bar.style.width = '100%';
      bar.style.background = 'var(--ok)';
      demoRaf = 0;
    }
  };
  frame();
}

export function renderTutorialHtml(): string {
  const step = TUTORIAL_STEPS[curStep];
  const isFirst = curStep === 0;
  const isLast = curStep === TUTORIAL_STEPS.length - 1;

  return `
    <div class="tut-head">
      <h2>How to Play</h2>
      <span class="tut-count">Step ${curStep + 1} / ${TUTORIAL_STEPS.length}</span>
    </div>
    <div class="tut-tabs" role="tablist" aria-label="Tutorial Sections">
      ${TUTORIAL_STEPS.map(
        (s, i) =>
          `<button type="button" class="sm ${i === curStep ? 'on' : 'ghost-btn'}" data-tut-step="${i}" role="tab" aria-selected="${i === curStep}">${i + 1}. ${s.short}</button>`
      ).join('')}
    </div>
    <div class="tut-stage">
      <h3>${step.title}</h3>
      <div class="tut-visual">${step.visual()}</div>
      <ul class="tut-points">
        ${step.points.map((pt) => `<li>${pt}</li>`).join('')}
      </ul>
      <div class="tut-tip">💡 ${step.tip}</div>
    </div>
    <div class="tut-nav">
      <button type="button" class="ghost-btn sm" data-tut-nav="prev"${isFirst ? ' disabled' : ''}>← Back</button>
      <div class="tut-dots" aria-hidden="true">
        ${TUTORIAL_STEPS.map((_, i) => `<i class="${i === curStep ? 'on' : ''}"></i>`).join('')}
      </div>
      ${
        isLast
          ? '<button type="button" class="pri sm" data-a="close">Got It!</button>'
          : '<button type="button" class="pri sm" data-tut-nav="next">Next →</button>'
      }
    </div>
    <div style="text-align:center;margin-top:8px">
      <button type="button" class="ghost-btn sm" data-a="close">Close Tutorial</button>
    </div>`;
}
