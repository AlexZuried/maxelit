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
   Telegram user ──►│  Mini App (tg.html on the Pages domain)     │
                    │        │  Serverless.call (initData-signed) │
                    │        ▼                                    │
                    │  Telegram Serverless (V8 isolates)          │
                    │   - auth: platform-verified initData        │
                    │   - reads: 8-question feed (getQuestions)   │
                    │   - writes: attempts / bookmarks / results  │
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
| Question corpus (31,342 Qs) | Static shards on Pages + bank tables in Turso | Web pages read shards directly (Turso read-only fallback via `tursoSourceFor`); **tg.html fetches 8 per page through `getQuestions`** — the one backend-proxied content path, Telegram-gated |
| Users | Turso `users` | Serverless (upserted on every feed fetch) and later the web backend |
| Attempts, bookmarks, results, streak days | Turso (write-mostly, small rows) | Serverless endpoints |
| Bot-local counters (per-chat usage, spam dampers) | Telegram's built-in `schema.js` SQLite | sdk/db |

## Step 1 — BotFather: enable Serverless, get the CLI token

1. Open **@BotFather → your bot → Serverless → turn on**.
2. Copy the **CLI access token** it hands you — `tgcloud` uses it to deploy
   (form `app<id>:<secret>`; a separate token from the bot's API token).
3. Note the bot username; the Mini App URL gets attached to it in step 7.

The bot token itself stays on the platform side — it is never embedded in the
Mini App and never committed. Handlers that need to *send* messages use the
runtime's own `sdk` (e.g. `api.sendMessage`), not a raw token.

The repo pins the CLI as a devDependency (`package.json` → `@tgcloud/cli
^0.3.0`), so every command below runs as `npx tgcloud <command>`.

## Step 2 — The tgcloud/ scaffold (already committed)

The backend lives at the **repo root** in `tgcloud/` — the folder name the
platform mandates — with `tgcloud.jsonc` next to it. No
`npm create @tgcloud/bot` needed; install the CLI and link your bot:

```bash
npm install          # installs @tgcloud/cli into the project
npx tgcloud login    # paste the CLI token from step 1
```

Layout (`handlers/`, `endpoints/`, `tasks/` flat; only `lib/` may nest —
Dec 8 2026 spec; relative imports must end in `.js` and cannot lead outside
`tgcloud/`):

```
tgcloud/
├─ endpoints/
│  ├─ getQuestions.js   # 8-per-page feed, Telegram-gated   (shipped)
│  └─ getMeta.js        # per-exam question counts          (shipped)
├─ handlers/
│  └─ message.js        # /start + /practice → Mini App web_app button
├─ lib/
│  ├─ turso.js          # zero-dependency Turso /v2/pipeline client
│  ├─ turso-config.js   # credentials — committed EMPTY, filled locally
│  └─ users.js          # Telegram user → Turso `users` upsert
├─ tasks/               # (empty for now — reminders come in phase 2)
└─ schema.js            # bot-local SQLite (app_meta key/value table)
```

Runtime surface is exactly two things: the `sdk` (and its submodules) and
your own modules in `tgcloud/`. **No npm packages** — outbound HTTP goes
through the SDK's `fetch`, which is how the backend talks to Turso (§3/§5).

## Step 3 — Store the tokens in the Telegram server's backend

This is the part that keeps secrets off the client. The runtime has no
`config.get`-style secret store, so the credentials live in one dedicated
module: `tgcloud/lib/turso-config.js` — **committed with empty values**, then
filled locally and kept out of git:

```bash
# 1. fill the two constants (see docs/turso.md §1):
#      TURSO_DATABASE_URL  <- turso db show maxelit --http-url
#      TURSO_AUTH_TOKEN    <- turso db tokens create maxelit  (WRITE token)
$EDITOR tgcloud/lib/turso-config.js

# 2. stop git from ever tracking your local values
git update-index --skip-worktree tgcloud/lib/turso-config.js

# 3. deploy — the filled copy goes to Telegram's servers only
npx tgcloud push
```

Inside the isolate, every Turso call goes through one zero-dependency client
(`tgcloud/lib/turso.js`, shipped): SDK `fetch` → `POST {url}/v2/pipeline`,
with `pipeline()`, `query()`, `execBatch()` and the `q()` statement builder —
the same wire protocol as `js/turso.js` (browser) and
`scripts/turso/upload.mjs` (importer).

Why a write token in the backend and nothing in the Mini App:

| Token | Where | Grants |
| --- | --- | --- |
| read-only | `js/turso-config.js` (browser, both planes) | bank tables only |
| write | `tgcloud/lib/turso-config.js` (deployed isolate only) | bank + user tables |

The values never appear in the Mini App bundle, in `git`, or in a response
body. (To pull future repo updates of this file first run:
`git update-index --no-skip-worktree tgcloud/lib/turso-config.js`.)

## Step 4 — Telegram identity: verified by the platform

Endpoints are callable **only** from this bot's Mini App by a Telegram user.
The platform verifies the Mini App's init data and hands the endpoint a
trusted `ctx.initData` (`user`, `chat`, `auth_date`, …); a call without valid
init data is rejected with **401 before your code runs** — there is no public
API to protect and no login to build. `ctx.initData` has the same shape as
`Telegram.WebApp.initDataUnsafe` on the client, but here you can trust it.

So endpoints do NOT re-implement the HMAC dance — they guard and use:

```js
// tgcloud/endpoints/getQuestions.js (excerpt — shipped)
export default async function (input, ctx) {
  const tgUser = ctx && ctx.initData && ctx.initData.user;  // platform-verified
  if (!tgUser) throw new EndpointError('Telegram identity missing - open the Mini App from the bot.', { code: 'UNAUTHORIZED' });
  ...
}
```

For reference only — the raw scheme (needed solely if you ever expose a plain
HTTPS route outside `endpoints/`):

```
secret   = HMAC_SHA256(key: bot_token,  message: "WebAppData")
expected = HMAC_SHA256(key: secret,     message: data_check_string)
```

- compare the `hash` field with `expected` (constant-time compare)
- reject `auth_date` older than 24 h
- map `initData.user.id` → `users.tg_id` (`lib/users.js` upserts on first
  sight — the "save them in Turso" requirement; bot-local counters go to
  `schema.js` SQLite)

## Step 5 — Endpoints: Mini App ⇄ serverless ⇄ Turso

Mini Apps invoke `endpoints/` through the Telegram client itself —
`Telegram.WebApp.Serverless.call(endpoint, payload)` — so there is no public
HTTPS URL to protect and the call is bound to the user's Telegram session.

**Shipped — the Telegram-only question feed:**

| Endpoint | Input | Output |
| --- | --- | --- |
| `getQuestions` | `{ exam: 'JEE Main' \| 'JEE Advanced' \| 'NEET', page?, subject? }` | `{ ok, exam, subject, page, pages, total, limit: 8, questions: [...] }` |
| `getMeta` | `{}` | `{ ok, user: { name }, exams: { 'JEE Main': n, 'JEE Advanced': n, 'NEET': n } }` |

- Page size is **fixed at 8 server-side** — the contract cannot be overridden
  from the client.
- One pipeline round trip per call: user upsert + `COUNT(*)` + page
  `SELECT … LIMIT 8 OFFSET …` with a deterministic `ORDER BY paper_id,
  CAST(number AS INTEGER), uid` (stable pagination across visits).
- Every fetch also upserts the Telegram identity into Turso `users`
  (`u_tg_<id>`, display name refreshed on conflict).

**Next-phase contract** (user progress — identical shape for the later web
backend, so the frontend only swaps its base URL when it arrives):

```
POST /attempts    { attempts: [{uid, exam, subject, chapter, correct, mode, ts}] }  → { saved: n }
GET  /streak                                                                     → { streak: n, days: [...] }
GET  /bookmarks                                                                  → { uids: [...] }
POST /bookmarks/toggle { uid }                                                   → { on: bool }
POST /results        { testId, title, score, maxScore, durationS, ts }           → { ok: true }
GET  /summary            (dashboard aggregates)                                  → { totals, bySubject, byChapter, recent: [...] }
```

Reference implementation shape for those future endpoints (same pattern as
the shipped `getQuestions.js` — idempotent, one round trip):

```js
// tgcloud/endpoints/attempts.js  (planned)
import { EndpointError } from 'sdk';
import { pipeline, q } from '../lib/turso.js';
import { upsertTelegramUserStmt } from '../lib/users.js';

export default async function (input, ctx) {
  const tgUser = ctx.initData.user;                       // platform-verified
  const rows = (input.attempts || []).filter(a => a && a.uid);
  if (!rows.length) return { saved: 0 };
  await pipeline([
    upsertTelegramUserStmt(tgUser),
    ...rows.map(a => q(
      'INSERT INTO attempts (user_id, uid, exam, subject, chapter, correct, mode, ts) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (' +
      '  SELECT 1 FROM attempts WHERE user_id = ? AND uid = ? AND ts = ? AND mode = ?)',
      ['u_tg_' + tgUser.id, a.uid, a.exam, a.subject, a.chapter, a.correct ? 1 : 0, a.mode, a.ts,
       'u_tg_' + tgUser.id, a.uid, a.ts, a.mode])),
    q('INSERT INTO streak_days (user_id, day) VALUES (?, ?) ' +
      'ON CONFLICT (user_id, day) DO NOTHING',
      ['u_tg_' + tgUser.id, new Date().toISOString().slice(0, 10)])
  ]);
  return { saved: rows.length };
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

## Step 6 — The Telegram-only question page (tg.html)

`tg.html` + `js/tg-app.js` (shipped) are the Mini App front-end for the feed,
served as plain static files by the existing Pages deployment:

```
Telegram user → bot menu button / /practice inline button
  → https://maxelit.pages.dev/tg.html            (static; no rebuild)
  → Telegram.WebApp.Serverless.call('getQuestions', { exam, page })
       (client attaches initData; platform verifies before code runs)
  → endpoint: ctx.initData.user → users upsert → Turso page read
  → 8 questions rendered with the site's own MX.UI renderers
```

- **Outside Telegram** (plain browser visit) `window.Telegram.WebApp.initData`
  is empty → the page shows its "Telegram only" lock screen and performs zero
  endpoint calls. There is **no static-shard fallback** on purpose — the gated
  feed is never exposed to the open web (the shards stay public for the normal
  web pages).
- Exam tabs (JEE Main / JEE Advanced / NEET) carry per-exam counts from
  `getMeta`; pagination is Prev/Next + windowed numbers, "Page X of Y".
- Errors surface in-page: `UNAUTHORIZED` (platform rejected init data),
  `DB_NOT_CONFIGURED` (step 3 not done yet), `ENDPOINT_ERROR` (endpoint
  refused — description shown), `NO_BRIDGE` (older Telegram client).

## Step 7 — Point the bot at tg.html and deploy

1. **BotFather → Menu Button** (or `/setmenubutton`) → URL
   `https://maxelit.pages.dev/tg.html`. The committed `/start` + `/practice`
   handler already replies with an inline `web_app` button carrying the same
   URL — update `MINI_APP_URL` in `tgcloud/handlers/message.js` if your Pages
   domain differs.
2. Deploy the code and apply the bot-local schema:

```bash
npx tgcloud push       # deploy code (tgcloud/ modules + tgcloud.jsonc)
npx tgcloud migrate    # apply schema.js to the built-in SQLite
```

Checklist:

| Check | Expected |
| --- | --- |
| Bot → /practice → button | Mini App opens tg.html; tabs show per-exam counts |
| Tab switch / page Next | 8 questions render; "Page X of Y · N questions · 8 per page" |
| First fetch | your Telegram identity lands in Turso `users` (tg_id row) |
| Open tg.html in a plain browser | lock screen; zero endpoint calls in the network tab |
| Forged/manufactured initData call | platform rejects with 401 (`err.type === 'UNAUTHORIZED'`) |
| Before step 3 done | endpoints answer `DB_NOT_CONFIGURED` |
| `attempts` duplicate replay (later) | no duplicate row (WHERE NOT EXISTS guard) |
| Daily reminder schedule (later) | fires at the cron time, no duplicate on missed ticks |

## Resource rules (why this stays cheap)

1. **Zero always-on compute.** Telegram isolates scale to zero with ~ms cold
   starts; Pages is free static hosting; the future web backend can be the
   smallest instance any host offers.
2. **Content is served two ways, both cheap.** Web pages render *client-side*
   from static shards — DB reads per question: zero. The Mini App feed is the
   deliberate exception: one pipeline read serves 8 rows per page view —
   still bytes-scale per request, never corpus-scale.
3. **One round trip per user action.** Feed pages, and later attempt writes,
   go as one Turso `/v2/pipeline` batch (user upsert + reads/writes), not N
   queries.
4. **Small rows only.** Turso stores user events (bytes-scale); the corpus
   (megabytes-scale) is imported once by `scripts/turso/upload.mjs` and read
   with LIMIT/OFFSET — keeps the free tier healthy.
5. **No polling.** Reminders come from `tasks`/`schedules`.
6. **Hot reads collapse into the runtime's `cache` store** (ephemeral,
   read-through) for leaderboards/streak summaries; durable `kv` holds
   per-chat settings. Neither replaces Turso for user data.

