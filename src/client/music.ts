import { AU } from './audio';

/**
 * Cozy Wooden-Parlour Acoustic Background Music Engine
 * ----------------------------------------------------
 * 100% original procedural acoustic folk-classical composition in D Major (3/4 waltz, 84 BPM)
 * featuring warm nylon-guitar / lute arpeggios, soft felt-piano chords, and subtle wood bass.
 *
 * Strict guarantees:
 * - Single global singleton scheduler (never restarts or overlaps across menu/match/puzzle transitions)
 * - Dedicated music GainNode independent of SFX GainNode (while honoring Master Volume & Mute All)
 * - Autoplay-safe: waits cleanly for first user gesture before unlocking AudioContext
 * - Auto-pauses smoothly when tab/app goes to background (`visibilitychange`)
 * - Ultra-lightweight (<0.1ms CPU per tick), zero external asset fetches, zero copyright issues
 */

const TEMPO_BPM = 84;
const EIGHTH_SEC = 60 / TEMPO_BPM / 2; // ~0.357s per eighth note (6 eighth notes per 3/4 bar)
const STEPS_PER_BAR = 6;
const TOTAL_BARS = 16;
const TOTAL_STEPS = STEPS_PER_BAR * TOTAL_BARS; // 96 eighth-note steps (~34.3s seamless loop)
const LOOKAHEAD_MS = 120;
const SCHEDULE_AHEAD_SEC = 0.28;

// Note frequencies (Hz)
const N: Record<string, number> = {
  E2: 82.41,
  Fs2: 92.5,
  G2: 98.0,
  A2: 110.0,
  B2: 123.47,
  Cs3: 138.59,
  D3: 146.83,
  E3: 164.81,
  Fs3: 185.0,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  Cs4: 277.18,
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  Cs5: 554.37,
  D5: 587.33,
  E5: 659.25,
  Fs5: 739.99,
};

interface BarHarmony {
  bass: string;
  chord: readonly [string, string, string];
  arp: readonly [string, string, string, string, string, string];
  melody: readonly (string | null)[];
}

