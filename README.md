# Krikbuzz Live — Real-Time Cricket Match Centre with AI

**Krikbuzz Live** is a mobile-first, real-time cricket match centre engineered for instant ball-by-ball WebSocket fan-out (<1s), lossless reconnect catch-up (`?since=<seq>`), live over predictions with automated leaderboard scoring, AI-moderated & rate-limited fan chat, and strictly grounded AI commentary & match Q&A.

Built for **India AI Open — Round 2 (Full Stack Developer · Build)**.

---

## Quick Start (Local)

### Prerequisites
* **Node.js >= 22.0.0** (uses built-in `node:sqlite` for zero-config persistent local storage, or PostgreSQL when `DATABASE_URL` is set)
* **npm >= 10**

### 1. Configure Environment
```bash
cp .env.example .env
```
*(Works out of the box with zero external services! Optionally add `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY` for live LLM commentary, moderation, and Q&A, plus `DATABASE_URL` / `REDIS_URL` for Postgres + Redis scaling.)*

### 2. Install Dependencies & Build Client
```bash
npm run install:all
npm run build
```

### 3. Run the Live Server
```bash
npm start
```
Open **http://localhost:3000** in your browser (or an incognito window). The always-live `demo` match starts automatically and bowls at least one ball every **2.5 seconds**, looping forever with strictly increasing `seq`.

### 4. Run Automated Tests
```bash
# Unit + full API/WS contract tests
npm test

# 50-concurrent-client <1s WebSocket fan-out & reconnect replay load test
npm run test:load

# Everything together
npm run test:all
```

### 5. Multi-Instance Scaling with Redis Pub/Sub + PostgreSQL (G1)
```bash
docker compose up --build
```
Boots **PostgreSQL + Redis + 2 Krikbuzz Live instances (`app1`, `app2`) behind Nginx** on `http://localhost:3000`. `app1` runs the ball simulator and publishes every ball to Redis; both `app1` and `app2` fan it out immediately to their connected WebSocket clients.

---

## Test Logins (Seeded Automatically)

| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Admin** | `admin@krikbuzz.live` | `Admin@1234` | Full fan features + `POST /api/matches/:id/simulate` & Admin Match Control bar |
| **Fan** | `fan@krikbuzz.live` | `Fan@1234` | Predictions, leaderboard, moderated fan chat, Ask the Match (cannot simulate) |

You can also create new fan accounts via the UI or `POST /api/auth/signup` (public signup always enforces role `fan` server-side).

---

## Required API & WebSocket Contract

| Method / Protocol | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Returns `{ "status": "ok", ... }` |
| `POST` | `/api/auth/signup` | `{ email, password, name }` → `201 { token, user }` |
| `POST` | `/api/auth/login` | `{ email, password }` → `200 { token, user }` |
| `GET` | `/api/matches` | Lists matches including always-live `demo` match |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` with every ball after `seq` in ascending order |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Replays missed balls (`seq > since`) in order before live balls; every ball has `"type": "ball"` and strictly increasing integer `"seq"` |
| `POST` | `/api/matches/:id/predictions` | Auth required: `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). Locks once over starts; 1 per fan per over |
| `GET` | `/api/matches/:id/leaderboard` | Live ranked prediction leaderboard (10 pts exact, 3 pts adjacent) |
| `POST` | `/api/matches/:id/chat` | Auth required: `{ text }`. AI moderation (`422` on abuse) + sliding-window rate limit (5 msgs/10s → `429`) |
| `POST` | `/api/matches/:id/ask` | `{ question }` → `{ answer }`. Strictly grounded in DB stats; refuses unanswerable questions |
| `POST` | `/api/matches/:id/simulate` | Admin only (`401`/`403` otherwise): emits next or custom ball immediately |

---

## Feature Status Matrix