Constraints that shape the code (Dec 8 2026 spec):

| Constraint | Consequence for Maxelit |
| --- | --- |
| No foreign keys | App-level integrity; `user_id`/`uid` strings, consistent with the web schema |
| No npm / no Node built-in SQL client | Turso over HTTP pipeline with the SDK's `fetch` (`lib/turso.js`) |
| No runtime secret store | Credentials ship inside the deployed module `lib/turso-config.js` — filled locally, `skip-worktree`, never committed (§3) |
| Tasks at-most-once, no retries | Reminders are advisory; writes are idempotent (client ts keys) |
| Flat folders | `handlers/`, `endpoints/`, `tasks/` are flat — one file per update type / endpoint / task name; only `lib/` may nest |
| 24 h task horizon | Recurring jobs use the `schedules` cron block |
| `cache` ephemeral, `kv` durable | `kv` = per-chat settings; `cache` fronts TTL reads |
| No published CPU/memory quotas | Keep handlers small (one batch, one reply) |

## Rollout order

| Phase | Ships | Notes |
| --- | --- | --- |
| 1 | **Shipped:** Mini App feed — `tg.html` + `getQuestions`/`getMeta` against Turso; Telegram identity upsert; `/start` + `/practice` handler | Web pages keep static shards |
| 1b | attempts / bookmarks / results endpoints (contract above) | Idempotent writes; streaks light up |
| 2 | `tasks/` reminders, leaderboard read endpoint | Advisory; cron via `schedules` |
| 3 | Web backend with the same contract, `users` rows linked `tg_id ↔ email` | Web + Telegram share one progress file |

Deliberately **not** moved to any backend: corpus regeneration (GitHub
Actions), `admin.html` tooling, question content for the web pages (static
shards stay the primary source; Turso is the fallback/sync copy).
