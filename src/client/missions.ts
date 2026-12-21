import {
  CAREER_MISSIONS,
  applyMatchToMissions,
  claimMissionReward,
  ensureMissionDay,
  getDailyMissionsForDay,
  getMissionValue,
  missionClaimKey,
  utcDayKey,
  type MatchMissionEvent,
  type MissionDef,
} from '../shared/missions';
import { sfx } from './audio';
import { getAchievements } from './data';
import { modal, updateMenuProfilePill } from './modals';
import { app, $, escHtml, fmtTime, toast } from './state';
import { saveStorage } from './storage';

export type MissionsTab = 'daily' | 'career' | 'achievements';

let cachedUtcDay: string = utcDayKey();
let serverDaySynced = false;
let currentTab: MissionsTab = 'daily';

export function getActiveUtcDay(): string {
  if (!serverDaySynced) {
    cachedUtcDay = utcDayKey();
  }
  return cachedUtcDay;
}

export async function syncServerDay(): Promise<void> {
  try {
    const resp = await fetch('/api/time', { headers: { accept: 'application/json' } });
    if (!resp.ok) return;
    const data = (await resp.json()) as { utcDay?: string };
    if (typeof data.utcDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.utcDay)) {
      cachedUtcDay = data.utcDay;
      serverDaySynced = true;
      if (ensureMissionDay(app.PROF.missions, cachedUtcDay)) {
        saveStorage();
      }
      updateMissionBadge();
    }
  } catch {
    // Offline fallback uses local UTC date
  }
}

function getProfileTotals(): { wins: number; captures: number; bestStreak: number } {
  return {
    wins: app.PROF.wins || 0,
    captures: app.PROF.captures || 0,
    bestStreak: app.PROF.bestStreak || 0,
  };
}

export function countClaimableMissions(): number {
  const day = getActiveUtcDay();
  const m = app.PROF.missions;
  ensureMissionDay(m, day);
  const totals = getProfileTotals();
  const all = [...getDailyMissionsForDay(day), ...CAREER_MISSIONS];
  let n = 0;
  for (const def of all) {
    const key = missionClaimKey(def, day);
    if (!m.claimed[key] && getMissionValue(def, m, totals) >= def.target) {
      n++;
    }
  }
  return n;
}

export function updateMissionBadge(): void {
  const badge = $('missions-badge');
  if (!badge) return;
  const n = countClaimableMissions();
  badge.hidden = n <= 0;
  badge.textContent = String(n);
}

export function recordMatchMissions(ev: MatchMissionEvent): void {
  const day = getActiveUtcDay();
  const prevUnlocked = new Set(
    getAchievements(app.PROF, fmtTime)
      .filter((a) => a.ok)
      .map((a) => a.id)
  );
  applyMatchToMissions(app.PROF.missions, ev, day);
  const newlyUnlocked = getAchievements(app.PROF, fmtTime).filter(
    (a) => a.ok && !prevUnlocked.has(a.id)
  );
  if (newlyUnlocked.length) {
    app.PROF.missions.points = (app.PROF.missions.points || 0) + newlyUnlocked.length * 25;
    toast(`🏆 Achievement Unlocked: ${newlyUnlocked[0].name}!`);
  }
  saveStorage();
  updateMissionBadge();
}

export function handleClaimMission(claimKey: string): void {
  const day = getActiveUtcDay();
  const res = claimMissionReward(app.PROF.missions, getProfileTotals(), claimKey, day);
  if (!res.ok || !res.def) {
    sfx('deny', app.OPT.uiSfx);
    return;
  }
  saveStorage();
  sfx('confirm', app.OPT.uiSfx);
  updateMenuProfilePill();
  updateMissionBadge();
  toast(
    res.def.rewardTitle
      ? `Claimed +${res.def.points} pts & Title: "${res.def.rewardTitle}"!`
      : `Claimed +${res.def.points} medal pts!`
  );
  openMissions(currentTab);
}

