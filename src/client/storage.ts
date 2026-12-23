import {
  defaultMissionProgress,
  ensureMissionDay,
  utcDayKey,
  type MissionProgressData,
} from '../shared/missions';
import { isAvatarId } from '../shared/types';
import { AU } from './audio';
import { app } from './state';
import type { LocalProfile, SetupConfig, VisualOptions } from './types';

interface StoredSettingsPayload {
  CD?: number;
  OPT?: Partial<Omit<VisualOptions, 'anim'>> & { anim?: VisualOptions['anim'] | boolean };
  m?: number;
  s?: number;
  bgmVol?: number;
  bgmOn?: boolean;
  mute?: boolean;
  SET?: Partial<SetupConfig>;
  player2Name?: string;
  P2?: string;
}

const SETTINGS_KEY = 'rtbc';
const PROFILE_KEY = 'chesser_profile_v1';

export function loadStorage(): void {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const d = (raw ? JSON.parse(raw) : {}) as StoredSettingsPayload;

    if (typeof d.CD === 'number' && d.CD > 0) {
      app.CD = d.CD;
    }

    if (d.OPT && typeof d.OPT === 'object') {
      const { anim, ...rest } = d.OPT;
      Object.assign(app.OPT, rest);
      if (typeof anim === 'boolean') {
        app.OPT.anim = anim ? 'full' : 'off';
      } else if (anim === 'full' || anim === 'subtle' || anim === 'off') {
        app.OPT.anim = anim;
      }
    }

    if (d.SET && typeof d.SET === 'object') {
      Object.assign(app.SET, d.SET);
    }

    if (typeof d.m === 'number') AU.m = d.m;
    if (typeof d.s === 'number') AU.s = d.s;
    if (typeof d.bgmVol === 'number') AU.bgmVol = Math.max(0, Math.min(1, d.bgmVol));
    if (typeof d.bgmOn === 'boolean') AU.bgmOn = d.bgmOn;
    if (typeof d.mute === 'boolean') AU.mute = d.mute;
    AU.apply();

    const savedP2 = d.player2Name ?? d.P2;
    if (typeof savedP2 === 'string' && savedP2.trim() && !/^CPU/.test(savedP2)) {
      app.player2Name = savedP2.trim().slice(0, 16);
    }
  } catch {
    // Ignore corrupt localStorage settings
  }

  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    const pr = (raw ? JSON.parse(raw) : {}) as Partial<LocalProfile>;
    Object.assign(app.PROF, pr);
    if (!Array.isArray(app.PROF.recent)) {
      app.PROF.recent = [];
    }
    if (!isAvatarId(app.PROF.avatar)) {
      app.PROF.avatar = 'bolt';
    }
    if (typeof app.PROF.name !== 'string' || !app.PROF.name.trim()) {
      app.PROF.name = 'Player 1';
    }
    const baseM = defaultMissionProgress();
    const rawM: Partial<MissionProgressData> =
      pr.missions && typeof pr.missions === 'object' ? pr.missions : {};
    app.PROF.missions = {
      ...baseM,
      ...rawM,
      daily: { ...baseM.daily, ...(rawM.daily || {}) },
      claimed: { ...(rawM.claimed || {}) },
      unlockedTitles: Array.isArray(rawM.unlockedTitles) ? [...rawM.unlockedTitles] : [],
    };
    ensureMissionDay(app.PROF.missions, utcDayKey());
  } catch {
    // Ignore corrupt localStorage profile
  }

  app.P.w = app.PROF.name || 'Player 1';
  app.P.b = app.player2Name || 'Player 2';
}

/** Fast ~175-byte settings save (avoids serializing 20 full match replays on slider/toggle ticks). */
export function saveSettings(): void {
  try {
    const settings: StoredSettingsPayload = {
      CD: app.CD,
      OPT: app.OPT,
      m: AU.m,
      s: AU.s,
      bgmVol: AU.bgmVol,
      bgmOn: AU.bgmOn,
      mute: AU.mute,
      SET: app.SET,
      player2Name: app.player2Name,
      P2: app.player2Name,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/** Saves player profile, stats, missions, and recent match replays. */
export function saveProfile(): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(app.PROF));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function saveStorage(): void {
  saveSettings();
  saveProfile();
}
