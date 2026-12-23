import { getAtmosphereInfo } from '../shared/atmosphere';
import { getActiveCombo, type ComboInfo } from '../shared/combo';
import { legal } from '../shared/engine';
import { renderRankPillHtml } from '../shared/ranks';
import { MAT, F, NM, type Color, type MoveHistoryEntry, type PieceType } from '../shared/types';
import { analyzeBoard, calcMaterial, clearAnalysisCache } from './analysis';
import { sfx } from './audio';
import { avSvg, getAvatarDef, pc } from './data';
import { projectQueue } from './premove';
import { app, $, canInteractSide, cardElFor, escHtml } from './state';
import { clearBoardTrails, spawnBoardTrail } from './trails';
import type { MaterialBalance } from './types';

/* ============================================================================
   PERSISTENT BOARD DOM POOL & RENDER CACHES (ZERO FULL-BOARD REBUILDS)
   ============================================================================ */
let sqEls: HTMLDivElement[] = [];
let sqInnerCache: string[] = [];
let sqClassCache: string[] = [];
let mountedFlip: boolean | null = null;
let lastOverlayKey = '';
let lastHistLen = -1;
let lastHistFirstAt = -1;
let lastMatKey = '';
let lastStatsKey = '';
let lastSupKey = '';
let lastStatusKey = '';
let lastModeBadgeKey = '';
let lastAtmoKey = '';
let cachedBoardWidth = 0;
let boardResizeObs: ResizeObserver | null = null;
const lastCardKey: Record<Color, string> = { w: '', b: '' };

/** GPU-composited board border flash (animates opacity only — zero box-shadow main-thread repaints!). */
export function flashBoard(color: string, duration = 520): void {
  if (app.OPT.anim === 'off') return;
  const fl = $('board-flash');
  if (!fl) return;
  fl.style.borderColor = color;
  fl.animate([{ opacity: 0.92 }, { opacity: 0 }], {
    duration,
    easing: 'ease-out',
    fill: 'forwards',
  });
}

// Fast cached DOM refs for the 60fps tick() loop (zero querySelector per frame!)
export interface TickDomCache {
  timer: HTMLElement | null;
  stW: HTMLElement | null;
  stB: HTMLElement | null;
  barW: HTMLElement | null;
  barB: HTMLElement | null;
  cardTop: HTMLElement | null;
  cardBot: HTMLElement | null;
  supTime: HTMLElement | null;
  supFill: HTMLElement | null;
}

const tickDom: TickDomCache = {
  timer: null,
  stW: null,
  stB: null,
  barW: null,
  barB: null,
  cardTop: null,
  cardBot: null,
  supTime: null,
  supFill: null,
};

export interface RecDomEntry {
  fg: SVGCircleElement | null;
  rt: HTMLElement | null;
}

const recDomMap = new Map<number, RecDomEntry>();
const pendingFxTimers = new Set<ReturnType<typeof setTimeout>>();

function scheduleFx(fn: () => void, ms: number): void {
  const id = setTimeout(() => {
    pendingFxTimers.delete(id);
    fn();
  }, ms);
  pendingFxTimers.add(id);
}

export function getSquareEl(i: number): HTMLDivElement | null {
  return sqEls[i] ?? null;
}

export function getTickDomCache(): TickDomCache {
  if (!tickDom.timer) tickDom.timer = $('match-timer');
  if (!tickDom.cardTop) tickDom.cardTop = $('card-top');
  if (!tickDom.cardBot) tickDom.cardBot = $('card-bot');
  return tickDom;
}

export function getRecDomEntry(sq: number): RecDomEntry | undefined {
  return recDomMap.get(sq);
}

let comboHideTimer: ReturnType<typeof setTimeout> | null = null;

export function resetRenderCaches(): void {
  clearBoardTrails('board-trail-overlay');
  for (const id of pendingFxTimers) clearTimeout(id);
  pendingFxTimers.clear();
  if (comboHideTimer !== null) {
    clearTimeout(comboHideTimer);
    comboHideTimer = null;
  }
  sqEls = [];
  sqInnerCache = [];
  sqClassCache = [];
  mountedFlip = null;
  lastOverlayKey = '';
  lastHistLen = -1;
  lastHistFirstAt = -1;
  lastMatKey = '';
  lastStatsKey = '';
  lastSupKey = '';
  lastStatusKey = '';
  lastModeBadgeKey = '';
  lastAtmoKey = '';
  lastCardKey.w = '';
  lastCardKey.b = '';
  recDomMap.clear();
  tickDom.stW = null;
  tickDom.stB = null;
  tickDom.barW = null;
  tickDom.barB = null;
  tickDom.supTime = null;
  tickDom.supFill = null;
  clearAnalysisCache();
}

function ensureBoardDom(bd: HTMLElement): void {
  if (sqEls.length === 64 && mountedFlip === app.FLIP && bd.childElementCount === 64) {
    return;
  }
  const frag = document.createDocumentFragment();
  sqEls = new Array<HTMLDivElement>(64);
  sqInnerCache = new Array<string>(64).fill('');
  sqClassCache = new Array<string>(64).fill('');
  recDomMap.clear();

  for (let n = 0; n < 64; n++) {
    const i = app.FLIP ? 63 - n : n;
    const div = document.createElement('div');
    div.dataset.i = String(i);
    sqEls[i] = div;
    frag.appendChild(div);
  }
  bd.textContent = '';
  bd.appendChild(frag);
  mountedFlip = app.FLIP;

  // Track board width via ResizeObserver (avoids forced synchronous layout reads in playFx!)
  if (typeof ResizeObserver !== 'undefined' && !boardResizeObs) {
    boardResizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) cachedBoardWidth = entry.contentRect.width;
      }
    });
    boardResizeObs.observe(bd);
  }
  if (cachedBoardWidth <= 0) {
    cachedBoardWidth = bd.clientWidth || 400;
  }
}

