import { spawn, ChildProcess } from 'child_process';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';
import * as A from '../shared/atmosphere';
import * as C from '../shared/combo';
import * as E from '../shared/engine';
import * as M from '../shared/missions';
import * as PZ from '../shared/puzzles';
import * as R from '../shared/ranks';
import * as RP from '../shared/replay';
import * as AUTH from './auth';
import * as DB from './db';
import * as G from './glicko';
import * as MM from './matchmaking';
import {
  ClientMsg,
  FriendsListResponse,
  GuestCreateResponse,
  LeaderboardResponse,
  ServerMsg,
} from '../shared/types';

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

let ok = 0;
const t = (name: string, cond: unknown): void => {
  assert(cond, name);
  console.log('ok -', name);
  ok++;
};

// 1. Cooldown sequence
let T = E.fresh(0, 1000);
t(
  'cooldown sequence',
  E.tryMove(T, 'w', 52, 36, 0).ok &&
    E.tryMove(T, 'b', 12, 28, 200).ok &&
    !E.tryMove(T, 'w', 62, 45, 500).ok &&
    !E.tryMove(T, 'b', 6, 21, 700).ok &&
    E.tryMove(T, 'w', 62, 45, 1000).ok &&
    E.tryMove(T, 'b', 1, 18, 1200).ok
);

// 2. Capture recovery per piece
T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[4] = 'bK';
T.b[56] = 'wR';
T.b[40] = 'bP';
t(
  'capture recovery per piece',
  E.tryMove(T, 'w', 56, 40, 0).ok &&
    E.tryMove(T, 'b', 4, 5, 100).ok &&
    !E.tryMove(T, 'w', 40, 32, 1000).ok &&
    E.tryMove(T, 'w', 60, 59, 1000).ok &&
    E.tryMove(T, 'w', 40, 32, 2000).ok
);

// 3. Checkmate
T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[7] = 'bK';
T.b[14] = 'bP';
T.b[15] = 'bP';
T.b[56] = 'wR';
t(
  'checkmate',
  E.tryMove(T, 'w', 56, 0, 0).ok &&
    T.status === 'over' &&
    T.winner === 'w' &&
    T.why === 'mate'
);

// 4. Underpromotion to Knight
T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[4] = 'bK';
T.b[8] = 'wP';
t(
  'underpromotion to knight',
  E.tryMove(T, 'w', 8, 0, 0, 'N').ok && T.b[0] === 'wN'
);

// 5. Castling
T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[63] = 'wR';
T.b[4] = 'bK';
t(
  'kingside castling',
  E.tryMove(T, 'w', 60, 62, 0).ok && T.b[62] === 'wK' && T.b[61] === 'wR'
);

// 5b. Phase 5: King-removal & draw detection
T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wQ';
T.b[4] = 'bR';
t(
  'both kings missing triggers draw',
  E.evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'kings-removed'
);

T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[4] = 'bR';
t(
  'one king missing awards win to remaining king',
  E.evaluateGameEnd(T) && T.status === 'over' && T.winner === 'w' && T.why === 'king-captured'
);

T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[4] = 'bK';
t(
  'K vs K insufficient material draw',
  E.evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'insufficient'
);

T = E.fresh(0, 1000);
T.b.fill(null);
T.b[60] = 'wK';
T.b[58] = 'wB';
T.b[4] = 'bK';
T.b[2] = 'bB';
t(
  'opposite-color bishops do not falsely draw',
  !E.evaluateGameEnd(T) && T.status === 'play'
);

T = E.fresh(0, 1000);
E.tryMove(T, 'w', 62, 45, 0);
E.tryMove(T, 'w', 45, 62, 1000);
E.tryMove(T, 'w', 62, 45, 2000);
E.tryMove(T, 'w', 45, 62, 3000);
t(
  'threefold position repetition triggers draw',
  T.status === 'over' && T.winner === null && T.why === 'repetition'
);

T = E.fresh(0, 1000);
T.noProgress = 100;
t(
  '100 quiet moves triggers draw',
  E.evaluateGameEnd(T) && T.status === 'over' && T.winner === null && T.why === 'fifty-move'
);

// 5c. Phase 12: Survival Mode (CHESSER SUPREME)
t(
  'supreme: freeze duration scales with cooldown (4s at 1s)',
  E.freezeDurationForCd(500) === 3000 &&
    E.freezeDurationForCd(1000) === 4000 &&
    E.freezeDurationForCd(1500) === 5000 &&
    E.freezeDurationForCd(2000) === 6000 &&
    E.freezeDurationForCd(3000) === 8000
);

T = E.fresh(0, 1000, 'supreme');
T.b.fill(null);
T.b[60] = 'wK';
T.b[7] = 'bK';
T.b[14] = 'bP';
T.b[15] = 'bP';
T.b[56] = 'wR';
const fzStart = E.tryMove(T, 'w', 56, 0, 0);
t(
  'supreme: checkmate triggers 4s freeze instead of ending game',
  fzStart.ok &&
    T.status === 'play' &&
    T.supreme?.freeze?.frozen === 'b' &&
    T.supreme?.freeze?.attacker === 'w' &&
    T.supreme?.freeze?.until === 4000
);

const frozenReject = E.tryMove(T, 'b', 14, 22, 1000);
t(
  'supreme: frozen player rejected during capture window',
  !frozenReject.ok && frozenReject.why === 'frozen'
);

// Still checkmated after 4s with no captures -> Royal Reprieve moves King to safe square
const repRes = E.resolveSupremeFreezeEnd(T, 4000);
const newBk = T.b.indexOf('bK');
t(
  'supreme: Royal Reprieve escapes still-checkmated king to safe square',
  repRes === 'reprieve' &&
    T.status === 'play' &&
    newBk >= 0 &&
    newBk !== 7 &&
    !E.attacked(T, newBk, 'w') &&
    T.supreme?.reprieves.b === 1
);

