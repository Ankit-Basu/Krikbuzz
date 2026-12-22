# Deploying Krikbuzz Live (free, stays up until 31 Jan)

```
fans ──https / wss──▶ Render web service (Docker, Singapore, free)
                       │  API + WebSocket hub + simulator + built web app
                       ├──▶ Supabase Postgres (free, Singapore)
                       └──▶ Groq (gpt-oss models, keys rotated)
optional: Vercel (web app only) ──▶ same Render API/WebSocket
optional: UptimeRobot ──▶ /api/health every 5 min
```

Total cost: ₹0. Time: about 30 minutes, most of it waiting for the first build.

## Which database, and why not Neon

The demo match writes a ball every 2.5 s, so the database never goes idle.

| Free Postgres | Limit that matters here | Lasts until 31 Jan? |
|---|---|---|
| **Supabase** (recommended) | 500 MB storage, 5 GB egress/month, pauses only after 7 days *without* activity | ✅ never idle, so never paused; retention keeps storage small |
| Neon | 100 CU-hours/month; always-on needs about 186 | ❌ compute runs out around mid-January |
| Render Postgres | expires 30 days after creation | ❌ |

The app keeps the balls of the last 4 games (`RETAIN_GAMES`), under 3 hours of play and a few MB. It also caches hot reads to stay well inside the egress allowance.

---

## 1. Supabase (database), 5 min

1. Go to **supabase.com** → *Start your project* → sign in with GitHub.
2. **New project**: name `krikbuzz`, generate a database password (letters and digits only, so it needs no URL escaping) and save it in your password manager. Region **Southeast Asia (Singapore)**, plan **Free**. Create.
3. When it's ready, click **Connect** (top bar) → **Connection string** → type **URI** → method **Session pooler**.
   Use the *session pooler*: it's IPv4, and Render can't reach Supabase's IPv6-only direct host.
4. Copy it and put your password in place of `[YOUR-PASSWORD]`. It looks like:
   `postgresql://postgres.abcdefghijkl:YOURPASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`

That's it: the server creates its tables on first boot.

<details><summary>Using Neon anyway</summary>

neon.tech → New project → region **AWS Asia Pacific (Singapore)** → *Connection details* → copy the **direct** (not pooled) string with `?sslmode=require`. Expect the free compute allowance to run out in mid-January for an always-on match.
</details>

## 2. Render (the app), 10 min plus the first build

1. Go to **render.com** → sign up with **GitHub** → allow access to `Ankit-Basu/Krikbuzz` (a private repo is fine).
2. **New + → Blueprint** → pick the repo. Render reads `render.yaml`: one **free Docker web service** called `krikbuzz-live` in **Singapore**, health check `/api/health`.
3. Fill in the secret values it asks for:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | the Supabase session-pooler URI from step 1 |
   | `ADMIN_PASSWORD` | choose one; it goes in the README as the admin test login |
   | `DEMO_FAN_PASSWORD` | choose one; the fan test login |
   | `LLM_API_KEYS` | your Groq keys, comma-separated, no spaces: `gsk_a,gsk_b,gsk_c` |
   | `REDIS_URL`, `CORS_ORIGINS` | leave empty |

   `JWT_SECRET` is generated for you. The remaining values come from the blueprint.
4. **Apply**. The first Docker build takes about 5 to 8 minutes. In **Logs**, wait for:
   ```
   [krikbuzz] … listening on :10000
   [krikbuzz] db=postgres bus=local llm=groq simulator=on
   [krikbuzz] keep-alive pinging https://krikbuzz-live.onrender.com every 10 min
   ```
5. Your link is `https://krikbuzz-live.onrender.com`, or with a suffix if the name is taken. This project's deploy is **https://krikbuzz-live-b6if.onrender.com**; swap it into the commands below.

**Check it:**
```bash
curl https://krikbuzz-live.onrender.com/api/health          # {"status":"ok"}
curl "https://krikbuzz-live.onrender.com/api/matches/demo/balls?since=0"
npm run loadtest -- --url https://krikbuzz-live.onrender.com --clients 50 --seconds 30
```
Then open `/match/demo` in an **incognito window** and log in as the admin.

