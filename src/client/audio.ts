export type SfxName =
  | 'move'
  | 'cap'
  | 'check'
  | 'promo'
  | 'defend'
  | 'sel'
  | 'desel'
  | 'ui'
  | 'start'
  | 'deny'
  | 'rdy'
  | 'mate'
  | 'end'
  | 'pickup'
  | 'drag'
  | 'premoveQueue'
  | 'premoveExec'
  | 'premoveCancel'
  | 'returnSnap'
  | 'recStart'
  | 'recEnd'
  | 'hover'
  | 'modalOpen'
  | 'modalClose'
  | 'tab'
  | 'avatarPick'
  | 'settingChange'
  | 'confirm'
  | 'threat'
  | 'loss'
  | 'freeze'
  | 'reprieve';

export interface AudioController {
  m: number;
  s: number;
  bgmVol: number;
  bgmOn: boolean;
  mute: boolean;
  c: AudioContext | null;
  mg: GainNode | null;
  sg: GainNode | null;
  nb: AudioBuffer | null;
  init(): void;
  apply(): void;
  set<K extends 'm' | 's' | 'bgmVol' | 'bgmOn' | 'mute'>(k: K, v: AudioController[K]): void;
}

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export const AU: AudioController = {
  m: 0.8,
  s: 0.9,
  bgmVol: 0.45,
  bgmOn: true,
  mute: false,
  c: null,
  mg: null,
  sg: null,
  nb: null,

  init(): void {
    if (this.c) {
      if (this.c.state === 'suspended') {
        void this.c.resume();
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
      if (!AudioCtx) return;
      const c = (this.c = new AudioCtx());
      this.mg = c.createGain();
      this.sg = c.createGain();
      this.sg.connect(this.mg);
      this.mg.connect(c.destination);
      this.apply();
      const n = Math.floor(c.sampleRate * 0.3);
      const b = c.createBuffer(1, n, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < n; i++) {
        d[i] = Math.random() * 2 - 1;
      }
      this.nb = b;
    } catch {
      // AudioContext unavailable or blocked
    }
  },

  apply(): void {
    if (this.mg && this.sg) {
      this.mg.gain.value = this.mute ? 0 : this.m;
      this.sg.gain.value = this.s * 0.8;
    }
  },

  set<K extends 'm' | 's' | 'bgmVol' | 'bgmOn' | 'mute'>(k: K, v: AudioController[K]): void {
    this[k] = v;
    this.apply();
  },
};

function tn(
  ty: OscillatorType,
  f0: number,
  f1: number,
  d: number,
  g: number,
  dl = 0
): void {
  const c = AU.c;
  const sg = AU.sg;
  if (!c || !sg) return;
  const t = c.currentTime + dl;
  const o = c.createOscillator();
  const v = c.createGain();
  o.type = ty;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + d);
  v.gain.setValueAtTime(g, t);
  v.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(v);
  v.connect(sg);
  o.start(t);
  o.stop(t + d + 0.02);
}

function nz(
  d: number,
  g: number,
  ty: BiquadFilterType,
  f: number,
  q: number,
  dl = 0
): void {
  const c = AU.c;
  const sg = AU.sg;
  const nb = AU.nb;
  if (!c || !sg || !nb) return;
  const t = c.currentTime + dl;
  const s = c.createBufferSource();
  const fl = c.createBiquadFilter();
  const v = c.createGain();
  s.buffer = nb;
  fl.type = ty;
  fl.frequency.value = f;
  fl.Q.value = q;
  v.gain.setValueAtTime(g, t);
  v.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(fl);
  fl.connect(v);
  v.connect(sg);
  s.start(t, Math.random() * 0.1);
  s.stop(t + d + 0.02);
}

const UI_SOUNDS: ReadonlySet<SfxName> = new Set<SfxName>([
  'ui',
  'hover',
  'modalOpen',
  'modalClose',
  'tab',
  'avatarPick',
  'settingChange',
  'confirm',
]);

