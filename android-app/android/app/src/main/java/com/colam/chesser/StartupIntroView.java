package com.colam.chesser;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;

/**
 * Lightweight 60 FPS Pixel-Art Startup Intro Overlay for the Chesser Android APK.
 *
 * Timeline (~1.75s active animation, seamless fade into live game):
 *   0.00s - 0.36s: Warm walnut parlour backdrop + 2x2 wooden chessboard tile pops in
 *   0.36s - 0.80s: APK's pixel-art crowned Ivory Chess King stamps down with squash & stretch
 *   0.78s - 1.32s: Golden lightning bolt lights up + 8 crisp pixel sparkles radiate warmly
 *   1.12s - 1.75s: "CHESSER" + "REAL-TIME BATTLE CHESS" glides cleanly into place
 *   >= 1.75s:      Once live WebView finishes loading (or 5.5s cap), smooth 360ms cross-fade out
 *
 * Tapping anywhere after 0.55s skips smoothly straight to the game.
 */
public final class StartupIntroView extends View {
    public interface Listener {
        void onIntroFinished();
    }

    private static final long MIN_PLAY_MS = 1780L;
    private static final long MAX_WAIT_MS = 5500L;
    private static final long FADE_OUT_MS = 340L;
    private static final long SKIP_ALLOWED_MS = 550L;

    // 16x16 pixel-art map of Chesser's crowned Ivory King + golden lightning bolt
    // '.' transparent, 'K' dark wood outline, 'I' ivory body, 'S' warm ivory shade,
    // 'G' antique brass gold, 'H' bright gold highlight, 'P' pine green royal band
    private static final String[] KING_PIXELS = {
        "......KKKK......",
        ".....KKGGKK.....",
        "....KKGHHGKK....",
        ".....KKGGKK.....",
        "...KKK.KK.KKK...",
        "..KIIKKKKKKIIK..",
        "..KIIIIHHIIIIK..",
        "..KIIIHGGIIIIK..",
        "...KIIHGHHIIK...",
        "...KIIISGGIIK...",
        "...KIIISGIIIK...",
        "...KKKKKKKKKK...",
        "...KPPPPPPPPK...",
        "..KKKKKKKKKKKK..",
        "..KGGGGHHGGGGK..",
        "..KKKKKKKKKKKK..",
    };

    private static final int[][] SPARKLE_DIRS = {
        {-10, -10}, {0, -13}, {10, -10},
        {-13, 0},             {13, 0},
        {-10, 9},   {0, 12},  {10, 9},
    };

    private final Paint bgPaint = new Paint();
    private final Paint glowPaint = new Paint();
    private final Paint pxPaint = new Paint();
    private final Paint plankPaint = new Paint();
    private final Paint titlePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint subPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint dotPaint = new Paint();
    private final RectF tmpRect = new RectF();

    private final RetroIntroSound sound = new RetroIntroSound();
    private final Listener listener;

    private long startMs = 0L;
    private long fadeStartMs = 0L;
    private boolean pageReady = false;
    private boolean finished = false;
    private int lastW = 0;
    private int lastH = 0;