**Why it stays up:** free Render services sleep after 15 minutes without inbound traffic. The server pings its own public URL every 10 minutes (`RENDER_EXTERNAL_URL`), so it never sleeps. Free plans get **750 instance-hours a month per workspace**; one always-on service uses 744 in January, so don't run a second free service in the same workspace. Every push to `main` redeploys automatically.

<details><summary>Without the blueprint</summary>

New + → **Web Service** → the repo → Language **Docker** → Region **Singapore** → Instance type **Free** → Advanced: Health Check Path `/api/health` → add the environment variables from the table above plus `NODE_ENV=production`, `JWT_SECRET=<long random string>`, `LLM_PROVIDER=groq`, `PG_POOL_MAX=5`.
</details>

## 3. Vercel (optional copy of the web app)

The Render URL already serves the whole app (web, API and WebSocket on one origin), and that's the link to submit. There is also a copy of the **web app** at **https://krikbuzz-live-ab.vercel.app**, which talks to the same Render API and WebSocket, so both show the same match.

Don't submit the Vercel link: `/ws` doesn't work on it. Vercel's rewrites pass plain requests on to Render but drop the WebSocket upgrade (tested 22 Dec 2026: 404 instead of 101), so the page opens its socket straight to Render and a client pointed at `wss://…vercel.app/ws` can't connect.

To set it up again:

1. **vercel.com** → *Add New → Project* → import `Ankit-Basu/Krikbuzz`. Leave Framework as **Other**; `vercel.json` sets the build and the Render address the app talks to. If your Render address differs, change it in `vercel.json` (two places).
2. **Deploy**.
3. Put every address Vercel gives you in `CORS_ORIGINS` in `render.yaml` and push (one `*` may stand for the changing part of a preview address). An address that isn't listed loads the page but gets no data. Every push to `main` then redeploys both.

## 4. UptimeRobot (optional, 2 min)

uptimerobot.com → *Add New Monitor* → HTTP(s) → URL `https://krikbuzz-live.onrender.com/api/health` → interval 5 minutes. It's a second keep-alive, and it emails you if the site ever goes down before 31 Jan.

## 5. Before you submit

1. **Make the repo public:** GitHub → Settings → General → *Danger Zone* → Change visibility → Public. No secrets are in the history (`.env` is git-ignored; keys live only in Render).
2. Check that the live link and the test logins in `README.md` work in an incognito window.
3. Keep committing on later days (the checklist wants commits across the week).
4. Submission form:
   - **GitHub repo:** `https://github.com/Ankit-Basu/Krikbuzz`
   - **Live link:** your Render URL
   - **What you built, in 3 lines:** the blurb at the top of `README.md` (477 characters, limit 600)

## What to watch until 31 Jan

| Thing | Where | What happens at the limit |
|---|---|---|
| Groq daily quota (about 100 requests/day per key on the free tier) | `GET /api/status` → `llm.keys[].remainingToday` | Commentary falls back to grounded template lines; Ask and moderation keep a reserved slice (`LLM_COMMENTARY_RESERVE`) and then fall back to rules |
| Supabase storage | Supabase → Reports | Retention keeps the last 4 games; lower `RETAIN_GAMES` if needed |
| **Render data out** | Render → Billing | 5 GB a month. Without a payment method, going over **suspends the service until the next month**. A client that asks for the whole history (`since=0`) gets every kept ball, which is why only 4 games are kept. Don't leave load tests running |
| Render hours | Render → Billing | 744 of 750 used in a 31-day month, so one service only |

## Scaling demo (G1), local only

Needs Docker Desktop running:
```bash
LLM_API_KEYS=gsk_a,gsk_b docker compose up --build   # 2 app instances + Redis + Postgres behind nginx → http://localhost:8080
docker compose stop app1                             # app2 takes over the simulator within ~10 s
```