| ID | Requirement | Status | Implementation Notes |
|---|---|---|---|
| **M1** | Auth & server-side roles (`fan` / `admin`) | Complete | `scrypt` salted password hashing, HMAC-SHA256 Bearer JWT, DB-verified role middleware |
| **M2** | Sequenced live feed & exact scorecard | Complete | Monotonic `seq`, legal-ball-only overs (`0.1`..`1.0`), CRR/RRR, batting/bowling/extras tables |
| **M3** | <1s WebSocket fan-out + lossless reconnect replay | Complete | Buffered replay-before-live algorithm in `server/services/wsHub.js`; verified with 50-client load test |
| **M4** | Predictions, locking, deduplication & leaderboard | Complete | Server-side over-start lock, DB `UNIQUE` constraint, auto-scored after every over (10 / 3 / 0 pts) |
| **M5** | Realtime fan chat, 5/10s rate limit, AI moderation (422) | Complete | Two-tier moderation (local guardrail + LLM) returning HTTP 422, sliding-window limiter (HTTP 429) |
| **M6** | Non-blocking AI commentary + grounded "Ask the match" | Complete | Instant broadcast + async LLM commentary upgrade; DB-fact-grounded Q&A with explicit refusal guardrails |
| **M7** | Mobile-first UI, states, a11y | Complete | Responsive Tailwind PWA, bottom nav on mobile, loading/empty/error/offline states, ARIA tabs & live regions |
| **G1** | Scale WebSocket hub across 2 instances (Redis pub/sub) | Complete | `PubSubBus` via `ioredis` + `docker-compose.yml` (`app1`, `app2`, Postgres, Redis, Nginx) |
| **G2** | AI innings summary with 3 highlights | Complete | Auto-generated on innings completion, stored in `innings_summaries`, broadcast live over WS |
| **Bonus 1** | Push notifications for wickets | Complete | Header toggle using Notifications API + Service Worker `showNotification` + live wicket banner |
| **Bonus 2** | Offline scorecard PWA | Complete | `manifest.webmanifest`, `sw.js` network-first `/api/matches` cache + `localStorage` snapshot |
| **Bonus 3** | Voice "Ask the match" | Complete | Web Speech API mic input (`SpeechRecognition`) + optional spoken answer (`speechSynthesis`) |

---

## Deploying Live (Render / Railway / Fly.io)

Because the Express server serves both the REST/WS backend and the built React PWA from a **single origin**, deployment requires just one Web Service:

1. Push this repository to a **public GitHub repo** created after 21 Dec, 12 AM.
2. On **Render**, click **New → Blueprint** (uses `render.yaml`) or **New → Web Service**:
   * **Runtime:** Node (Node 22+) or Docker (uses `Dockerfile`)
   * **Build Command:** `npm install && npm --prefix client install && npm run build`
   * **Start Command:** `npm start`
   * **Env Vars:** Set `JWT_SECRET`, optionally `DATABASE_URL` (e.g., Neon/Supabase Postgres), `REDIS_URL` (e.g., Upstash Redis), and `GEMINI_API_KEY` or `GROQ_API_KEY`.
3. Verify `https://<your-live-url>/api/health` returns `{"status":"ok",...}` and open the link in an incognito window.

---

## AI Usage Log

* **Tools used:** Antigravity AI coding assistant.
* **Where AI helped:** Scaffolding the Express + `ws` backend, React/Tailwind mobile-first PWA components, SQLite/PostgreSQL dual-dialect query adapter, and unit/contract/load test suites.
* **What I verified & engineered carefully:**
  * Monotonic `seq` across infinite demo match cycles so reconnecting clients never see sequence resets.
  * Per-socket replay buffer in `wsHub.js` so live balls arriving during an async DB replay query are never dropped, reordered, or duplicated.
  * Cricket scoring edge cases (wides/no-balls excluded from legal overs, wides excluded from batter balls faced, run-outs excluded from bowler wickets).
  * Strict anti-hallucination guardrails in `aiService.js` ensuring "Ask the match" computes ground-truth stats from DB rows and refuses out-of-scope questions.
