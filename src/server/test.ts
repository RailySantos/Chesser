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
import * as R from '../shared/ranks';
import * as RP from '../shared/replay';
import * as G from './glicko';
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
