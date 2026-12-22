# Krikbuzz Live: architecture

Made by Ankit Basu.

One deployable Node service serves the API, the WebSocket hub and the built React client. Postgres is the source of truth; Redis is optional and only needed to run more than one instance.

## 1. System diagram

```mermaid
flowchart LR
  subgraph Client["Fan's phone (React PWA)"]
    UI[Match centre UI<br/>GSAP · Motion · ReactBits]
    WSC[WebSocket client<br/>resume from last seq]
    SW[Service worker<br/>offline scorecard · push]
  end

  subgraph Node["Node service (×N instances)"]
    API[Express API<br/>auth · matches · predictions · chat · ask]
    HUB[WebSocket hub<br/>rooms · ring buffer · replay]
    SIM[Ball simulator<br/>runs on the elected leader only]
    AI[AI layer<br/>commentary · Ask · moderation · summary]
  end

  PG[(Postgres<br/>users · balls · predictions · chat)]
  RD[(Redis<br/>pub/sub · leader lock · rate limits · presence)]
  LLM[[Groq / Gemini / OpenRouter<br/>OpenAI-compatible]]

  UI -- REST --> API
  WSC <-- "/ws?matchId&since" --> HUB
  SIM -- "1. INSERT ball (seq)" --> PG
  SIM -- "2. publish ball" --> RD
  RD -- "3. fan-out to every instance" --> HUB
  HUB -- "4. send to every fan" --> WSC
  SIM -. "async, never blocks" .-> AI
  AI -.-> LLM
  API --> PG
  API --> RD
  HUB -- "replay gaps" --> PG
```

Without `REDIS_URL` the bus, leader lock, rate limiter and presence fall back to in-process implementations behind the same interfaces (`server/src/bus`, `server/src/infra/coordination.ts`). Without `DATABASE_URL` the server uses **PGlite** (real Postgres compiled to WASM) so `npm run dev` needs zero setup. The SQL is identical either way.

## 2. Life of a ball

```mermaid
sequenceDiagram
  participant S as Simulator (leader)
  participant DB as Postgres
  participant B as Bus (Redis)
  participant H as Hub (each instance)
  participant F as Fans
  participant AI as AI worker

  S->>S: engine.nextDelivery() + apply() → Ball{seq = last + 1, score snapshot}
  S->>DB: INSERT INTO balls (PK match_id, seq)
  S->>B: PUBLISH ball JSON (serialised once)
  B-->>H: message
  H->>H: ring buffer push
  H->>F: ws.send(same string) to every fan in the room
  par never awaited by the feed
    S->>AI: commentary(ball)
    AI-->>DB: UPDATE balls SET commentary
    AI-->>B: PUBLISH {type: commentary, seq}
  and if OVER_END / INNINGS_END
    S->>DB: score predictions (one atomic statement)
    S->>B: PUBLISH over_result + leaderboard
  and if INNINGS_END
    S->>AI: innings summary (3 highlights)
  and if WICKET
    S->>F: Web Push to subscribers
  end
```

- **Persist before publish.** A ball is broadcast only after it is stored, so anything a fan saw can be replayed.
- **Single writer.** Only the leader assigns `seq` (`last + 1`). The primary key `(match_id, seq)` makes a second writer fail loudly; the runner then resyncs from the DB instead of diverging.
- **Fan-out cost.** The ball is `JSON.stringify`'d once on the leader; every hub forwards the same string to every socket.
- **Restarts.** The engine is rebuilt by re-applying the stored deliveries of the current game (`deliveryFromBall`), so a redeploy or a leader failover continues the same match, ball for ball. This is unit tested.

## 3. Reconnect and replay (M3)

```mermaid
sequenceDiagram
  participant C as Client (lastSeq = 120)
  participant H as Hub
  participant R as Ring buffer (last 2,000 balls)
  participant DB as Postgres

  C->>H: GET /ws?matchId=demo&since=120
  H->>H: join room in "replaying" mode<br/>(live events are queued, not sent)
  H->>C: {type: hello, latestSeq: 131}
  alt ring covers 121..131
    H->>R: since(120)
  else older gap
    H->>DB: SELECT … WHERE seq > 120 ORDER BY seq (pages of 1,000)
  end
  H->>C: balls 121..131 (replay: true), in order
  H->>H: flush queue, skipping seq ≤ lastSent
  H->>C: {type: replay_done, lastSeq: 131}
  H->>C: live balls 132, 133, …
```

