# Maxelit on Telegram — serverless backend architecture (planned)

Status: **design, not deployed yet.** This doc pins the target architecture for
running Maxelit inside Telegram (Mini App + bot) with the backend living on
Telegram's serverless runtime and all persistent data in Turso. Nothing here
requires an always-on server.

Companion docs: `docs/DEPLOYMENT.md` (Cloudflare Pages + data-source branch),
`docs/TURSO.md` (current dual-source reads), `scripts/turso/upload.mjs`
(bulk corpus importer, already in the repo).

---

## 1. What Telegram Serverless Bots are (announced Dec 8, 2026)

- Backend code runs as **plain JavaScript modules in V8 isolates on
  Telegram's infrastructure**, next to the Bot API — no servers to rent,
  patch or monitor; scales automatically with the bot.
- Enabled per bot: **BotFather → your bot → Serverless → turn on**. That
  unlocks a CLI access token for the `tgcloud` CLI (`npx tgcloud push`,
  `npx tgcloud migrate`).
- **Built-in SQLite-backed database** declared in `schema.js` (table DSL),
  applied separately with `migrate`. Persist between invocations.
- Layout inside the deployed folder (`tgcloud/`): `handlers/` (message
  handlers), `endpoints/` (HTTPS handlers for Mini Apps), `tasks/`
  (background jobs), `schema.js`. **All three folders are flat — no
  subdirectories.** Relative imports must end in `.js` and cannot lead
  outside `tgcloud/`.
- **Runtime surface is exactly two things:** the `sdk` (and its submodules)
  and your own modules in `tgcloud/`. No npm packages — network access via
  global `fetch`.
- **Tasks** can be scheduled up to **24 hours ahead**, run **at most once,
  with no automatic retries**, survive deploys (a waiting task runs the code
  deployed when it *starts*), and schedule ticks don't pile up (a skipped
  tick is dropped while the previous run is still going).
- **Schedules (Dec 8, 2026):** run a task on a cron expression, declared in
  the `schedules` block of `tgcloud.jsonc` and deployed with the code — the
  natural fit for the daily reminder, with no re-enqueue ladder needed.
- **Cache and KV (Dec 8, 2026):** two key-value stores available to every
  module — an ephemeral `cache` for read-through caching of hot reads, and a
  durable `kv` for per-chat settings. Neither replaces Turso for user data.
- **Mini App hosting + endpoints (Oct 6, 2026):** Telegram can host the Mini
  App itself, and Mini Apps invoke `endpoints/` through
  `Telegram.WebApp.Serverless.call` — no public HTTPS URL to protect, and
  BotFather keeps the webhook in sync with handlers automatically.
- CLI is at **v0.3.0** (adds the `tasks` command).

Constraints that shape the design:

| Constraint | Consequence for Maxelit |
| --- | --- |
| No foreign keys | App-level integrity only; every row carries `user_id`/`uid` strings, consistent with the web schema |
| No npm / no Node built-in SQL client | Talk to Turso over its HTTP pipeline API with `fetch` — same zero-dependency pattern as `scripts/turso/upload.mjs` |
| Tasks at-most-once, no retries | Reminders/notifications are advisory only; never the source of truth. Writes are idempotent (client timestamp keys) |
| Flat folders | Prefix naming: `endpoint-attempts.js`, `task-daily-reminder.js` style |
| 24 h task horizon | Recurring jobs use the `schedules` cron block instead of long-horizon one-shots; one-shot tasks are re-armed daily |
| `cache` ephemeral, `kv` durable | `kv` holds per-chat settings; `cache` fronts TTL reads (leaderboards, streak summaries) — never durable user data |
| No published CPU/memory quotas | Keep handlers small (one batch, one reply); measure before adding features |

## 2. Target architecture — three planes

