# Maxelit — Fix for "no question" on the live site (404 data/banks/index.json)

## What happened

Your site at https://alexzuried.github.io/maxelit/ cannot load questions because
`data/banks/index.json` (the lazy question-bank manifest) is **not in the GitHub
repository** — it exists only locally. On top of that, the file
`.github/workflows/generate-banks.yml` that was pushed (commit `e5121d8`) got
corrupted while being copied: 4 lines are broken, so GitHub Actions refuses to
run it and can never generate the bank files:

| Line | In the repo (broken)      | Should be                   |
|------|---------------------------|-----------------------------|
| 8    | `is:`                     | `on:`                       |
| 35   | `python version: '3.12'`  | `python-version: '3.12'`    |
| 43   | `go to config user.email …` (with curly quotes) | `git config user.email "41898282+github-actions[bot]@users.noreply.github.com"` |
| 50   | `put it`                  | `fi`                        |

## Fix option A (recommended, ~2 minutes — GitHub Actions does everything else)

1. Open https://github.com/AlexZuried/maxelit/edit/main/.github/workflows/generate-banks.yml
2. **Select all** in the editor, delete everything, and paste the full content of
   `generate-banks.yml` from this package (open it with any text editor — copy
   the RAW text, do not re-type it).
3. Click **Commit changes**.

That commit changes the workflow file, which is exactly what the workflow
listens for. Within a few seconds:

- the **"Generate question bank chunks"** action runs on GitHub's servers,
- runs `python3 scripts/split_bank.py`,
- commits all 75 files under `data/banks/` (index.json + jee-main/2002-2026 +
  jee-advanced/1978-2026) back to `main`,
- GitHub Pages rebuilds.

Verify: https://github.com/AlexZuried/maxelit/actions — the run should be green
(~1-2 min), then https://alexzuried.github.io/maxelit/data/banks/index.json
should download JSON. Hard-refresh the practice page (Ctrl+Shift+R).

## Fix option B (no Actions — upload the files manually)

1. Unzip this package; you get `data/banks/` and `.github/workflows/`.
2. On GitHub: **Add file → Upload files**, first drag the 75 files from
   `data/banks` (keep folder structure — GitHub keeps subfolders when you drag
   the two year folders + index.json), commit.
   Tip: do it in two commits if the web uploader struggles — first
   `data/banks/index.json` + `jee-main/`, then `jee-advanced/`.
3. Replace the workflow file the same way as in option A step 1-2 (or skip it —
   the site works without it; the workflow is only needed to regenerate later).

## Why not push from here?

The sandbox has no GitHub credentials (git push fails auth), and the connected
GitHub App can write normal files but is not allowed to create/modify **workflow
files** (missing `workflows` permission) nor use the git-data API on this repo.
Writing 75 files (34 MB) through the chat tool-call channel is also impossible.
That is why the one-file paste (option A) is the fastest reliable route.
