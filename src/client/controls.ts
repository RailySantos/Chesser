import { fresh, legal, sqn, tryMove } from '../shared/engine';
import type { Color, PromoPiece } from '../shared/types';
import { aiPick } from './ai';
import { AU, sfx } from './audio';
import { openPromoPicker, showMatchSummary, updateMenuProfilePill } from './modals';
import { fxMove, render } from './render';
import { app, $, canInteractSide, cardElFor, say } from './state';
import { saveStorage } from './storage';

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
  app.Q[c] = { from, to, promo };
  S.sel[c] = null;
  sfx('premoveQueue', app.OPT.uiSfx);
  const now = performance.now();
  const waitMs = Math.max(0, (S.ready[c] || 0) - now, (S.rec[from] || 0) - now);
  const cardEl = cardElFor(c);
  if (cardEl) {
    cardEl.classList.remove('deny');
    void cardEl.offsetWidth;
    cardEl.classList.add('deny');
  }
  say(
    `${app.P[c]}: premove queued (${sqn(from).toUpperCase()} → ${sqn(to).toUpperCase()}${waitMs > 0 ? ' · ' + (waitMs / 1000).toFixed(1) + 's' : ''})`
  );
  render();
}

export function cancelPremove(c: Color, silent = false): void {
  if (!app.Q[c]) return;
  app.Q[c] = null;
  if (!silent) {
    sfx('premoveCancel', app.OPT.uiSfx);
    say(`${app.P[c]}: premove cancelled`);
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
  const c0: Record<Color, boolean> = { ...S.check };
  const now = performance.now();
  const r = tryMove(S, c, from, to, now, promo);
  if (!r.ok) {
    if (wasPremove) {
      sfx('premoveCancel', app.OPT.uiSfx);
      say(`${app.P[c]}: queued premove became illegal`);
    }
    return false;
  }
  if (wasPremove) sfx('premoveExec', app.OPT.uiSfx);
  fxMove(c, from, to, c0, wasPremove);
  S.sel[c] = null;
  render();
  if ((S.status as string) === 'over') finishLocalGame();
  return true;
}

export function attemptMove(c: Color, from: number, to: number): boolean {
  const S = app.S;
  if (!S || S.status !== 'play') return false;
  const now = performance.now();
  const onCd = now < S.ready[c];
  const onRec = (S.rec[from] || 0) > now;

  const isLeg = legal(S, from).some((m) => m.to === to);
  if (!isLeg) {
    sfx('returnSnap', app.OPT.uiSfx);
    if (S.check[c]) say(`${app.P[c]}: king is in check — block, capture, or move the king`);
    return false;
  }

  if (onCd || onRec) {
    queuePremove(c, from, to, 'Q');
    return true;
  }

  if (isPromoMove(c, from, to) && canInteractSide(c) && !app.OPT.autoQueen) {
    app.PENDING_PROMO = { c, from, to };
    openPromoPicker(c);
    return true;
  }

  return execMove(c, from, to, 'Q', false);
}

export function aiStep(): void {
  const S = app.S;
  const m = $('m');
  if (!S || S.status !== 'play' || !app.MODE.ai || (m && !m.hidden)) return;
  const c = app.MODE.ai;
  const now = performance.now();
  if (now < S.ready[c]) {
    app.AI.t = 0;
    return;
  }
  if (!app.AI.t) {
    app.AI.t = now + app.AI.d();
    return;
  }
  if (now < app.AI.t) return;
  app.AI.t = 0;
  const mv = aiPick(S, c, app.MODE.lv);
  if (mv) execMove(c, mv[0], mv[1], 'Q', false);
}

export function startMatch(): void {
  app.AN = {};
  app.RD = { w: 1, b: 1 };
  app.Q = { w: null, b: null };
  app.AI.t = 0;
  app.PENDING_PROMO = null;
  app.MODE = {
    ai: app.SET.vs ? (app.SET.me === 'w' ? 'b' : 'w') : null,
    lv: app.SET.lv,
    ranked: false,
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

  app.FLIP = app.MODE.ai === 'w';
  app.S = fresh(performance.now(), app.CD);

  const menu = $('menu');
  const game = $('game');
  const m = $('m');
  if (menu) menu.hidden = true;
  if (game) game.hidden = false;
  if (m) m.hidden = true;

  render();
  sfx('start', app.OPT.uiSfx);
}

export function finishLocalGame(): void {
  const S = app.S;
  if (!S) return;
  app.Q = { w: null, b: null };
  app.PENDING_PROMO = null;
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

  app.PROF.recent = [
    {
      opp: app.P[oppSide],
      res,
      why: S.why,
      moves: S.hist.length,
      caps: S.cap[mySide].length,
      durMs: dur,
      mode: app.MODE.ai ? `AI (${app.MODE.lv})` : 'Local 2P',
      ts: Date.now(),
    },
    ...(app.PROF.recent || []),
  ].slice(0, 30);

  saveStorage();
  updateMenuProfilePill();

  setTimeout(
    () => {
      sfx(res === 'L' ? 'loss' : 'end', app.OPT.uiSfx);
      showMatchSummary(dur);
    },
    app.OPT.anim === 'off' ? 50 : 1000
  );
}

function clearHoverClasses(): void {
  document
    .querySelectorAll('.sq.hover-legal,.sq.hover-cap,.sq.hover-premove,.sq.hover-invalid')
    .forEach((el) => {
      el.classList.remove('hover-legal', 'hover-cap', 'hover-premove', 'hover-invalid');
    });
}

export function clickSq(i: number): void {
  const S = app.S;
  if (!S || S.status !== 'play' || app.PENDING_PROMO) return;
  AU.init();
  const now = performance.now();
  const p = S.b[i];

  // 1. Check if clicking a legal destination for an already-selected piece FIRST
  const cands = (['w', 'b'] as const).filter((c) => {
    const sel = S.sel[c];
    return sel !== null && legal(S, sel).some((m) => m.to === i);
  });
  if (cands.length) {
    const c = cands.length > 1 ? (S.selAt.w > S.selAt.b ? 'w' : 'b') : cands[0];
    const from = S.sel[c];
    if (from !== null) {
      attemptMove(c, from, i);
      return;
    }
  }

  // 2. Cancel a queued premove ONLY when its OWN player clicks its origin/target
  // (Prevents an opponent in Local 2P from accidentally cancelling the other player's premove)
  const qHit = (['w', 'b'] as const).find((c) => {
    const q = app.Q[c];
    if (!q || S.sel[c] !== null) return false;
    if (q.from === i) return true;
    if (q.to === i) return !p || p[0] === c;
    return false;
  });
  if (qHit) {
    cancelPremove(qHit);
    return;
  }

  // 3. Select or deselect a piece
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
    if (!was && S.check[q] && !legal(S, i).length) {
      sfx('deny', app.OPT.uiSfx);
      say(`${app.P[q]}: king in check — block, capture, or move the king`);
    }
    render();
    return;
  }

  // 4. Clicking empty square clears active selection
  const c: Color = S.selAt.w > S.selAt.b ? 'w' : 'b';
  if (S.sel[c] !== null) {
    S.sel[c] = null;
    sfx('desel', app.OPT.uiSfx);
    render();
  }
}

export function bindBoardControls(): void {
  const board = $('board');
  if (!board) return;

  board.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const q = target?.closest<HTMLElement>('[data-i]');
    if (q && performance.now() - app.DT > 90) {
      clickSq(Number(q.dataset.i));
    }
  });

  board.addEventListener('contextmenu', (e) => {
    const S = app.S;
    if (!S) return;
    e.preventDefault();
    for (const c of ['w', 'b'] as const) {
      if (app.Q[c]) cancelPremove(c);
    }
    S.sel.w = null;
    S.sel.b = null;
    render();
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
    const p = S.b[i];
    if (!p || !canInteractSide(p[0] as Color)) return;
    app.DR = {
      i,
      c: p[0] as Color,
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      on: false,
      touch: e.pointerType === 'touch',
      lastSq: i,
    };
  });

  addEventListener(
    'pointermove',
    (e) => {
      const DR = app.DR;
      const S = app.S;
      if (!DR || !S || e.pointerId !== DR.id) return;

      if (!DR.on) {
        if (Math.hypot(e.clientX - DR.x, e.clientY - DR.y) < 5) return;
        const piece = S.b[DR.i];
        if (!piece) {
          app.DR = null;
          return;
        }
        DR.on = true;
        AU.init();
        S.sel[DR.c] = DR.i;
        S.selAt[DR.c] = performance.now();
        sfx('pickup', app.OPT.uiSfx);
        render();
        document.body.classList.add('is-dragging');
        const sqEl = $('board')?.querySelector<HTMLElement>(`[data-i="${DR.i}"]`);
        if (sqEl) sqEl.classList.add('ds');
        const w = (sqEl ? sqEl.getBoundingClientRect().width : 64) * 0.96;
        const ghost = document.createElement('div');
        ghost.className = `drag p ${DR.c}${DR.touch ? ' touch-drag' : ''}`;
        ghost.style.width = `${w}px`;
        ghost.style.height = `${w}px`;
        ghost.innerHTML = `<svg class="pc" viewBox="0 0 100 100"><use href="#${piece[1] === 'B' ? 'B2' : piece[1]}"/></svg>`;
        document.body.appendChild(ghost);
        DR.g = ghost;
        DR.legSet = new Map(legal(S, DR.i).map((m) => [m.to, m]));
      }

      if (DR.g) {
        DR.g.style.left = `${e.clientX}px`;
        DR.g.style.top = `${e.clientY}px`;
      }

      const el = document.elementFromPoint(e.clientX, e.clientY);
      const sq = el?.closest<HTMLElement>('[data-i]') ?? null;
      const hi = sq ? Number(sq.dataset.i) : -1;
      if (hi !== DR.lastSq) {
        clearHoverClasses();
        DR.lastSq = hi;
        if (sq && hi >= 0 && hi !== DR.i) {
          const now = performance.now();
          const willPremove = now < S.ready[DR.c] || (S.rec[DR.i] || 0) > now;
          if (DR.legSet && DR.legSet.has(hi)) {
            if (willPremove) sq.classList.add('hover-premove');
            else if (S.b[hi]) sq.classList.add('hover-cap');
            else sq.classList.add('hover-legal');
            if (now - app.LAST_HOVER_SFX > 65) {
              app.LAST_HOVER_SFX = now;
              sfx('drag', app.OPT.uiSfx);
            }
          } else {
            sq.classList.add('hover-invalid');
          }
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
    clearHoverClasses();
    if (!d.on) return;

    app.DT = performance.now();
    const el = !cancel ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const sq = el?.closest<HTMLElement>('[data-i]') ?? null;
    const to = sq ? Number(sq.dataset.i) : -1;
    const S = app.S;

    if (to >= 0 && to !== d.i && S && S.status === 'play' && d.legSet && d.legSet.has(to)) {
      d.g?.remove();
      attemptMove(d.c, d.i, to);
      return;
    }

    const origSq = $('board')?.querySelector<HTMLElement>(`[data-i="${d.i}"]`);
    if (d.g && origSq && app.OPT.anim !== 'off') {
      const r = origSq.getBoundingClientRect();
      d.g.style.transition =
        'left .16s cubic-bezier(.2,1.2,.4,1),top .16s cubic-bezier(.2,1.2,.4,1),transform .16s ease';
      d.g.style.left = `${r.left + r.width / 2}px`;
      d.g.style.top = `${r.top + r.height * 0.56}px`;
      d.g.style.transform = 'translate(-50%,-56%) scale(1)';
      sfx(to >= 0 && to !== d.i ? 'returnSnap' : 'desel', app.OPT.uiSfx);
      if (S) S.sel[d.c] = null;
      const ghost = d.g;
      setTimeout(() => {
        ghost.remove();
        render();
      }, 165);
    } else {
      d.g?.remove();
      if (S) S.sel[d.c] = null;
      render();
    }
  };

  addEventListener('pointerup', (e) => endDrag(e, false));
  addEventListener('pointercancel', (e) => endDrag(e, true));
}