```
                    ┌─────────────────────────────────────────────┐
                    │                 TELEGRAM PLANE              │
   Telegram user ──►│  Mini App (maxelit frontend, no rebuild)    │
                    │        │  fetch (initData-signed)           │
                    │        ▼                                    │
                    │  Telegram Serverless (V8 isolates)          │
                    │   - auth: verify initData HMAC              │
                    │   - writes: attempts / bookmarks / results  │
                    │   - reads: streaks, history summaries       │
                    │   - tasks: daily reminder, streak nudge     │
                    └───────────────┬─────────────────────────────┘
                                    │ fetch POST /v2/pipeline
┌──────────────────────┐            ▼
│  WEB PLANE           │     ┌────────────────┐        ┌──────────────────┐
│ Cloudflare Pages     │     │     TURSO      │◄───────│ small web backend│
│ (this repo, static)  │────►│  single source │        │ same endpoint    │
│ wrangler.toml ready  │     │    of truth    │        │ contract, JWT    │
└──────────────────────┘     └────────────────┘        └──────────────────┘
        │                          ▲
        └── question CONTENT:      │
            data/banks/*.json      │ bank tables (questions, papers)
            static shards first,   │
            Turso read fallback    │
            (js/data.js tursoSourceFor)
```

**Where each kind of data lives:**

| Data | Lives on | Served by |
| --- | --- | --- |
| Question corpus (31,342+ Qs) | Static shards on Pages + bank tables in Turso | Frontend reads shards directly; Turso via read-only token as fallback (`tursoSourceFor`) — on Telegram the Mini App does the same; handlers never proxy content |
| Users | Turso `users` | Serverless / web backend |
| Attempts, bookmarks, results, streak days | Turso (write-mostly, small rows) | Serverless / web backend |
| Bot-local counters (per-chat usage, cached views) | Telegram's built-in `schema.js` SQLite | sdk/db |

## 3. Why this is the resource-optimized shape

1. **Zero always-on compute.** Telegram isolates scale to zero with ~ms cold
   starts; Cloudflare Pages is free static hosting; the web backend can start
   as the smallest instance any host offers (or a serverless function) because
   every endpoint is a single-stateless-call design.
2. **Content never touches the backend.** A 5-question daily set is computed
   *client-side* by `seededPick(bank, 5, 'daily-' + todayStr())` exactly as the
   web app does today — the backend records the attempt, it does not serve the
   question. DB reads per question: **zero**.
3. **One round trip per user action.** Attempt writes go as one Turso
   `/v2/pipeline` batch (insert attempt + upsert streak day), not N queries.
4. **Small rows only.** Turso stores user events (bytes-scale), not corpus
   (megabytes-scale) — this keeps the free tier healthy and restores fast.
5. **No polling.** Reminders come from Telegram `tasks`/`schedules`, not from
   a server ticking 24/7.
6. **Hot reads collapse into the runtime's own `cache` store.** Leaderboards
   and streak summaries are read-heavy and write-rare — a short-TTL cache in
   front of the Turso read turns N invocations into one query per TTL window.

## 4. Turso data model (no foreign keys anywhere)

```sql
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,          -- 'u_' + id, same shape as web
  tg_id      INTEGER UNIQUE,            -- Telegram user id (null for web-only)
  email      TEXT,                      -- web-only accounts
  name       TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'telegram',  -- 'telegram' | 'web'
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  user_id  TEXT NOT NULL,
  uid      TEXT NOT NULL,              -- question uid (exam/paper/qid)
  exam     TEXT, subject TEXT, chapter TEXT,
  correct  INTEGER NOT NULL,           -- 0 | 1
  mode     TEXT NOT NULL,              -- practice|daily|bookmarks|paper|mock
  ts       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_user_ts      ON attempts(user_id, ts);
CREATE INDEX IF NOT EXISTS idx_attempts_user_chapter ON attempts(user_id, chapter);

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id TEXT NOT NULL,
  uid     TEXT NOT NULL,
  ts      INTEGER NOT NULL,
  PRIMARY KEY (user_id, uid)
);

CREATE TABLE IF NOT EXISTS results (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT NOT NULL,
  test_id   TEXT, title TEXT,
  score     INTEGER NOT NULL, max_score INTEGER NOT NULL,
  duration_s INTEGER, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_results_user_ts ON results(user_id, ts);

CREATE TABLE IF NOT EXISTS streak_days (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,               -- YYYY-MM-DD (user-local)
  PRIMARY KEY (user_id, day)
);
```

