# data/ — source question banks

Source datasets that feed the question pipeline. Nothing in this folder is
served by the site (Cloudflare Pages serves `frontend/` only) — question
content reaches users through the Telegram-gated backend
(`backend/telegram/tgcloud`) reading Turso, with the generated static shards
under `frontend/data/banks/` as the web fallback.

| File | What it is |
| --- | --- |
| `NEET_questions.json` | NEET/AIPMT source bank (schema v2, ~20 MB). Input for `scripts/split_bank.py`, which regenerates `frontend/data/banks/neet/*.json`. Moved here by `node scripts/restructure.mjs`. |
| `jee_questions.json` | JEE Main + Advanced source bank (~64 MB). **Canonical copy lives on the orphan `data-source` branch** (over the 25 MiB per-file Pages cap); `generate-banks.yml` fetches it from there when absent from the checkout. |

Pipeline: source JSON → `scripts/split_bank.py` → `frontend/data/banks/` →
`scripts/turso/upload.mjs` → Turso.
