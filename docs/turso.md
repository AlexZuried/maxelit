# Turso — deploying the Tilexam database

Tilexam keeps its question bank and all user data in a [Turso](https://turso.tech)
(libSQL) database. This guide takes you from zero to a loaded, verified
database that serves the Telegram Mini App backend (and the future web
backend). The web frontend itself stays static — it never talks to the
database and ships no credentials.

Companion docs: `docs/telegram.md` (Mini App + Telegram serverless backend),
`docs/DEPLOYMENT.md` (Cloudflare Pages), `frontend/src/turso-config.ts`
(frontend config — committed disabled, see §4).

> If your existing database is still named `maxelit` (created before the
> tilexam rename), either keep using its URL in `TURSO_DATABASE_URL` as-is, or
> recreate it under the new name (`turso db create tilexam` + re-upload) —
> nothing in the code hardcodes the name.

## How Tilexam uses Turso

Two consumers, one token:

| Consumer | Reads | Writes | Token |
| --- | --- | --- | --- |
| Telegram serverless backend (`backend/telegram/tgcloud/`) | bank + user tables | user tables (`users`, `attempts`, `bookmarks`, `results`, `streak_days`) | **write** — `tgcloud/lib/turso-config.js`, filled locally, never committed |
| Web backend (later) | bank + user tables | user tables | **write** — server env only |

Nothing in a browser ever holds a Turso token:

- the **web pages** serve the static shards under `frontend/data/banks/`
  directly (`frontend/src/turso-config.ts` stays `enabled: false`);
- the **Telegram Mini App** fetches questions through the bot's serverless
  endpoints, which hold the write token inside the isolate — the browser only
  ever holds Telegram's own signed initData.

```
Telegram Mini App ──► Telegram Serverless (initData-verified endpoints)
                          │  write token, server-side only
                          ▼
                        TURSO  ◄── bulk importer (GitHub Actions, repo secrets)
```

Content delivery never *depends* on the DB. The static shards under
`frontend/data/banks/` are the primary source for the web pages — the site
never breaks because of the database.

## 1. Create the database and tokens

```bash
# install the CLI once: curl -sSfL https://get.tur.so/install.sh | bash
turso auth login

turso db create tilexam
turso db show tilexam --http-url            # -> https://tilexam-<org>.turso.io
turso db tokens create tilexam              # WRITE token - keep secret, server/CLI only
```

Put the write token somewhere safe now: it is configured as the repo secret
for the **Turso corpus upload** workflow (§2) and goes into
`tgcloud/lib/turso-config.js` in §5. There is no read-only token in this
architecture — no browser ever reads the database directly.

## 2. Load the corpus

The importer reads the same files the site ships (`frontend/data/banks/**.json`,
`frontend/data/general-*.json`), so whatever is on the deployed branch is what
lands in the DB. It is idempotent — re-run it any time the corpus is
regenerated. Manifest shard paths are PUBLIC URL paths (`data/banks/...`);
`resolveRepoPath()` maps them to `frontend/data/banks/...` on disk (and still
accepts the legacy flat layout).

```bash
node scripts/turso/upload.mjs --dry-run     # preview counts (no credentials needed)
export TURSO_DATABASE_URL=https://tilexam-<org>.turso.io
export TURSO_AUTH_TOKEN=<write token>
node scripts/turso/upload.mjs               # upserts the whole corpus
```

Flags (all verified against `scripts/turso/upload.mjs`):

| Flag | Effect |
| --- | --- |
| `--dry-run` | count rows, send nothing (no credentials needed) |
| `--schema-only` | create tables/indexes only, no data |
| `--exam "JEE Main" --year 2025` | partial upload of one paper |
| `--wipe` | clear tables first |
| `--batch 150` | statements per HTTP call (default 100) |

**Load JEE Main + JEE Advanced + NEET only.** The Telegram feed (`tg.html`)
serves exactly these three banks; the importer reads the same shards the site
ships, so one command per exam is all it takes (question counts from
`frontend/data/banks/index.json`):

```bash
node scripts/turso/upload.mjs --schema-only          # tables + indexes once
node scripts/turso/upload.mjs --exam "JEE Main"      # 18,006 questions
node scripts/turso/upload.mjs --exam "JEE Advanced"  #  3,900 questions
node scripts/turso/upload.mjs --exam "NEET"          #  9,436 questions
```

Each run is idempotent — re-running after a corpus refresh updates rows in
place and leaves user data untouched.

The importer creates this schema automatically:

```sql
papers(exam, year, paper_id, title, date, languages, listed, subject_counts, pdf_url, url)   -- PK (exam, paper_id)
questions(uid, exam, year, paper_id, subject, number, chapter, type, difficulty, data)       -- PK uid
```

…plus the **user tables from §3** (`users`, `attempts`, `bookmarks`,
`results`, `streak_days`) in the same run — `--schema-only` is enough. A fresh
database is therefore Mini-App-ready after a single importer pass: the first
Mini App fetch upserts into `users` without a "no such table" failure.

`questions.data` holds the raw source-format question JSON; the Mini App
rebuilds the display shape from it through the same normalization as static
files, so behavior (answer recovery, chapters, marks) is identical.

**CI gate.** The corpus harness (`scripts/corpus-test/test.js`) dry-runs the
importer on every push and fails if it would not collect exactly the
papers/questions present in `frontend/data/banks` + `frontend/data/general-*.json`
— a broken importer or a data/manifest mismatch is caught before anything
reaches the DB. The same harness also syntax-checks every script and
unit-tests the client against a mocked `/v2/pipeline`. (It loads the built
`frontend/dist/*.js` — run the esbuild build step first; see
`docs/DEPLOYMENT.md`.)

## 3. The user tables (for the backends)

The browser never touches these; they exist for the Telegram serverless
backend and the future web backend (`docs/telegram.md` has the full endpoint
contract). No foreign keys anywhere — app-level integrity only, because the
Telegram serverless runtime has no npm and we keep one zero-dependency
`fetch`-based client for every plane.

**The bulk importer (§2) creates every table below automatically** — the SQL
is the reference; apply it manually only when working from a SQL console.
Every statement is `IF NOT EXISTS`, safe to re-run.

```sql
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,          -- 'u_' + id, same shape as web
  tg_id      INTEGER UNIQUE,            -- Telegram user id (null for web-only)
  email      TEXT,                      -- web-only accounts
  name       TEXT NOT NULL,
  username   TEXT DEFAULT '',           -- Telegram @username, refreshed on every Mini App fetch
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

**Migrating an existing database** (created before the username column):

```sql
ALTER TABLE users ADD COLUMN username TEXT DEFAULT '';
```

Idempotency rule for writers: attempt inserts carry the client `ts`; a
duplicate `(user_id, uid, ts, mode)` is a no-op (check-before-insert inside the
same pipeline batch, or a `WHERE NOT EXISTS` statement). Safe under
at-most-once task semantics and flaky networks.

## 4. The web frontend stays static (no token)

`frontend/src/turso-config.ts` is committed with `enabled: false` and empty
values — and that is its steady state. The web pages serve the shards under
`frontend/data/banks/` directly; `frontend/src/turso.ts` (the browser read
path) is kept only as an optional future path and ships inert. Nothing
database-related — no URL, no token — is shipped to any browser, and
`tg.html` does not even load the Turso scripts: its feed runs exclusively
through the bot's serverless endpoints (see `docs/telegram.md`).

If you ever want the DB-first read path for the web after all, flip
`enabled: true` and fill the URL + a **read-only** token — until then, don't.

## 5. Point the backends at the DB

Backends fetch from Turso over the same HTTP pipeline API, with the **write**
token stored server-side — never in repo code, never in the client.

- **Telegram serverless**: the two values **plus `ADMIN_ID`** go into
  `backend/telegram/tgcloud/lib/turso-config.js` (committed with empty
  strings; fill locally, keep out of git with
  `git update-index --skip-worktree`, then `npm run tg:push` from the repo
  root). The values exist only inside the deployed isolate. Full walkthrough:
  `docs/telegram.md`, step 3.
- **Web backend (later)**: same two values as environment variables on
  whichever host runs the endpoint contract.

## 6. Verify

- Open any year paper (e.g. `pyq.html`) — the Network tab shows the static
  shard load (`/data/banks/...`) and **no** database call: the browser has
  nothing to call with.
- Admin panel → **Database** tab shows connection status, row counts, and lets
  you test the write token.
- Open `tg.html` inside Telegram (via the bot's /practice button) — the feed
  shows 8 questions per page from the DB, and the first fetch upserts your
  Telegram identity (user_id **and username**) into `users`. Counts (badges,
  page totals) appear only if your id equals `ADMIN_ID`.

## Publishing new questions (two ways)

**A. Admin panel (small batches).** Add questions in the admin panel as usual
(they are stored in the browser), then open the **Database** tab, paste a write
token, and hit **Publish custom questions**. Rows are upserted by question id,
so republishing updates rather than duplicates. Published papers for years the
static manifest doesn't have are still fetched — `Bank.loadYear` tries the DB
for unknown years.

**B. Bulk importer (full corpus).** Update the repo data as usual, run
`node scripts/turso/upload.mjs`, then regenerate `frontend/data/banks` via
`scripts/split_bank.py` so static fallbacks stay in sync.

## CI auto-sync (optional)

To keep the DB in sync after every corpus regeneration, add a step to the
corpus workflow (workflows are maintained outside this repo's automated
commits):

```yaml
      - name: Sync corpus to Turso
        if: env.TURSO_DATABASE_URL != ''
        env:
          TURSO_DATABASE_URL: ${{ secrets.TURSO_DATABASE_URL }}
          TURSO_AUTH_TOKEN: ${{ secrets.TURSO_AUTH_TOKEN }}
        run: node scripts/turso/upload.mjs
```

Add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (write token) as repository
secrets. If the secrets are absent the step is skipped and nothing changes.

## CORS note (optional browser read path only)

The web frontend and the Mini App never call Turso, so CORS never comes up in
normal operation. If you ever flip `frontend/src/turso-config.ts` on (the
optional direct read path in `frontend/src/turso.ts`), Turso's SQL-over-HTTP
endpoint is reachable from browsers; any failure falls back to the static
shards (console: `Tilexam: Turso unavailable ... falling back to static
shard`).

## Security summary

| Token | Where it lives | Grants |
| --- | --- | --- |
| Write token | repo secrets (Turso corpus upload workflow) / `backend/telegram/tgcloud/lib/turso-config.js` (deployed isolate) / admin sessionStorage | INSERT/UPDATE/DELETE — filled copies never committed, never shipped to a browser |
| Write token in browser | sessionStorage only, entered at runtime by the admin | full access - never commit it |