Idempotency rule: attempt inserts carry the client `ts`; a duplicate
`(user_id, uid, ts, mode)` is a no-op (check-before-insert inside the same
pipeline batch, or a `WHERE NOT EXISTS` statement). Safe under at-most-once
task semantics and flaky networks.

## 5. Auth (Telegram plane)

The Mini App sends Telegram's `initData` with every call; the handler verifies
it before touching the DB — **never trust client-sent user ids**:

```
secret   = HMAC_SHA256(key: bot_token,  message: "WebAppData")
expected = HMAC_SHA256(key: secret,     message: data_check_string)
```

- compare `hash` field with `expected` (constant-time compare)
- reject `auth_date` older than 24 h
- map `initData.user.id` → `users.tg_id` (create the row on first sight)
- the bot token itself stays in tgcloud config secrets, never in the Mini App

Web plane uses the existing localStorage demo auth until the web backend
lands; then the same `users` table gains `email`-based rows with JWT sessions.

## 6. Turso over HTTP from an isolate (zero dependencies)

```js
// tgcloud/lib/turso.js  (your own module — imports must end in .js)
const URL  = config.get('TURSO_DATABASE_URL');   // platform-configured secret
const TOK  = config.get('TURSO_AUTH_TOKEN');     // WRITE token, server-side only

export async function batch(statements) {
  const res = await fetch(URL + '/v2/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOK, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: statements.map(s => ({ type: 'execute', stmt: s })) })
  });
  if (!res.ok) throw new Error('turso ' + res.status);
  return (await res.json()).results;
}

export const q = (sql, args = []) => ({ sql, args: args.map(v => ({ type: typeof v === 'number' ? 'integer' : 'text', value: String(v) })) });
```

Two tokens policy:

| Token | Where | Grants |
| --- | --- | --- |
| read-only | `js/turso-config.js` (browser, both planes) | bank tables only (Turso privilege separation) |
| write | tgcloud secrets / web backend env only | bank + user tables |

## 7. Endpoint contract (identical for Telegram serverless and web backend)

One contract so the Mini App frontend only swaps its base URL when the web
backend arrives:

```
POST /attempts    { attempts: [{uid, exam, subject, chapter, correct, mode, ts}] }  → { saved: n }
GET  /streak                                                              → { streak: n, days: [...] }
GET  /bookmarks                                                           → { uids: [...] }
POST /bookmarks/toggle { uid }                                            → { on: bool }
POST /results        { testId, title, score, maxScore, durationS, ts }    → { ok: true }
GET  /summary            (dashboard aggregates)                           → { totals, bySubject, byChapter, recent: [...] }
```

Mini Apps invoke endpoints through the Telegram client itself —
`Telegram.WebApp.Serverless.call(endpoint, payload)` — so there is no public
URL to protect and the call is bound to the user's Telegram session (the
handler still verifies `initData` inside). Skeleton:

```js
// tgcloud/endpoints/attempts.js
import { verifyInitData, userFor } from '../lib/auth.js';
import { batch, q } from '../lib/turso.js';

export default async function (req) {
  const tg = verifyInitData(req.headers['x-telegram-init-data']); // throws on bad HMAC
  const user = await userFor(tg);                                  // upsert users row
  const body = await req.json();
  const rows = body.attempts.filter(a => a && a.uid);
  if (!rows.length) return Response.json({ saved: 0 });

  await batch([
    ...rows.map(a => q(
      'INSERT INTO attempts (user_id, uid, exam, subject, chapter, correct, mode, ts) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (' +
      '  SELECT 1 FROM attempts WHERE user_id = ? AND uid = ? AND ts = ? AND mode = ?)',
      [user.id, a.uid, a.exam, a.subject, a.chapter, a.correct ? 1 : 0, a.mode, a.ts,
       user.id, a.uid, a.ts, a.mode])),
    // streak day upsert in the SAME round trip
    q('INSERT INTO streak_days (user_id, day) VALUES (?, ?) ' +
      'ON CONFLICT (user_id, day) DO NOTHING',
      [user.id, new Date().toISOString().slice(0, 10)])
  ]);
  return Response.json({ saved: rows.length });
}
```

```js
// tgcloud/tasks/daily-reminder.js  (advisory only - at-most-once, no retries)
import { api } from 'sdk';
export default async function (input) {
  await api.sendMessage({ chat_id: input.chatId, text: input.text });
}
// Recurring (preferred, Dec 8 2026) - tgcloud.jsonc:
//   "schedules": { "morning-digest": { "task": "daily-reminder",
//                "cron": "0 6 * * *", "input": { "text": "Daily set is live" } } }
// One-shot alternative (24 h horizon - re-arm daily from a handler):
// await tasks.enqueue('daily-reminder', { chatId, text: 'Daily set is live' }, { delay: 86400 - elapsed });
```

Mini App client side (`tg-bridge.js`) — the whole swap of `MX.Auth`'s
localStorage store reduces to calls shaped like:

```js
const res = await Telegram.WebApp.Serverless.call('attempts', { attempts: batch });
```

Bot-local state that does not belong in Turso (per-chat view counters, spam
dampers) goes in `schema.js` SQLite exactly like the announcement's counters
example.

## 8. Deployment checklist (when this goes live)

1. **Turso:** `turso db create maxelit` (or reuse the existing one);
   create a **read-only** token for the browser and a **write** token for the
   backend; run `node scripts/turso/upload.mjs --schema-only` then a full
   upload to get bank tables in place (extends cleanly with the user tables
   above).
2. **BotFather:** open the bot → **Serverless → on** → copy the CLI token.
3. **tgcloud:** `npx tgcloud init` in a `tgcloud/` folder at the repo root
   (flat `handlers/`, `endpoints/`, `tasks/`, `schema.js`), paste the skeletons
   from this doc, configure `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` as
   platform secrets.
4. **Deploy:** `npx tgcloud push && npx tgcloud migrate`.
5. **Mini App:** point the bot's menu button at the frontend — either
   **Telegram's own Mini App hosting** (Oct 6, 2026 entry; zero extra infra)
   or the same static site on GitHub Pages / the Cloudflare Pages domain from
   `wrangler.toml`; add a tiny `tg-bridge.js` that (a) reads
   `window.Telegram.WebApp.initData`, (b) swaps `MX.Auth`'s localStorage store
   for the endpoint contract in §7 via `Telegram.WebApp.Serverless.call`,
   (c) keeps every existing page working.
6. **Web backend (later):** stand up the same §7 contract on any small host
   (Fly/Render/VPS/tiny function), JWT sessions against `users.email`, point
   the web frontend at it via one config value.

## 9. Rollout order

| Phase | Ships | Notes |
| --- | --- | --- |
| 1 | Mini App: practice + daily + bookmarks against the **existing static shards**; attempts/bookmarks/results → Telegram serverless → Turso | No web backend needed yet; streaks work on day one |
| 2 | `tasks/` reminders (daily nudge, streak save), leaderboard read endpoint | Idempotent, advisory |
| 3 | Shared identity: web backend with the same contract, `users` rows linked `tg_id ↔ email`, dashboard reads from Turso | Web + Telegram share one progress file |

Deliberately **not** moved to any backend: corpus regeneration (GitHub
Actions), `admin.html` tooling, question content delivery (static shards stay
the primary source; Turso is the fallback/sync copy).