// Freeze expiry where attacker moved rook away so defender has legal move -> unfrozen
T = E.fresh(0, 1000, 'supreme');
T.b.fill(null);
T.b[60] = 'wK';
T.b[7] = 'bK';
T.b[14] = 'bP';
T.b[15] = 'bP';
T.b[56] = 'wR';
E.tryMove(T, 'w', 56, 0, 0); // freeze b until 4000
E.tryMove(T, 'w', 0, 32, 1000); // rook leaves back rank
t(
  'supreme: freeze expiry resumes cleanly when legal move exists',
  E.resolveSupremeFreezeEnd(T, 4000) === 'unfrozen' && T.status === 'play'
);

// Total elimination wins immediately
T = E.fresh(0, 1000, 'supreme');
T.b.fill(null);
T.b[60] = 'wK';
T.b[4] = 'bK';
T.b[40] = 'bP';
T.b[56] = 'wR';
t(
  'supreme: eliminating all opposing non-king pieces wins immediately',
  E.tryMove(T, 'w', 56, 40, 0).ok &&
    T.status === 'over' &&
    T.winner === 'w' &&
    T.why === 'elimination'
);

// 3 consecutive zero-capture freezes -> stalled-siege draw
T = E.fresh(0, 1000, 'supreme');
T.b.fill(null);
T.b[60] = 'wK';
T.b[7] = 'bK';
T.b[14] = 'bP';
T.b[15] = 'bP';
T.b[56] = 'wR';
T.supreme!.dryFreezes = 2;
E.tryMove(T, 'w', 56, 0, 0);
t(
  'supreme: 3 consecutive zero-capture freezes draws (stalled-siege)',
  E.resolveSupremeFreezeEnd(T, 4000) === 'stalled' &&
    T.status === 'over' &&
    T.winner === null &&
    T.why === 'stalled-siege'
);

// 5d. Phase 13: Missions, Daily Reset & Anti-Duplicate Claim
const dayA = '2026-12-22';
const dayB = '2026-12-23';
const dmA1 = M.getDailyMissionsForDay(dayA);
const dmA2 = M.getDailyMissionsForDay(dayA);
t(
  'missions: daily generator picks 3 distinct deterministic missions',
  dmA1.length === 3 &&
    new Set(dmA1.map((x) => x.id)).size === 3 &&
    dmA1.map((x) => x.id).join(',') === dmA2.map((x) => x.id).join(',')
);

const mp = M.defaultMissionProgress(dayA);
M.applyMatchToMissions(
  mp,
  { won: true, isSupreme: true, captures: 10, checks: 6, piecesLost: 3, minMatDiff: -4, endMatDiff: 12, freezesTriggered: 2 },
  dayA
);
M.applyMatchToMissions(
  mp,
  { won: true, isSupreme: false, captures: 4, checks: 2, piecesLost: 2, minMatDiff: 0, endMatDiff: 6, freezesTriggered: 0 },
  dayA
);
const firstDailyKey = M.missionClaimKey(dmA1[0], dayA);
const claim1 = M.claimMissionReward(mp, { wins: 2, captures: 14, bestStreak: 2 }, firstDailyKey, dayA);
const ptsAfter1 = mp.points;
const claim2 = M.claimMissionReward(mp, { wins: 2, captures: 14, bestStreak: 2 }, firstDailyKey, dayA);
t(
  'missions: claim rewards once and blocks duplicate claim exploit',
  claim1.ok && ptsAfter1 > 0 && !claim2.ok && mp.points === ptsAfter1
);

const careerDualKey = M.missionClaimKey(
  M.CAREER_MISSIONS.find((x) => x.id === 'c_modes')!,
  dayA
);
const careerClaim = M.claimMissionReward(mp, { wins: 2, captures: 14, bestStreak: 2 }, careerDualKey, dayA);
t(
  'missions: career claim unlocks cosmetic title',
  careerClaim.ok && mp.unlockedTitles.includes('Supreme Challenger')
);

const didReset = M.ensureMissionDay(mp, dayB);
t(
  'missions: daily UTC reset clears daily counts while preserving career & titles',
  didReset &&
    mp.dailyDate === dayB &&
    mp.daily.play === 0 &&
    mp.unlockedTitles.includes('Supreme Challenger') &&
    mp.claimed[careerDualKey] === true
);

// 5e. Phase 14: Speed-Based Elo Ranks (Turtle -> Light Speed Master)
t(
  'ranks: 10 tiers cover 0..Infinity continuously with zero gaps',
  R.SPEED_RANKS.length === 10 &&
    R.SPEED_RANKS[0].minElo === 0 &&
    R.SPEED_RANKS[9].maxElo === null &&
    R.SPEED_RANKS.every((rk, idx) =>
      idx === 0 ? true : rk.minElo === (R.SPEED_RANKS[idx - 1].maxElo ?? -1) + 1
    )
);

t(
  'ranks: Elo boundaries map accurately from Turtle to Light Speed Master',
  R.getSpeedRankForElo(500).id === 'turtle' &&
    R.getSpeedRankForElo(899).id === 'turtle' &&
    R.getSpeedRankForElo(900).id === 'slow_mover' &&
    R.getSpeedRankForElo(1500).id === 'speedster' &&
    R.getSpeedRankForElo(2399).id === 'sonic_master' &&
    R.getSpeedRankForElo(2400).id === 'light_speed_master' &&
    R.getSpeedRankForElo(3100).id === 'light_speed_master'
);

const prog1600 = R.getRankProgress(1600);
const prog2500 = R.getRankProgress(2500);
t(
  'ranks: progress calculates next tier cleanly and caps at Light Speed Master',
  prog1600.rank.id === 'speedster' &&
    prog1600.next?.id === 'rapid_master' &&
    prog1600.pct === 50 &&
    prog1600.toNext === 100 &&
    prog2500.rank.id === 'light_speed_master' &&
    prog2500.next === null &&
    prog2500.pct === 100
);