export function sqCenter(i: number): [number, number] {
  const n = app.FLIP ? 63 - i : i;
  const r = n >> 3;
  const f = n & 7;
  return [f * 100 + 50, r * 100 + 50];
}

export function renderPremoveOverlay(): void {
  const svg = $('board-overlay');
  const S = app.S;
  if (!svg || !S) return;

  const qW = app.Q.w;
  const qB = app.Q.b;
  if (!qW.length && !qB.length) {
    if (lastOverlayKey !== '') {
      svg.innerHTML = '';
      lastOverlayKey = '';
    }
    return;
  }

  const key = `${app.FLIP ? 1 : 0}|${qW.map((m) => `${m.from}-${m.to}`).join(',')}|${qB.map((m) => `${m.from}-${m.to}`).join(',')}`;
  if (key === lastOverlayKey) return;
  lastOverlayKey = key;

  let out =
    '<defs><marker id="pre-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.8" markerHeight="4.8" orient="auto-start-reverse"><path d="M0 1L10 5L0 9z" fill="#68b8ff"/></marker></defs>';

  for (const c of ['w', 'b'] as const) {
    const queue = app.Q[c];
    if (!queue.length) continue;
    const proj = projectQueue(S, c, queue);
    for (const pm of proj.moves) {
      const [x1, y1] = sqCenter(pm.from);
      const [x2, y2] = sqCenter(pm.to);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const sx = x1 + ux * 20;
      const sy = y1 + uy * 20;
      const ex = x2 - ux * 26;
      const ey = y2 - uy * 26;
      out += `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#16304c" stroke-width="10" stroke-linecap="round" opacity=".35"/>`;
      out += `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#68b8ff" stroke-width="5.5" stroke-dasharray="12 8" stroke-linecap="round" opacity=".78" marker-end="url(#pre-arrow)"/>`;
      out += `<circle cx="${x1}" cy="${y1}" r="7" fill="#68b8ff" opacity=".8" stroke="#16304c" stroke-width="2.5"/>`;
    }
  }

  svg.innerHTML = out;
}

/** Ultra-fast selection-only update: ZERO innerHTML, ZERO panel rebuilds, ZERO board analysis! */
export function renderSelectionOnly(): void {
  const S = app.S;
  const bd = $('board');
  if (!S || !bd || sqEls.length !== 64) {
    render();
    return;
  }

  const T: Record<number, number> = {};
  if (app.OPT.legalInd && S.status === 'play') {
    for (const c of ['w', 'b'] as const) {
      const selSq = S.sel[c];
      if (selSq !== null) {
        const boardSnap = app.Q[c].length ? projectQueue(S, c, app.Q[c]).snap : S;
        for (const m of legal(boardSnap, selSq)) {
          T[m.to] = boardSnap.b[m.to] || (m.cap !== undefined && m.cap !== m.to) ? 2 : T[m.to] || 1;
        }
      }
    }
  }

  for (let i = 0; i < 64; i++) {
    const el = sqEls[i];
    if (!el) continue;
    const isSel = S.sel.w === i || S.sel.b === i;
    const t = T[i] || 0;
    const cl = el.classList;
    const hadSel = cl.contains('sel');
    const hadMv = cl.contains('mv');
    const hadCp = cl.contains('cp');
    const wantMv = t === 1;
    const wantCp = t === 2;

    if (hadSel !== isSel) cl.toggle('sel', isSel);
    if (hadMv !== wantMv) cl.toggle('mv', wantMv);
    if (hadCp !== wantCp) cl.toggle('cp', wantCp);
    const wantLeg = wantMv || wantCp;
    if (cl.contains('legal-target') !== wantLeg) cl.toggle('legal-target', wantLeg);
    if (hadSel !== isSel || hadMv !== wantMv || hadCp !== wantCp) {
      sqClassCache[i] = el.className;
    }
  }
}

