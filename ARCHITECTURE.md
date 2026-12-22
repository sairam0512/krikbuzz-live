# Krikbuzz Live — System Architecture

## 1. High-Level Architecture

```mermaid
flowchart LR
    subgraph Clients["Mobile & Web PWA Clients"]
        UI["React + Tailwind PWA\n(Scoreboard, Feed, Predict, Chat, Voice Ask)"]
        SW["Service Worker (sw.js)\nOffline Scorecard + Wicket Alerts"]
    end

    LB["Nginx / Cloud Edge\n(HTTP + WebSocket Upgrade)"]

    subgraph AppTier["Stateless Node.js Instances (G1 Horizontal Scale)"]
        App1["Instance 1\nExpress REST + WS Hub + Ball Simulator"]
        App2["Instance 2\nExpress REST + WS Hub"]
    end

    subgraph DataTier["State & Real-Time Backbone"]
        Redis["Redis Pub/Sub & Rate-Limit Store\n(In-memory fallback in single-node mode)"]
        DB["PostgreSQL (Prod) / SQLite WAL (Local)\nUsers, Matches, Balls, Predictions, Chat, Summaries"]
    end

    LLM["External LLM Provider\n(Gemini / Groq / OpenRouter / OpenAI)\nAsync Commentary · Grounded Q&A · Moderation"]

    UI <-->|"REST /api/* & WS /ws?matchId&since"| LB
    UI <--> SW
    LB --> App1
    LB --> App2
    App1 <-->|"match:demo events"| Redis
    App2 <-->|"match:demo events"| Redis
    App1 <--> DB
    App2 <--> DB
    App1 -.->|"Async non-blocking"| LLM
    App2 -.->|"Q&A & Moderation"| LLM
```

---

## 2. Data Model

All tables are defined in `server/db/schema.js` and run identically on **PostgreSQL** (`DATABASE_URL`) and **SQLite WAL** (`node:sqlite` fallback):

| Table | Purpose | Key Constraints & Indexes |
|---|---|---|
| `users` | Registered fans & seeded admins | `UNIQUE(email)`, `role IN ('fan', 'admin')`, `scrypt` salted hashes |
| `matches` | Match metadata, active cycle, innings, target, `latest_seq` | `PRIMARY KEY(id)` (always includes `demo`) |
| `balls` | Immutable append-only ball-by-ball event log | `UNIQUE(match_id, seq)`, `INDEX(match_id, seq)`, `INDEX(match_id, cycle, innings, over_num)` |
| `predictions` | Over run-bucket predictions (`0-5`, `6-10`, `11+`) and scored points | `UNIQUE(match_id, cycle, user_id, innings, over_num)` prevents double predictions at DB level |
| `chat_messages` | Moderated fan chat messages per match | `INDEX(match_id, id)` |
| `innings_summaries` | AI innings summaries + 3 grounded highlights (G2) | `UNIQUE(match_id, cycle, innings)` |

---

## 3. How Reconnect Catch-Up Works Without Missing a Ball (M3)

A naive reconnect handler that queries `SELECT * FROM balls WHERE seq > since` and *then* subscribes to live events has a race condition: any ball bowled **during** the DB query is lost.

`server/services/wsHub.js` eliminates this race using a **per-socket replay buffer**:

1. Client connects to `/ws?matchId=demo&since=42`.
2. Socket joins the match room immediately with `replaying = true`, `lastSentSeq = 42`, and `buffer = []`.
3. While the async DB query `SELECT * FROM balls WHERE match_id = 'demo' AND seq > 42 ORDER BY seq ASC` runs, any live events published to the room are queued in `client.buffer`.
4. All replayed rows are sent in strict ascending `seq` order, advancing `client.lastSentSeq`.
5. `client.buffer` is drained in order; any event with `seq <= client.lastSentSeq` is skipped (zero duplicates).
6. `client.replaying` flips to `false` and the client receives direct pre-serialized live broadcasts in `<10ms`.

### Monotonic `seq` Across Infinite Demo Loops
When the always-live `demo` match finishes Innings 2 and loops into a new cycle, `current_cycle` increments (`1 -> 2 -> 3...`) and the scoreboard resets to `0/0 (0.0)`, **while `seq` continues monotonically forever** (`60 -> 61 -> 62...`).

---

## 4. How We Stop the AI from Inventing Stats (M6)

1. **Ball Commentary (M6a):** Persists and broadcasts the ball immediately (<10ms) with a deterministic template line so LLM latency never blocks the live feed. An async worker sends ONLY that single ball's structured JSON to the LLM, updates the DB row, and pushes a `type: "commentary"` patch event.
2. **Ask the Match (M6b):** Computes verified aggregates directly from stored `balls` rows (`computeMatchScorecard`), runs an explicit out-of-scope refusal guardrail (weather, ticket prices, career records, predictions, DRS speeds), passes ONLY verified JSON facts at `temperature: 0.1` to the LLM, and includes a deterministic stats fallback that refuses unknown queries.
3. **Chat Moderation (M5):** Runs a fast local profanity/leetspeak/abuse guardrail + optional LLM classifier (1.8s timeout). Flagged text returns **HTTP 422** before storage or broadcast, without consuming rate-limit quota.

---

## 5. Key Trade-Offs

* **Single-origin deployment (Express serving REST + WS + built React SPA):** Zero CORS complexity and guarantees automated contract/WS tests work on one live URL.
* **Dual SQLite (`node:sqlite`) + PostgreSQL (`pg`) adapter:** Instant local startup and fast `:memory:` test runs with full PostgreSQL readiness in production/Docker.
* **Single simulator owner (`DISABLE_SIMULATOR=true` on replicas):** Prevents duplicate balls in multi-instance deployments; in production, this would use a Redis distributed leader lease (`SET ... NX PX`) for automatic failover.

---

## 6. What Breaks First at 100,000 Concurrent Fans?

1. **Single-node WebSocket fan-out & file descriptors (~10k–25k sockets/node):** OS `ulimit -n`, RAM (~30–50 KB/socket = 3–5 GB), and event-loop serialization saturate. **Fix:** Horizontally shard WS gateways across 10–20 nodes behind an L4 load balancer subscribed to Redis Pub/Sub or NATS.
2. **Reconnect "Thundering Herd" on PostgreSQL (`balls?since=`):** 30k simultaneous reconnects after a mobile network drop overwhelm DB connections/CPU. **Fix:** Serve recent ball replay from a Redis Sorted Set (`ZRANGEBYSCORE`) and cache the serialized match snapshot in Redis/CDN.
3. **Client HTTP scorecard refresh on every ball:** 100k clients calling `GET /api/matches/demo` every 2.5s creates 40k RPS. **Fix:** Embed compact batter/bowler delta updates inside the WS ball frame so clients update state purely in memory.
4. **External LLM rate limits & cost:** Thousands of chat/Q&A requests hit provider RPM limits. **Fix:** Use local fast moderation models, cache common Q&A answers keyed by `(matchId, latestSeq)`, and generate commentary once centrally per ball.