// 5f. Phase 15: Combo Indicator System (Double Cap -> Deca Cap max)
const expectedCombos: [number, string | null][] = [
  [1, null],
  [2, 'Double Cap'],
  [3, 'Triple Cap'],
  [4, 'Quadra Cap'],
  [5, 'Penta Cap'],
  [6, 'Hexa Cap'],
  [7, 'Hepta Cap'],
  [8, 'Octa Cap'],
  [9, 'Nona Cap'],
  [10, 'Deca Cap'],
  [11, 'Deca Cap'],
  [15, 'Deca Cap'],
];
t(
  'combo: names match exact progression and cap strictly at Deca Cap (10+)',
  expectedCombos.every(([n, lbl]) => (C.getComboInfo(n)?.label ?? null) === lbl)
);

const cmb = C.freshCombos();
const c1 = C.recordComboMove(cmb, 'w', true, 0, 1000);
const cOpp = C.recordComboMove(cmb, 'b', true, 500, 1000); // opponent move must not break White's combo
const c2 = C.recordComboMove(cmb, 'w', true, 2000, 1000);
const c3 = C.recordComboMove(cmb, 'w', true, 4000, 1000);
const cReset = C.recordComboMove(cmb, 'w', false, 5500, 1000);
const cAfterReset = C.recordComboMove(cmb, 'w', true, 7000, 1000);
t(
  'combo: consecutive captures escalate, opponent moves do not interrupt, quiet move resets',
  c1 === null &&
    cOpp === null &&
    c2?.label === 'Double Cap' &&
    c3?.label === 'Triple Cap' &&
    cReset === null &&
    cmb.w.count === 1 &&
    cAfterReset === null &&
    cmb.w.best === 3
);

// 5g. Phase 16: Dynamic Board & Match Atmosphere (Calm -> Intense -> Finale)
t(
  'atmosphere: transitions deterministically from Calm -> Intense -> Finale',
  A.evaluateAtmosphere(0, 32, 'calm') === 'calm' &&
    A.evaluateAtmosphere(5, 27, 'calm') === 'calm' &&
    A.evaluateAtmosphere(6, 26, 'calm') === 'intense' &&
    A.evaluateAtmosphere(13, 19, 'intense') === 'intense' &&
    A.evaluateAtmosphere(14, 18, 'intense') === 'finale' &&
    A.evaluateAtmosphere(8, 16, 'intense') === 'finale'
);

t(
  'atmosphere: monotonic progression never regresses during a match',
  A.evaluateAtmosphere(2, 30, 'intense') === 'intense' &&
    A.evaluateAtmosphere(0, 32, 'finale') === 'finale' &&
    A.getAtmosphereInfo('finale').nextAt === null
);

// 5h. Phase 17: Match History & Interactive Replay System
const rpGame = E.fresh(1000, 1000, 'supreme');
const f0 = RP.createInitialReplayFrame(rpGame);
E.tryMove(rpGame, 'w', 52, 36, 1500); // e2->e4
const f1 = RP.captureReplayFrame(rpGame, {
  step: 1,
  now: 1500,
  kind: 'move',
  c: 'w',
  from: 52,
  to: 36,
  label: 'W Pawn E2→E4',
  atmo: 'calm',
});
t(
  'replay: board encode/decode reconstructs initial and post-move positions losslessly',
  f0.board.length === 128 &&
    RP.decodeBoard(f0.board)[52] === 'wP' &&
    RP.decodeBoard(f0.board)[36] === null &&
    RP.decodeBoard(f1.board)[52] === null &&
    RP.decodeBoard(f1.board)[36] === 'wP' &&
    f1.cdLeftW === 1000 &&
    f1.at === 500
);

const sampleRec: RP.MatchReplayRecord = {
  id: 'rp_test',
  white: 'Alice',
  black: 'Bob',
  mySide: 'w',
  mode: 'supreme',
  modeLabel: 'Supreme · Local 2P',
  cdMs: 1000,
  winner: 'w',
  why: 'elimination',
  durMs: 5000,
  ts: Date.now(),
  eloDelta: null,
  frames: [f0, f1],
};
t(
  'replay: step clamping navigates safely without mutating original match data',
  RP.clampReplayStep(sampleRec, -5) === 0 &&
    RP.clampReplayStep(sampleRec, 999) === 1 &&
    sampleRec.frames.length === 2 &&
    sampleRec.winner === 'w'
);

// 5i. Multiplayer Phase 1: MatchQueue adaptive Elo & MoveDeduplicator
const mq = new MM.MatchQueue();
const m1 = mq.enqueue({ id: 'p1', rating: 1200, mode: 'classic', cdMs: 1000, ranked: true, joinedAt: 0 }, () => false, 0);
const m2 = mq.enqueue({ id: 'p2', rating: 1500, mode: 'classic', cdMs: 1000, ranked: true, joinedAt: 0 }, () => false, 0);
const tooEarly = mq.sweep(2000);
const afterWait = mq.sweep(10000); // wait 10s -> allowedEloGap = 150 + 200 = 350 >= 300!
t(
  'mp1: adaptive Elo matchmaking blocks wide gap initially then pairs after waiting',
  m1 === null && m2 === null && tooEarly.length === 0 && afterWait.length === 1 && mq.size() === 0
);

const dd = new MM.MoveDeduplicator(4);
const dk = dd.makeKey('ABCDE', 'p1');
t(
  'mp1: MoveDeduplicator rejects duplicate clientMoveId and allows fresh IDs',
  !dd.checkAndRecord(dk, 'mv-1') && dd.checkAndRecord(dk, 'mv-1') && !dd.checkAndRecord(dk, 'mv-2')
);

// 6. Glicko-1 update math
const a = G.update({ rating: 1500, rd: 200 }, { rating: 1700, rd: 100 }, 1);
const b = G.update({ rating: 1500, rd: 200 }, { rating: 1300, rd: 100 }, 1);
const c = G.update({ rating: 1500, rd: 200 }, { rating: 1700, rd: 100 }, 0);
t(
  'glicko: beating stronger > beating weaker, loss lowers, RD shrinks',
  a.rating > b.rating && c.rating < 1500 && a.rd < 200
);