export function fxMove(
  c: Color,
  from: number,
  to: number,
  c0: Record<Color, boolean>,
  wasPremove: boolean
): void {
  const S = app.S;
  if (!S) return;
  const h = S.hist[S.hist.length - 1];
  if (!h) return;

  const now = performance.now();
  app.AN[to] = { t: now, a: from, h, chk: false, pre: wasPremove };
  app.RD[c] = 0;

  const nk = (['w', 'b'] as const).find((k) => S.check[k] && !c0[k]);
  if (nk) app.AN[to].chk = true;
  if (c0[c] && !S.check[c]) app.AN[to].esc = true;

  if (h.castle) {
    const rk: [number, number] = h.castle === 'K' ? [to + 1, to - 1] : [to - 2, to + 1];
    app.AN[rk[1]] = { t: now, a: rk[0], h: {} };
  }

  // Phase 2: Subtle GPU Fast-Move Trail Glow (distinct Own vs Opponent color)
  const viewerSide: Color | null = app.MODE.online
    ? app.MODE.myColor || null
    : app.MODE.ai
      ? app.MODE.ai === 'w'
        ? 'b'
        : 'w'
      : null;
  const isOpponentTrail = viewerSide ? c !== viewerSide : c === 'b';
  spawnBoardTrail('board-trail-overlay', {
    from,
    to,
    flip: app.FLIP,
    isOpponent: isOpponentTrail,
    isCapture: !!h.cap,
    isKnight: h.t === 'N',
  });
  if (h.castle) {
    const rk: [number, number] = h.castle === 'K' ? [to + 1, to - 1] : [to - 2, to + 1];
    spawnBoardTrail('board-trail-overlay', {
      from: rk[0],
      to: rk[1],
      flip: app.FLIP,
      isOpponent: isOpponentTrail,
      isSubtle: true,
    });
  }

  const animOn = app.OPT.anim !== 'off';
  const L = animOn ? (h.cap ? 155 : 120) : 0;
  const z = (fn: () => void, ms: number): void => {
    const wait = L + ms;
    if (wait <= 0) fn();
    else scheduleFx(fn, wait);
  };

  if (S.why === 'mate') {
    z(() => sfx('mate', app.OPT.uiSfx), 0);
  } else if (h.promo) {
    z(() => sfx('promo', app.OPT.uiSfx), 0);
    if (nk) z(() => sfx('check', app.OPT.uiSfx), 280);
  } else if (nk) {
    z(() => sfx('check', app.OPT.uiSfx), 0);
  } else {
    z(() => sfx(h.cap ? 'cap' : 'move', app.OPT.uiSfx), 0);
  }

  if (h.cap) z(() => sfx('recStart', app.OPT.uiSfx), 200);
  if (c0[c] && !S.check[c]) z(() => sfx('defend', app.OPT.uiSfx), 60);

  if (app.OPT.threatInd !== 'off' && S.status === 'play') {
    if (now - app.LAST_THREAT_SFX > 2200) {
      const an = analyzeBoard(S);
      const mySide: Color | null = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : null;
      if (
        mySide &&
        Object.keys(an.hanging).some((k) => {
          const piece = S.b[Number(k)];
          return piece !== null && piece[0] === mySide;
        })
      ) {
        app.LAST_THREAT_SFX = now;
        scheduleFx(() => sfx('threat', app.OPT.uiSfx), 240);
      }
    }
  }

  const cardEl = cardElFor(c);
  if (cardEl && animOn) {
    cardEl.animate([{ filter: 'brightness(1.25)' }, { filter: 'brightness(1)' }], {
      duration: 200,
    });
  }
}

export function playFx(): void {
  const now = performance.now();
  const bd = $('board');
  if (!bd) return;
  const keys = Object.keys(app.AN);
  if (!keys.length) return;

  if (app.OPT.anim === 'off') {
    app.AN = {};
    return;
  }

  const cs = (cachedBoardWidth > 0 ? cachedBoardWidth : bd.clientWidth || 400) / 8;
  const mult = app.OPT.anim === 'subtle' ? 0.65 : 1;

  for (const k of keys) {
    const idx = Number(k);
    const e = app.AN[idx];
    if (!e) continue;
    const el = sqEls[idx] ?? bd.querySelector<HTMLElement>(`[data-i="${idx}"]`);
    const age = now - e.t;
    const h = e.h;
    const dur = (h.cap ? 235 : 185) * mult;

    if (age > 900) {
      delete app.AN[idx];
      continue;
    }

    const p = el?.querySelector<HTMLElement>('.p');
    if (p && el && age < dur) {
      const fl = app.FLIP ? -1 : 1;
      const dx = ((e.a & 7) - (idx & 7)) * cs * fl;
      const dy = ((e.a >> 3) - (idx >> 3)) * cs * fl;
      el.style.zIndex = '8';
      const an = p.animate(
        [
          { transform: `translate3d(${dx}px,${dy}px,0) scale(1)` },
          {
            transform: `translate3d(${dx * 0.45}px,${dy * 0.45 - cs * 0.22 * mult}px,0) scale(${1 + 0.16 * mult})`,
            offset: 0.45,
          },
          {
            transform: h.cap
              ? `translate3d(0,0,0) scale(${1 + 0.16 * mult},${1 - 0.18 * mult})`
              : `translate3d(0,0,0) scale(${1 + 0.08 * mult},${1 - 0.09 * mult})`,
            offset: 0.84,
          },
          { transform: 'translate3d(0,0,0) scale(1)' },
        ],
        { duration: dur, easing: 'cubic-bezier(.25,.8,.35,1)' }
      );
      an.currentTime = age;
      an.onfinish = () => {
        el.style.zIndex = '';
      };
    }

    if (!e.fx && el) {
      e.fx = true;
      let x = '';
      if (h.cap) {
        x =
          '<i class="fx ring"></i>' +
          [0, 1, 2, 3, 4, 5]
            .map((n) => `<i class="pt" style="--a:${n * 60}deg"></i>`)
            .join('') +
          `<span class="fx ghost p ${h.c === 'w' ? 'b' : 'w'}">${pc(h.cap)}</span>`;
        if (h.c) spawnFlyingCapture(h.c, h.cap, el);
        if (app.OPT.anim === 'full') {
          bd.animate(
            [
              { transform: 'translate3d(2px,1.5px,0)' },
              { transform: 'translate3d(-2px,-1.5px,0)' },
              { transform: 'translate3d(0,0,0)' },
            ],
            { duration: 130, delay: 115 }
          );
        }
      }
      if (h.promo) x += '<i class="fx ring gold"></i>';
      if (e.pre) x += '<i class="fx ring blue"></i>';
      if (e.esc) x += '<i class="fx ring green"></i>';
      if (x) {
        el.insertAdjacentHTML('beforeend', x);
        scheduleFx(() => {
          el.querySelectorAll('.fx,.pt').forEach((n) => n.remove());
        }, 800);
      }
      if (e.chk) {
        flashBoard('#e5484d', 620);
      }
      if (e.esc) {
        flashBoard('#4dc76d', 520);
      }
    }
  }
}