/** 16-bar cozy parlour waltz progression in D Major / B Minor. */
const SCORE: readonly BarHarmony[] = [
  // Section A — Warm Welcome (Bars 1-4)
  {
    bass: 'D3',
    chord: ['Fs3', 'A3', 'Cs4'],
    arp: ['D3', 'A3', 'D4', 'Fs4', 'A3', 'D4'],
    melody: ['Fs4', null, null, 'A4', null, 'B4'],
  },
  {
    bass: 'Cs3',
    chord: ['E3', 'A3', 'Cs4'],
    arp: ['Cs3', 'A3', 'E4', 'A4', 'E4', 'A3'],
    melody: ['A4', null, null, null, 'Fs4', null],
  },
  {
    bass: 'B2',
    chord: ['D3', 'Fs3', 'A3'],
    arp: ['B2', 'Fs3', 'B3', 'D4', 'Fs3', 'B3'],
    melody: ['D5', null, 'Cs5', 'B4', null, 'A4'],
  },
  {
    bass: 'Fs2',
    chord: ['Cs3', 'Fs3', 'A3'],
    arp: ['Fs2', 'Cs3', 'Fs3', 'A3', 'Cs4', 'A3'],
    melody: ['A4', null, null, null, null, null],
  },
  // Section A2 — Gentle Wonder (Bars 5-8)
  {
    bass: 'G2',
    chord: ['D3', 'G3', 'B3'],
    arp: ['G2', 'D3', 'G3', 'B3', 'D4', 'B3'],
    melody: ['B4', null, 'A4', 'G4', null, 'Fs4'],
  },
  {
    bass: 'Fs2',
    chord: ['D3', 'Fs3', 'A3'],
    arp: ['Fs2', 'D3', 'A3', 'D4', 'A3', 'Fs3'],
    melody: ['A4', null, null, 'Fs4', null, 'D4'],
  },
  {
    bass: 'E2',
    chord: ['B2', 'E3', 'G3'],
    arp: ['E2', 'B2', 'E3', 'G3', 'B3', 'G3'],
    melody: ['E4', null, 'Fs4', 'G4', null, 'B4'],
  },
  {
    bass: 'A2',
    chord: ['E3', 'G3', 'Cs4'],
    arp: ['A2', 'E3', 'A3', 'Cs4', 'E4', 'A3'],
    melody: ['A4', null, null, 'E4', null, null],
  },
  // Section B — Fireside Reflection (Bars 9-12)
  {
    bass: 'B2',
    chord: ['D3', 'Fs3', 'B3'],
    arp: ['B2', 'Fs3', 'B3', 'D4', 'Fs4', 'D4'],
    melody: ['Fs5', null, null, 'E5', null, 'D5'],
  },
  {
    bass: 'Fs2',
    chord: ['Cs3', 'Fs3', 'A3'],
    arp: ['Fs2', 'Cs3', 'Fs3', 'A3', 'Cs4', 'A3'],
    melody: ['Cs5', null, 'A4', null, null, null],
  },
  {
    bass: 'G2',
    chord: ['D3', 'G3', 'B3'],
    arp: ['G2', 'D3', 'G3', 'B3', 'D4', 'B3'],
    melody: ['D5', null, 'Cs5', 'B4', null, 'G4'],
  },
  {
    bass: 'D3',
    chord: ['Fs3', 'A3', 'D4'],
    arp: ['D3', 'A3', 'D4', 'Fs4', 'D4', 'A3'],
    melody: ['A4', null, null, null, 'Fs4', null],
  },
  // Section B2 — Peaceful Resolution (Bars 13-16)
  {
    bass: 'E2',
    chord: ['B2', 'E3', 'G3'],
    arp: ['E2', 'B2', 'E3', 'G3', 'B3', 'E3'],
    melody: ['G4', null, 'A4', 'B4', null, 'G4'],
  },
  {
    bass: 'A2',
    chord: ['E3', 'G3', 'Cs4'],
    arp: ['A2', 'E3', 'G3', 'Cs4', 'E4', 'A3'],
    melody: ['Fs4', null, 'E4', 'E4', null, null],
  },
  {
    bass: 'D3',
    chord: ['Fs3', 'A3', 'E4'],
    arp: ['D3', 'A3', 'D4', 'E4', 'Fs4', 'A3'],
    melody: ['D4', null, null, 'Fs4', null, 'A4'],
  },
  {
    bass: 'D3',
    chord: ['Fs3', 'A3', 'Cs4'],
    arp: ['D3', 'A3', 'D4', 'Fs4', 'A3', 'D4'],
    melody: ['D4', null, null, null, null, null],
  },
];

type MusicStateListener = () => void;

class CozyParlourMusic {
  private bgmGain: GainNode | null = null;
  private warmthFilter: BiquadFilterNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private stepIdx = 0;
  private nextNoteTime = 0;
  private playing = false;
  private unlocked = false;
  private gestureBound = false;
  private visibilityBound = false;
  private listeners = new Set<MusicStateListener>();

