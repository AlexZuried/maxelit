# Turso DB integration

Maxelit can serve its question bank from a [Turso](https://turso.tech) (libSQL)
database instead of the static JSON shards under `data/banks/`. The database is
**optional and non-breaking**: when it is disabled, unreachable, or missing a
year, `js/data.js` silently falls back to the static shards, so the site never
breaks because of the DB.

```
browser ──► js/turso.js ──► Turso HTTP API (/v2/pipeline)
                │  ok  ──► questions rendered from DB
                └─ fail ──► data/banks/<exam>/<year>.json (static, always works)
```

## 1. Create the database and tokens

```bash
turso db create maxelit
turso db show maxelit --http-url          # -> https://maxelit-<org>.turso.io
turso db tokens create maxelit            # WRITE token - keep secret, server/CLI only
turso db tokens create maxelit --read-only # READ token - safe to ship in the browser
```

## 2. Upload the corpus

```bash
node scripts/turso/upload.mjs --dry-run          # preview counts (no credentials needed)
export TURSO_DATABASE_URL=https://maxelit-<org>.turso.io
export TURSO_AUTH_TOKEN=<write token>
node scripts/turso/upload.mjs                    # upserts the whole corpus (286 papers / 21,996 questions)
```

Useful flags: `--exam "JEE Main" --year 2025` (partial upload), `--wipe`
(clear tables first), `--schema-only`, `--batch N` (statements per HTTP call).

The importer reads the same files the site ships (`data/banks/**.json`,
`data/general-*.json`), so whatever is on the deployed branch is what lands in
the DB. It is idempotent - re-run it any time the corpus is regenerated.

**CI gate.** The corpus CI workflow (`scripts/corpus-test/test.js`) dry-runs
the importer on every push and fails if it would not collect exactly the
papers/questions present in `data/banks` + `data/general-*.json` - so a broken
importer or a data/manifest mismatch is caught before anything reaches the DB.
The same harness also syntax-checks every script and unit-tests the client
against a mocked `/v2/pipeline`.

Schema (created automatically):

```sql
papers(exam, year, paper_id, title, date, languages, listed, subject_counts, pdf_url, url)   -- PK (exam, paper_id)
questions(uid, exam, year, paper_id, subject, number, chapter, type, difficulty, data)       -- PK uid
```

`questions.data` holds the raw source-format question JSON; the client rebuilds
bank files from it and feeds them through the same normalization as static
files, so behavior (answer recovery, chapters, marks) is identical.

## 3. Point the frontend at the DB

Edit `js/turso-config.js`:

```js
window.MX_TURSO_CONFIG = {
  enabled: true,
  url: 'https://maxelit-<org>.turso.io',
  readToken: '<read-only token>'
};
```

Only the **read-only** token goes here - it is shipped to every visitor and can
never modify data. Committing it is fine (the question bank is public anyway);
if you prefer not to commit it, keep `enabled: false` in git and inject the
values at deploy time.

## 4. Verify

- Open any year paper (e.g. `pyq.html`) - the Network tab shows a single
  `POST /v2/pipeline` request instead of `data/banks/<exam>/<year>.json`.
- Admin panel → **Database** tab shows connection status, row counts, and lets
  you test the write token.

## Publishing new questions (two ways)

**A. Admin panel (small batches).** Add questions in the admin panel as usual
(they are stored in the browser), then open the **Database** tab, paste a write
token, and hit **Publish custom questions**. Rows are upserted by question id,
so republishing updates rather than duplicates. Published papers for years the
static manifest doesn't have are still fetched - `Bank.loadYear` tries the DB
for unknown years.

**B. Bulk importer (full corpus).** Update the repo data as usual, run
`node scripts/turso/upload.mjs`, then regenerate `data/banks` via the usual
`split_bank.py` pipeline so static fallbacks stay in sync.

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
`js/turso.js` reads it). If your group/firewall settings ever block
browser-origin requests, the read path simply falls back to the static shards -
check the console for `Maxelit: Turso unavailable ... falling back to static
shard`.

## Security summary

| Token | Where it lives | Grants |
| --- | --- | --- |
| Read-only token | `js/turso-config.js` (public) | SELECT only |
| Write token | Repo secrets / admin sessionStorage | INSERT/UPDATE/DELETE |
| Write token in browser | sessionStorage only, entered at runtime | full access - never commit it |