export function showComboCallout(c: Color, info: ComboInfo): void {
  const host = $('combo-fx');
  if (!host) return;
  const sideName = app.P[c] || (c === 'w' ? 'White' : 'Black');
  const icon = info.tier >= 5 ? '✦' : info.tier >= 3 ? '⚡' : '🔥';
  host.innerHTML = `<div class="combo-banner tier-${info.tier}" style="--cb-c:${info.color};--cb-bg:${info.bg}">
    <span class="cb-ico">${icon}</span>
    <span class="cb-label">${escHtml(info.label.toUpperCase())}!</span>
    <span class="cb-cnt">${info.count}×</span>
    <small class="cb-who">${escHtml(sideName)}</small>
  </div>`;
  if (comboHideTimer !== null) clearTimeout(comboHideTimer);
  comboHideTimer = setTimeout(() => {
    comboHideTimer = null;
    const cur = $('combo-fx');
    if (cur) cur.innerHTML = '';
  }, 1850);

  if (info.tier >= 3 && app.OPT.anim === 'full') {
    flashBoard(info.color, 440);
  }
}

export function renderPlayerCard(
  elId: string,
  c: Color,
  mat: MaterialBalance,
  now: number
): void {
  const S = app.S;
  const el = $(elId);
  if (!S || !el) return;

  let left = 0;
  for (let i = 0; i < 64; i++) {
    const p = S.b[i];
    if (p && p[0] === c) left++;
  }
  const adv = c === 'w' ? mat.diff : -mat.diff;
  const isHumanMain = app.MODE.online
    ? app.MODE.myColor === c
    : (!app.MODE.ai && c === 'w') || (!!app.MODE.ai && app.MODE.ai !== c);
  const aiAvMap = { easy: 'pawn_hero', medium: 'knight_ace', hard: 'cagnus' } as const;
  const avId = isHumanMain
    ? app.PROF.avatar
    : app.MODE.online && app.MODE.oppAvatar
      ? app.MODE.oppAvatar
      : app.MODE.ai === c
        ? aiAvMap[app.MODE.lv]
        : 'queen_blaze';
  const charTitle = isHumanMain
    ? getAvatarDef(avId).title
    : app.MODE.online
      ? app.MODE.oppOnline === false
        ? 'Disconnected...'
        : 'Online Rival'
      : app.MODE.ai === c
        ? getAvatarDef(avId).name
        : 'Local Rival';
  const cardRating = isHumanMain ? app.PROF.rating : app.MODE.online ? app.MODE.oppRating : null;
  const queue = app.Q[c];
  const preText = queue.length
    ? `Queued (${queue.length}): ${sqnFrom(queue[0].from)}→${sqnFrom(queue[0].to)}${queue.length > 1 ? '…' : ''}`
    : '';
  const activeCombo = getActiveCombo(app.COMBO, c, now, S.cd);
  const matVal = c === 'w' ? mat.w : mat.b;
  const capsKey = S.cap[c].join('');

  const cardSig = `${elId}|${app.P[c]}|${avId}|${charTitle}|${cardRating ?? ''}|${adv}|${S.check[c] ? 1 : 0}|${left}|${matVal}|${capsKey}|${preText}|${activeCombo ? activeCombo.count : 0}`;
  if (cardSig === lastCardKey[c]) return;
  lastCardKey[c] = cardSig;

  const ratingBadge = cardRating
    ? `${renderRankPillHtml(cardRating, true)} <span>★ ${cardRating}</span>`
    : '';
  const oppStatusPill =
    app.MODE.online && !isHumanMain
      ? `<span class="opp-net-pill ${app.MODE.oppOnline === false ? 'is-off' : 'is-on'}"><i class="opp-net-dot"></i>${app.MODE.oppOnline === false ? 'Reconnecting' : 'Online'}</span>`
      : '';
  const comboBadge = activeCombo
    ? `<span class="combo-pill tier-${activeCombo.tier}" style="--cb-c:${activeCombo.color}">${activeCombo.count}× ${escHtml(activeCombo.label)}</span>`
    : '';

  // Compute immediate cooldown visual state so card redraws NEVER flash READY during cooldown!
  const cdLeft = Math.max(0, S.ready[c] - now);
  const isFrozenSide =
    !!S.supreme?.freeze && S.supreme.freeze.frozen === c && now < S.supreme.freeze.until;
  const stTxt = isFrozenSide
    ? `FROZEN ${((S.supreme!.freeze!.until - now) / 1000).toFixed(1)}s`
    : cdLeft > 0
      ? `COOLDOWN ${(cdLeft / 1000).toFixed(1)}s`
      : 'READY';
  const stCls = isFrozenSide ? 'fz' : cdLeft > 0 ? 'cd' : 'rdy';
  const barScale = isFrozenSide ? 1 : cdLeft > 0 ? Math.max(0, 1 - cdLeft / S.cd) : 1;
  const barBg = isFrozenSide ? '#68c8ff' : cdLeft > 0 ? 'var(--cap)' : 'var(--ok)';

  el.innerHTML = `
    <div class="card-head">
      <div class="card-av">${avSvg(avId, 34)}</div>
      <div class="card-meta">
        <div class="card-name">${escHtml(app.P[c])}</div>
        <div class="card-sub">
          <span>${c === 'w' ? 'Ivory Order' : 'Iron Legion'} · ${escHtml(charTitle)}</span>
          ${oppStatusPill}
          ${ratingBadge}
          ${adv > 0 ? `<span class="mat-adv">+${adv}</span>` : ''}
          ${comboBadge}
          ${S.check[c] ? '<span class="tagchk">CHECK!</span>' : ''}
        </div>
      </div>
    </div>
    <div class="cd-row">
      <span class="st ${stCls}" id="st-${c}">${stTxt}</span>
      <small id="pre-tag-${c}">${preText}</small>
    </div>
    <div class="barw"><i id="bar-${c}" style="transform:scaleX(${barScale.toFixed(4)});background:${barBg}"></i></div>
    <div class="caps-tray">${renderCapturedTray(S.cap[c])}</div>
    <div class="card-foot"><span>Captured: <b>${S.cap[c].length}</b></span><span>Pieces left: <b>${left}</b></span><span>Mat: <b>${matVal}</b></span></div>`;

  // Refresh direct refs for tick() immediately
  if (c === 'w') {
    tickDom.stW = $('st-w');
    tickDom.barW = $('bar-w');
  } else {
    tickDom.stB = $('st-b');
    tickDom.barB = $('bar-b');
  }
}

