<div align="center">

# Krikbuzz Live

**Every ball. Every fan.** A real-time cricket match centre with grounded AI.

Made by **Ankit Basu**

**Live site: [krikbuzz-live-b6if.onrender.com](https://krikbuzz-live-b6if.onrender.com)**

[Watch the match](https://krikbuzz-live-b6if.onrender.com/match/demo) | [Architecture](./ARCHITECTURE.md) | [Deploy guide](./DEPLOY.md)

</div>

Krikbuzz Live streams an always-live simulated T20 match (`demo`, one ball every 2.5 s, looping forever) to every connected fan in well under a second. Fans predict the next over, chat with AI moderation, and ask the match questions answered only from stored data. It's one Node service (Express + raw WebSockets + Postgres, Redis for scale-out) serving a mobile-first React PWA animated with GSAP, Motion and ReactBits on shadcn/ui.

<!-- Submission blurb (≤ 600 chars) -->
> **What I built, in 3 lines.** Krikbuzz Live is a real-time cricket match centre: a simulator bowls a ball every 2.5 s, each ball is stored with a sequence number and fanned out over WebSockets (Redis pub/sub across instances) with gap-free replay on reconnect. Fans predict overs, chat (rate-limited, AI-moderated) and "Ask the match", where answers come only from stored data and every number is verified. Next: sharded chat rooms, a Redis leaderboard and real ball-by-ball feeds.

| Landing page: the live match, seen from behind the stumps | Match centre |
|---|---|
| ![Landing page with the batter, the bowler and the live score on the big screen](./docs/landing.jpg) | ![Match centre with the scoreboard, ball by ball feed, Ask the match and predictions](./docs/match.jpg) |

---

## See it in two minutes

1. Open the [live match](https://krikbuzz-live-b6if.onrender.com/match/demo) in two windows. Each ball lands in both at the same moment.
2. Switch one window's network off for ten seconds, then on. The balls it missed arrive in order, then live play carries on.
3. **Sign in**, then **Quick guest pass**. Pick a run range for the next over: it locks when the over starts and is scored when it ends.
4. In **Ask the match**, try "Who is the top scorer?", then "Who won the 2011 World Cup?". The first is answered from the scorecard; the second is refused, because it isn't in this match's data.
5. Send six chat messages within ten seconds. The sixth is held back by the rate limit.
6. Sign in as the admin (login below) and open the shield button at the top. **Bowl 6 balls** sends an over to every open window.

## Feature status

| # | Requirement | Status | Where |
|---|---|---|---|
| M1 | Sign up / log in, roles `fan` & `admin` enforced on the server | ✅ | `server/src/services/auth.ts`, `requireAdmin` in `server/src/http/app.ts` |
| M2 | Every delivery stored with `seq`; runs, wickets, overs (legal balls only), run rate correct to the ball | ✅ | `server/src/sim/engine.ts`, `shared/cricket.ts` |
| M3 | WebSocket fan-out < 1 s; reconnect with `since` gets every missed ball, in order, before live ones | ✅ 50 clients on the live link: p50 **64 ms**, p99 **157 ms**, 0 missing / duplicate / out-of-order | `server/src/hub/hub.ts`, `scripts/load-test.mjs` |
| M4 | Predict next over (0-5 / 6-10 / 11+), locked when the over starts, one per fan per over, 10 / 3 scoring, live leaderboard | ✅ | `server/src/services/predictions.ts` |
| M5 | Realtime chat, 5 msgs / 10 s rate limit (429), AI moderation (422) | ✅ | `server/src/services/chat.ts`, `server/src/ai/moderation.ts` |
| M6a | One line of AI commentary per ball, from that ball's data only, never blocking the feed | ✅ instant grounded line per ball, upgraded by AI (one call per over, within quota) | `server/src/ai/commentary.ts` |
| M6b | "Ask the match" grounded in stored data, never inventing numbers, refusing what it can't answer | ✅ | `server/src/ai/ask.ts`, `server/src/ai/guardrails.ts` |
| M7 | Responsive mobile UI, loading / empty / error states, keyboard & screen-reader basics | ✅ | `web/src` (skeletons, error boundaries, `aria-live` ball announcer, focus rings, reduced motion) |
| G1 | Scale the hub across 2 instances with Redis pub/sub | ✅ | `server/src/bus`, `docker-compose.yml` (2 apps + nginx) |
| G2 | AI innings summary with 3 highlights when an innings ends | ✅ | `server/src/ai/summary.ts` |
| Bonus | Push notifications for wickets (Web Push / VAPID) | ✅ | `server/src/services/push.ts`, `web/public/push-sw.js` |
| Bonus | PWA that works offline for the scorecard | ✅ | `vite-plugin-pwa` + cached snapshot (`web/src/lib/offline.ts`) |
| Bonus | Voice "Ask the match" (speech in, speech out) | ✅ | `web/src/components/match/AskPanel.tsx` |

## Test logins

| Role | Email | Live password | Local password |
|---|---|---|---|
| Admin (can call `/simulate`, opens the admin panel) | `admin@krikbuzz.live` | `KrikAdmin@2026` | `admin12345` |
| Fan | `fan@krikbuzz.live` | `KrikFan@2026` | `fanpass123` |

Or tap **Sign in → Quick guest pass** for a one-tap fan account (handy in an incognito window).

These are demo-only accounts. Admin controls can't break the always-live match: a pause lasts at most 5 minutes and then play resumes on its own.

## Quick start

Requires **Node 20+**. No database or Redis needed locally: the server falls back to embedded PGlite and an in-process bus.

```bash
npm ci                 # use ci, not install (see Troubleshooting)
cp .env.example .env   # optional: add LLM_API_KEYS (free at console.groq.com)
npm run dev            # API + WS on :8787, web on :5173 (proxied)
```

Production-like run (one port, like the live deploy):

```bash
npm run build && npm start      # http://localhost:8787
```

With Docker: `docker compose up --build` starts **2 app instances + Redis + Postgres behind nginx** on http://localhost:8080 (the G1 setup).

### Environment

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | – (PGlite) | Postgres connection string (Supabase session pooler in production, see DEPLOY.md) |
| `REDIS_URL` | – (in-process) | Enables cross-instance pub/sub, leader election, shared rate limits |
| `JWT_SECRET` | dev value | **Required in production** |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@krikbuzz.live` / dev `admin12345` | Seeded admin account |
| `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD` | `fan@krikbuzz.live` / dev `fanpass123` | Optional shared fan login |
| `LLM_PROVIDER` / `LLM_API_KEYS` | `groq` / – | Any OpenAI-compatible provider (`groq`, `gemini`, `openrouter`, `openai`, `custom` + `LLM_BASE_URL`). Several comma-separated keys are **rotated** (round-robin, failover on 429/401, daily quota read per key and model from the rate-limit headers). Groq counts limits per organisation, so keys from one account share a quota. No key → deterministic, grounded fallbacks |
| `LLM_COMMENTARY_MODE` | `over` | `over`: instant template line per ball, then one AI call per over rewrites all its lines (6× fewer requests). `ball`: one AI call per ball. `off`: template lines only |
| `LLM_COMMENTARY_RESERVE` | `30` | Daily requests per key that commentary may not use (kept for Ask, moderation, summaries) |
| `RETAIN_GAMES` | `4` | Keep the balls of the last N games of the looping match (free-tier storage) |
| `VITE_API_ORIGIN` / `CORS_ORIGINS` | – | Only if the web app is hosted on a different address than the API |
| `BALL_INTERVAL_MS` | `2500` | Simulator cadence (clamped 300–3000) |
| `CHAT_RATE_MAX` / `CHAT_RATE_WINDOW_MS` | `5` / `10000` | Chat rate limit |
| `VAPID_*` | generated | Web Push keys (auto-generated and stored in the DB if empty) |

See [.env.example](./.env.example) for the full list.

## API contract (kept exactly)

| Method & path | Auth | Response |
|---|---|---|
| `GET /api/health` | – | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | – | `201 { token, user }`, 409 email taken, 400 invalid |
| `POST /api/auth/login` `{email,password}` | – | `200 { token, user }`, 401 |
| `GET /api/matches` | – | `{ matches: [...] }` (includes `demo`) |
| `GET /api/matches/:id/balls?since=<seq>` | – | `{ balls: [...] }`, every ball with `seq > since`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | – | `hello`, then missed balls (`replay: true`), `replay_done`, then live. Every ball is `{"type":"ball","seq":<int>, ...}` |
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` | Bearer | `201 { prediction }`, 409 `PREDICTION_LOCKED` / `ALREADY_PREDICTED`, 400 bad bucket |
| `GET /api/matches/:id/leaderboard` | – (Bearer adds `me`) | `{ leaderboard: [...], me }` |
| `POST /api/matches/:id/chat` `{text}` | Bearer | `201 { message }`, 422 moderation, 429 rate limit |
| `POST /api/matches/:id/ask` `{question}` | – | `{ answer, grounded, source: rules\|llm\|refusal, facts }` |
| `POST /api/matches/:id/simulate` `{action?: ball\|pause\|resume\|speed\|new_game, count?, intervalMs?, durationSec?}` | **admin** | 200, 401, 403 |

Extras: `GET /api/matches/:id` (snapshot), `/scorecard`, `/summaries`, `/predictions/window`, `/predictions/me`, `GET /api/status`, `/api/push/*`.

`over` is a **0-based over index** everywhere (balls, predictions), the same as cricket notation (`14.3` is over index 14). `innings` is 1 or 2. Other WebSocket events: `commentary`, `chat`, `over_result`, `leaderboard`, `innings_summary`, `presence`, `game_start`, `sim_status`.

## Tests

```bash
npm test                                  # 70 tests: engine, AI guardrails, key rotation, contract, WebSocket, keep-alive
npm run loadtest -- --url http://localhost:8787 --clients 50 --seconds 30
```

- **Contract tests** (`server/test/api.test.ts`) hit the exact endpoints above on a real in-memory Postgres (PGlite): auth and roles, `since` replay, scoreboard maths, prediction lock, duplicate and scoring, chat 422/429, Ask grounding and refusal, admin-only simulate.
- **WebSocket tests** (`server/test/ws.test.ts`): fan-out order, reconnect replay from the ring and from the DB, and from the ring alone after old games are pruned, balls bowled *during* a replay (queued + de-duplicated), joining while the match is paused, bad input rejection.
- **Keep-alive tests** (`server/test/keepalive.test.ts`) run the scheduling SQL against stand-ins for `pg_cron` and `pg_net`, then the command it stores.
- **Engine tests** play full seeded games and assert cricket invariants (legal-ball overs, 6 legal balls per over, bowler quotas, no consecutive overs, totals = runs + extras, restart rebuild is identical).
- **Load test, live** (Render free tier in Singapore, 50 clients from India, 30 s, 597 deliveries): p50 64 ms, p95 74 ms, p99 157 ms, max 302 ms, none over 1 s; 0 missing, 0 duplicates, 0 out-of-order; a client disconnected for 7 s resumed with a contiguous sequence. Latency is end to end (network included), with the client clock corrected to the server's (offset from `/api/status` `serverTime`, ±49 ms).
- **Load test, live, repeated on 25 Dec 2026** (50 clients, 25 s, 497 deliveries): p50 63 ms, p95 78 ms, p99 83 ms, max 90 ms, same zero counts.
- **Long run, live**: when that test ran, the server had been up for 39 hours without a restart or a sleep and had bowled about 56,500 balls, one every 2.50 s on average.
- **Load test, local** (50 clients, 20 s): p50 4 ms, p95 8 ms, p99 10 ms, max 11 ms, same zero counts.

## Deploy (Render + Supabase, free)

Step-by-step in **[DEPLOY.md](./DEPLOY.md)**: Supabase Postgres (always-on; Neon's free compute allowance runs out mid-month for a database that never idles), Render web service from `render.yaml`, optional UptimeRobot. Free Render services sleep after 15 minutes without visitors, and a service pinging itself doesn't count, so the database does it: on boot the server schedules a call to `/api/health` every 5 minutes with Supabase's `pg_cron` and `pg_net`. `/api/status` shows when the last one arrived.

## Walkthrough notes

**How does a reconnecting fan get missed balls?** The client remembers the last `seq` it applied and reconnects to `/ws?matchId=demo&since=<seq>` with exponential backoff and jitter. The hub adds the socket to the room *first*, in a "replaying" state where live events are queued, then sends every ball after `since` from an in-memory ring of the last 2,000 balls (or Postgres, in pages, for older gaps). It then flushes the queue, skipping anything at or below the last seq it sent, and only then switches the socket to live. Order and no-duplicates are guaranteed server-side; the client also de-duplicates by seq and backfills over REST if it ever sees a jump.

**How do you stop the AI from inventing stats?** (1) The model only sees a fact sheet we computed from stored balls, never raw web knowledge. (2) Common questions don't go to the model at all: an intent router answers them with exact values. (3) Anything the model writes is checked: every number in its reply (digits and number words) must exist in the fact sheet, otherwise we refuse ("I couldn't verify that…"). (4) Predictions and out-of-match questions (careers, weather, other matches) are refused up front. Commentary follows the same rule per ball, and also rejects any player not involved in that ball. Innings summaries are also checked for who did what, because correct numbers can still credit the wrong team.

**What breaks first at 100,000 fans?** The reconnect storm after a deploy (everyone asks for a replay at once), then per-instance socket memory, then chat volume. The ring-buffer replay, jittered backoff, Redis fan-out across instances and slow-consumer eviction are in place; next would be sharded chat rooms and a Redis sorted-set leaderboard. Details in [ARCHITECTURE.md §6](./ARCHITECTURE.md#6-what-breaks-first-at-100000-fans).

## AI usage log

| What | Tool | How it was used / verified |
|---|---|---|
| Scaffolding and implementation | **Claude Code (Claude Opus 5.5 and 5.6)** | Pair-built the server, simulator, WebSocket hub, AI layer and React client from the brief; every module is covered by the tests above, and the UI was checked in a browser at desktop and 375 px widths |
| Bugs caught during verification | Claude Code + manual testing | Moderation bypass via run-together words; empty `.env` values resetting `JWT_SECRET` on each boot; an effect returning a Promise (`scrollIntoView` in new Chromium) blanking the page; mobile header overflow; `ws` listed as a dev dependency |
| Chart colours | Claude Code dataviz validator | Manhattan bar colour `#82ad22` validated for lightness band and contrast on the dark surface |
| In-product commentary, Ask, moderation, summaries | **Groq** `openai/gpt-oss-20b` (commentary, moderation) and `openai/gpt-oss-120b` (Ask, summaries), reasoning effort low, keys rotated | Wrapped in the numbers-must-exist guardrail with deterministic fallbacks; unit tests use fake LLM replies and a mock provider to prove invented numbers are rejected and 429s fail over to the next key, then to the other model. Verified live: per-over commentary, long-tail Ask, LLM moderation blocking regional hate the rules missed |
| UI building blocks | shadcn/ui, tweakcn (Graphite theme), ReactBits | shadcn/ui installed via its registry CLI and themed. ReactBits components read first, then rewritten as small versions that keep the idea and drop what this app doesn't need (see Design) |
| Stadium and players | Claude Code + Blender (Python) | Both are code (`tools/stadium/`), so every measurement and pose can be checked; no image generator and no downloaded 3D models |
| Finding UI lag | Claude Code + Chrome tracing | Traced the match page at 4x CPU slowdown, fixed what the trace showed, and compared the old and new builds on the same seeded match (numbers under Design) |

## Design: a seat behind the stumps

**The landing page is a night match, and it is the live one.** You stand behind the stumps in a floodlit stadium. The current score is on the big screen in the stand. When a ball is bowled in the demo match, it is bowled here too: the bowler runs in, the ball comes down the pitch and bounces, the batter drives, blocks or leaves it, and it goes where the result says, along the ground for four, into the crowd for six, onto the stumps when someone is bowled. Batter and bowler wear the colours of the two teams and swap at the innings break. On a boundary or a wicket the LED boards round the ground light up, cameras flash in the crowd, the big screen calls it, and the stumps glow for a wicket that breaks them. The score changes when the ball arrives, not before. (The feed says what happened, not where the ball pitched, so line, length and direction are picked from the ball's number.) Further down, the six features are one over on a pitch map.

**How it stays light.** The stadium is a picture, not a 3D scene in the browser. `tools/stadium/render.py` builds the ground in Blender from real measurements (pitch, creases, stumps, boundary) and renders it once. `web/src/lib/stadium.ts` knows where that camera stood, so a few lines of maths put the ball, the score and the lights in the right place on top of the picture. No WebGL, no 3D library.

**The players are pictures too.** `tools/stadium/players.py` builds a cricketer from joints and cloth, poses him frame by frame (stance, drive, block; run-up, action, follow-through) and renders 80 small see-through frames with the stadium's own camera and floodlights, so perspective, light and shadows match. The page packs them on one sheet, paints the kit once per innings, and then each frame is a copy of a few hundred pixels (`web/src/lib/ground.ts`). Umpire and fielders are drawn once and left alone. Between balls nothing runs at all. Everything pauses when the tab is hidden or the page is scrolled past it, and "reduce motion" turns it off.

**Glass panels.** On the landing page, a few panes blur what is really behind them. The match page has many panels and new data every 2.5 seconds, so nothing is blurred live there: its backdrop is a picture that is already out of focus, and see-through panels over it look like frosted glass at no cost.

**Type and colour.** Scores and headings share the condensed lettering of a scoreboard; everything else is Inter, with figures of even width so numbers don't jump. AI-written text is labelled in words, without sparkle icons or typewriter effects. Big moments on the match page are full-screen GSAP timelines for SIX and WICKET and a lower third for FOUR. Pitch-lime primary, cricket-ball red for wickets, boundary cyan, six gold; Big Shoulders Display and Inter, both self-hosted for offline use. Theme tokens started from the tweakcn **Graphite** preset and can be pasted back into tweakcn.com to keep editing.

**ReactBits, where it does a job.** Each one tells you something about the match, and lives in `web/src/components/bits/`:

| Component | Based on | What it is for |
|---|---|---|
| `SplitFlap` | SplitFlapText | The score, as the number plates of a cricket scoreboard. Only the digit that changed turns |
| `StatusMark` | StatusMark | Follows your prediction: the ring fills ball by ball, then becomes a tick, a near miss or a cross |
| `BellToggle` | BellToggle | Wicket alerts. The bell swings when you turn them on, and again when a wicket falls |
| `HoldButton` | HoldButton | Admin "Start a new game" ends the match for everyone, so it needs a 1.2 s hold |
| `RubberIndicator` | RubberSegment | The bar that moves between the phone tabs |
| `ClickSpark` | ClickSpark | Tap feedback on predictions |

**Kept fast.** Animations run on `transform` and `opacity`, a new ball renders one new feed row instead of all of them, and the match centre is a separate download from the home page. Old and new builds on the same seeded match, one ball a second, in Chrome with the CPU slowed 4x:

| | Before | After |
|---|---|---|
| Phone size: frames per second | 44.6 | 51.8 |
| Phone size: main-thread blocks over 50 ms (longest) | 22 (236 ms) | 11 (119 ms) |
| Desktop: frames per second | 36.1 | 52.3 |
| Desktop: main-thread blocks over 50 ms (longest) | 46 (225 ms) | 9 (109 ms) |

With no slowdown, desktop runs at 59 to 60 fps with no blocks over 50 ms. Measured again on the current design, at the live match's normal pace and the same 4x slowdown: landing page 59.5 fps at phone size, match page 57.6 (phone) and 57.4 (desktop). With "reduce motion" on, the movement is switched off (a tap on a prediction still gives a brief fade).

## Project structure

```
shared/cricket.ts        domain types + scorecard / scoring maths (server and web)
server/src/
  sim/                   T20 engine, teams, seeded RNG, match runner (leader only)
  hub/hub.ts             WebSocket rooms, ring buffer, replay
  ai/                    llm client, guardrails, commentary, ask, moderation, summary
  services/              store (SQL), auth, predictions, chat, push
  bus/, infra/           local/Redis pub-sub, leader election, rate limiter, presence
  http/app.ts            REST routes + static web client
server/test/             engine, AI, contract, WebSocket and keep-alive tests
web/src/
  lib/                   API client, zustand stores, WebSocket hook, offline cache
  components/match/      scoreboard, feed, predictions, leaderboard, chat, ask, scorecard, overlays
  components/bits/       ReactBits adaptations  components/ui/  shadcn/ui
  components/Stadium.tsx, lib/stadium.ts, lib/ground.ts, lib/players.ts   the ground on the landing page, and the ball bowled in it
tools/stadium/           Blender scenes for the ground and the players (only needed to change the pictures)
scripts/                 load test, icon generator
docs/                    screenshots used in this README
```

## Troubleshooting

- **A platform binary is missing (`@esbuild/win32-x64`, `@rolldown/binding-*`)**: npm can drop optional platform packages when installing into an existing `node_modules`. Run `npm ci` (clean install from the lockfile) and stop running dev servers first on Windows (they lock `esbuild.exe`).
- **Port in use**: set `PORT` in `.env`.
- **Service worker** features (offline, push) need a real browser over HTTPS or `localhost`; embedded webviews may not support them.
