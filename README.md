# CHESSER - Real-Time Battle Chess
Created by Colam. Chess with no turns: both players move whenever they like, each with an independent 1 s cooldown.
A piece that captures also needs 1.5 s of recovery before *that piece* can move again (the player's other pieces are unaffected).

## Layout
- `web/index.html` - the whole game client (static, no build step). Contains the rules engine between `/*ENGINE*/` markers.
- `server/` - Node WebSocket + HTTP backend. `engine.js` is **generated** from the client engine (`npm run sync-engine`) so client and server always share one ruleset.
- `server/glicko.js` - Glicko-1 ratings. `server/store.js` - Postgres (production) or JSON file (local dev).

## Run locally
```
npm install
npm test          # engine, Glicko and a full two-client WebSocket match against the real server
npm start         # backend on :3001 (JSON-file storage unless DATABASE_URL is set)
npx serve web     # or just open web/index.html - local/AI play needs no backend
```

## Deploy
1. Push this folder to GitHub.
2. **Frontend (Vercel):** import the repo, set *Root Directory* to `web`, framework "Other". No build command.
3. **Backend (Render):** New > Blueprint (uses `render.yaml`), or a Web Service with build `npm install`, start `npm start`.
4. **Database:** create a Postgres (Render Postgres, Neon or Supabase). The `kv` table is created automatically.
   Without `DATABASE_URL` the server uses a JSON file, which is wiped on free hosts - fine for dev only.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (secret - set in the Render dashboard, never commit) |
| `PGSSL` | `1` (default) for hosted Postgres, `0` for local Postgres |
| `CORS_ORIGIN` | Your frontend URL, e.g. `https://chesser.vercel.app` |
| `PORT` | Provided by the host |

## Server behaviour
- **Authoritative:** moves are validated with the shared engine on the server clock - legality, check, checkmate, 1 s cooldown, 1.5 s capture recovery. Clients only send `{t:'move',from,to}` (squares 0-63, a8=0).
- **Guests:** `POST /api/guest {name,avatar}` -> `{id,secret}` (secret stored only as a SHA-256 hash). Keep both in localStorage; `PATCH /api/guest` edits name/avatar. Guest accounts are browser-bound; clearing storage loses the secret.
- **Ratings (Glicko-1):** start 1500, RD 350; provisional while RD > 110 or < 10 ranked games; RD grows with inactivity (c = 34.6/day). Only ranked human-vs-human games with >= 6 total moves count; max 5 rated games per pair per 24 h; AI/local/unranked never rate. A 60 s reconnect grace applies; if time expires the player forfeits (void if under 6 moves).
- **Leaderboard:** `GET /api/leaderboard?sort=rating|peak&q=&page=&size=&me=<id>` lists only players who have completed a ranked game. No seeded or fake data. (It loads all players in memory; move to SQL if you reach tens of thousands.)
- **WebSocket `/ws` messages:** `hello`, `create{ranked}`, `join{code}`, `queue`, `cancel`, `move`, `chat`, `report`, `resign`, `rematch`. Chat is length/rate limited (700 ms gap, 6 per 10 s) and HTML-escaped; render it as text.

## Status
Done and tested: rules engine, cooldowns, capture recovery, checkmate, AI, drag-and-drop, rebrand + wood theme, backend (rooms, invite codes, quick-match queue, chat, reconnection, Glicko-1, guest profiles, leaderboard, match history storage).
**Not yet wired into the client UI:** online lobby, profile/avatar picker (avatar ids are defined on the server), leaderboard screen, chat panel, post-game stats screen, threat/protected-piece indicators, desktop three-column layout, promotion picker, extra UI sounds. Moderation beyond report storage and mute is not implemented.