  /** Subscribe UI widgets (quick mute pill, Settings drawer) to music state updates. */
  public subscribe(fn: MusicStateListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  /** Bind browser autoplay unlock & tab visibility pause once at startup. */
  public bootstrap(): void {
    if (!this.gestureBound && typeof document !== 'undefined') {
      this.gestureBound = true;
      const unlock = (): void => {
        this.unlocked = true;
        AU.init();
        this.sync();
        if (AU.c && AU.c.state === 'running') {
          document.removeEventListener('pointerdown', unlock, true);
          document.removeEventListener('keydown', unlock, true);
          document.removeEventListener('touchstart', unlock, true);
        }
      };
      document.addEventListener('pointerdown', unlock, true);
      document.addEventListener('keydown', unlock, true);
      document.addEventListener('touchstart', unlock, true);
    }

    if (!this.visibilityBound && typeof document !== 'undefined') {
      this.visibilityBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.pauseForBackground();
        } else {
          this.sync();
        }
      });
    }

    this.notify();
  }

  private ensureGraph(): boolean {
    const c = AU.c;
    const mg = AU.mg;
    if (!c || !mg) return false;

    if (this.bgmGain && this.warmthFilter) {
      return true;
    }

    // Master bus for cozy background music -> Master Gain (independent of SFX Gain)
    const bgmGain = c.createGain();
    bgmGain.gain.setValueAtTime(0.0001, c.currentTime);

    // Gentle acoustic warmth low-pass filter (tames digital brightness)
    const warmth = c.createBiquadFilter();
    warmth.type = 'lowpass';
    warmth.frequency.setValueAtTime(2150, c.currentTime);
    warmth.Q.setValueAtTime(0.55, c.currentTime);

    // Subtle wooden-parlour room echo (soft stereo-like bloom without muddiness)
    const delay = c.createDelay(0.6);
    delay.delayTime.setValueAtTime(0.24, c.currentTime);
    const fb = c.createGain();
    fb.gain.setValueAtTime(0.22, c.currentTime);
    const wet = c.createGain();
    wet.gain.setValueAtTime(0.18, c.currentTime);

    warmth.connect(bgmGain);
    warmth.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(bgmGain);
    bgmGain.connect(mg);

    this.bgmGain = bgmGain;
    this.warmthFilter = warmth;
    this.delayNode = delay;
    this.delayFeedback = fb;
    this.delayWet = wet;
    return true;
  }

  private targetGain(): number {
    if (!AU.bgmOn || AU.mute || AU.bgmVol <= 0) return 0;
    // Perceptual curve so 45% feels gentle & inviting and 100% never overpowers board clicks
    const v = Math.max(0, Math.min(1, AU.bgmVol));
    return v * v * 0.42;
  }

  /** Apply volume/mute/on-off smoothly without ever restarting or overlapping playback. */
  public sync(): void {
    const shouldPlay =
      AU.bgmOn &&
      !AU.mute &&
      AU.bgmVol > 0 &&
      (typeof document === 'undefined' || !document.hidden);

    if (!shouldPlay) {
      this.stopScheduler(true);
      this.notify();
      return;
    }

    // Respect autoplay: do not create AudioContext before a user gesture
    if (!AU.c && !this.unlocked) {
      this.notify();
      return;
    }

    if (!AU.c) AU.init();
    const c = AU.c;
    if (!c) {
      this.notify();
      return;
    }

    if (c.state === 'suspended') {
      void c.resume().then(() => {
        if (this.shouldBeRunning()) this.startScheduler();
      }).catch(() => {
        // Autoplay still locked; gesture listener will unlock cleanly
      });
    }

    if (!this.ensureGraph()) {
      this.notify();
      return;
    }

    if (this.bgmGain) {
      const t = c.currentTime;
      const g = Math.max(0.0001, this.targetGain());
      this.bgmGain.gain.cancelScheduledValues(t);
      this.bgmGain.gain.setTargetAtTime(g, t, 0.14);
    }

    if (c.state === 'running') {
      this.startScheduler();
    }

    this.notify();
  }

  private shouldBeRunning(): boolean {
    return (
      AU.bgmOn &&
      !AU.mute &&
      AU.bgmVol > 0 &&
      (typeof document === 'undefined' || !document.hidden)
    );
  }

  private startScheduler(): void {
    const c = AU.c;
    if (!c || this.playing) return;
    if (!this.ensureGraph()) return;

    // Guarantee single interval — never overlap two copies
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    this.playing = true;
    this.nextNoteTime = c.currentTime + 0.08;
    if (this.bgmGain) {
      const g = Math.max(0.0001, this.targetGain());
      this.bgmGain.gain.cancelScheduledValues(c.currentTime);
      this.bgmGain.gain.setTargetAtTime(g, c.currentTime, 0.18);
    }

    this.scheduleAhead();
    this.timerId = setInterval(() => this.scheduleAhead(), LOOKAHEAD_MS);
    this.notify();
  }

  private pauseForBackground(): void {
    this.stopScheduler(true);
    this.notify();
  }

  private stopScheduler(fadeOut: boolean): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.playing = false;

    const c = AU.c;
    if (c && this.bgmGain) {
      const t = c.currentTime;
      this.bgmGain.gain.cancelScheduledValues(t);
      if (fadeOut) {
        this.bgmGain.gain.setTargetAtTime(0.0001, t, 0.08);
      } else {
        this.bgmGain.gain.setValueAtTime(0.0001, t);
      }
    }
  }

  private scheduleAhead(): void {
    const c = AU.c;
    if (!c || !this.playing || !this.shouldBeRunning() || c.state !== 'running') {
      if (!this.shouldBeRunning()) this.stopScheduler(true);
      return;
    }

    // Guard against timer stalls (e.g., laptop wake): catch up smoothly instead of dumping burst notes
    if (this.nextNoteTime < c.currentTime - 0.5) {
      this.nextNoteTime = c.currentTime + 0.06;
    }

    while (this.nextNoteTime < c.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(this.stepIdx, this.nextNoteTime);
      this.stepIdx = (this.stepIdx + 1) % TOTAL_STEPS;
      this.nextNoteTime += EIGHTH_SEC;
    }
  }

  private scheduleStep(step: number, time: number): void {
    const barIdx = Math.floor(step / STEPS_PER_BAR) % TOTAL_BARS;
    const sub = step % STEPS_PER_BAR;
    const bar = SCORE[barIdx];
    if (!bar) return;

    // 1. Upright Wood Bass on beat 1 (sub === 0)
    if (sub === 0) {
      const bf = N[bar.bass];
      if (bf) this.playWoodBass(bf, time, EIGHTH_SEC * 5.2, 0.24);

      // 2. Warm Felt-Piano Pad chord bloom on beat 1
      for (let i = 0; i < bar.chord.length; i++) {
        const cf = N[bar.chord[i]];
        if (cf) this.playFeltPad(cf, time + i * 0.018, EIGHTH_SEC * 5.6, 0.062);
      }
    }

    // 3. Acoustic Nylon-Guitar / Lute fingerpicking arpeggio
    const arpNote = bar.arp[sub];
    const af = arpNote ? N[arpNote] : 0;
    if (af) {
      // Gentle waltz accent (stronger beat 1, softer beats 2 & 3)
      const vel = sub === 0 ? 0.145 : sub === 2 || sub === 4 ? 0.11 : 0.088;
      this.playNylonPluck(af, time, EIGHTH_SEC * 3.1, vel);
    }

    // 4. Lyrical parlour melody voice
    const melNote = bar.melody[sub];
    const mf = melNote ? N[melNote] : 0;
    if (mf) {
      this.playLuteMelody(mf, time + 0.008, EIGHTH_SEC * 3.6, 0.165);
    }
  }

  private playNylonPluck(freq: number, t: number, dur: number, vol: number): void {
    const c = AU.c;
    const dst = this.warmthFilter;
    if (!c || !dst) return;

    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    const flt = c.createBiquadFilter();
    const g = c.createGain();

    o1.type = 'triangle';
    o1.frequency.setValueAtTime(freq, t);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, t);

    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.16, t);

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(Math.min(2600, freq * 4.5), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 1.6), t + dur * 0.75);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    o1.connect(flt);
    o2.connect(g2);
    g2.connect(flt);
    flt.connect(g);
    g.connect(dst);

    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.03);
    o2.stop(t + dur + 0.03);
  }

  private playLuteMelody(freq: number, t: number, dur: number, vol: number): void {
    const c = AU.c;
    const dst = this.warmthFilter;
    if (!c || !dst) return;

    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    const flt = c.createBiquadFilter();
    const g = c.createGain();

    o1.type = 'triangle';
    o1.frequency.setValueAtTime(freq, t);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, t);

    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.11, t);

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(Math.min(2800, freq * 4.0), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.4), t + dur);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    o1.connect(flt);
    o2.connect(g2);
    g2.connect(flt);
    flt.connect(g);
    g.connect(dst);

    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.03);
    o2.stop(t + dur + 0.03);
  }

  private playFeltPad(freq: number, t: number, dur: number, vol: number): void {
    const c = AU.c;
    const dst = this.warmthFilter;
    if (!c || !dst) return;

    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    o.connect(g);
    g.connect(dst);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private playWoodBass(freq: number, t: number, dur: number, vol: number): void {
    const c = AU.c;
    const dst = this.warmthFilter;
    if (!c || !dst) return;

    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    o.connect(g);
    g.connect(dst);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  /** Instant user-triggered toggle for the quick-mute pill or Settings drawer. */
  public toggle(): boolean {
    AU.init();
    this.unlocked = true;
    AU.bgmOn = !AU.bgmOn;
    this.sync();
    return AU.bgmOn;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public isEnabled(): boolean {
    return AU.bgmOn && !AU.mute && AU.bgmVol > 0;
  }

  public getDebugState(): { playing: boolean; stepIdx: number; hasTimer: boolean; enabled: boolean } {
    return {
      playing: this.playing,
      stepIdx: this.stepIdx,
      hasTimer: this.timerId !== null,
      enabled: this.isEnabled(),
    };
  }
}

export const BGM = new CozyParlourMusic();
