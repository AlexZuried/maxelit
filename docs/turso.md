# Turso — deploying the Tilexam database

Tilexam keeps its question bank and all user data in a [Turso](https://turso.tech)
(libSQL) database. This guide takes you from zero to a loaded, verified
database that serves the web frontend, the Telegram Mini App backend, and the
future web backend.

Companion docs: `docs/telegram.md` (Mini App + Telegram serverless backend),
`docs/DEPLOYMENT.md` (Cloudflare Pages), `frontend/src/turso-config.ts`
(frontend connection).

> If your existing database is still named `maxelit` (created before the
> tilexam rename), either keep using its URL in `TURSO_DATABASE_URL` as-is, or
> recreate it under the new name (`turso db create tilexam` + re-upload) —
> nothing in the code hardcodes the name.

## How Tilexam uses Turso

Three consumers, two tokens:

| Consumer | Reads | Writes | Token |
| --- | --- | --- | --- |
| Browser (web + Mini App) | bank tables (`papers`, `questions`) via `frontend/src/turso.ts` | nothing | **read-only** — public, lives in `frontend/src/turso-config.ts` |
| Telegram serverless backend (`backend/telegram/tgcloud/`) | bank + user tables | user tables (`users`, `attempts`, `bookmarks`, `results`, `streak_days`) | **write** — `tgcloud/lib/turso-config.js`, filled locally, never committed |
| Web backend (later) | bank + user tables | user tables | **write** — server env only |

Content delivery never *depends* on the DB. The static shards under
`frontend/data/banks/` are the primary source; when the DB is disabled,
unreachable, or missing a year, `frontend/src/data.ts` silently falls back to
the shards — the site never breaks because of the database.

```
browser ──► frontend/src/turso.ts ──► Turso HTTP API (/v2/pipeline)
                │  ok  ──► questions rendered from DB
                └─ fail ──► frontend/data/banks/<exam>/<year>.json (static, always works)
```

## 1. Create the database and tokens

```bash
# install the CLI once: curl -sSfL https://get.tur.so/install.sh | bash
turso auth login

turso db create tilexam
turso db show tilexam --http-url            # -> https://tilexam-<org>.turso.io
turso db tokens create tilexam              # WRITE token - keep secret, server/CLI only
turso db tokens create tilexam --read-only  # READ token - safe to ship in the browser
```

Put both tokens somewhere safe now; the write token is configured as a backend
secret in step 5, the read-only token goes into `frontend/src/turso-config.ts`
in step 4.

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

`questions.data` holds the raw source-format question JSON; the client rebuilds
bank files from it and feeds them through the same normalization as static
files, so behavior (answer recovery, chapters, marks) is identical.

**CI gate.** The corpus harness (`scripts/corpus-test/test.js`) dry-runs the
importer on every push and fails if it would not collect exactly the
papers/questions present in `frontend/data/banks` + `frontend/data/general-*.json`
— a broken importer or a data/manifest mismatch is caught before anything
reaches the DB. The same harness also syntax-checks every script and
unit-tests the client against a mocked `/v2/pipeline`. (It loads the built
`frontend/dist/*.js` — run the esbuild build step first; see
`docs/DEPLOYMENT.md`.)

## 3. Add the user tables (for the backends)

The browser never touches these; they exist for the Telegram serverless
backend and the future web backend (`docs/telegram.md` has the full endpoint
contract). No foreign keys anywhere — app-level integrity only, because the
Telegram serverless runtime has no npm and we keep one zero-dependency
`fetch`-based client for every plane.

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

Apply them once from any machine that has the write token (Turso SQL console
or your own script); every statement is `IF NOT EXISTS`, safe to re-run.

Idempotency rule for writers: attempt inserts carry the client `ts`; a
duplicate `(user_id, uid, ts, mode)` is a no-op (check-before-insert inside the
same pipeline batch, or a `WHERE NOT EXISTS` statement). Safe under
at-most-once task semantics and flaky networks.

## 4. Point the frontend at the DB

Edit `frontend/src/turso-config.ts`:

```ts
window.MX_TURSO_CONFIG = {
  enabled: true,
  url: 'https://tilexam-<org>.turso.io',
  readToken: '<read-only token>'
};
```

Only the **read-only** token goes here — it is shipped to every visitor and can
never modify data. Committing it is fine (the question bank is public anyway);
if you prefer not to commit it, keep `enabled: false` in git and inject the
values at deploy time.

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

- Open any year paper (e.g. `pyq.html`) — the Network tab shows a single
  `POST /v2/pipeline` request instead of
  `frontend/data/banks/<exam>/<year>.json` (public URL `/data/banks/...`).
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

## CORS note

Turso's SQL-over-HTTP endpoint is reachable from browsers (that is how
`frontend/src/turso.ts` reads it). If your group/firewall settings ever block
browser-origin requests, the read path simply falls back to the static shards —
check the console for `Tilexam: Turso unavailable ... falling back to static
shard`.

## Security summary

| Token | Where it lives | Grants |
| --- | --- | --- |
| Read-only token | `frontend/src/turso-config.ts` (public) | SELECT only |
| Write token | `backend/telegram/tgcloud/lib/turso-config.js` (deployed isolate) / repo secrets / admin sessionStorage | INSERT/UPDATE/DELETE |
| Write token in browser | sessionStorage only, entered at runtime | full access - never commit it |