    public StartupIntroView(Context context, Listener listener) {
        super(context);
        this.listener = listener;
        setClickable(true);
        setFocusable(true);
        setLayerType(LAYER_TYPE_HARDWARE, null);

        pxPaint.setAntiAlias(false);
        pxPaint.setStyle(Paint.Style.FILL);

        plankPaint.setAntiAlias(false);
        plankPaint.setColor(Color.argb(28, 0, 0, 0));
        plankPaint.setStrokeWidth(2f);

        titlePaint.setColor(Color.parseColor("#FAF7F1"));
        titlePaint.setTextAlign(Paint.Align.CENTER);
        titlePaint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));

        subPaint.setColor(Color.parseColor("#DFBA78"));
        subPaint.setTextAlign(Paint.Align.CENTER);
        subPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));

        dotPaint.setAntiAlias(false);
        dotPaint.setStyle(Paint.Style.FILL);
    }

    public void startIntro() {
        if (startMs != 0L) return;
        startMs = SystemClock.uptimeMillis();
        sound.play(getContext());
        postInvalidateOnAnimation();
    }

    public void notifyPageReady() {
        pageReady = true;
    }

    public void onHostPause() {
        sound.stop();
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (event != null && event.getAction() == MotionEvent.ACTION_DOWN) {
            long elapsed = SystemClock.uptimeMillis() - startMs;
            if (elapsed >= SKIP_ALLOWED_MS && fadeStartMs == 0L && !finished) {
                sound.stop();
                fadeStartMs = SystemClock.uptimeMillis();
            }
        }
        return true;
    }

    private void ensureShaders(int w, int h) {
        if (w == lastW && h == lastH) return;
        lastW = w;
        lastH = h;
        bgPaint.setShader(new LinearGradient(
            0f, 0f, 0f, h,
            Color.parseColor("#583A24"),
            Color.parseColor("#24160E"),
            Shader.TileMode.CLAMP
        ));
        glowPaint.setShader(new RadialGradient(
            w * 0.5f, h * 0.44f, Math.min(w, h) * 0.55f,
            Color.argb(72, 245, 206, 130),
            Color.argb(0, 245, 206, 130),
            Shader.TileMode.CLAMP
        ));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (finished) return;
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        if (startMs == 0L) startIntro();
        ensureShaders(w, h);

        long now = SystemClock.uptimeMillis();
        long elapsed = Math.max(0L, now - startMs);

        // Trigger seamless fade-out once intro finishes AND page is loaded (or safety cap hit)
        if (fadeStartMs == 0L && elapsed >= MIN_PLAY_MS && (pageReady || elapsed >= MAX_WAIT_MS)) {
            fadeStartMs = now;
        }

        float viewAlpha = 1f;
        float exitScale = 1f;
        if (fadeStartMs > 0L) {
            float fp = clamp01((now - fadeStartMs) / (float) FADE_OUT_MS);
            float ease = fp * fp * (3f - 2f * fp);
            viewAlpha = 1f - ease;
            exitScale = 1f + 0.035f * ease;
            if (fp >= 1f) {
                finished = true;
                sound.stop();
                setAlpha(0f);
                if (listener != null) post(listener::onIntroFinished);
                return;
            }
        }
        setAlpha(viewAlpha);

        // 1. Cozy walnut parlour backdrop + subtle vertical wood panels
        canvas.drawRect(0f, 0f, w, h, bgPaint);
        float plankStep = Math.max(48f, w / 9f);
        for (float x = plankStep * 0.5f; x < w; x += plankStep) {
            canvas.drawLine(x, 0f, x, h, plankPaint);
        }

        // Warm lantern halo behind logo (gently blooms as bolt ignites)
        float glowP = clamp01((elapsed - 200f) / 700f);
        glowPaint.setAlpha((int) (glowP * 255f));
        canvas.drawRect(0f, 0f, w, h, glowPaint);

        // Core logo geometry (pixel-grid aligned for crisp pixel-art edges)
        float minDim = Math.min(w, h);
        float tileSize = Math.round(minDim * 0.34f);
        float px = Math.max(2f, (float) Math.floor(tileSize / 20f));
        float logoBox = px * 20f;
        float cx = w * 0.5f;
        float cy = h * 0.43f;

        canvas.save();
        canvas.scale(exitScale, exitScale, cx, cy);

        // 2. Wooden 2x2 chessboard emblem tile pop-in (0.04s - 0.38s)
        float tileT = clamp01((elapsed - 40f) / 340f);
        float tileScale = easeOutBack(tileT);
        if (tileT > 0f) {
            canvas.save();
            canvas.scale(tileScale, tileScale, cx, cy);
            drawPixelBoardTile(canvas, cx, cy, px);
            canvas.restore();
        }

        // 3. Crowned Ivory King pixel sprite drop & squash-stretch stamp (0.32s - 0.78s)
        float kingT = clamp01((elapsed - 320f) / 420f);
        if (kingT > 0f) {
            float dropY = 0f;
            float sx = 1f;
            float sy = 1f;
            if (kingT < 0.55f) {
                float p = kingT / 0.55f;
                float fall = p * p; // accelerating drop
                dropY = -(1f - fall) * (logoBox * 0.42f);
                sx = 1f - 0.06f * p;
                sy = 1f + 0.08f * p;
            } else {
                float p = (kingT - 0.55f) / 0.45f;
                float bounce = (float) Math.sin(p * Math.PI) * (1f - p * 0.45f);
                sx = 1f + 0.13f * bounce;
                sy = 1f - 0.12f * bounce;
            }

            // Lightning bolt glow pulse (0.74s - 1.35s)
            float boltPulse = 0f;
            if (elapsed >= 740L && elapsed <= 1380L) {
                float bp = (elapsed - 740f) / 640f;
                boltPulse = (float) Math.sin(bp * Math.PI);
            }

            canvas.save();
            canvas.translate(cx, cy + dropY + px * 8f);
            canvas.scale(sx, sy);
            drawPixelKing(canvas, px, boltPulse);
            canvas.restore();
        }

        // 4. Crisp 8-direction golden pixel sparkles burst (0.76s - 1.48s)
        if (elapsed >= 760L && elapsed <= 1520L) {
            float spT = clamp01((elapsed - 760f) / 720f);
            float travel = 1f - (1f - spT) * (1f - spT);
            int spAlpha = (int) (255f * (spT < 0.25f ? spT / 0.25f : 1f - (spT - 0.25f) / 0.75f));
            for (int i = 0; i < SPARKLE_DIRS.length; i++) {
                float sx = cx + SPARKLE_DIRS[i][0] * px * (0.95f + 0.65f * travel);
                float sy = cy + SPARKLE_DIRS[i][1] * px * (0.95f + 0.65f * travel);
                float sz = px * (i % 2 == 0 ? 0.95f : 0.72f);
                pxPaint.setColor(i % 2 == 0 ? Color.parseColor("#FFF4C9") : Color.parseColor("#DFBA78"));
                pxPaint.setAlpha(Math.max(0, Math.min(255, spAlpha)));
                canvas.drawRect(
                    Math.round(sx - sz * 0.5f),
                    Math.round(sy - sz * 0.5f),
                    Math.round(sx + sz * 0.5f),
                    Math.round(sy + sz * 0.5f),
                    pxPaint
                );
            }
            pxPaint.setAlpha(255);
        }

        // 5. "CHESSER" + "REAL-TIME BATTLE CHESS" smooth reveal (0.96s - 1.52s)
        float txtT = clamp01((elapsed - 960f) / 480f);
        if (txtT > 0f) {
            float ease = 1f - (1f - txtT) * (1f - txtT) * (1f - txtT);
            float slide = (1f - ease) * (px * 2.4f);
            int a = (int) (255f * ease);

            float titleSize = Math.max(36f, logoBox * 0.27f);
            float subSize = Math.max(13f, logoBox * 0.088f);
            float titleY = cy + logoBox * 0.5f + titleSize * 1.15f + slide;
            float subY = titleY + subSize * 1.65f;

            // Crisp dark-wood pixel drop shadow under title
            titlePaint.setTextSize(titleSize);
            titlePaint.setColor(Color.parseColor("#24160E"));
            titlePaint.setAlpha(a);
            canvas.drawText("CHESSER", cx, titleY + px * 0.5f, titlePaint);
            titlePaint.setColor(Color.parseColor("#FAF7F1"));
            titlePaint.setAlpha(a);
            canvas.drawText("CHESSER", cx, titleY, titlePaint);

            subPaint.setTextSize(subSize);
            subPaint.setLetterSpacing(0.18f);
            subPaint.setAlpha(a);
            canvas.drawText("REAL-TIME BATTLE CHESS", cx, subY, subPaint);
        }

        // 6. Subtle 3-pixel loading dots ONLY if Render cold-start is still waking after 1.78s
        if (elapsed > MIN_PLAY_MS && !pageReady && fadeStartMs == 0L) {
            float dotY = cy + logoBox * 0.5f + logoBox * 0.62f;
            int activeDot = (int) ((elapsed / 260L) % 3L);
            for (int d = 0; d < 3; d++) {
                dotPaint.setColor(d == activeDot ? Color.parseColor("#DFBA78") : Color.parseColor("#7A5639"));
                float dx = cx + (d - 1) * (px * 1.9f);
                canvas.drawRect(dx - px * 0.45f, dotY - px * 0.45f, dx + px * 0.45f, dotY + px * 0.45f, dotPaint);
            }
        }

        canvas.restore();
        postInvalidateOnAnimation();
    }

    private void drawPixelBoardTile(Canvas canvas, float cx, float cy, float px) {
        float half = px * 10f;
        float left = Math.round(cx - half);
        float top = Math.round(cy - half);

        // Ground drop shadow
        pxPaint.setColor(Color.argb(110, 14, 7, 3));
        tmpRect.set(left + px, top + px * 1.5f, left + px * 20f + px, top + px * 20f + px * 1.5f);
        canvas.drawRoundRect(tmpRect, px * 2.4f, px * 2.4f, pxPaint);

        // Dark outer carved-wood border
        pxPaint.setColor(Color.parseColor("#24160E"));
        tmpRect.set(left, top, left + px * 20f, top + px * 20f);
        canvas.drawRoundRect(tmpRect, px * 2.2f, px * 2.2f, pxPaint);

        // Warm walnut frame bevel
        pxPaint.setColor(Color.parseColor("#6E482B"));
        tmpRect.set(left + px, top + px, left + px * 19f, top + px * 19f);
        canvas.drawRoundRect(tmpRect, px * 1.4f, px * 1.4f, pxPaint);

        // Inner dark border
        pxPaint.setColor(Color.parseColor("#24160E"));
        canvas.drawRect(left + px * 2f, top + px * 2f, left + px * 18f, top + px * 18f, pxPaint);

        // 2x2 handcrafted oak & ivory chessboard inlay
        float inL = left + px * 2.5f;
        float inT = top + px * 2.5f;
        float sq = px * 7.5f;
        int light = Color.parseColor("#F3E8D4");
        int dark = Color.parseColor("#98663E");
        pxPaint.setColor(light);
        canvas.drawRect(inL, inT, inL + sq, inT + sq, pxPaint);
        canvas.drawRect(inL + sq, inT + sq, inL + sq * 2f, inT + sq * 2f, pxPaint);
        pxPaint.setColor(dark);
        canvas.drawRect(inL + sq, inT, inL + sq * 2f, inT + sq, pxPaint);
        canvas.drawRect(inL, inT + sq, inL + sq, inT + sq * 2f, pxPaint);

        // 4 brass pixel corner nails
        pxPaint.setColor(Color.parseColor("#DFBA78"));
        float n = px * 0.75f;
        canvas.drawRect(left + px * 1.15f, top + px * 1.15f, left + px * 1.15f + n, top + px * 1.15f + n, pxPaint);
        canvas.drawRect(left + px * 18.1f, top + px * 1.15f, left + px * 18.1f + n, top + px * 1.15f + n, pxPaint);
        canvas.drawRect(left + px * 1.15f, top + px * 18.1f, left + px * 1.15f + n, top + px * 18.1f + n, pxPaint);
        canvas.drawRect(left + px * 18.1f, top + px * 18.1f, left + px * 18.1f + n, top + px * 18.1f + n, pxPaint);
    }

    private void drawPixelKing(Canvas canvas, float px, float boltPulse) {
        int rows = KING_PIXELS.length;
        int cols = KING_PIXELS[0].length();
        float ox = -cols * px * 0.5f;
        float oy = -rows * px;

        int colK = Color.parseColor("#24160E");
        int colI = Color.parseColor("#FAF7F1");
        int colS = Color.parseColor("#E5DAC7");
        int colP = Color.parseColor("#4E734B");
        int colG = boltPulse > 0.1f ? blendColor(Color.parseColor("#DFBA78"), Color.parseColor("#FFE88A"), boltPulse) : Color.parseColor("#DFBA78");
        int colH = boltPulse > 0.1f ? blendColor(Color.parseColor("#F5D88B"), Color.parseColor("#FFFFFF"), boltPulse) : Color.parseColor("#F5D88B");

        for (int r = 0; r < rows; r++) {
            String row = KING_PIXELS[r];
            for (int c = 0; c < cols; c++) {
                char ch = row.charAt(c);
                if (ch == '.') continue;
                switch (ch) {
                    case 'K': pxPaint.setColor(colK); break;
                    case 'I': pxPaint.setColor(colI); break;
                    case 'S': pxPaint.setColor(colS); break;
                    case 'P': pxPaint.setColor(colP); break;
                    case 'G': pxPaint.setColor(colG); break;
                    case 'H': pxPaint.setColor(colH); break;
                    default: continue;
                }
                float x = Math.round(ox + c * px);
                float y = Math.round(oy + r * px);
                canvas.drawRect(x, y, x + px + 0.5f, y + px + 0.5f, pxPaint);
            }
        }
    }

    private static float clamp01(float v) {
        return v < 0f ? 0f : Math.min(1f, v);
    }

    private static float easeOutBack(float t) {
        float c1 = 1.70158f;
        float c3 = c1 + 1f;
        float m = t - 1f;
        return 1f + c3 * m * m * m + c1 * m * m;
    }

    private static int blendColor(int c1, int c2, float ratio) {
        float inv = 1f - ratio;
        int r = (int) (Color.red(c1) * inv + Color.red(c2) * ratio);
        int g = (int) (Color.green(c1) * inv + Color.green(c2) * ratio);
        int b = (int) (Color.blue(c1) * inv + Color.blue(c2) * ratio);
        return Color.rgb(r, g, b);
    }
}
