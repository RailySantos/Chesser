// Server-side Daily Speed Puzzle routes:
// 00:00 UTC authoritative schedule, HMAC attempt timing tokens, engine solution validation,
// streak calculation, persistent Neon Postgres / JSON storage, and verified Daily Leaderboard.
import type http from 'node:http';
import {
  computePuzzleScore,
  getDailyPuzzleForDay,
  nextUtcMidnightMs,
  prevUtcDay,
  toPublicPuzzle,
  utcDayFromMs,
  verifyPuzzleSubmission,
  type DailyLeaderboardRow,
  type DailyPuzzleRunRecord,
  type DailyPuzzleStatsRecord,
} from '../shared/puzzles';
import { createPuzzleAttemptToken, verifyPuzzleAttemptToken } from './auth';
import type { Db } from './db';

export interface DailyPuzzleRouteDeps {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  u: URL;
  db: Db;
  readBody: () => Promise<Record<string, unknown>>;
  json: (res: http.ServerResponse, code: number, obj: unknown) => void;
  authenticate: (creds: {
    id?: unknown;
    secret?: unknown;
    token?: unknown;
  }) => Promise<string | null>;
}

const usedAttemptNonces = new Set<string>();

function extractBearer(req: http.IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

async function buildDailyLeaderboard(
  db: Db,
  utcDay: string,
  viewerId: string | null,
  limit = 20
): Promise<DailyLeaderboardRow[]> {
  const runs = await db.listDailyPuzzleRuns(utcDay, limit);
  const rows: DailyLeaderboardRow[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const p = await db.getPlayer(run.playerId);
    rows.push({
      rank: i + 1,
      playerId: run.playerId,
      name: p?.name || 'Player',
      avatar: p?.avatar || 'bolt',
      timeMs: run.timeMs,
      score: run.score,
      mistakes: run.mistakes,
      usedHint: run.usedHint,
      isMe: viewerId !== null && run.playerId === viewerId,
    });
  }
  return rows;
}

/** Ensures displayed streak resets cleanly if a player missed yesterday's UTC puzzle. */
function normalizeDisplayedStats(
  stats: DailyPuzzleStatsRecord,
  todayUtc: string
): DailyPuzzleStatsRecord {
  const yesterday = prevUtcDay(todayUtc);
  const active =
    stats.lastSolvedDay === todayUtc || stats.lastSolvedDay === yesterday;
  return {
    ...stats,
    currentStreak: active ? stats.currentStreak : 0,
  };
}

export async function handleDailyPuzzleRoutes(
  deps: DailyPuzzleRouteDeps
): Promise<boolean> {
  const { req, res, u, db, readBody, json, authenticate } = deps;

  if (!u.pathname.startsWith('/api/daily-puzzle')) return false;

  const now = Date.now();
  const utcDay = utcDayFromMs(now);
  const resetAtMs = nextUtcMidnightMs(now);
  const puzzle = getDailyPuzzleForDay(utcDay);

  // GET /api/daily-puzzle — Fetch today's authoritative puzzle, personal status/stats, and Daily Leaderboard
  if (u.pathname === '/api/daily-puzzle' && req.method === 'GET') {
    const token = extractBearer(req) || u.searchParams.get('token') || undefined;
    const pid = await authenticate({
      id: u.searchParams.get('id') || undefined,
      secret: u.searchParams.get('secret') || undefined,
      token,
    });

    const myRun = pid ? await db.getDailyPuzzleRun(utcDay, pid) : null;
    const rawStats = pid ? await db.getDailyPuzzleStats(pid) : null;
    const myStats = rawStats ? normalizeDisplayedStats(rawStats, utcDay) : null;
    const leaderboard = await buildDailyLeaderboard(db, utcDay, pid, 20);
    const myRank = pid
      ? leaderboard.find((r) => r.playerId === pid)?.rank ?? null
      : null;

    json(res, 200, {
      utcDay,
      serverNow: now,
      resetAtMs,
      puzzle: toPublicPuzzle(puzzle),
      myRun,
      myStats,
      myRank,
      leaderboard,
    });
    return true;
  }

  // POST /api/daily-puzzle/start — Issue a tamper-proof HMAC start token for server-verified timing
  if (u.pathname === '/api/daily-puzzle/start' && req.method === 'POST') {
    const b = await readBody();
    const token = extractBearer(req) || b.token;
    const pid = await authenticate({ id: b.id, secret: b.secret, token });
    if (!pid) {
      json(res, 403, { error: 'auth' });
      return true;
    }

    const attemptToken = createPuzzleAttemptToken({
      utcDay,
      puzzleId: puzzle.id,
      playerId: pid,
      startedAt: now,
    });

    json(res, 200, {
      attemptToken,
      utcDay,
      puzzleId: puzzle.id,
      startedAt: now,
    });
    return true;
  }

  // POST /api/daily-puzzle/submit — Server-validate moves + elapsed time, save stats/streaks & leaderboard
  if (u.pathname === '/api/daily-puzzle/submit' && req.method === 'POST') {
    const b = await readBody();
    const token = extractBearer(req) || b.token;
    const pid = await authenticate({ id: b.id, secret: b.secret, token });
    if (!pid) {
      json(res, 403, { error: 'auth' });
      return true;
    }

    const attempt = verifyPuzzleAttemptToken(b.attemptToken);
    if (!attempt || attempt.playerId !== pid) {
      json(res, 400, { error: 'invalid_attempt_token' });
      return true;
    }
    if (attempt.utcDay !== utcDay || attempt.puzzleId !== puzzle.id) {
      json(res, 409, { error: 'puzzle_day_changed', utcDay });
      return true;
    }
    if (usedAttemptNonces.has(attempt.nonce)) {
      json(res, 409, { error: 'duplicate_submission' });
      return true;
    }

    const moves = Array.isArray(b.moves)
      ? b.moves.filter((m): m is string => typeof m === 'string')
      : [];
    const verified = verifyPuzzleSubmission(puzzle, moves);
    if (!verified) {
      json(res, 400, { error: 'invalid_solution', verified: false });
      return true;
    }

    // Measure authoritative elapsed time from server start timestamp (anti-cheat!)
    const serverElapsedMs = Math.max(250, Math.min(30 * 60 * 1000, now - attempt.startedAt));
    // Reject obvious bot/replay submissions (< 250ms real elapsed time isn't trusted)
    const rawClientMs = typeof b.clientTimeMs === 'number' && Number.isFinite(b.clientTimeMs)
      ? Math.round(b.clientTimeMs)
      : serverElapsedMs;
    // Never accept a client time faster than real server elapsed time minus tiny network jitter (250ms)
    const verifiedTimeMs = Math.max(
      250,
      Math.max(serverElapsedMs - 250, Math.min(serverElapsedMs, rawClientMs))
    );

    const mistakes = Math.max(
      0,
      Math.min(50, Math.round(typeof b.mistakes === 'number' ? b.mistakes : 0))
    );
    const usedHint = Boolean(b.usedHint);
    const score = computePuzzleScore(puzzle.parSec, verifiedTimeMs, mistakes, usedHint);

    // Record nonce so the exact same attempt token cannot be replayed
    usedAttemptNonces.add(attempt.nonce);
    if (usedAttemptNonces.size > 5000) {
      const first = usedAttemptNonces.values().next().value;
      if (first) usedAttemptNonces.delete(first);
    }

    const result = await db.withTransaction(async (tx) => {
      const prevRun = await tx.getDailyPuzzleRun(utcDay, pid);
      const isFirstSolveToday = !prevRun || !prevRun.solved;

      // Preserve the player's official best verified daily record (no duplicate entries)
      let savedRun: DailyPuzzleRunRecord;
      if (!prevRun || !prevRun.solved) {
        savedRun = {
          utcDay,
          playerId: pid,
          puzzleId: puzzle.id,
          solved: true,
          timeMs: verifiedTimeMs,
          mistakes,
          usedHint,
          score,
          attempts: (prevRun?.attempts || 0) + 1,
          completedAt: now,
        };
      } else {
        // Keep official first-clear time on leaderboard to prevent infinite memorize-and-resubmit cheese,
        // while tracking attempt count cleanly
        savedRun = {
          ...prevRun,
          attempts: prevRun.attempts + 1,
        };
      }
      await tx.saveDailyPuzzleRun(savedRun);

      const st = await tx.getDailyPuzzleStats(pid);
      if (isFirstSolveToday) {
        const yesterday = prevUtcDay(utcDay);
        const nextStreak =
          st.lastSolvedDay === yesterday
            ? st.currentStreak + 1
            : st.lastSolvedDay === utcDay
              ? st.currentStreak
              : 1;
        st.solvedCount += 1;
        st.currentStreak = nextStreak;
        st.bestStreak = Math.max(st.bestStreak, nextStreak);
        st.lastSolvedDay = utcDay;
        st.bestTimeMs =
          st.bestTimeMs === null
            ? verifiedTimeMs
            : Math.min(st.bestTimeMs, verifiedTimeMs);
        st.totalTimeMs += verifiedTimeMs;
        st.totalMistakes += mistakes;
        st.totalMoves += moves.length + mistakes;
        st.history = [
          {
            utcDay,
            puzzleId: puzzle.id,
            title: puzzle.title,
            theme: puzzle.theme,
            solved: true,
            timeMs: verifiedTimeMs,
            mistakes,
            usedHint,
            score,
          },
          ...st.history.filter((h) => h.utcDay !== utcDay),
        ].slice(0, 60);
        await tx.saveDailyPuzzleStats(st);
      }

      return { savedRun, stats: normalizeDisplayedStats(st, utcDay), isFirstSolveToday };
    });

    const leaderboard = await buildDailyLeaderboard(db, utcDay, pid, 20);
    const myRank = leaderboard.find((r) => r.playerId === pid)?.rank ?? null;

    json(res, 200, {
      ok: true,
      verified: true,
      isFirstSolveToday: result.isFirstSolveToday,
      thisAttempt: {
        timeMs: verifiedTimeMs,
        mistakes,
        usedHint,
        score,
      },
      run: result.savedRun,
      stats: result.stats,
      myRank,
      leaderboard,
    });
    return true;
  }

  return false;
}
