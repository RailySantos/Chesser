package com.colam.chesser;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;

/**
 * Lightweight, zero-asset retro 16-bit startup sound synthesizer for the Chesser APK.
 *
 * Plays a cozy, nostalgic wooden-parlour retro sequence (~1.65s):
 *  - 0.14s: Crisp retro wooden board tile click
 *  - 0.44s: Tactile chess-piece landing thud + soft wooden snap
 *  - 0.78s–1.55s: Warm 16-bit triangle + soft-pulse arpeggio chime (D5 -> F#5 -> A5 -> D6)
 *
 * Automatically respects Android's ringer silent/vibrate mode and media volume,
 * runs off the UI thread, and releases its AudioTrack immediately on completion.
 */
public final class RetroIntroSound {
    private static final int SAMPLE_RATE = 22050;
    private static final double TOTAL_SEC = 1.72;
    private volatile AudioTrack activeTrack = null;
    private volatile boolean cancelled = false;

    public void play(Context context) {
        if (context == null) return;
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                int ringer = am.getRingerMode();
                int mediaVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                if (ringer == AudioManager.RINGER_MODE_SILENT || mediaVol <= 0) {
                    return;
                }
            }
        } catch (Exception ignored) {
            // Fall through safely if AudioManager query is restricted
        }

        cancelled = false;
        Thread t = new Thread(() -> {
            AudioTrack track = null;
            try {
                short[] pcm = synthesizePcm();
                if (cancelled) return;

                int byteLen = pcm.length * 2;
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_GAME)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                AudioFormat fmt = new AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build();

                track = new AudioTrack(
                    attrs,
                    fmt,
                    byteLen,
                    AudioTrack.MODE_STATIC,
                    AudioManager.AUDIO_SESSION_ID_GENERATE
                );
                if (track.getState() != AudioTrack.STATE_INITIALIZED) {
                    track.release();
                    return;
                }
                activeTrack = track;
                track.write(pcm, 0, pcm.length);
                if (cancelled) {
                    track.release();
                    activeTrack = null;
                    return;
                }
                track.play();

                // Wait for playback to finish (or stop early if skipped/paused)
                long deadline = System.currentTimeMillis() + (long) (TOTAL_SEC * 1000) + 120;
                while (!cancelled && System.currentTimeMillis() < deadline) {
                    try {
                        Thread.sleep(45);
                    } catch (InterruptedException ie) {
                        break;
                    }
                }
            } catch (Throwable ignored) {
                // Never block or crash app startup on audio hardware quirks
            } finally {
                if (track != null) {
                    try {
                        if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) {
                            track.stop();
                        }
                    } catch (Throwable ignored) {
                        // ignore
                    }
                    try {
                        track.release();
                    } catch (Throwable ignored) {
                        // ignore
                    }
                }
                activeTrack = null;
            }
        }, "chesser-intro-sfx");
        t.setDaemon(true);
        t.start();
    }

    public void stop() {
        cancelled = true;
        AudioTrack t = activeTrack;
        if (t != null) {
            try {
                t.setVolume(0f);
                if (t.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) {
                    t.stop();
                }
            } catch (Throwable ignored) {
                // ignore
            }
        }
    }

    private static short[] synthesizePcm() {
        int totalSamples = (int) (SAMPLE_RATE * TOTAL_SEC);
        double[] mix = new double[totalSamples];

        // 1. Crisp wooden board tile pop (0.14s)
        addRetroWoodClick(mix, 0.14, 420.0, 210.0, 0.055, 0.28);

        // 2. Crowned King logo stamps onto wooden board (0.44s)
        addRetroWoodClick(mix, 0.44, 240.0, 92.0, 0.11, 0.42);
        addRetroWoodClick(mix, 0.44, 680.0, 340.0, 0.04, 0.16);

        // 3. Nostalgic warm retro 16-bit wooden-bell arpeggio (D Major 9: D5 -> F#5 -> A5 -> D6)
        //    Warm triangle core + subtle 25% retro pulse harmonic + gentle echo tail
        addRetroBellNote(mix, 0.72, 587.33, 0.42, 0.24); // D5
        addRetroBellNote(mix, 0.84, 739.99, 0.44, 0.24); // F#5
        addRetroBellNote(mix, 0.96, 880.00, 0.48, 0.25); // A5
        addRetroBellNote(mix, 1.09, 1174.66, 0.58, 0.28); // D6 (sparkle peak!)
        // Warm low parlour fifth pad underneath the final chord (D4 + A4)
        addWarmTriangle(mix, 1.09, 293.66, 0.56, 0.15);
        addWarmTriangle(mix, 1.09, 440.00, 0.54, 0.12);

        // Subtle cozy room echo (135ms delay @ 22% wet)
        int delaySamples = (int) (SAMPLE_RATE * 0.135);
        for (int i = delaySamples; i < totalSamples; i++) {
            mix[i] += mix[i - delaySamples] * 0.22;
        }

        // Convert to 16-bit PCM with gentle soft limiting
        short[] out = new short[totalSamples];
        for (int i = 0; i < totalSamples; i++) {
            double s = Math.tanh(mix[i] * 1.05) * 0.82;
            out[i] = (short) Math.max(-32767, Math.min(32767, (int) (s * 32767.0)));
        }
        return out;
    }

    private static void addRetroWoodClick(
        double[] mix,
        double startSec,
        double f0,
        double f1,
        double durSec,
        double amp
    ) {
        int start = (int) (startSec * SAMPLE_RATE);
        int len = (int) (durSec * SAMPLE_RATE);
        double phase = 0.0;
        long noiseSeed = 1337L + start;
        for (int i = 0; i < len && start + i < mix.length; i++) {
            double p = (double) i / len;
            double freq = f0 * Math.pow(f1 / f0, p);
            phase += 2.0 * Math.PI * freq / SAMPLE_RATE;
            double env = (i < 80 ? i / 80.0 : 1.0) * Math.exp(-p * 5.8);
            double tri = (2.0 / Math.PI) * Math.asin(Math.sin(phase));
            // Tiny crisp 8-bit wood knock noise burst for first 14ms
            double knock = 0.0;
            if (p < 0.28) {
                noiseSeed = noiseSeed * 1103515245L + 12345L;
                double n = (((noiseSeed >> 16) & 0x7fff) / 16384.0) - 1.0;
                knock = n * (1.0 - p / 0.28) * 0.35;
            }
            mix[start + i] += (tri * 0.8 + knock) * env * amp;
        }
    }

    private static void addRetroBellNote(
        double[] mix,
        double startSec,
        double freq,
        double durSec,
        double amp
    ) {
        int start = (int) (startSec * SAMPLE_RATE);
        int len = (int) (durSec * SAMPLE_RATE);
        int attack = (int) (0.008 * SAMPLE_RATE);
        for (int i = 0; i < len && start + i < mix.length; i++) {
            double t = (double) i / SAMPLE_RATE;
            double p = (double) i / len;
            double env = (i < attack ? (double) i / attack : 1.0) * Math.exp(-p * 4.2);

            // Warm triangle fundamental
            double ph1 = (t * freq) % 1.0;
            double tri = 4.0 * Math.abs(ph1 - 0.5) - 1.0;

            // Retro 25% duty chiptune sparkle (soft, quickly decays so it stays relaxing)
            double ph2 = (t * freq * 2.0) % 1.0;
            double pulse25 = (ph2 < 0.25 ? 1.0 : -1.0) * Math.exp(-p * 7.5);

            // Gentle sine shimmer
            double sine = Math.sin(2.0 * Math.PI * freq * t);

            mix[start + i] += (tri * 0.52 + sine * 0.34 + pulse25 * 0.14) * env * amp;
        }
    }

    private static void addWarmTriangle(
        double[] mix,
        double startSec,
        double freq,
        double durSec,
        double amp
    ) {
        int start = (int) (startSec * SAMPLE_RATE);
        int len = (int) (durSec * SAMPLE_RATE);
        int attack = (int) (0.025 * SAMPLE_RATE);
        for (int i = 0; i < len && start + i < mix.length; i++) {
            double t = (double) i / SAMPLE_RATE;
            double p = (double) i / len;
            double env = (i < attack ? (double) i / attack : 1.0) * Math.exp(-p * 3.4);
            double ph = (t * freq) % 1.0;
            double tri = 4.0 * Math.abs(ph - 0.5) - 1.0;
            mix[start + i] += tri * env * amp;
        }
    }
}