Joining the room **before** reading history closes the race where a ball is bowled between "read history" and "subscribe". Every client tracks `lastSentSeq` server-side, so a ball can never be sent twice or out of order. The client also deduplicates by seq, and if it ever sees a jump it stops and backfills over `GET /balls?since=`. It reconnects with exponential backoff plus jitter, and immediately on `online` or `visibilitychange`.

Slow consumers whose socket buffer exceeds 1 MB are dropped (not buffered forever); they reconnect with `since` and catch up from the ring.

## 4. Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : posts
  users ||--o{ leaderboard : "has row per match"
  matches ||--o{ games : "loops forever"
  matches ||--o{ balls : "seq per match"
  matches ||--o{ predictions : ""
  matches ||--o{ over_results : ""
  matches ||--o{ innings_summaries : ""

  users { text id PK  text email UK  text name  text password_hash  text role "fan | admin" }
  matches { text id PK "demo"  text title  int current_game }
  games { text match_id PK  int game PK  text team1  text team2  text venue  text result }
  balls { text match_id PK  int seq PK  int game  smallint innings  smallint over_no  bool is_legal  smallint total_runs  jsonb payload  text commentary  timestamptz created_at }
  predictions { text id PK  text match_id  int game  smallint innings  smallint over_no  text user_id  text bucket  text status  int points }
  leaderboard { text match_id PK  text user_id PK  int points  int correct  int close_calls  int played }
  over_results { text match_id PK  int game PK  smallint innings PK  smallint over_no PK  int runs  text bucket }
  chat_messages { text id PK  text match_id  text user_id  text text  timestamptz created_at }
  innings_summaries { text match_id PK  int game PK  smallint innings PK  text summary  jsonb highlights }
```

Also `moderation_log`, `push_subscriptions` and `kv` (VAPID keys). Key constraints:

| Rule | Enforced by |
|---|---|
| Balls are gap-free and ordered | `PRIMARY KEY (match_id, seq)`, single leader |
| One prediction per fan per over | `UNIQUE (match_id, game, innings, over_no, user_id)` → 409 `ALREADY_PREDICTED` |
| Locked when the over starts | Conditional `INSERT … WHERE NOT EXISTS (ball in that over)` → 409 `PREDICTION_LOCKED`; scoring also voids any prediction created after the over's first ball (belt and braces against the race) |
| Scored exactly once | `UPDATE … WHERE status = 'pending'` inside a CTE that also upserts the leaderboard, so the update is idempotent |
| Overs = legal balls only | Wides and no-balls don't increment `legalBalls`; snapshot `overs` comes from legal balls |

The demo match `demo` loops forever: when a game ends the next one starts on the next tick (new fixture, same match id, `seq` keeps increasing), so the "≥ 1 ball every 3 s" guarantee holds across games. `over` is a **0-based** over index everywhere (ball messages, predictions, DB), and the UI shows it 1-based.

## 5. AI design: grounded by construction

| Feature | Inputs the model sees | Guardrails | Fallback |
|---|---|---|---|
| Commentary (M6a) | One ball's facts only (bowler, batter, outcome, score after); in `over` mode one call carries the over's 6+ balls and each returned line is checked against *its own* ball | Single line ≤ 220 chars; **every number must exist in that ball's facts**; any known player not in the facts → reject | Deterministic template line, published instantly for every ball (always grounded) |
| Ask the match (M6b) | A computed fact sheet (scorecards, leaders, partnerships, last balls) | Intent router answers common questions with exact computed values; LLM only for the long tail, JSON `{answerable, answer}`, **number check against the fact sheet**, temperature 0, question passed as data | Refusal that says what *can* be asked |
| Moderation (M5) | The message | Rules layer first (< 1 ms; leetspeak, spacing tricks, Hinglish, threats, links); LLM classifier second | Rules verdict (fail-open on the LLM layer only) |
| Innings summary (G2) | The innings fact sheet + 3 pre-computed highlights | Number check | Deterministic summary |

Never blocking the feed: commentary runs after the ball is already broadcast, as a separate `commentary` event: a template line instantly, then an AI rewrite of the whole over when it ends. LLM calls have hard timeouts and per-purpose token buckets. Several API keys are rotated round-robin; a 429 cools that key down for that model until its reset and the same request moves to the next key; a 401 disables the key. Providers limit each model separately, so when the larger model runs out Ask drops to the smaller one instead of going dark. The remaining daily quota is read from the rate-limit headers, and commentary may not touch the last `LLM_COMMENTARY_RESERVE` requests, so Ask and moderation keep working when the day's budget runs low. Commentary and innings summaries only spend budget while someone is watching (presence > 0): the match never stops, so summaries alone would be about 288 requests a day. An innings that ended with nobody there gets a computed summary, upgraded by AI within an over of the first fan arriving.

## 6. What breaks first at 100,000 fans

| Order | Bottleneck | Why | Mitigation (status) |
|---|---|---|---|
| 1 | **Reconnect storm** after a deploy or network blip | 100k sockets reconnect at once, each asking for a replay | Jittered exponential backoff (done); replay served from the in-memory ring, not Postgres (done); graceful drain on SIGTERM (done); next: stagger connection acceptance per instance |
| 2 | **Single-instance socket count / memory** | ~10–30 KB per socket plus send buffers; one Node process tops out around 20–50k | Horizontal scale over Redis pub/sub (done, G1); `MAX_WS_CLIENTS` back-pressure 503 (done); slow-consumer eviction (done) |
| 3 | **Chat volume** | 5 msgs / 10 s × 100k fans is far beyond readable, and LLM moderation per message is expensive | Rules-first moderation (done); next: sharded rooms ("sections"), slow mode, sampling the chat feed per client, moderation via a cheap classifier model |
| 4 | **Prediction scoring burst** at over end | 100k rows graded in one statement | Indexed, single atomic CTE (done); next: batch by user range or move the leaderboard to a Redis sorted set (`ZINCRBY`) |
| 5 | **LLM rate limits** | A free Groq organisation allows about 100 requests/day per model, shared by all its keys | Commentary cost doesn't grow with viewers (one call per over, fan-out is just bytes); no AI spend without viewers, fallback to the second model, quota reserve for Ask/moderation, rules first; next: cache Ask answers per (question, seq), a paid tier for per-ball mode |
| 6 | Postgres connections | Every instance holds a pool | Small pools (10); hubs never query per message; next: PgBouncer |

The broadcast itself is cheap: one serialised string per ball, about 1 KB × 100k = 100 MB/s for 50 ms, every 2.5 s, spread across instances.

## 7. Trade-offs

| Decision | Why | Cost |
|---|---|---|
| One Node service for API + WS + static web | One live link, same-origin WebSocket, simple free-tier deploy | Scaling web and API independently needs a split later |
| Raw `ws` instead of Socket.IO | Exactly the contract (`type`, `seq`), less overhead per message, easy load testing | Own reconnect/replay logic (that is the point of M3) |
| Postgres + PGlite fallback | Production-grade constraints; zero-setup dev and fast in-process tests on the same SQL | PGlite is single-connection (tests only) |
| Server-authored `seq`, single leader | Total order is trivial; replay is a range query | Leader failover takes up to ~10 s (lock TTL) |
| Rules before LLM (Ask, moderation) | Exact answers, no hallucination, works without a key, saves quota | Rules need maintenance for new intents |
| Numbers-must-exist guardrail | Simple, auditable, catches invented stats | Can reject a correct answer that derives a new number (we prefer refusal) |
| Shared `shared/cricket.ts` for server and client | Scorecard maths tested once, identical on both sides | Client recomputes the card on each ball (cheap: < 300 balls) |
| Fictional teams and players | No real player's stats are invented by the simulator | Less familiar to fans |

## 8. Security

- bcrypt (cost 10) passwords, HS256 JWT (7 days); the user and **role are re-read from the DB on every request**, so role changes apply immediately.
- Admin is seeded from env, never from a client flag. `/simulate` is 401 without a token and 403 for fans.
- zod validation on every body; 16 KB JSON limit; WebSocket `maxPayload` 4 KB.
- Rate limits: chat 5 / 10 s per user (sliding window, Redis-backed when scaled), Ask 15 / min, login 20 / min, signup 10 / min.
- Helmet CSP (`script-src 'self'`), no secrets in the repo (`.env` is git-ignored; `render.yaml` uses `sync: false` / `generateValue`).
