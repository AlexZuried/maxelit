# Deploying Maxelit

Two surfaces are planned: **Cloudflare Pages** for the web frontend (this
repo, static) and **Telegram serverless** for the bot/Mini App backend
(see `docs/telegram.md`). This doc covers the web side and the
repo housekeeping that unblocks it.

## 1. Cloudflare Pages (frontend only)

`wrangler.toml` at the repo root pre-configures the project:

- name `tilexam` (the Pages project; the GitHub repo itself stays `maxelit`),
  output dir `.`, no build step
- `_headers` (also at the root) sets cache lifetimes: bank shards 1 day +
  stale-while-revalidate, js/css 4 h, vendored libs 7 d. GitHub Pages ignores
  `_headers`, so it is safe to keep in the same branch that serves both.

Deploy options:

- **Dashboard:** Workers & Pages → Create → Pages → Connect to Git → pick
  the repo; preview builds arrive for every PR. Two fields trip this project
  up. First, the **Build command must stay empty** — the repo has no
  `package.json`, so any preset (`npm run build`) fails with
  `ENOENT: /opt/buildhome/repo/package.json`; set the **Build output
  directory** to `.`. Second, the **Deploy command** is not auto-configured:
  with `wrangler.toml` in the repo it resolves to the Workers command
  `npx wrangler deploy`, which fails on a static site with
  `Missing entry-point to Worker script or to assets directory` (after the
  "run `wrangler deploy` on a Pages project" warning). Set it once under
  Settings → Build & deployments → Build configuration → Deploy command:

  ```bash
  npx wrangler pages deploy
  ```

  No args needed — `name` (`tilexam`) and `pages_build_output_dir` come from
  `wrangler.toml`. If your Pages project is named differently, use
  `npx wrangler pages deploy . --project-name <project-name>` instead.
- **CLI:** `npx wrangler pages deploy . --project-name tilexam`

If the deploy step fails with `Authentication error [code: 10000]` on
`/accounts/.../pages/projects/<name>`, the build's `CLOUDFLARE_API_TOKEN`
lacks scope: create a custom token with **Account → Cloudflare Pages → Edit**
scoped to this account and set it as a secret environment variable on the
project (Production). The `Super Administrator - All Privileges` line
wrangler prints describes your account membership, not the token's
permissions.

### Hard limits — read before the first deploy

| Limit | Value | Impact |
| --- | --- | --- |
| Max file size | 25 MiB | `jee_questions.json` (~64 MiB) **will fail the upload**. Move it to the orphan `data-source` branch (§2) first. The runtime bank `data/banks/*.json` shards are far under the cap |
| Max files | 20,000 | Fine (~700 files once the source dumps move off main) |

## 2. Housekeeping: source dumps off `main`

`main` should ship only what the browser needs. Two big source files were the
original corpus inputs; the runtime reads the generated shards instead.

- **`jee_questions.json` (~64 MiB)** — canonical copy belongs on the orphan
  `data-source` branch. `generate-banks.yml` already fetches it from there
  when it is absent from the checkout, so this migration is safe now:

  ```bash
  git checkout --orphan data-source
  git rm -rf . && git checkout data-source -- jee_questions.json   # or add your fresh dump
  git add jee_questions.json && git commit -m "source: JEE question corpus"
  git push origin data-source
  git checkout main
  git rm jee_questions.json && git commit -m "chore: move jee_questions.json to data-source"
  git push origin main
  ```

  After this, one clone drops ~64 MiB and the Pages upload passes the 25 MiB
  cap. Bank regeneration is unchanged: push a new dump to `data-source`,
  run *Generate question bank chunks*.

- **`NEET_questions.json` (~20 MiB)** — stays on `main` (under the 25 MiB cap).
  Its shards live in `data/banks/neet/` and it is listed in
  `data/banks/index.json` `sources` as the input NEET shards are regenerated
  from, so removing it would break future bank regeneration for NEET.

## 3. Status checks to require (branch protection)

Once set, protect `main` and require these checks (both exist in `ci.yml`):

- `corpus-render` — renders the whole bank through `js/math.js`, fails on
  KaTeX parse errors and renderer fallbacks
- `bank-integrity` — validates `data/banks/index.json` against the shard
  files so a stale manifest cannot deploy

## 4. Turso (questions + later user data)

Current state: optional read-side source with static-shard fallback
(`docs/turso.md`). Bulk import is zero-dependency:

```bash
export TURSO_DATABASE_URL=$(turso db show maxelit --http-url)
export TURSO_AUTH_TOKEN=<token>
node scripts/turso/upload.mjs --schema-only   # tables + indexes
node scripts/turso/upload.mjs                 # full corpus upsert (idempotent)
```

When the Telegram/web backends land (see `docs/telegram.md`), the
same database gains the user tables; keep one read-only token in the browser
config and write tokens server-side only.

## 5. Fonts (already done)

Webfonts are self-hosted under `vendor/fonts/` (three latin-subset variable
woff2 files, ~78 KB total) — zero requests to fonts.googleapis.com. The
`.github/workflows/vendor-fonts.yml` workflow re-vendors them whenever the
font scripts change. KaTeX fonts were already vendored (`vendor/katex/`).
