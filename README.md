# CHESSER - Real-Time Battle Chess (TypeScript)

Created by Colam. Chess with no turns: both players move whenever they like, each with an independent 1 s cooldown.
A piece that captures also needs 1.5 s of recovery before *that piece* can move again (the player's other pieces are unaffected).

## Project Layout
```text
src/
  shared/        Single source of truth used by BOTH client and server
    types.ts     Shared types, constants, avatar IDs, and WebSocket/API protocol types
    engine.ts    Pure TypeScript chess rules engine (cooldowns, recovery, castling, EP, promo, mate)
  client/        Browser game client (bundled by Vite)
    main.ts      App boot, animation loop, global event listeners
    controls.ts  Click-to-move, drag-and-drop, premoves, match lifecycle
    render.ts    Board, premove arrows, capture recovery rings, player cards, FX
    modals.ts    Setup, profile, stats, achievements, leaderboard, settings, promotion picker
    audio.ts     Web Audio API synthesizer (all gameplay & UI sounds)
    analysis.ts  Material balance & threat/defense analysis
    ai.ts        Easy / Medium / Hard AI opponent (respects capture recovery)
    state.ts     Central client state & DOM helpers
    storage.ts   localStorage persistence (migrates older settings cleanly)
    data.ts      12 speed avatars, piece SVG helper, defaults, achievements
    types.ts     Client-only TypeScript interfaces
    styles.css   Complete wood theme & responsive 3-column layout styles
  server/        Authoritative Node.js HTTP + WebSocket server (compiled with tsc)
    index.ts     HTTP API + WebSocket (/ws) rooms, matchmaking, moves, chat, rankings
    glicko.ts    Glicko-1 rating math
    store.ts     PostgreSQL (`kv` table) or atomic JSON fallback for local dev
    test.ts      Engine, Glicko-1 & full 2-client WebSocket integration tests
web/
  index.html     Clean HTML shell + SVG piece definitions (entry for Vite)
```

No `scripts/sync-engine.js` or duplicate `server/engine.js` is needed anymore—client and server share `src/shared/engine.ts` directly.

## Run Locally
Requires Node.js >= 18.
```bash
npm install
npm run build   # typecheck client & server, build dist/web and dist/server
npm test        # runs engine, Glicko-1, and full 2-client WebSocket tests
npm start       # runs compiled server on :3001 (uses ./data.json unless DATABASE_URL is set)
npm run dev     # runs Vite dev server with hot reload (proxies /api and /ws to :3001)
```

## Deploy
1. **Frontend (Vercel):** import the repo, set *Build Command* to `npm run build:client`, *Output Directory* to `dist/web`, *Root Directory* to `.` (repo root).
2. **Backend (Render):** New > Blueprint (uses `render.yaml`), which runs `npm install && npm run build` and starts with `npm start`.
3. **Database:** Postgres (`DATABASE_URL`, `PGSSL=1`). Table `kv` is created automatically.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (secret - set in Render dashboard, never commit) |
| `PGSSL` | `1` (default) for hosted Postgres, `0` for local Postgres |
| `CORS_ORIGIN` | Your frontend URL, e.g. `https://chesser.vercel.app` |
| `PORT` | Provided by the host |