function timeUntilUtcReset(): string {
  const now = new Date();
  const nextUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const mins = Math.max(1, Math.floor((nextUtc - now.getTime()) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function renderMissionCard(def: MissionDef, day: string): string {
  const m = app.PROF.missions;
  const totals = getProfileTotals();
  const val = Math.min(def.target, getMissionValue(def, m, totals));
  const pct = Math.round((val / Math.max(1, def.target)) * 100);
  const key = missionClaimKey(def, day);
  const claimed = !!m.claimed[key];
  const ready = val >= def.target && !claimed;

  const rewardHtml = `<span class="mis-rew">+${def.points} pts${def.rewardTitle ? ` · Title: <b>${escHtml(def.rewardTitle)}</b>` : ''}</span>`;
  const btnHtml = claimed
    ? '<span class="mis-done">✔ Claimed</span>'
    : ready
      ? `<button class="pri sm mis-claim-btn" data-claim="${escHtml(key)}">Claim</button>`
      : `<span class="mis-prog-txt">${val} / ${def.target}</span>`;

  return `<div class="mis-card ${claimed ? 'is-claimed' : ready ? 'is-ready' : ''}">
    <div class="mis-ico">${def.ico}</div>
    <div class="mis-body">
      <div class="mis-top"><b>${escHtml(def.name)}</b>${btnHtml}</div>
      <small>${escHtml(def.desc)}</small>
      <div class="mis-bar"><i style="width:${pct}%"></i></div>
      <div class="mis-foot">${rewardHtml}</div>
    </div>
  </div>`;
}

export function openMissions(tab: MissionsTab = currentTab): void {
  currentTab = tab;
  const day = getActiveUtcDay();
  const m = app.PROF.missions;
  ensureMissionDay(m, day);
  const dailies = getDailyMissionsForDay(day);
  const achs = getAchievements(app.PROF, fmtTime);
  const unlockedAchs = achs.filter((a) => a.ok).length;
  const claimable = countClaimableMissions();

  let bodyHtml = '';
  if (tab === 'daily') {
    bodyHtml = `<div class="mis-subbar"><span>Daily UTC Reset (${day}) · Refreshes in <b>${timeUntilUtcReset()}</b></span></div>
      <div class="mis-list">${dailies.map((d) => renderMissionCard(d, day)).join('')}</div>`;
  } else if (tab === 'career') {
    bodyHtml = `<div class="mis-subbar"><span>Long-term cosmetic milestones · Equip unlocked titles in Profile</span></div>
      <div class="mis-list">${CAREER_MISSIONS.map((d) => renderMissionCard(d, day)).join('')}</div>`;
  } else {
    const cats: ReadonlyArray<readonly [string, string]> = [
      ['starter', 'Starter & Wins'],
      ['combat', 'Combat & Captures'],
      ['survival', 'Chesser Supreme'],
      ['mastery', 'Mastery'],
    ];
    bodyHtml = cats
      .map(([cat, label]) => {
        const items = achs.filter((a) => (a.cat || 'starter') === cat);
        if (!items.length) return '';
        return `<h3>${label}</h3><div class="ach-grid">${items
          .map(
            (a) =>
              `<div class="ach ${a.ok ? 'unlocked' : ''}"><span class="a-ico">${a.ico}</span><div><b>${escHtml(a.name)}</b><small>${escHtml(a.desc)}</small></div></div>`
          )
          .join('')}</div>`;
      })
      .join('');
  }

  modal(`<h2>Missions &amp; Badges</h2>
    <div class="mis-summary">
      <div class="kpi"><small>Medal Points</small><b>★ ${m.points || 0}</b></div>
      <div class="kpi"><small>Achievements</small><b>${unlockedAchs} / ${achs.length}</b></div>
      <div class="kpi"><small>Titles Earned</small><b>${m.unlockedTitles.length}</b></div>
    </div>
    <div class="row">
      <button class="${tab === 'daily' ? 'on' : ''}" data-mistab="daily">Daily Missions${claimable ? ` (${claimable})` : ''}</button>
      <button class="${tab === 'career' ? 'on' : ''}" data-mistab="career">Career Missions</button>
      <button class="${tab === 'achievements' ? 'on' : ''}" data-mistab="achievements">Achievements (${unlockedAchs}/${achs.length})</button>
    </div>
    ${bodyHtml}
    <div class="row" style="margin-top:14px">
      <button class="ghost-btn" data-a="profile">Equip Titles in Profile</button>
      <button class="pri" data-a="close">Done</button>
    </div>`);
}
