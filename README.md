# Tilexam — Practice Smarter for Competitive Exams

A modern, fully responsive **educational platform for competitive exam
preparation and MCQ practice**: pure HTML + CSS on the web, **TypeScript**
frontend sources compiled with esbuild, a **Telegram serverless** bot backend
and a **Turso** database. Cloudflare Pages hosts the static frontend.

Tilexam covers **SSC CGL, IBPS PO, RRB NTPC, UPSC CSE Prelims, CUET (UG), JEE
Main, JEE Advanced and NEET** — tens of thousands of real previous-year
questions (JEE Main 2002–2026, JEE Advanced 1978–2026, NEET/AIPMT 1988–2026)
plus curated practice sets for the general exams — with real negative marking,
timed mock tests and honest performance analytics.

> Tilexam is an independent, original platform. It is inspired by the
> *functionality* of modern exam-prep sites but uses its own design system,
> branding and content.

## Repository layout

```
frontend/               static site — the Cloudflare Pages output dir
  index.html ...        pages (tilexam branding, dist/ script refs)
  src/*.ts              TypeScript sources -> dist/*.js (esbuild, npm run build)
  css/                  design system + components
  vendor/               self-hosted fonts + KaTeX (zero third-party requests)
  data/                 exams.json, general-*.json, mock_tests.json + banks/ (generated shards)
backend/telegram/       Telegram serverless bot backend (tgcloud)
  tgcloud.jsonc         project config
  tgcloud/              endpoints/ handlers/ lib/ schema.js (see docs/telegram.md)
data/                   source question banks (NOT served; regeneration inputs)
docs/                   DEPLOYMENT / telegram / turso / UX-AUDIT guides
scripts/                split_bank.py, restructure.mjs, turso/upload.mjs, ci/, corpus-test/
wrangler.toml           Cloudflare Pages config (name tilexam, output dir frontend)
package.json            build/check scripts + @tgcloud/cli, esbuild, typescript
```

## Quick start (local)

```bash
npm install
npm run build     # esbuild frontend/src/*.ts -> frontend/dist/*.js
npm run check     # tsc --noEmit over frontend/src

cd frontend
python3 -m http.server 8080
# open http://localhost:8080 (dist/ must exist first)
```

## Telegram Mini App (the gated question feed)

Open the bot's `/practice` command or menu button →
`https://tilexam.pages.dev/tg.html`. The Telegram platform verifies the Mini
App's `initData` **before any backend code runs**, so the feed is exclusively
for Telegram users — opening the page in a plain browser shows a lock screen
and performs zero endpoint calls.

- **8 questions per page**, fixed server-side; exam tabs for JEE Main,
  JEE Advanced and NEET.
- **Auto-verified users**: every fetch upserts the platform-verified identity
  into Turso `users` — `user_id` **and** `username` are stored and refreshed.
- **Question counts are admin-only**: the backend returns totals / per-exam
  counts only when the caller's Telegram id equals `ADMIN_ID`; everyone else
  gets plain Prev/Next pagination with no counts.
- Setup: fill `backend/telegram/tgcloud/lib/turso-config.js` locally
  (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_ID` — your numeric Telegram
  id, discoverable via the bot's `/id` command), keep it out of git with
  `git update-index --skip-worktree`, then `npm run tg:push` +
  `npm run tg:migrate`. Bot commands: `/start`, `/practice`, `/id`, `/stats`
  (counts, admin only). Full walkthrough: `docs/telegram.md`.

## The question pipeline

```
data/NEET_questions.json   (+ jee_questions.json on the data-source branch)
        │  python3 scripts/split_bank.py
        ▼
frontend/data/banks/       per-exam-year shards + index.json manifest
        │  node scripts/turso/upload.mjs
        ▼
Turso                      serving source for the Mini App + web read fallback
```

Only the years a student actually opens are fetched by the site, so the first
page load stays small no matter how large the source banks are.
`scripts/ci/check-bank.mjs` validates the manifest against the shards on every
push, so a stale manifest can never deploy.

## TypeScript note

Sources live in `frontend/src/*.ts`; `frontend/dist/` is **generated output**
(git-ignored, produced by the Pages build command) — never edit it by hand.
The modules are classic scripts sharing the `window.MX` namespace (no ES
module imports), loaded in dependency order via `<script defer>`.

## Admin access (owner bootstrap)

There is no public demo account. The admin account is created by a hidden,
owner-only bootstrap: open `login.html#bootstrap` once on your own device,
which seeds the built-in admin account (`admin@tilexam.com`, credentials
defined in `frontend/src/auth.ts` — **change them before using this in
production**). Everyone else registers normally as a student. The bot-side
admin is separate: set `ADMIN_ID` in the backend config (see above).

> Authentication, bookmarks and analytics are intentionally front-end only
> (localStorage) to keep the web plane deployable anywhere as a static site.
> Telegram users get server-side progress (Turso) via the Mini App.

## Question data format (schema v2)

Questions are grouped by **exam → year → paper → subject** with shared
metadata at the parent level:

```json
{
  "schema": { "version": 2 },
  "questions": {
    "SSC CGL": {
      "2024": [
        {
          "id": "ssc-cgl-2024-tier1-practice",
          "title": "SSC CGL 2024 Tier-1 Practice Set",
          "subjects": {
            "General Awareness": [
              {
                "id": "ssc-ga-art51a",
                "type": "mcq",
                "difficulty": "Easy",
                "chapter": "indian-polity",
                "marks": [2, -0.5],
                "question": {
                  "text": ["Article 51A of the Constitution of India deals with:"],
                  "options": [
                    { "label": "A", "text": ["Fundamental Rights"], "correct": false },
                    { "label": "B", "text": ["Fundamental Duties"], "correct": true }
                  ]
                },
                "solution": {
                  "text": ["Article 51A lists the Fundamental Duties..."],
                  "answer": { "correct_options": ["B"] }
                }
              }
            ]
          }
        }
      ]
    }
  }
}
```

Key rules:

- Text fields are **arrays of lines**; join with a newline.
- `marks` is `[positive, negative]`.
- `difficulty` is optional (`Easy` / `Moderate` / `Hard`, defaults to `Moderate`).
- Supported types: `mcq`, `mcqm`, `integer`, `subjective`, `fill-blanks`, `t/f`.
- Absent fields are empty/null — the normalizer tolerates missing solutions
  and answers; ambiguous ones stay self-assessed (nothing is guessed).

**To add a new eager bank:** drop a schema-v2 JSON file into `frontend/data/`
and add its path to `EAGER_BANKS` in `frontend/src/data.ts`. Large banks should
go the `frontend/data/banks/` route instead so students never download more
than they open.

## Design system

All styling lives in `frontend/css/style.css` on CSS custom properties —
change the brand in seconds. Dark mode is a token override on
`[data-theme="dark"]`, toggled from the header and persisted per browser.
Typography is fully self-hosted (`frontend/vendor/fonts`) — the site makes
zero third-party font or CDN requests.

## Roadmap

- Telegram Mini App backend — **shipped** (`backend/telegram/`)
- attempts / bookmarks / results endpoints (contract in `docs/telegram.md`)
- Hindi and other language variants
- Web backend with the same endpoint contract (progress linked `tg_id ↔ email`)
- Import/export of bookmark lists and custom banks (JSON download/upload)

## License

[MIT](LICENSE) — free to use, modify and deploy. The curated banks in
`frontend/data/general-*.json` consist of original demo items;
`data/NEET_questions.json` contains public previous-year exam questions in the
schema-v2 format described above.