const CAP_ORDER: readonly PieceType[] = ['Q', 'R', 'B', 'N', 'P'] as const;

function spawnFlyingCapture(
  capturer: Color,
  capType: PieceType,
  fromEl: HTMLElement
): void {
  if (app.OPT.anim === 'off') return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  const card = cardElFor(capturer);
  const tray = card?.querySelector<HTMLElement>('.caps-tray');
  if (!tray) return;

  const src = fromEl.getBoundingClientRect();
  const dst = tray.getBoundingClientRect();
  if (!src.width || !dst.width) return;

  const size = Math.max(28, Math.min(54, src.width * 0.8));
  const oppColor: Color = capturer === 'w' ? 'b' : 'w';
  const fly = document.createElement('div');
  fly.className = `fly-cap p ${oppColor}`;
  fly.setAttribute('aria-hidden', 'true');
  fly.style.left = `${src.left + src.width / 2 - size / 2}px`;
  fly.style.top = `${src.top + src.height / 2 - size / 2}px`;
  fly.style.width = `${size}px`;
  fly.style.height = `${size}px`;
  fly.innerHTML = pc(capType);
  document.body.appendChild(fly);

  const tx = dst.left + Math.min(dst.width - 14, Math.max(18, dst.width * 0.5)) - (src.left + src.width / 2);
  const ty = dst.top + dst.height / 2 - (src.top + src.height / 2);
  const dur = app.OPT.anim === 'subtle' ? 200 : 290;
  const arc = app.OPT.anim === 'subtle' ? -14 : -32;

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    fly.remove();
  };

  const anim = fly.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      { transform: `translate3d(${tx * 0.45}px, ${ty * 0.45 + arc}px, 0) scale(0.92)`, opacity: 0.95, offset: 0.45 },
      { transform: `translate3d(${tx}px, ${ty}px, 0) scale(0.42)`, opacity: 0.15 },
    ],
    { duration: dur, easing: 'cubic-bezier(.22,.85,.35,1)', fill: 'forwards' }
  );
  anim.onfinish = () => {
    cleanup();
    const curTray = cardElFor(capturer)?.querySelector<HTMLElement>('.caps-tray');
    curTray?.animate(
      [
        { filter: 'brightness(1.3)', transform: 'scale(1.02)' },
        { filter: 'brightness(1)', transform: 'scale(1)' },
      ],
      { duration: 170, easing: 'ease-out' }
    );
  };
  scheduleFx(cleanup, dur + 80);
}

function renderCapturedTray(caps: string[]): string {
  if (!caps.length) return '<small class="cap-empty">No captures yet</small>';

  const counts = new Map<PieceType, { color: Color; count: number }>();
  let totalPts = 0;
  for (const code of caps) {
    const color = code[0] as Color;
    const type = code[1] as PieceType;
    totalPts += MAT[type] || 0;
    const prev = counts.get(type);
    if (prev) prev.count += 1;
    else counts.set(type, { color, count: 1 });
  }

  const groups: string[] = [];
  for (const type of CAP_ORDER) {
    const entry = counts.get(type);
    if (!entry) continue;
    const pts = (MAT[type] || 0) * entry.count;
    const title = `${entry.count}× ${NM[type]} (${pts} pt${pts === 1 ? '' : 's'})`;
    const icons = Array.from(
      { length: entry.count },
      () => `<span class="p mini ${entry.color}">${pc(type)}</span>`
    ).join('');
    groups.push(`<span class="cap-grp" title="${title}">${icons}</span>`);
  }

  return `<div class="cap-list">${groups.join('')}</div>${totalPts > 0 ? `<span class="cap-pts" title="Total captured value">${totalPts} pt${totalPts === 1 ? '' : 's'}</span>` : ''}`;
}

function sqnFrom(i: number): string {
  return (F[i & 7] + (8 - (i >> 3))).toUpperCase();
}

function formatHistItemHtml(x: MoveHistoryEntry, num: number): string {
  return `<li class="${x.c}"><span>#${num}</span><b>${x.c === 'w' ? 'W' : 'B'}</b> ${NM[x.t]} ${x.from.toUpperCase()}→${x.to.toUpperCase()}${x.cap ? ' ×' + NM[x.cap] : ''}${x.promo ? ' =' + NM[x.promo] : ''}${x.castle ? ' (O-O' + (x.castle === 'Q' ? '-O' : '') + ')' : ''}<time>${(x.at / 1000).toFixed(1)}s</time></li>`;
}

