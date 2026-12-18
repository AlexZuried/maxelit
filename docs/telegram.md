# Telegram — deploying Maxelit as a Mini App

Step-by-step guide to running Maxelit inside Telegram: the Mini App shell, the
bot's backend on **Telegram serverless** (announced Dec 8, 2026), and the
**Turso** database that backend fetches from. Nothing here needs an
always-on server.

Companion docs: `docs/turso.md` (create + load the database), `docs/DEPLOYMENT.md`
(web plane on Cloudflare Pages / GitHub Pages).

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
│  WEB PLANE           │     ┌────────────────┐
│ Cloudflare Pages /   │     │     TURSO      │◄── small web backend
│ GitHub Pages (static)│────►│ single source  │    (same endpoint
│ wrangler.toml ready  │     │    of truth    │     contract, later)
└──────────────────────┘     └────────────────┘
        │                          ▲
        └── question CONTENT:      │ bank tables (papers, questions)
            data/banks/*.json —    │ user tables (users, attempts,
            static shards first,   │ bookmarks, results, streak_days)
            Turso read fallback
            (js/data.js tursoSourceFor)
```

What runs where:

| Data | Lives on | Served by |
| --- | --- | --- |
| Question corpus (31,342 Qs) | Static shards on Pages + bank tables in Turso | Frontend reads shards directly; Turso read-only token as fallback (`tursoSourceFor`) — handlers never proxy content |
| Users | Turso `users` | Serverless (and later the web backend) |
| Attempts, bookmarks, results, streak days | Turso (write-mostly, small rows) | Serverless endpoints |
| Bot-local counters (per-chat usage, spam dampers) | Telegram's built-in `schema.js` SQLite | sdk/db |

## Step 1 — BotFather: enable Serverless, get the CLI token

1. Open **@BotFather → your bot → Serverless → turn on**.
2. Copy the **CLI access token** it hands you — `tgcloud` uses it to deploy.
3. Note the bot username; the Mini App URL gets attached to it in step 6.

The bot token itself stays on the platform side — it is never embedded in the
Mini App and never committed. Handlers that need to *send* messages use the
runtime's own `sdk` (e.g. `api.sendMessage`), not a raw token.

## Step 2 — Scaffold the `tgcloud/` folder

```bash
mkdir -p tgcloud && cd tgcloud && npx tgcloud init   # paste the CLI token
```

Layout (as announced Dec 8, 2026 — **all three folders are flat, no
subdirectories**; relative imports must end in `.js` and cannot lead outside
`tgcloud/`):

```
tgcloud/
  handlers/   message handlers (bot commands)
  endpoints/  HTTPS handlers the Mini App invokes
  tasks/      background jobs (reminders)
  schema.js   built-in SQLite table DSL (bot-local state)
  tgcloud.jsonc
```

Runtime surface is exactly two things: the `sdk` (and its submodules) and your
own modules in `tgcloud/`. **No npm packages** — network access via global
`fetch`, which is how the backend talks to Turso (§3/§5).

## Step 3 — Store the tokens in the Telegram server's backend

This is the part that keeps secrets off the client. Configure the Turso
credentials as **tgcloud config secrets** (from the repo root, `tgcloud` folder
initialized):

```bash
npx tgcloud config set TURSO_DATABASE_URL "https://maxelit-<org>.turso.io"
npx tgcloud config set TURSO_AUTH_TOKEN   "<write token from docs/turso.md step 1>"
```

(If your CLI version stores secrets in `tgcloud.jsonc`'s secrets block or via
the BotFather Serverless panel, use that — the requirement is the same: the
values must be readable server-side via `config.get(...)` and must never
appear in the Mini App bundle, in `git`, or in a response body.)

Inside the isolate, every Turso call goes through one zero-dependency client:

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

Why a write token in the backend and nothing in the Mini App:

| Token | Where | Grants |
| --- | --- | --- |
| read-only | `js/turso-config.js` (browser, both planes) | bank tables only |
| write | tgcloud secrets / web backend env only | bank + user tables |

## Step 4 — Verify Telegram identity (initData) before touching Turso

The Mini App sends Telegram's `initData` with every call; the handler verifies
it before any query — **never trust client-sent user ids**:

```
secret   = HMAC_SHA256(key: bot_token,  message: "WebAppData")
expected = HMAC_SHA256(key: secret,     message: data_check_string)
```

- compare the `hash` field with `expected` (constant-time compare)
- reject `auth_date` older than 24 h
- map `initData.user.id` → `users.tg_id` (create the row on first sight — the
  "save them in Turso" upsert; bot-local counters go to `schema.js` SQLite)

Skeleton:

```js
// tgcloud/lib/auth.js
export function verifyInitData(initData) {
  // 1. split initData into pairs, extract 'hash'
  // 2. rebuild data_check_string from the remaining pairs (sorted, \n-joined)
  // 3. secret = HMAC_SHA256(bot_token, "WebAppData")
  // 4. expected = HMAC_SHA256(secret, data_check_string)
  // 5. constant-time compare; throw on mismatch or auth_date > 24 h
  // returns { id, name, ... }
}
```

## Step 5 — Endpoints: Mini App ⇄ serverless ⇄ Turso

Mini Apps invoke `endpoints/` through the Telegram client itself —
`Telegram.WebApp.Serverless.call(endpoint, payload)` — so there is no public
HTTPS URL to protect and the call is bound to the user's Telegram session (the
handler still verifies `initData` inside, per §4).

Contract (identical for the Telegram serverless backend and the later web
backend, so the Mini App frontend only swaps its base URL when the web backend
arrives):

```
POST /attempts    { attempts: [{uid, exam, subject, chapter, correct, mode, ts}] }  → { saved: n }
GET  /streak                                                                     → { streak: n, days: [...] }
GET  /bookmarks                                                                  → { uids: [...] }
POST /bookmarks/toggle { uid }                                                   → { on: bool }
POST /results        { testId, title, score, maxScore, durationS, ts }           → { ok: true }
GET  /summary            (dashboard aggregates)                                  → { totals, bySubject, byChapter, recent: [...] }
```

Reference implementation (`attempts` — one round trip, idempotent):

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

Reminders are **tasks**, not a ticking server:

```js
// tgcloud/tasks/daily-reminder.js  (advisory only - at-most-once, no retries)
import { api } from 'sdk';
export default async function (input) {
  await api.sendMessage({ chat_id: input.chatId, text: input.text });
}
```

Recurring (preferred, Dec 8 2026) — declare in `tgcloud.jsonc` and deploy with
the code:

```jsonc
"schedules": { "morning-digest": { "task": "daily-reminder",
              "cron": "0 6 * * *", "input": { "text": "Daily set is live" } } }
```

One-shot alternative (24 h horizon — re-arm daily from a handler):
`await tasks.enqueue('daily-reminder', {...}, { delay: 86400 - elapsed })`.

## Step 6 — Point the Mini App at the frontend

Two options, both need no rebuild of the frontend:

1. **Telegram's own Mini App hosting** (Oct 6, 2026) — zero extra infra.
2. **The existing static site** — the GitHub Pages domain or the Cloudflare
   Pages domain from `wrangler.toml`.

In BotFather, set the bot's Menu Button / Mini App URL accordingly. Then add a
tiny `tg-bridge.js` to the frontend that (a) reads
`window.Telegram.WebApp.initData`, (b) swaps `MX.Auth`'s localStorage store for
the §5 endpoint contract via
`Telegram.WebApp.Serverless.call('attempts', { attempts: batch })`-shaped
calls, and (c) keeps every existing page working unchanged.

## Step 7 — Deploy and verify

```bash
npx tgcloud push       # deploy code
npx tgcloud migrate    # apply schema.js to the built-in SQLite
```

Checklist:

| Check | Expected |
| --- | --- |
| Open the Mini App from the bot menu | practice / daily / bookmarks render from static shards |
| Answer a question, reopen dashboard | attempt persisted (row in `attempts`), streak day upserted |
| Crafted/forged initData in a manual fetch | handler rejects (HMAC mismatch / stale auth_date) |
| `attempts` duplicate replay (same ts) | no duplicate row (WHERE NOT EXISTS guard) |
| Daily reminder schedule | fires at the cron time, no duplicate on missed ticks |

## Resource rules (why this stays cheap)

1. **Zero always-on compute.** Telegram isolates scale to zero with ~ms cold
   starts; Pages is free static hosting; the future web backend can be the
   smallest instance any host offers.
2. **Content never touches the backend.** A 5-question daily set is computed
   *client-side* by `seededPick(bank, 5, 'daily-' + todayStr())` — the backend
   records the attempt, it does not serve the question. DB reads per question:
   **zero**.
3. **One round trip per user action.** Attempt writes go as one Turso
   `/v2/pipeline` batch (insert attempt + upsert streak day), not N queries.
4. **Small rows only.** Turso stores user events (bytes-scale), not corpus
   (megabytes-scale) — keeps the free tier healthy and restores fast.
5. **No polling.** Reminders come from `tasks`/`schedules`.
6. **Hot reads collapse into the runtime's `cache` store** (ephemeral,
   read-through) for leaderboards/streak summaries; durable `kv` holds
   per-chat settings. Neither replaces Turso for user data.

Constraints that shape the code (Dec 8, 2026 spec):

| Constraint | Consequence for Maxelit |
| --- | --- |
| No foreign keys | App-level integrity; `user_id`/`uid` strings, consistent with the web schema |
| No npm / no Node built-in SQL client | Turso over HTTP pipeline with `fetch` (§3) |
| Tasks at-most-once, no retries | Reminders are advisory; writes are idempotent (client ts keys) |
| Flat folders | Prefix naming: `endpoint-attempts.js`, `task-daily-reminder.js` style |
| 24 h task horizon | Recurring jobs use the `schedules` cron block |
| `cache` ephemeral, `kv` durable | `kv` = per-chat settings; `cache` fronts TTL reads |
| No published CPU/memory quotas | Keep handlers small (one batch, one reply) |

## Rollout order

| Phase | Ships | Notes |
| --- | --- | --- |
| 1 | Mini App: practice + daily + bookmarks against the existing static shards; attempts/bookmarks/results → serverless → Turso | No web backend needed; streaks work on day one |
| 2 | `tasks/` reminders, leaderboard read endpoint | Idempotent, advisory |
| 3 | Web backend with the same contract, `users` rows linked `tg_id ↔ email` | Web + Telegram share one progress file |

Deliberately **not** moved to any backend: corpus regeneration (GitHub
Actions), `admin.html` tooling, question content delivery (static shards stay
the primary source; Turso is the fallback/sync copy).
