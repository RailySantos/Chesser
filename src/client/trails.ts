import { app, $ } from './state';

/**
 * 60 FPS GPU-Friendly Fast-Move Trail Glow (Zero feGaussianBlur!)
 * ----------------------------------------------------------------
 * Uses layered translucent SVG vector strokes instead of expensive Gaussian blur
 * filters so rapid consecutive moves stay locked at 60 FPS on desktop & mobile WebViews.
 *
 * - Own moves: warm wooden brass-gold glow
 * - Opponent moves: distinct terracotta-coral glow for instant threat recognition
 * - Knight leaps: graceful curved Bezier ribbon
 * - Captures: subtle warm target halo flare
 * - Castling: twin King + Rook trails
 * - Respects Settings -> Fast-Move Trail Glow & Reduced Motion
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_ACTIVE_TRAILS = 6;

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

/** Spawn a single soft fading move trail on the given 800x800 SVG overlay. */
export function spawnBoardTrail(overlayId: string, opts: TrailOptions): void {
  if (!app.OPT.moveTrail || app.OPT.anim === 'off' || prefersReducedMotion()) return;
  if (opts.from === opts.to || opts.from < 0 || opts.to < 0 || opts.from > 63 || opts.to > 63) {
    return;
  }

  const svg = $(overlayId) as SVGSVGElement | null;
  if (!svg) return;

  const [x1, y1] = boardPoint(opts.from, opts.flip);
  const [x2, y2] = boardPoint(opts.to, opts.flip);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 10) return;

  const isSubtle = opts.isSubtle || app.OPT.anim === 'subtle';
  const isOpp = opts.isOpponent;
  const isCap = !!opts.isCapture;

  const glowColor = isOpp ? (isCap ? '#E84D38' : '#E86E43') : isCap ? '#F2B844' : '#E8BF52';
  const coreColor = isOpp ? '#FFD1BA' : '#FFF4C9';
  const peakOpacity = isSubtle ? 0.56 : isCap ? 0.86 : 0.74;
  const dur = isSubtle ? 360 : isCap ? 560 : 480;

  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', `move-trail ${isOpp ? 'is-opp' : 'is-own'}${isCap ? ' is-cap' : ''}`);

  let dPath = '';
  if (opts.isKnight) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const nx = -dy / dist;
    const ny = dx / dist;
    const cx = mx + nx * 38;
    const cy = my + ny * 38;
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
    <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.05"/>
    <stop offset="48%" stop-color="${glowColor}" stop-opacity="0.62"/>
    <stop offset="100%" stop-color="${coreColor}" stop-opacity="0.96"/>`;
  g.appendChild(linGrad);

  // Layer 1: Wide soft outer halo (zero Gaussian blur cost!)
  const haloPath = document.createElementNS(SVG_NS, 'path');
  haloPath.setAttribute('d', dPath);
  haloPath.setAttribute('fill', 'none');
  haloPath.setAttribute('stroke', `url(#${gradId})`);
  haloPath.setAttribute('stroke-width', isCap ? '40' : '32');
  haloPath.setAttribute('stroke-linecap', 'round');
  haloPath.setAttribute('opacity', '0.20');
  g.appendChild(haloPath);

  // Layer 2: Mid warm luminous body
  const midPath = document.createElementNS(SVG_NS, 'path');
  midPath.setAttribute('d', dPath);
  midPath.setAttribute('fill', 'none');
  midPath.setAttribute('stroke', `url(#${gradId})`);
  midPath.setAttribute('stroke-width', isCap ? '22' : '18');
  midPath.setAttribute('stroke-linecap', 'round');
  midPath.setAttribute('opacity', '0.42');
  g.appendChild(midPath);

  // Layer 3: Crisp inner bright core streak
  const corePath = document.createElementNS(SVG_NS, 'path');
  corePath.setAttribute('d', dPath);
  corePath.setAttribute('fill', 'none');
  corePath.setAttribute('stroke', `url(#${gradId})`);
  corePath.setAttribute('stroke-width', isCap ? '10' : '8');
  corePath.setAttribute('stroke-linecap', 'round');
  corePath.setAttribute('opacity', '0.88');
  g.appendChild(corePath);

  // Subtle origin ember dot
  const startDot = document.createElementNS(SVG_NS, 'circle');
  startDot.setAttribute('cx', x1.toFixed(1));
  startDot.setAttribute('cy', y1.toFixed(1));
  startDot.setAttribute('r', '9');
  startDot.setAttribute('fill', glowColor);
  startDot.setAttribute('opacity', '0.42');
  g.appendChild(startDot);

  // Subtle destination flare (richer on captures)
  const endRing = document.createElementNS(SVG_NS, 'circle');
  endRing.setAttribute('cx', x2.toFixed(1));
  endRing.setAttribute('cy', y2.toFixed(1));
  endRing.setAttribute('r', isCap ? '34' : '22');
  endRing.setAttribute('fill', 'none');
  endRing.setAttribute('stroke', isCap ? coreColor : glowColor);
  endRing.setAttribute('stroke-width', isCap ? '5.5' : '3.5');
  endRing.setAttribute('opacity', isCap ? '0.80' : '0.48');
  g.appendChild(endRing);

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
  }, dur + 80);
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
