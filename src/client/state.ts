import type { AtmospherePhase } from '../shared/atmosphere';
import { freshCombos, type MatchCombos } from '../shared/combo';
import type { ReplayFrame } from '../shared/replay';
import type { Color, GameState } from '../shared/types';
import { DEFAULT_OPT, DEFAULT_PROFILE } from './data';
import type {
  AnimEntry,
  AvatarCategory,
  Difficulty,
  DragState,
  LocalProfile,
  MatchMode,
  PendingPromo,
  Premove,
  SetupConfig,
  VisualOptions,
} from './types';

export interface AppState {
  S: GameState | null;
  CD: number;
  P: Record<Color, string>;
  player2Name: string;
  MODE: MatchMode;
  SET: SetupConfig;
  OPT: VisualOptions;
  PROF: LocalProfile;
  FLIP: boolean;
  AN: Record<number, AnimEntry>;
  RD: Record<Color, number>;
  Q: Record<Color, Premove[]>;
  PENDING_PROMO: PendingPromo | null;
  LAST_THREAT_SFX: number;
  LAST_HOVER_SFX: number;
  AI: {
    t: number;
    d: () => number;
  };
  DR: DragState | null;
  DT: number;
  LB_SORT: 'rating' | 'peak';
  LB_QUERY: string;
  AV_TAB: AvatarCategory;
  MATCH_MIN_DIFF: number;
  COMBO: MatchCombos;
  ATMO: AtmospherePhase;
  REPLAY_FRAMES: ReplayFrame[];
}

const AI_DELAY_MS: Record<Difficulty, number> = {
  easy: 900,
  medium: 580,
  hard: 340,
};

export const app: AppState = {
  S: null,
  CD: 1000,
  P: { w: 'Player 1', b: 'Player 2' },
  player2Name: 'Player 2',
  MODE: { ai: null, lv: 'medium', ranked: false, gameMode: 'classic', online: false, myColor: null, roomCode: null, oppOnline: true, rematchOffered: false },
  SET: { vs: 1, lv: 'medium', me: 'w', ranked: false, gameMode: 'classic' },
  OPT: { ...DEFAULT_OPT },
  PROF: { ...DEFAULT_PROFILE, recent: [] },
  FLIP: false,
  AN: {},
  RD: { w: 1, b: 1 },
  Q: { w: [], b: [] },
  PENDING_PROMO: null,
  LAST_THREAT_SFX: 0,
  LAST_HOVER_SFX: 0,
  AI: {
    t: 0,
    d(): number {
      return (AI_DELAY_MS[app.MODE.lv] || 580) + Math.random() * 360;
    },
  },
  DR: null,
  DT: 0,
  LB_SORT: 'rating',
  LB_QUERY: '',
  AV_TAB: 'legends',
  MATCH_MIN_DIFF: 0,
  COMBO: freshCombos(),
  ATMO: 'calm',
  REPLAY_FRAMES: [],
};

export function $<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export function escHtml(s: unknown): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return String(s ?? '').replace(/[&<>"']/g, (c) => map[c]);
}

export function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

let msgTimer: ReturnType<typeof setTimeout> | null = null;
export function say(text: string): void {
  const el = $('msg');
  if (!el) return;
  el.textContent = text;
  if (msgTimer !== null) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => {
    const cur = $('msg');
    if (cur) cur.textContent = '';
  }, 1800);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(text: string): void {
  const el = $('toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    const cur = $('toast');
    if (cur) cur.classList.remove('show');
  }, 2200);
}

export function applyVisualPrefs(): void {
  document.body.dataset.board = app.OPT.board;
  document.body.dataset.pieces = app.OPT.pieces;
  document.body.classList.toggle('noanim', app.OPT.anim === 'off');
  document.body.classList.toggle('subtleanim', app.OPT.anim === 'subtle');
  document.body.classList.toggle('custom-cursor', !!app.OPT.cursor);
  document.body.classList.toggle('hide-coords', app.OPT.coords === false);
  document.body.classList.toggle('high-contrast', !!app.OPT.highContrast);
  document.body.classList.toggle('focus-mode', !!app.OPT.focusMode);
  const fBtn = $('btn-focus');
  if (fBtn) {
    fBtn.classList.toggle('on', !!app.OPT.focusMode);
    fBtn.setAttribute('aria-pressed', String(!!app.OPT.focusMode));
    fBtn.textContent = app.OPT.focusMode ? 'Exit Focus' : 'Focus';
    fBtn.title = app.OPT.focusMode ? 'Exit Focus Mode (Z)' : 'Enter Focus Mode (Z)';
  }
  const fAct = $('btn-focus-act');
  if (fAct) {
    fAct.classList.toggle('on', !!app.OPT.focusMode);
    fAct.setAttribute('aria-pressed', String(!!app.OPT.focusMode));
    const sp = fAct.querySelector('span');
    if (sp) sp.textContent = app.OPT.focusMode ? 'Exit Focus' : 'Focus Mode';
  }
}

export function setInMatchLayout(active: boolean): void {
  document.documentElement.classList.toggle('in-match-lock', active);
  document.body.classList.toggle('in-match', active);
  document.body.classList.toggle('in-match-lock', active);
  if (active) {
    window.scrollTo(0, 0);
  }
}

export function cardElFor(color: Color): HTMLElement | null {
  const topColor: Color = app.FLIP ? 'w' : 'b';
  return $(color === topColor ? 'card-top' : 'card-bot');
}

export function canInteractSide(color: Color): boolean {
  if (app.MODE.online) return app.MODE.myColor === color;
  return !app.MODE.ai || color !== app.MODE.ai;
}