export function render(): void {
  const S = app.S;
  if (!S) return;
  const now = performance.now();

  for (const c of ['w', 'b'] as const) {
    const s = S.sel[c];
    if (s === null) continue;
    if (S.status !== 'play') {
      S.sel[c] = null;
      continue;
    }
    const proj = app.Q[c].length ? projectQueue(S, c, app.Q[c]).snap : S;
    if (!proj.b[s] || proj.b[s]?.[0] !== c) {
      S.sel[c] = null;
    }
  }

  const projs = {
    w: projectQueue(S, 'w', app.Q.w),
    b: projectQueue(S, 'b', app.Q.b),
  };

  const T: Record<number, number> = {};
  if (app.OPT.legalInd) {
    for (const c of ['w', 'b'] as const) {
      const selSq = S.sel[c];
      if (selSq !== null) {
        const boardSnap = app.Q[c].length ? projs[c].snap : S;
        for (const m of legal(boardSnap, selSq)) {
          T[m.to] = boardSnap.b[m.to] || (m.cap !== undefined && m.cap !== m.to) ? 2 : T[m.to] || 1;
        }
      }
    }
  }

  const ANL = app.OPT.threatInd !== 'off' ? analyzeBoard(S) : null;
  const mySide: Color | null = app.MODE.ai ? (app.MODE.ai === 'w' ? 'b' : 'w') : null;
  const viewerSide: Color | null = app.MODE.online
    ? app.MODE.myColor || null
    : mySide;
  const lastMover: Color | null = S.hist.length ? S.hist[S.hist.length - 1].c : null;
  const isOppLast = lastMover !== null && (viewerSide ? lastMover !== viewerSide : lastMover === 'b');

  const bd = $('board');
  if (bd) {
    ensureBoardDom(bd);

    for (let i = 0; i < 64; i++) {
      const el = sqEls[i];
      if (!el) continue;

      const p = S.b[i];
      const r = i >> 3;
      const f = i & 7;
      let k = `sq ${(r + f) % 2 ? 'd' : 'l'}`;
      const isSel = S.sel.w === i || S.sel.b === i;
      if (isSel) k += ' sel';
      if (T[i]) k += T[i] === 2 ? ' cp legal-target' : ' mv legal-target';
      if (p && p[1] === 'K' && S.check[p[0] as Color]) k += ' chk';
      if (app.OPT.lastMoveHl && S.last.includes(i)) {
        k += isOppLast ? ' last last-opp' : ' last last-own';
        k += i === S.last[0] ? ' last-from' : ' last-to';
      }
      const recLeft = (S.rec[i] || 0) - now;
      if (recLeft > 0) k += ' rec';
      if (S.why === 'mate' && p && p[1] === 'K' && S.check[p[0] as Color]) k += ' mate';
      if (S.supreme?.freeze && S.supreme.freeze.frozen === p?.[0] && p[1] === 'K') {
        k += ' frozen-king';
      }
      if (S.supreme?.lastReprieve && S.supreme.lastReprieve.to === i && now - S.supreme.lastReprieve.at < 1400) {
        k += ' reprieve-king';
      }

      const vacatedByW = projs.w.vacated.has(i);
      const vacatedByB = projs.b.vacated.has(i);
      const ghostW = projs.w.ghostAt.get(i);
      const ghostB = projs.b.ghostAt.get(i);
      const ghost = ghostW || ghostB;
      if (vacatedByW || vacatedByB) k += ' qd-from';
      if (ghost) k += ' qd-to';

      const hasInteractPiece =
        (p && canInteractSide(p[0] as Color)) ||
        (ghostW && canInteractSide('w')) ||
        (ghostB && canInteractSide('b'));
      if (S.status === 'play' && (p || ghost)) {
        k += hasInteractPiece ? ' can-grab' : ' no-grab';
      }
      if (S.status === 'play' && mySide && p && p[0] === mySide && now < S.ready[mySide]) {
        k += ' side-cd';
      }
      if (app.DR?.on && app.DR.i === i) {
        k += ' ds';
      }

      let indHtml = '';
      if (ANL && S.status === 'play') {
        const enemy: Color | null = mySide ? (mySide === 'w' ? 'b' : 'w') : null;
        if (app.OPT.threatInd === 'full' && enemy && ANL.atkBy[enemy].has(i) && !p) {
          k += ' threat-sq';
        }
        if (p && (!mySide || p[0] === mySide)) {
          if (ANL.hanging[i]) {
            k += ' is-hanging';
            indHtml += '<span class="ind-badge ind-hang" title="Hanging piece (attacked &amp; undefended)">!</span>';
          } else if (ANL.byCheaper[i]) {
            k += ' is-cheaper';
            indHtml += '<span class="ind-badge ind-warn" title="Attacked by a lower-value piece">⚠</span>';
          } else if (app.OPT.threatInd === 'full' && ANL.attacked[i] && p[1] !== 'K') {
            indHtml += '<span class="ind-badge ind-atk" title="Under attack (defended)">⚔</span>';
          }
          if (app.OPT.threatInd === 'full' && ANL.defended[i] && p[1] !== 'K') {
            indHtml += '<span class="ind-badge ind-def" title="Protected">🛡</span>';
          }
        }
      }

      let recHtml = '';
      const hasRec = recLeft > 0;
      if (hasRec) {
        const pct = Math.max(0, Math.min(1, recLeft / S.rcd));
        const dash = 251.2;
        const off = dash * (1 - pct);
        const secTxt = (recLeft / 1000).toFixed(1) + 's';
        recHtml = `<svg class="rec-ring" data-rec="${i}" viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="40"/><circle class="fg" cx="50" cy="50" r="40" stroke-dasharray="${dash}" stroke-dashoffset="${off.toFixed(1)}"/></svg><span class="rec-time" data-rectime="${i}">${secTxt}</span>`;
      }

      const realCls = vacatedByW || vacatedByB ? ' vacated-piece' : '';
      const realHtml = p ? `<span class="p ${p[0]}${realCls}">${pc(p[1] as PieceType)}</span>` : '';
      const ghostHtml = ghost
        ? `<span class="p ${ghost.piece[0]} pre-ghost">${pc(ghost.piece[1] as PieceType)}</span><span class="pre-num" title="Queued premove #${ghost.idx}">${ghost.idx}</span>`
        : '';
      const coordHtml = `${f === (app.FLIP ? 7 : 0) ? `<em class="rk">${8 - r}</em>` : ''}${r === (app.FLIP ? 0 : 7) ? `<em class="fl">${F[f]}</em>` : ''}`;

      // Keep piece/content signature independent of ticking recRing stroke so recovering squares don't re-mount every render
      const innerSig = `${realHtml}${ghostHtml}${hasRec ? 'REC' : ''}${indHtml}${coordHtml}`;
      if (k !== sqClassCache[i]) {
        el.className = k;
        sqClassCache[i] = k;
      }
      if (innerSig !== sqInnerCache[i]) {
        el.innerHTML = `${realHtml}${ghostHtml}${recHtml}${indHtml}${coordHtml}`;
        sqInnerCache[i] = innerSig;
        if (hasRec) {
          recDomMap.set(i, {
            fg: el.querySelector<SVGCircleElement>('circle.fg'),
            rt: el.querySelector<HTMLElement>('.rec-time'),
          });
        } else {
          recDomMap.delete(i);
        }
      } else if (!hasRec) {
        recDomMap.delete(i);
      }
    }
  }

  renderPremoveOverlay();

  const shell = $('board-shell');
  const fz = S.mode === 'supreme' ? S.supreme?.freeze || null : null;
  if (shell) shell.classList.toggle('is-frozen', !!fz && S.status === 'play');
  const supHud = $('supreme-hud');
  if (supHud) {
    if (fz && S.status === 'play') {
      const supKey = `fz|${fz.attacker}|${fz.until}`;
      if (supKey !== lastSupKey) {
        lastSupKey = supKey;
        const fzLeft = Math.max(0, fz.until - now);
        const scale = Math.max(0, Math.min(1, fzLeft / fz.durMs));
        supHud.hidden = false;
        supHud.innerHTML = `<div class="sup-row"><span>❄ <b>CHECKMATE FREEZE</b> — ${escHtml(app.P[fz.attacker])} captures!</span><span class="sup-time">${(fzLeft / 1000).toFixed(1)}s</span></div><div class="sup-bar"><i class="sup-fill" style="transform:scaleX(${scale.toFixed(4)})"></i></div>`;
        tickDom.supTime = supHud.querySelector('.sup-time');
        tickDom.supFill = supHud.querySelector<HTMLElement>('.sup-fill');
      }
    } else if (S.mode === 'supreme' && S.status === 'play') {
      let wRem = 0;
      let bRem = 0;
      for (let i = 0; i < 64; i++) {
        const x = S.b[i];
        if (x && x[1] !== 'K') {
          if (x[0] === 'w') wRem++;
          else bRem++;
        }
      }
      const supKey = `idle|${wRem}|${bRem}`;
      if (supKey !== lastSupKey) {
        lastSupKey = supKey;
        supHud.hidden = false;
        supHud.innerHTML = `<div class="sup-row sup-idle"><span>★ <b>CHESSER SUPREME</b> — Eliminate all opposing pieces</span><span class="sup-rem">W: ${wRem} · B: ${bRem} left</span></div>`;
        tickDom.supTime = null;
        tickDom.supFill = null;
      }
    } else if (lastSupKey !== 'off') {
      lastSupKey = 'off';
      supHud.hidden = true;
      supHud.innerHTML = '';
      tickDom.supTime = null;
      tickDom.supFill = null;
    }
  }

  const mat = calcMaterial(S);
  const topColor: Color = app.FLIP ? 'w' : 'b';
  const botColor: Color = app.FLIP ? 'b' : 'w';
  renderPlayerCard('card-top', topColor, mat, now);
  renderPlayerCard('card-bot', botColor, mat, now);

  const matKey = `${mat.w}|${mat.b}`;
  if (matKey !== lastMatKey) {
    lastMatKey = matKey;
    const matPanel = $('mat-panel');
    if (matPanel) {
      const totMat = Math.max(1, mat.w + mat.b);
      const wPct = Math.round((mat.w / totMat) * 100);
      const leadCls = mat.diff === 0 ? 'even' : mat.diff > 0 ? 'w' : 'b';
      const leadTxt =
        mat.diff === 0 ? 'EVEN' : mat.diff > 0 ? `WHITE +${mat.diff}` : `BLACK +${-mat.diff}`;
      matPanel.innerHTML = `<div class="mat-head"><h4>Material Balance</h4><span class="mat-lead ${leadCls}">${leadTxt}</span></div>
        <div class="mat-bar"><div class="mat-w" style="width:${wPct}%"></div><div class="mat-b" style="width:${100 - wPct}%"></div><i class="mat-mid" aria-hidden="true"></i></div>
        <div class="mat-nums"><span>White: <b>${mat.w}</b></span><span>Black: <b>${mat.b}</b></span></div>`;
    }
  }

  const cks = (['w', 'b'] as const)
    .filter((c) => S.check[c])
    .map((c) => `${c === 'w' ? 'WHITE' : 'BLACK'} IN CHECK!`);
  const statusText =
    S.status === 'over'
      ? S.why === 'mate'
        ? 'CHECKMATE!'
        : S.why === 'elimination'
          ? 'TOTAL ELIMINATION!'
          : S.why === 'survival-ko'
            ? 'SURVIVAL KNOCKOUT!'
            : S.why === 'stalled-siege'
              ? 'DRAW — STALLED SIEGE'
              : S.why === 'resign'
                ? 'RESIGNATION'
                : S.why === 'king-captured'
                  ? 'KING REMOVED!'
                  : S.why === 'insufficient'
                    ? 'DRAW — INSUFFICIENT'
                    : S.why === 'repetition'
                      ? 'DRAW — REPETITION'
                      : S.why === 'fifty-move'
                        ? 'DRAW — NO PROGRESS'
                        : S.why === 'kings-removed'
                          ? 'DRAW — KINGS REMOVED'
                          : 'DRAW — STALEMATE'
      : fz
        ? `❄ ${fz.frozen === 'w' ? 'WHITE' : 'BLACK'} FROZEN`
        : cks.join(' · ') || (S.mode === 'supreme' ? 'Survival — Capture All!' : 'In Play — No Turns');
  const statusCls =
    'status-pill' +
    (fz && S.status === 'play'
      ? ' is-freeze-pill'
      : cks.length && S.status === 'play'
        ? ' in-check'
        : '');
  const statusKey = `${statusText}|${statusCls}`;
  if (statusKey !== lastStatusKey) {
    lastStatusKey = statusKey;
    const stEl = $('match-status');
    if (stEl) {
      stEl.textContent = statusText;
      stEl.className = statusCls;
    }
  }

  const modeBase = app.MODE.online
    ? `ONLINE · ${app.MODE.ranked ? 'RANKED' : 'CASUAL'}`
    : app.MODE.ai
      ? `AI (${app.MODE.lv})`
      : 'Local 2P';
  const modeTxt = S.mode === 'supreme' ? `★ SUPREME · ${modeBase}` : modeBase;
  if (modeTxt !== lastModeBadgeKey) {
    lastModeBadgeKey = modeTxt;
    const modeBadge = $('mode-badge');
    if (modeBadge) {
      modeBadge.textContent = modeTxt;
      modeBadge.classList.toggle('supreme-badge', S.mode === 'supreme');
    }
  }

  const totalCaps = S.cap.w.length + S.cap.b.length;
  const atmoKey = `${app.ATMO}|${totalCaps}`;
  if (atmoKey !== lastAtmoKey) {
    lastAtmoKey = atmoKey;
    const atmoPill = $('atmo-pill');
    if (atmoPill) {
      const ai = getAtmosphereInfo(app.ATMO);
      atmoPill.textContent = `${ai.ico} ${ai.label}`;
      atmoPill.className = `cl-pill atmo-pill atmo-${ai.phase}`;
      atmoPill.title = ai.nextAt
        ? `${ai.desc} (${totalCaps}/${ai.nextAt} captures to next phase)`
        : ai.desc;
    }
  }

  let recCount = 0;
  for (const k of Object.keys(S.rec)) {
    if (S.rec[Number(k)] > now) recCount++;
  }
  const statsKey = `${S.hist.length}|${S.cap.w.length}|${S.cap.b.length}|${S.checks.w}|${S.checks.b}|${recCount}`;
  if (statsKey !== lastStatsKey) {
    lastStatsKey = statsKey;
    const liveStats = $('live-stats');
    if (liveStats) {
      liveStats.innerHTML = `<h3>Match Statistics</h3>
        <div class="stat-grid">
          <div class="stat-cell"><small>Moves</small><b>${S.hist.length}</b></div>
          <div class="stat-cell"><small>Captures (W/B)</small><b>${S.cap.w.length} / ${S.cap.b.length}</b></div>
          <div class="stat-cell"><small>Checks (W/B)</small><b>${S.checks.w} / ${S.checks.b}</b></div>
          <div class="stat-cell"><small>Recovering</small><b>${recCount} pc${recCount === 1 ? '' : 's'}</b></div>
        </div>`;
    }
  }

  // Incremental Move History update (prepend 1 item on normal move instead of rebuilding whole list!)
  const histEl = $('hist');
  if (histEl) {
    const firstAt = S.hist.length ? S.hist[0].at : -1;
    if (S.hist.length === 0) {
      if (lastHistLen !== 0) {
        histEl.innerHTML = '<li><small>No moves yet — either side may move first!</small></li>';
        lastHistLen = 0;
        lastHistFirstAt = -1;
      }
    } else if (S.hist.length === lastHistLen + 1 && lastHistLen >= 0 && firstAt === lastHistFirstAt) {
      if (lastHistLen === 0) histEl.innerHTML = '';
      const latest = S.hist[S.hist.length - 1];
      histEl.insertAdjacentHTML('afterbegin', formatHistItemHtml(latest, S.hist.length));
      lastHistLen = S.hist.length;
    } else if (S.hist.length !== lastHistLen || firstAt !== lastHistFirstAt) {
      let out = '';
      for (let idx = S.hist.length - 1; idx >= 0; idx--) {
        out += formatHistItemHtml(S.hist[idx], idx + 1);
      }
      histEl.innerHTML = out;
      lastHistLen = S.hist.length;
      lastHistFirstAt = firstAt;
    }
  }

  playFx();
}