interface TestClient {
  ws: WebSocket;
  next: <M extends ServerMsg>(pred: (m: ServerMsg) => m is M) => Promise<M>;
  send: (msg: ClientMsg) => void;
}

async function runIntegration(): Promise<void> {
  const port = 4599;
  const dataFile = path.join(os.tmpdir(), 'chesser-test.json');
  const rm = (): void => {
    fs.rmSync(dataFile, { force: true });
    fs.rmSync(dataFile + '.tmp', { force: true });
  };
  rm();

  const srv: ChildProcess = spawn('node', ['dist/server/server/index.js'], {
    env: { ...process.env, PORT: String(port), DATA_FILE: dataFile },
    stdio: 'pipe',
  });

  const clients: WebSocket[] = [];

  try {
    await new Promise<void>((resolve, reject) => {
      srv.on('error', reject);
      srv.stdout?.on('data', (d: Buffer) => {
        if (d.toString().includes('listening')) resolve();
      });
      srv.stderr?.on('data', (d: Buffer) => {
        process.stderr.write(d);
      });
    });

    const baseUrl = `http://localhost:${port}`;

    const guest = async (name: string): Promise<GuestCreateResponse> => {
      const resp = await fetch(`${baseUrl}/api/guest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, avatar: 'comet' }),
      });
      return (await resp.json()) as GuestCreateResponse;
    };

    const conn = async (g: GuestCreateResponse): Promise<TestClient> => {
      const ws = new WebSocket(`ws://localhost:${port}/ws`);
      clients.push(ws);
      const q: ServerMsg[] = [];
      const waiters: Array<{
        pred: (m: ServerMsg) => boolean;
        resolve: (m: ServerMsg) => void;
      }> = [];

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerMsg;
        const idx = waiters.findIndex((w) => w.pred(msg));
        if (idx >= 0) {
          waiters.splice(idx, 1)[0].resolve(msg);
        } else {
          q.push(msg);
        }
      });

      await new Promise<void>((resolve) => ws.on('open', () => resolve()));

      const next = <M extends ServerMsg>(
        pred: (m: ServerMsg) => m is M
      ): Promise<M> =>
        new Promise<M>((resolve) => {
          const idx = q.findIndex(pred);
          if (idx >= 0) {
            resolve(q.splice(idx, 1)[0] as M);
          } else {
            waiters.push({
              pred,
              resolve: (m) => resolve(m as M),
            });
          }
        });

      const send = (msg: ClientMsg): void => ws.send(JSON.stringify(msg));
      send({ t: 'hello', id: g.id, secret: g.secret });
      await next((m): m is Extract<ServerMsg, { t: 'hello' }> => m.t === 'hello');
      return { ws, next, send };
    };

    const g1 = await guest('Ann');
    const g2 = await guest('Bob');

    const timeRes = await fetch(`http://127.0.0.1:${port}/api/time`).then((r) =>
      r.json() as Promise<{ serverNow: number; utcDay: string }>
    );
    t(
      'server /api/time returns valid UTC day reference',
      typeof timeRes.serverNow === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(timeRes.utcDay)
    );
    const A = await conn(g1);
    const B = await conn(g2);

    A.send({ t: 'create', ranked: true });
    const roomMsg = await A.next(
      (m): m is Extract<ServerMsg, { t: 'room' }> => m.t === 'room'
    );
    B.send({ t: 'join', code: roomMsg.code });

    const sa = await A.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state'
    );
    const sb = await B.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state'
    );
    t('room paired, opposite colors', sa.you !== sb.you);

    const W = sa.you === 'w' ? A : B;
    const K = sa.you === 'w' ? B : A;

    W.send({ t: 'move', from: 52, to: 36 });
    await W.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    W.send({ t: 'move', from: 62, to: 45 });
    const rj = await W.next(
      (m): m is Extract<ServerMsg, { t: 'reject' }> => m.t === 'reject'
    );
    t('server rejects move during cooldown', rj.why === 'cooldown');

    K.send({ t: 'move', from: 12, to: 28 });
    const st = await K.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> =>
        m.t === 'state' && m.hist.length === 2
    );
    t('opponent moves independently', st.hist.length === 2);

    A.send({ t: 'chat', text: '<script>x</script> hi' });
    const ch = await B.next(
      (m): m is Extract<ServerMsg, { t: 'chat' }> => m.t === 'chat'
    );
    t('chat sanitized', !ch.text.includes('<'));

    await sleep(1050);
    W.send({ t: 'move', from: 62, to: 45 });
    K.send({ t: 'move', from: 1, to: 18 });
    await sleep(1050);
    W.send({ t: 'move', from: 61, to: 34 });
    K.send({ t: 'move', from: 5, to: 26 });
    await sleep(300);

    W.send({ t: 'resign' });
    const ov = await K.next(
      (m): m is Extract<ServerMsg, { t: 'over' }> => m.t === 'over'
    );
    t(
      'ranked result applied after 6+ moves',
      ov.rated &&
        ov.ratings.b.delta > 0 &&
        ov.ratings.w.delta < 0 &&
        ov.ratings.b.provisional
    );

    const lbResp = await fetch(`${baseUrl}/api/leaderboard?me=${g1.id}`);
    const lb = (await lbResp.json()) as LeaderboardResponse;
    t(
      'leaderboard from real data',
      lb.total === 2 && lb.rows[0].rank === 1 && lb.me !== null && lb.me.rank >= 1
    );

    // Phase 8: Friend System end-to-end persistence & duplicate checks
    const selfReq = await fetch(`${baseUrl}/api/friends/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, target: g1.id }),
    });
    t('friends: cannot add self', selfReq.status === 400);

    const addReq = await fetch(`${baseUrl}/api/friends/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, target: 'Bob' }),
    });
    t('friends: send request by username', addReq.status === 200);

    const dupReq = await fetch(`${baseUrl}/api/friends/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, target: g2.id }),
    });
    t('friends: duplicate request blocked', dupReq.status === 409);

    const bListBefore = (await (
      await fetch(`${baseUrl}/api/friends?id=${g2.id}&secret=${g2.secret}`)
    ).json()) as FriendsListResponse;
    t('friends: incoming request visible', bListBefore.incoming.length === 1 && bListBefore.incoming[0].id === g1.id);

    const acceptResp = await fetch(`${baseUrl}/api/friends/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g2.id, secret: g2.secret, targetId: g1.id, accept: true }),
    });
    t('friends: accept request succeeds', acceptResp.status === 200);

    const aListAfter = (await (
      await fetch(`${baseUrl}/api/friends?id=${g1.id}&secret=${g1.secret}`)
    ).json()) as FriendsListResponse;
    t(
      'friends: mutual friendship persisted with online status',
      aListAfter.friends.length === 1 &&
        aListAfter.friends[0].id === g2.id &&
        aListAfter.friends[0].status === 'online'
    );

    const rmResp = await fetch(`${baseUrl}/api/friends/remove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, targetId: g2.id }),
    });
    const bListAfterRm = (await (
      await fetch(`${baseUrl}/api/friends?id=${g2.id}&secret=${g2.secret}`)
    ).json()) as FriendsListResponse;
    t('friends: remove cleans both sides', rmResp.status === 200 && bListAfterRm.friends.length === 0);

    // =========================================================================
    // MULTIPLAYER PHASE 1: Complete Backend Infrastructure Verification
    // =========================================================================

    // 1. Saved online match + full replay record from the completed Classic ranked game
    const savedList = (await (
      await fetch(`${baseUrl}/api/matches?id=${g1.id}&secret=${g1.secret}`)
    ).json()) as { matches: Array<{ id: string; mode: string; rated: boolean }> };
    t(
      'mp1: completed online match saved to persistent match history',
      savedList.matches.length >= 1 && savedList.matches[0].mode === 'classic'
    );
    const savedDetail = (await (
      await fetch(`${baseUrl}/api/matches/${savedList.matches[0].id}`)
    ).json()) as { match: { id: string; replayJson: { frames: unknown[] } } };
    t(
      'mp1: saved match includes full Chesser replay frames',
      savedDetail.match.id === savedList.matches[0].id &&
        Array.isArray(savedDetail.match.replayJson.frames) &&
        savedDetail.match.replayJson.frames.length >= 7
    );

    // 2. Direct Messages & Friend Match Invites (re-add as friends first)
    await fetch(`${baseUrl}/api/friends/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, target: g2.id }),
    });
    await fetch(`${baseUrl}/api/friends/respond`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g2.id, secret: g2.secret, targetId: g1.id, accept: true }),
    });

    const dmSendResp = await fetch(`${baseUrl}/api/dm/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, to: g2.id, text: '<b>gg</b> nice match!' }),
    });
    const dmPush = await B.next((m): m is Extract<ServerMsg, { t: 'dm' }> => m.t === 'dm');
    const dmThread = (await (
      await fetch(`${baseUrl}/api/dm?id=${g2.id}&secret=${g2.secret}&with=${g1.id}`)
    ).json()) as { messages: Array<{ text: string }> };
    t(
      'mp1: persistent friend DM sanitized, stored, and delivered in real time',
      dmSendResp.status === 200 &&
        dmPush.fromId === g1.id &&
        dmThread.messages.length === 1 &&
        !dmThread.messages[0].text.includes('<')
    );

    // 3. Unauthorized 3rd client cannot read Ann & Bob's DMs or join an active match
    const g3 = await guest('Eve');
    const C = await conn(g3);
    const snoopDm = await fetch(`${baseUrl}/api/dm?id=${g3.id}&secret=${g3.secret}&with=${g1.id}`);
    t('mp1: non-friend cannot access private DM thread', snoopDm.status === 403);

    // 4. Chesser Supreme online match via 2-client global matchmaking (0.5s cooldown -> 3s freeze)
    const g4 = await guest('Dan');
    const D = await conn(g4);
    C.send({ t: 'queue', mode: 'supreme', cdMs: 500, ranked: false });
    const qAck = await C.next((m): m is Extract<ServerMsg, { t: 'queued' }> => m.t === 'queued');
    D.send({ t: 'queue', mode: 'supreme', cdMs: 500, ranked: false });

    const sc = await C.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    const sd = await D.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    t(
      'mp1: two-client matchmaking creates synced Chesser Supreme 0.5s room',
      qAck.mode === 'supreme' && sc.room === sd.room && sc.mode === 'supreme' && sc.cd === 500 && sc.you !== sd.you
    );

    // Unauthorized 3rd client trying to join the active match room is rejected
    const g5 = await guest('Mallory');
    const M5 = await conn(g5);
    M5.send({ t: 'join', code: sc.room });
    const unauthJoin = await M5.next((m): m is Extract<ServerMsg, { t: 'error' }> => m.t === 'error');
    t('mp1: unauthorized 3rd player blocked from joining active room', unauthJoin.error === 'room unavailable');

    const SW = sc.you === 'w' ? C : D;
    const SB = sc.you === 'w' ? D : C;
    const swGuest = sc.you === 'w' ? g3 : g4;

    // Illegal move rejected + Duplicate clientMoveId rejected
    SW.send({ t: 'move', from: 52, to: 10, clientMoveId: 'bad-1' });
    const illRj = await SW.next((m): m is Extract<ServerMsg, { t: 'reject' }> => m.t === 'reject');
    t('mp1: server rejects illegal move cleanly', illRj.why === 'illegal');

    SW.send({ t: 'move', from: 53, to: 45, clientMoveId: 'dup-move-1' }); // f2->f3
    const st1 = await SW.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.hist.length === 1);
    SW.send({ t: 'move', from: 53, to: 45, clientMoveId: 'dup-move-1' }); // exact duplicate packet
    const dupRj = await SW.next((m): m is Extract<ServerMsg, { t: 'reject' }> => m.t === 'reject');
    t(
      'mp1: duplicate clientMoveId rejected & state sequence incremented',
      (st1.seq ?? 0) >= 2 && dupRj.why === 'duplicate'
    );

    // Live disconnect & reconnect recovery during active match
    SW.ws.close();
    const oppOff = await SB.next((m): m is Extract<ServerMsg, { t: 'opp' }> => m.t === 'opp');
    const SW2 = await conn(swGuest);
    const restored = await SW2.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    const oppOn = await SB.next((m): m is Extract<ServerMsg, { t: 'opp' }> => m.t === 'opp');
    t(
      'mp1: disconnect notifies opponent and reconnect restores full match state',
      oppOff.online === false && oppOn.online === true && restored.room === sc.room && restored.hist.length === 1
    );

    // Trigger Fool's Mate in Chesser Supreme -> 3s Checkmate Freeze (NOT game over!) + Royal Reprieve!
    SB.send({ t: 'move', from: 12, to: 28 }); // e7->e5
    await SB.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.hist.length === 2);
    await sleep(550);
    SW2.send({ t: 'move', from: 54, to: 38 }); // g2->g4
    await SW2.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.hist.length === 3);
    await sleep(550);
    SB.send({ t: 'move', from: 3, to: 39 }); // Qd8->h4 (Checkmate on White -> triggers 3s Freeze!)
    const fzState = await SW2.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.hist.length === 4
    );
    t(
      'mp1: server-side Chesser Supreme checkmate triggers freeze instead of ending game',
      fzState.status === 'play' && fzState.supremeFreeze?.frozen === 'w' && fzState.supremeFreeze.durMs === 3000
    );

    // Wait 3.2s for server freeze timer -> automatic Royal Reprieve!
    const repState = await SW2.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> =>
        m.t === 'state' && m.supremeFreeze === null && m.lastReprieve !== null
    );
    t(
      'mp1: server auto-executes Royal Reprieve when freeze expires',
      repState.status === 'play' && repState.lastReprieve?.c === 'w' && repState.b[60] === null
    );

    // Ping/pong clock sync check
    SW2.send({ t: 'ping', ts: 12345 });
    const pongMsg = await SW2.next((m): m is Extract<ServerMsg, { t: 'pong' }> => m.t === 'pong');
    t('mp1: WebSocket ping/pong server clock sync works', pongMsg.ts === 12345 && pongMsg.serverNow > 0);

    // 4b. Regression tests for Old-Match Persistence / Rematch / Reconnect bug fix
    const r1 = await guest('RematchA');
    const r2 = await guest('RematchB');
    const RA = await conn(r1);
    const RB = await conn(r2);
    RA.send({ t: 'create', mode: 'classic', cdMs: 500, ranked: false });
    const rmCreate = await RA.next((m): m is Extract<ServerMsg, { t: 'room' }> => m.t === 'room');
    RB.send({ t: 'join', code: rmCreate.code });
    const rmStartA = await RA.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    const rmStartB = await RB.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
    const RW = rmStartA.you === 'w' ? RA : RB;
    const RK = rmStartA.you === 'w' ? RB : RA;
    RW.send({ t: 'move', from: 52, to: 36 });
    const afterMv = await RW.next((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.hist.length === 1);
    const seqBeforeEnd = afterMv.seq ?? 0;
    RK.send({ t: 'resign' });
    await RW.next((m): m is Extract<ServerMsg, { t: 'over' }> => m.t === 'over');
    await RK.next((m): m is Extract<ServerMsg, { t: 'over' }> => m.t === 'over');
    // Both request rematch: new match must have monotonic seq > prior seq AND fresh hist.length === 0!
    RW.send({ t: 'rematch' });
    RK.send({ t: 'rematch' });
    const rematchState = await RW.next(
      (m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.status === 'play' && m.hist.length === 0
    );
    t(
      'bugfix: rematch advances seq monotonically and delivers clean move-0 board',
      (rematchState.seq ?? 0) > seqBeforeEnd && rematchState.hist.length === 0 && rematchState.status === 'play'
    );
    // Finish rematch, then reconnect: hello must NOT push back the old 'over' match!
    RW.send({ t: 'resign' });
    await RW.next((m): m is Extract<ServerMsg, { t: 'over' }> => m.t === 'over');
    RW.ws.terminate();
    await sleep(150);
    const RW2 = await conn(rmStartA.you === 'w' ? r1 : r2);
    let gotStaleOver = false;
    RW2.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString()) as ServerMsg;
      if (m.t === 'state' && m.status === 'over') gotStaleOver = true;
    });
    await sleep(200);
    t('bugfix: reconnect after finished match does NOT restore old ended board', !gotStaleOver);
    // Creating a brand-new room right after finished match succeeds cleanly
    RW2.send({ t: 'create', mode: 'classic', cdMs: 1000, ranked: false });
    const newRoomAfterEnd = await RW2.next((m): m is Extract<ServerMsg, { t: 'room' }> => m.t === 'room');
    t('bugfix: creating new room after finished match succeeds with new room code', newRoomAfterEnd.code !== rmCreate.code);
    RW2.send({ t: 'cancel' });

    // 4c. Phase 2 tests: /privacy, /terms, PATCH /api/profile username persistence, and stateless OAuth state
    const privResp = await fetch(`${baseUrl}/privacy`);
    const termsResp = await fetch(`${baseUrl}/terms`);
    const privHtml = await privResp.text();
    const termsHtml = await termsResp.text();
    t(
      'phase2: /privacy and /terms serve HTTP 200 legal pages',
      privResp.status === 200 &&
        termsResp.status === 200 &&
        privHtml.includes('Privacy Policy') &&
        termsHtml.includes('Terms of Service')
    );

    const renameResp = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: g1.id, secret: g1.secret, name: 'WoodMaster' }),
    });
    const renameJson = (await renameResp.json()) as { id?: string; name?: string };
    const renamedPub = (await (await fetch(`${baseUrl}/api/player/${g1.id}`)).json()) as { name?: string };
    t(
      'phase2: PATCH /api/profile updates and persists username',
      renameResp.status === 200 &&
        renameJson.id === g1.id &&
        renameJson.name === 'WoodMaster' &&
        renamedPub.name === 'WoodMaster'
    );

    const oauthState = AUTH.createOAuthStateToken(g1.id);
    const verifiedState = AUTH.verifyOAuthStateToken(oauthState);
    const tamperedState = AUTH.verifyOAuthStateToken(`${oauthState}x`);
    t(
      'phase2: stateless HMAC OAuth state token verifies and rejects tampering',
      verifiedState !== null && verifiedState.upgradeGuestId === g1.id && tamperedState === null
    );
    const androidStateToken = AUTH.createOAuthStateToken(g1.id, 'android');
    const verifiedAndroidState = AUTH.verifyOAuthStateToken(androidStateToken);
    t(
      'phase4: Android OAuth state token preserves appReturn=android and upgradeGuestId',
      verifiedAndroidState !== null &&
        verifiedAndroidState.upgradeGuestId === g1.id &&
        verifiedAndroidState.appReturn === 'android'
    );

    // 4d. Phase 1 Daily Speed Puzzle tests (all 30 puzzles, UTC determinism, anti-cheat, leaderboard & restart persistence)
    {
      let allValid = PZ.DAILY_PUZZLES.length === 30;
      let wrongRejected = true;
      for (const p of PZ.DAILY_PUZZLES) {
        const s0 = PZ.parsePuzzleFen(p.fen);
        const opp = p.side === 'w' ? 'b' : 'w';
        const wk = s0.b.indexOf('wK');
        const bk = s0.b.indexOf('bK');
        if (wk < 0 || bk < 0) allValid = false;
        if (E.attacked(s0, opp === 'w' ? wk : bk, p.side)) allValid = false;

        const playerMoves: string[] = [];
        for (let idx = 0; idx < p.solution.length; idx += 2) {
          playerMoves.push(p.solution[idx]);
        }
        if (!PZ.verifyPuzzleSubmission(p, playerMoves)) allValid = false;

        let snap = PZ.cloneSnap(s0);
        for (let step = 0; step < playerMoves.length; step++) {
          const u = PZ.parseUci(playerMoves[step]);
          if (!u) {
            allValid = false;
            break;
          }
          const r = PZ.checkPuzzleStep(p, snap, step, u.from, u.to, u.promo);
          if (!r.ok || !r.nextSnap) {
            allValid = false;
            break;
          }
          snap = r.nextSnap;
        }
        if ((p.theme === 'Mate in 1' || p.theme === 'Mate in 2') && !PZ.isCheckmateFor(snap, opp)) {
          allValid = false;
        }

        // Verify an obviously wrong move is rejected cleanly
        if (PZ.verifyPuzzleSubmission(p, ['a1a2'])) wrongRejected = false;
      }
      t('daily-puzzle: all 30 curated puzzles are valid, legal, and verified against chess engine', allValid);
      t('daily-puzzle: wrong moves are rejected cleanly across all 30 puzzles', wrongRejected);

      const d1 = PZ.getDailyPuzzleForDay('2026-12-23');
      const d1Again = PZ.getDailyPuzzleForDay('2026-12-23');
      const d2 = PZ.getDailyPuzzleForDay('2026-12-24');
      t(
        'daily-puzzle: deterministic 00:00 UTC scheduler returns identical puzzle for same day and rotates next day',
        d1.id === d1Again.id && d1.id !== d2.id
      );

      // Multiple accounts receive the exact same daily puzzle from the server
      const dpA = (await (
        await fetch(`${baseUrl}/api/daily-puzzle?id=${g1.id}&secret=${g1.secret}`)
      ).json()) as {
        utcDay: string;
        puzzle: { id: string };
        leaderboard: unknown[];
      };
      const dpB = (await (
        await fetch(`${baseUrl}/api/daily-puzzle?id=${g2.id}&secret=${g2.secret}`)
      ).json()) as {
        utcDay: string;
        puzzle: { id: string };
      };
      t(
        'daily-puzzle: multiple accounts receive identical server-scheduled daily puzzle',
        dpA.utcDay === dpB.utcDay && dpA.puzzle.id === dpB.puzzle.id
      );

      const activePuzzle = PZ.getPuzzleById(dpA.puzzle.id)!;
      const activeMoves: string[] = [];
      for (let idx = 0; idx < activePuzzle.solution.length; idx += 2) {
        activeMoves.push(activePuzzle.solution[idx]);
      }

      // Start attempts for Ann and Bob
      const stA = (await (
        await fetch(`${baseUrl}/api/daily-puzzle/start`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: g1.id, secret: g1.secret }),
        })
      ).json()) as { attemptToken: string };
      const stB = (await (
        await fetch(`${baseUrl}/api/daily-puzzle/start`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: g2.id, secret: g2.secret }),
        })
      ).json()) as { attemptToken: string };

      // Tampered token & invalid solution rejected
      const badTokResp = await fetch(`${baseUrl}/api/daily-puzzle/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: g1.id,
          secret: g1.secret,
          attemptToken: stA.attemptToken + 'tamper',
          moves: activeMoves,
        }),
      });
      const badSolResp = await fetch(`${baseUrl}/api/daily-puzzle/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: g1.id,
          secret: g1.secret,
          attemptToken: stA.attemptToken,
          moves: ['a1a2'],
        }),
      });
      t(
        'daily-puzzle: server rejects tampered attempt tokens and invalid solutions',
        badTokResp.status === 400 && badSolResp.status === 400
      );

      // Valid submission for Ann (try submitting fake 1ms client time -> server enforces real elapsed >= 250ms!)
      await sleep(300);
      const subAResp = await fetch(`${baseUrl}/api/daily-puzzle/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: g1.id,
          secret: g1.secret,
          attemptToken: stA.attemptToken,
          moves: activeMoves,
          clientTimeMs: 1,
          mistakes: 0,
          usedHint: false,
        }),
      });
      const subA = (await subAResp.json()) as {
        ok: boolean;
        verified: boolean;
        run: { timeMs: number; score: number };
        stats: { currentStreak: number; solvedCount: number };
        myRank: number;
      };
      t(
        'daily-puzzle: valid submission verified, streak incremented, and fake 1ms client time rejected',
        subAResp.status === 200 &&
          subA.verified === true &&
          subA.run.timeMs >= 250 &&
          subA.stats.currentStreak === 1 &&
          subA.stats.solvedCount === 1 &&
          subA.myRank === 1
      );

      // Duplicate replay of same attemptToken blocked (HTTP 409)
      const dupResp = await fetch(`${baseUrl}/api/daily-puzzle/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: g1.id,
          secret: g1.secret,
          attemptToken: stA.attemptToken,
          moves: activeMoves,
        }),
      });
      t('daily-puzzle: duplicate replay of attempt token rejected (409)', dupResp.status === 409);

      // Bob finishes slightly later -> leaderboard ranks Ann #1 and Bob #2 cleanly
      await sleep(400);
      const subBResp = await fetch(`${baseUrl}/api/daily-puzzle/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: g2.id,
          secret: g2.secret,
          attemptToken: stB.attemptToken,
          moves: activeMoves,
          mistakes: 1,
          usedHint: true,
        }),
      });
      const subB = (await subBResp.json()) as {
        leaderboard: Array<{ playerId: string; rank: number; timeMs: number }>;
      };
      t(
        'daily-puzzle: daily leaderboard ranks fastest verified solvers accurately with zero duplicates',
        subBResp.status === 200 &&
          subB.leaderboard.length === 2 &&
          subB.leaderboard[0].playerId === g1.id &&
          subB.leaderboard[1].playerId === g2.id &&
          subB.leaderboard[0].timeMs <= subB.leaderboard[1].timeMs
      );
    }

    // 5. Auth foundation direct checks (HMAC sessions, logout, safe Guest-to-Google upgrade)
    const testDbFile = path.join(os.tmpdir(), 'chesser-auth-test.json');
    fs.rmSync(testDbFile, { force: true });
    process.env.DATA_FILE = testDbFile;
    const authDb = await DB.openDb();
    try {
      const { player: gp1 } = await AUTH.createGuestAccount(authDb, 'CloudGuest', 'cagnus');
      const { player: gp2 } = await AUTH.createGuestAccount(authDb, 'OtherGuest', 'bolt');
      const sess = await AUTH.issuePersistentSession(authDb, gp1.id);
      const v1 = await AUTH.verifyPersistentSession(authDb, sess.token);
      await AUTH.revokePersistentSession(authDb, sess.token);
      const v2 = await AUTH.verifyPersistentSession(authDb, sess.token);
      t('mp1: signed session tokens verify and revoke cleanly on logout', v1 === gp1.id && v2 === null);

      const idGoogle = { sub: 'google-sub-123', email: 'player@example.com', emailVerified: true, name: 'RealPlayer' };
      const up1 = await AUTH.upgradeGuestToGoogle(authDb, gp1.id, idGoogle);
      const upConflict = await AUTH.upgradeGuestToGoogle(authDb, gp2.id, idGoogle);
      t(
        'mp1: guest-to-Google upgrade preserves guest profile and blocks overwriting existing account',
        up1.ok &&
          up1.mode === 'upgraded' &&
          up1.player.name === 'CloudGuest' &&
          !up1.player.isGuest &&
          !upConflict.ok &&
          upConflict.reason === 'already_linked_to_other' &&
          upConflict.existingPlayerId === gp1.id
      );
    } finally {
      await authDb.close();
      fs.rmSync(testDbFile, { force: true });
      fs.rmSync(testDbFile + '.tmp', { force: true });
      delete process.env.DATA_FILE;
    }

    // 6. Server restart & persistent data recovery check
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    srv.kill();
    await sleep(400);

    const srv2: ChildProcess = spawn('node', ['dist/server/server/index.js'], {
      env: { ...process.env, PORT: String(port), DATA_FILE: dataFile },
      stdio: 'pipe',
    });
    try {
      await new Promise<void>((resolve, reject) => {
        srv2.on('error', reject);
        srv2.stdout?.on('data', (d: Buffer) => {
          if (d.toString().includes('listening')) resolve();
        });
      });
      const afterRestartDm = (await (
        await fetch(`${baseUrl}/api/dm?id=${g2.id}&secret=${g2.secret}&with=${g1.id}`)
      ).json()) as { messages: Array<{ text: string }> };
      const afterRestartMatches = (await (
        await fetch(`${baseUrl}/api/matches?id=${g1.id}&secret=${g1.secret}`)
      ).json()) as { matches: unknown[] };
      const afterRestartPuzzle = (await (
        await fetch(`${baseUrl}/api/daily-puzzle?id=${g1.id}&secret=${g1.secret}`)
      ).json()) as {
        myRun: { solved: boolean } | null;
        myStats: { currentStreak: number } | null;
        leaderboard: unknown[];
      };
      t(
        'mp1: server restart preserves accounts, friends, DMs, saved replays, and daily puzzle streaks/leaderboard',
        afterRestartDm.messages.length === 1 &&
          afterRestartMatches.matches.length >= 1 &&
          afterRestartPuzzle.myRun?.solved === true &&
          afterRestartPuzzle.myStats?.currentStreak === 1 &&
          afterRestartPuzzle.leaderboard.length === 2
      );
    } finally {
      srv2.kill();
    }

    console.log(`${ok} checks passed`);
  } finally {
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    srv.kill();
    rm();
  }
}

runIntegration()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