export function sfx(k: SfxName, uiSfxEnabled = true): void {
  if (!AU.c || AU.mute) return;
  if (UI_SOUNDS.has(k) && !uiSfxEnabled) return;
  const r = 0.94 + Math.random() * 0.12;

  const V: Record<SfxName, () => void> = {
    move: () => {
      nz(0.035, 0.55, 'bandpass', 2400 * r, 1.5);
      tn('sine', 240 * r, 110 * r, 0.1, 0.6);
      tn('triangle', 520 * r, 260 * r, 0.04, 0.18);
    },
    cap: () => {
      nz(0.06, 0.8, 'lowpass', 2200, 0.8);
      tn('sine', 130 * r, 42, 0.26, 1);
      tn('triangle', 210 * r, 70, 0.12, 0.45);
      nz(0.2, 0.35, 'lowpass', 420, 0.7, 0.02);
    },
    check: () => {
      tn('sine', 95 * r, 38, 0.4, 1);
      nz(0.05, 0.7, 'lowpass', 1800, 0.8);
      tn('triangle', 660, 660, 0.16, 0.22, 0.07);
      tn('triangle', 500, 500, 0.26, 0.24, 0.22);
    },
    promo: () => {
      tn('sine', 100 * r, 40, 0.3, 0.9);
      nz(0.05, 0.7, 'lowpass', 2000, 0.8);
      tn('triangle', 300, 1300, 0.4, 0.28, 0.1);
      [880, 1175, 1760].forEach((f, i) => tn('sine', f, f, 0.25, 0.16, 0.22 + i * 0.09));
    },
    defend: () => {
      tn('sine', 520, 800, 0.14, 0.28);
      tn('triangle', 800, 1040, 0.18, 0.2, 0.09);
      nz(0.03, 0.25, 'highpass', 5000, 1, 0.02);
    },
    sel: () => {
      tn('sine', 640 * r, 860 * r, 0.05, 0.2);
      nz(0.015, 0.15, 'bandpass', 3500, 2);
    },
    desel: () => {
      tn('sine', 520 * r, 360 * r, 0.05, 0.16);
    },
    ui: () => {
      tn('sine', 480, 560, 0.05, 0.15);
      nz(0.012, 0.1, 'bandpass', 3000, 2);
    },
    start: () => {
      tn('sine', 330, 330, 0.12, 0.25);
      tn('sine', 495, 495, 0.16, 0.25, 0.1);
      tn('triangle', 660, 660, 0.3, 0.22, 0.2);
    },
    deny: () => {
      tn('square', 160, 110, 0.09, 0.1);
    },
    rdy: () => {
      tn('sine', 900, 1150, 0.06, 0.12);
      nz(0.012, 0.08, 'bandpass', 4000, 2);
    },
    mate: () => {
      tn('sine', 90, 28, 0.7, 1);
      nz(0.1, 0.9, 'lowpass', 1600, 0.8);
      nz(0.3, 0.5, 'lowpass', 300, 0.7, 0.05);
      tn('triangle', 392, 392, 0.5, 0.2, 0.15);
      tn('triangle', 311, 311, 0.7, 0.22, 0.3);
      tn('triangle', 233, 233, 0.9, 0.25, 0.5);
    },
    end: () => {
      tn('sine', 140, 40, 0.5, 0.9);
      [523, 659, 784, 1047].forEach((f, i) =>
        tn('triangle', f, f, 0.35, 0.2, 0.15 + i * 0.1)
      );
    },
    pickup: () => {
      tn('sine', 340 * r, 520 * r, 0.055, 0.24);
      nz(0.018, 0.18, 'bandpass', 2900 * r, 1.8);
    },
    drag: () => {
      nz(0.012, 0.06, 'bandpass', 1900 * r, 2.5);
      tn('sine', 260 * r, 290 * r, 0.022, 0.05);
    },
    premoveQueue: () => {
      tn('triangle', 520, 680, 0.05, 0.18);
      tn('triangle', 680, 820, 0.06, 0.16, 0.055);
      nz(0.015, 0.12, 'bandpass', 3200, 2);
    },
    premoveExec: () => {
      tn('sine', 620, 940, 0.07, 0.2);
      nz(0.02, 0.18, 'bandpass', 3600, 1.6);
    },
    premoveCancel: () => {
      tn('sine', 440, 260, 0.07, 0.16);
      nz(0.015, 0.09, 'bandpass', 1800, 2);
    },
    returnSnap: () => {
      tn('sine', 280, 170, 0.08, 0.18);
      nz(0.018, 0.12, 'lowpass', 1400, 1);
    },
    recStart: () => {
      tn('sine', 310, 190, 0.11, 0.14);
      nz(0.04, 0.08, 'bandpass', 900, 1.2);
    },
    recEnd: () => {
      tn('sine', 820, 1180, 0.075, 0.14);
      tn('triangle', 1180, 1420, 0.06, 0.09, 0.04);
    },
    hover: () => {
      tn('sine', 580, 620, 0.022, 0.045);
    },
    modalOpen: () => {
      tn('sine', 523, 523, 0.1, 0.12);
      tn('triangle', 659, 659, 0.13, 0.1, 0.05);
    },
    modalClose: () => {
      tn('sine', 440, 310, 0.06, 0.11);
      nz(0.012, 0.08, 'bandpass', 1800, 2);
    },
    tab: () => {
      nz(0.016, 0.18, 'bandpass', 1900 * r, 2.2);
      tn('sine', 340 * r, 210 * r, 0.048, 0.18);
    },
    avatarPick: () => {
      tn('sine', 520, 780, 0.06, 0.15);
      tn('triangle', 780, 1040, 0.08, 0.11, 0.045);
    },
    settingChange: () => {
      tn('triangle', 420, 660, 0.055, 0.15);
      nz(0.014, 0.1, 'bandpass', 2600, 2);
    },
    confirm: () => {
      tn('sine', 523, 523, 0.1, 0.14);
      tn('triangle', 659, 659, 0.14, 0.12, 0.055);
      tn('sine', 784, 784, 0.16, 0.1, 0.11);
    },
    threat: () => {
      tn('triangle', 220, 165, 0.12, 0.14);
    },
    loss: () => {
      [392, 349, 311, 261].forEach((f, i) =>
        tn('triangle', f, f * 0.96, 0.26, 0.16, i * 0.11)
      );
    },
    freeze: () => {
      tn('sawtooth', 190, 72, 0.42, 0.14);
      [1396, 1760, 2093, 2637].forEach((f, i) =>
        tn('sine', f, f * 0.99, 0.36, 0.08, i * 0.035)
      );
      nz(0.18, 0.16, 'highpass', 3200, 1.4);
    },
    reprieve: () => {
      [523, 659, 784, 1046].forEach((f, i) =>
        tn('triangle', f, f * 1.01, 0.26, 0.14, i * 0.055)
      );
      tn('sine', 1568, 1568, 0.32, 0.09, 0.18);
    },
  };

  V[k]();
}

/** Purely cosmetic escalating combo chime — pitch climbs smoothly from 2x up to 10x (Deca Cap). */
export function playComboSfx(count: number, uiSfxEnabled: boolean): void {
  if (!uiSfxEnabled || count < 2) return;
  if (!AU.c) AU.init();
  if (!AU.c || AU.mute) return;
  const lvl = Math.min(10, Math.floor(count));
  const base = 440 * Math.pow(1.075, lvl - 2);
  const notes = lvl >= 10 ? [1, 1.25, 1.5, 2] : lvl >= 5 ? [1, 1.25, 1.5] : [1, 1.25];
  notes.forEach((mult, idx) => {
    tn(lvl >= 5 ? 'triangle' : 'sine', base * mult, base * mult * 1.02, 0.14 + lvl * 0.01, 0.13, idx * 0.045);
  });
}
