import { app, $ } from './state';

/**
 * Lightweight GPU-Accelerated Fast-Move Trail Glow
 * ------------------------------------------------
 * Draws a brief, soft fading ribbon along each chess piece's movement path
 * on a dedicated SVG overlay (separate from premoves, zero board rebuilds).
 *
 * - Own moves: warm wooden brass-gold glow
 * - Opponent moves: distinct terracotta-amber glow for instant threat recognition
 * - Knight leaps: graceful curved Bezier ribbon
 * - Captures: subtle warm target halo flare
 * - Castling: twin King + Rook trails
 * - Respects Settings -> Fast-Move Trail Glow & Reduced Motion
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_ACTIVE_TRAILS = 8;

export interface TrailOptions {
  from: number;
  to: number;
  flip: boolean;
  isOpponent: boolean;
  isCapture?: boolean;
  isKnight?: boolean;
  isSubtle?: boolean;
}

const activeByOverlay = new Map<string, SVGGElement[]>();
const cleanupTimers = new Set<ReturnType<typeof setTimeout>>();

function boardPoint(sq: number, flip: boolean): [number, number] {
  const n = flip ? 63 - sq : sq;
  const r = n >> 3;
  const f = n & 7;
  return [f * 100 + 50, r * 100 + 50];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function ensureOverlayDefs(svg: SVGSVGElement, overlayId: string): void {
  if (svg.dataset.trailDefs === '1') return;
  svg.dataset.trailDefs = '1';
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.innerHTML = `
    <filter id="${overlayId}-blur" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="5.5"/>
    </filter>`;
  svg.appendChild(defs);
}

/** Spawn a single soft fading move trail on the given 800x800 SVG overlay. */
export function spawnBoardTrail(overlayId: string, opts: TrailOptions): void {
  if (!app.OPT.moveTrail || app.OPT.anim === 'off' || prefersReducedMotion()) return;
  if (opts.from === opts.to || opts.from < 0 || opts.to < 0 || opts.from > 63 || opts.to > 63) {
    return;
  }

  const svg = $(overlayId) as SVGSVGElement | null;
  if (!svg) return;
  ensureOverlayDefs(svg, overlayId);

  const [x1, y1] = boardPoint(opts.from, opts.flip);
  const [x2, y2] = boardPoint(opts.to, opts.flip);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 10) return;

  const isSubtle = opts.isSubtle || app.OPT.anim === 'subtle';
  const isOpp = opts.isOpponent;
  const isCap = !!opts.isCapture;

  // Handcrafted wooden-parlour palette:
  // Own move -> warm brass-gold; Opponent move -> warm terracotta-coral
  const glowColor = isOpp ? (isCap ? '#E84D38' : '#E86E43') : isCap ? '#F2B844' : '#E8BF52';
  const coreColor = isOpp ? '#FFD1BA' : '#FFF4C9';
  const peakOpacity = isSubtle ? 0.56 : isCap ? 0.86 : 0.74;
  const dur = isSubtle ? 390 : isCap ? 620 : 520;

  // Compute tapered ribbon / graceful knight curve
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', `move-trail ${isOpp ? 'is-opp' : 'is-own'}${isCap ? ' is-cap' : ''}`);

  let dPath = '';
  if (opts.isKnight) {
    // Graceful L-arc curve for Knight leaps
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const nx = -dy / dist;
    const ny = dx / dist;
    const curve = 38;
    const cx = mx + nx * curve;
    const cy = my + ny * curve;
    dPath = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  } else {
    dPath = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }

  const gradId = `${overlayId}-g-${Math.floor(Math.random() * 1e9).toString(36)}`;
  const linGrad = document.createElementNS(SVG_NS, 'linearGradient');
  linGrad.setAttribute('id', gradId);
  linGrad.setAttribute('gradientUnits', 'userSpaceOnUse');
  linGrad.setAttribute('x1', x1.toFixed(1));
  linGrad.setAttribute('y1', y1.toFixed(1));
  linGrad.setAttribute('x2', x2.toFixed(1));
  linGrad.setAttribute('y2', y2.toFixed(1));
  linGrad.innerHTML = `
    <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.06"/>
    <stop offset="48%" stop-color="${glowColor}" stop-opacity="0.62"/>
    <stop offset="100%" stop-color="${coreColor}" stop-opacity="0.96"/>`;
  g.appendChild(linGrad);

  // Soft wide outer glow ribbon
  const glowPath = document.createElementNS(SVG_NS, 'path');
  glowPath.setAttribute('d', dPath);
  glowPath.setAttribute('fill', 'none');
  glowPath.setAttribute('stroke', `url(#${gradId})`);
  glowPath.setAttribute('stroke-width', isCap ? '36' : '28');
  glowPath.setAttribute('stroke-linecap', 'round');
  glowPath.setAttribute('filter', `url(#${overlayId}-blur)`);
  glowPath.setAttribute('opacity', '0.78');
  g.appendChild(glowPath);

  // Crisp subtle inner core streak
  const corePath = document.createElementNS(SVG_NS, 'path');
  corePath.setAttribute('d', dPath);
  corePath.setAttribute('fill', 'none');
  corePath.setAttribute('stroke', `url(#${gradId})`);
  corePath.setAttribute('stroke-width', isCap ? '13' : '10');
  corePath.setAttribute('stroke-linecap', 'round');
  corePath.setAttribute('opacity', '0.88');
  g.appendChild(corePath);

  // Subtle origin ember dot
  const startDot = document.createElementNS(SVG_NS, 'circle');
  startDot.setAttribute('cx', x1.toFixed(1));
  startDot.setAttribute('cy', y1.toFixed(1));
  startDot.setAttribute('r', '10');
  startDot.setAttribute('fill', glowColor);
  startDot.setAttribute('opacity', '0.45');
  g.appendChild(startDot);

  // Subtle destination flare (slightly richer on captures)
  const endRing = document.createElementNS(SVG_NS, 'circle');
  endRing.setAttribute('cx', x2.toFixed(1));
  endRing.setAttribute('cy', y2.toFixed(1));
  endRing.setAttribute('r', isCap ? '36' : '24');
  endRing.setAttribute('fill', 'none');
  endRing.setAttribute('stroke', isCap ? coreColor : glowColor);
  endRing.setAttribute('stroke-width', isCap ? '6' : '4');
  endRing.setAttribute('opacity', isCap ? '0.82' : '0.52');
  g.appendChild(endRing);

  // Enforce active trail cap so rapid play never accumulates DOM nodes
  let list = activeByOverlay.get(overlayId);
  if (!list) {
    list = [];
    activeByOverlay.set(overlayId, list);
  }
  while (list.length >= MAX_ACTIVE_TRAILS) {
    const oldest = list.shift();
    oldest?.remove();
  }
  list.push(g);
  svg.appendChild(g);

  let removed = false;
  const cleanup = (): void => {
    if (removed) return;
    removed = true;
    g.remove();
    const cur = activeByOverlay.get(overlayId);
    if (cur) {
      const i = cur.indexOf(g);
      if (i >= 0) cur.splice(i, 1);
    }
  };

  if (typeof g.animate === 'function') {
    const anim = g.animate(
      [
        { opacity: peakOpacity },
        { opacity: peakOpacity * 0.78, offset: 0.25 },
        { opacity: 0 },
      ],
      { duration: dur, easing: 'cubic-bezier(.2,.72,.28,1)', fill: 'forwards' }
    );
    anim.onfinish = cleanup;
  }

  const tid = setTimeout(() => {
    cleanupTimers.delete(tid);
    cleanup();
  }, dur + 90);
  cleanupTimers.add(tid);
}

/** Clear all active trails on one or all overlays (called on match reset / menu return). */
export function clearBoardTrails(overlayId?: string): void {
  if (overlayId) {
    const list = activeByOverlay.get(overlayId);
    if (list) {
      for (const el of list) el.remove();
      list.length = 0;
    }
    return;
  }

  for (const tid of cleanupTimers) clearTimeout(tid);
  cleanupTimers.clear();
  for (const list of activeByOverlay.values()) {
    for (const el of list) el.remove();
    list.length = 0;
  }
}
