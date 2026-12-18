# Maxelit UX Audit — December 2026

Scope: every page (12 HTML files), every JS module (`js/*.js`), page-level copy, and the
data/CI contract. Findings below were verified against the code, not guessed. Items are
grouped by severity class: **trust/safety**, **broken or misleading flows**,
**consistency gaps**, **accessibility & polish**, then a prioritized list of missing
features and quick wins.

---

## 1. Trust & safety

### T1 — Demo admin credentials are printed on the login page (worst finding)
`login.html` ships a `demo-hint` block showing `admin@maxelit.com / Admin@123`, and
`js/auth.js` seeds that exact account. Anyone can log in as "admin" from the public
site, open `admin.html`, and use every admin capability. If a Turso **write** token is
ever pasted into that browser's admin Database tab, it can be used against production
data. **Fix:** remove the demo-hint from `login.html`, remove the `seedAdmin()`
hardcoded seed (or make it a one-time local bootstrap that is never advertised), and
keep the admin role for the owner only.

### T2 — "Admin panel" is linked in the public footer of every page
The footer Account column advertises `admin.html` to every visitor next to Bookmarks.
Regular users never need it, and it invites the T1 exploit. **Fix:** drop the footer
link; admins already get an "Admin panel" entry in their user-menu dropdown.

### T3 — Account copy promises more than localStorage delivers
Auth is entirely browser-local (`mx_users`, per-user keys), yet the login page says
"Pick up exactly where you left off" and register says "watch your accuracy climb week
after week" — both imply cross-device sync. A cleared browser or a second device loses
everything, with no warning, no export, and **no forgot-password flow at all** (a
forgotten password is unrecoverable). **Fix (short term):** honest copy ("saved on this
device"), add progress export/import (F5 below), add a "clearing your browser data
erases your account" note. **Fix (long term):** real auth (Turso or a hosted provider).

---

## 2. Broken or misleading flows

### F1 — Practice sessions do not survive a refresh
Mock tests fully resume (`mx_mockstate_*`: answers, marks, deadline, anti-cheat on
expiry). Practice, daily, and bookmark-revision sessions keep nothing: refresh at
Q48/100 and everything is gone, with no `beforeunload` guard either. This is the single
biggest workflow gap in the product. **Fix:** reuse the mock pattern
(`mx_practicestate_*` keyed by a session id) and add a "Resume session" banner.

### F2 — Question-bank search silently misses JEE questions
On `pyq.html`, searching with **"All exams"** only searches the five eagerly loaded
general banks (~52 KB of questions). The 74 JEE shards are never fetched, so a search
that should span 21,906 questions actually spans a few hundred, and the user just sees
"No questions found" or a misleading count. **Fix:** show the real scope
("Searching ~600 of 21,906 — pick an exam to include JEE years"), or load the selected
scope on demand before searching, with a visible progress state.

### F3 — Weak-chapter "Practice" links can silently drop the chapter
Dashboard weak-area links go to `practice.html?exam=…&subject=…&chapter=…`. Practice
defaults the year selector to the latest year, and `populateChapterSelect()` hides
chapters with 0 questions in that year — so the `chapter` param can fail to apply and
the student practices the whole subject instead of the weak chapter. **Fix:** when
`chapter` is present, keep the option visible even at 0 (label "(0 this year)") or load
all years of that exam.

### F4 — Mock tests can advertise more questions than they serve
Cards and instructions show the def's `displayCount`, but `materializeMock()` filters
to gradeable (`hasAnswer`) questions only at the end — a "50 Qs" test can become 42
after Start. **Fix:** show the materialized count on the instructions screen
("42 gradeable questions in this paper") before the timer starts.

### F5 — Daily streak is shown to logged-out users as a permanent "0-day streak"
`UserData` is per-user; anonymous daily attempts are never recorded
(`engine._grade` records only when logged in), so the streak pill always reads
"0-day streak — build the habit!" for guests, which reads like the product is broken.
**Fix:** track an anonymous local streak in localStorage, or show a login CTA instead
of the number.

### F5b — Same situation, two different messages
`practice.html?mode=bookmarks` logged-out shows "No bookmarks yet" (and never prompts
login), while `bookmarks.html` correctly shows the login prompt for the identical
state. **Fix:** reuse `MX.UI.loginPrompt` in the practice bookmarks mode.

### F6 — Daily CTA promises a timer that doesn't exist
Home CTA band: "Five questions, five minutes." Daily mode has no timer — it counts up.
**Fix:** add a soft 5:00 target chip, or reword.

### F7 — Hero stats show wrong numbers until JS loads
Static HTML hero says "50+ practice questions / 7 exams / 7 mock tests" while the
eyebrow line says "21,906+ PYQs". JS replaces them, but SEO snippets, no-JS visitors,
and slow connections all see the wrong numbers. **Fix:** hardcode 21,906+ / 7 / 7 in
the HTML; `browse.js` already re-renders the live values.

---

## 3. Consistency gaps

### C1 — Dashboard and Bookmarks are missing from the primary nav
Desktop and mobile nav list Exams / Practice / Mock Tests / Previous Papers / Daily.
`dashboard.html` and `bookmarks.html` exist but are reachable only from the footer or
the logged-in user dropdown — logged-out users can't reach them from the header at all.
**Fix:** add them to the nav (or swap the least-used item), and show them in the mobile
menu for logged-in users.

### C2 — Keyboard shortcuts exist in practice but not in mocks
Practice supports 1–4 / A–D / Enter / arrow keys. The mock runner — the mode that most
needs speed because of the countdown — supports none. **Fix:** port the same key
handler into `mock.js` (guard against focus in the integer input).

### C3 — Question navigation dots vanish for sets over 30
`engine._renderDots()` returns empty for >30 questions with no explanation, so a
75-question paper practice loses palette navigation entirely, while mocks always show
one. **Fix:** windowed dots (like the pyq pagination) instead of removing them.

### C4 — Negative marking is invisible until the summary
The scorebar shows Answered / Correct / Wrong / Time; the score "with negative
marking" appears only at the end. **Fix:** add a live score chip to the scorebar.

### C5 — Footer "Exams" column lists 4 of 7 exams
SSC CGL, IBPS PO, RRB NTPC, UPSC CSE Prelims are linked; JEE Main, JEE Advanced and
CUET (the largest chunk of the bank) are not. **Fix:** link all exams, or auto-generate
the column from `data/exams.json`.

### C6 — The "+1 / 0" marks badge reads like option counts
Every question head shows a `+1 / 0` badge (marks for correct / wrong) with no label.
**Fix:** add a `title` tooltip ("Marks: +1 correct, 0 wrong") or render "+1 / −0".

### C7 — External dependency policy is inconsistent
KaTeX was deliberately self-hosted in `vendor/`, yet all 12 pages still load three
font families from `fonts.googleapis.com` — render-blocking and a single point of
failure that shifts layout when it fails. **Fix:** self-host woff2 subsets under
`vendor/fonts/` (same policy as KaTeX), or reduce to two families.

### C8 — Dashboard recent-activity shows raw LaTeX
`dashboard.js` prints `q.text.slice(0, 44)` in the table, but `math.js` isn't loaded on
the dashboard, so LaTeX-heavy questions show raw `\frac{…}` text. **Fix:** load
`math.js` and use `MX.Math.renderPlain` for the snippet (the engine summary already
does this correctly).

---

## 4. Accessibility & polish

- **P1 — Modals don't manage focus.** `modal()` sets `aria-modal="true"` but never
  traps focus, never restores it on close, and `confirmModal()` never resolves when
  dismissed with Esc/backdrop (the awaiting promise just hangs — harmless today, a
  trap tomorrow). Trap focus, restore on close, resolve `false` on dismiss.
- **P2 — Header icon buttons are blank until JS paints them.** The theme toggle and
  hamburger render as empty squares on slow loads. Inline default SVGs in the HTML.
- **P3 — No `404.html`.** GitHub Pages serves its default 404 with no brand, no nav,
  no way back. Add a branded 404 with links to Practice / Exams / Daily.
- **P4 — No About / Privacy / Contact pages and no feedback channel.** There is no way
  to report a wrong answer — critical for a bank where answers are sometimes *inferred
  from solutions* (`answerInferred`). Minimum: an About + Privacy page (localStorage
  data practices) and a "Report this question" action (even just a prefilled GitHub
  issue link).
- **P5 — No `site.webmanifest` / `apple-touch-icon`.** Mobile bookmark icons fall back
  to screenshots. Small fix; also the first step toward a PWA.
- **P6 — Minor copy drift.** "All difficulty levels" (practice) vs "All difficulty"
  (pyq); homepage "resets every day at midnight" is timezone-dependent.

---

## 5. Missing features worth building (prioritized)

| # | Feature | Why | Effort |
|---|---------|-----|--------|
| F-1 | **Practice session resume/persistence** | Fixes F1; reuse the mock state pattern | Small |
| F-2 | **"Retry wrong questions only"** from the session summary | Closes the practice loop; the summary already has every result | Small |
| F-3 | **Progress export/import (JSON)** | Protects against localStorage loss; portable until real auth (pairs with T3) | Small |
| F-4 | **Question-type filter (MCQ / multi-correct / numerical)** | `Bank.filter({type})` already supports it — no UI exposes it (practice, pyq) | Small |
| F-5 | **"Report a question"** | Quality loop for 21,906 questions with inferred answers (pairs with P4) | Small |
| F-6 | **One-click "Practice my weak areas (10 Qs)"** on the dashboard | The hero promises targeted improvement; today the user must assemble it manually | Small |
| F-7 | **Student custom test builder** | Admins can compose custom mocks; students can't build "30 Qs / 45 min / Physics only" from filters. Reuse `materializeMock` | Medium |
| F-8 | **Header site-wide search** | Promote the pyq question search once F2's scope fix lands | Medium |
| F-9 | **Per-question deep links (`pyq.html?q=uid`)** | uids are stable (`uidFor`); enables sharing/discussing one question | Small |
| F-10 | **Time analytics** (per-question time, pace vs target) | Attempts store no time data today; dashboard trends stop at accuracy | Medium |
| F-11 | **PWA + offline shard caching** | Service worker caching visited year shards; big win for repeat visits and flaky networks | Medium |
| F-12 | **Bilingual UI (EN/HI)** | Papers carry `languages` metadata (English/Hindi/Bengali) but the UI is EN-only | Large |

---

## 6. Quick wins (each ≤ 30 minutes)

1. Remove demo-hint from `login.html` + remove the admin seed (T1).
2. Remove "Admin panel" from the footer (T2).
3. Hardcode real hero stats in `index.html` (F7).
4. Add Dashboard + Bookmarks to the nav (C1).
5. Add a branded `404.html` (P3).
6. `loginPrompt` in `practice.html?mode=bookmarks` (F5b).
7. Resolve `confirmModal` on Esc/backdrop (P1, one-line `onClose` hook).
8. Anonymous daily streak → local storage or login CTA (F5).
9. `renderPlain` for dashboard snippets (C8).
10. Question-type filter selects wired to `Bank.filter({type})` (F-4).

---

## 7. Note for the Turso migration (context)

The DB-first → static-fallback fetch path is already wired end-to-end
(`js/turso.js`, the `tursoSourceFor()` hook in `data.js`, `docs/TURSO.md`, admin write
path). When the migration happens, the frontend needs only `turso-config.js` values —
no UI rework. One UX note to carry over: if DB latency becomes visible, reword the
load-failure banner in `data.js` so "question bank failed to load" doesn't appear while
the fallback shard is still being tried (it is silent today, which is correct).

---

## 8. Follow-up audit — NEET release (December 2026)

A second pass ran the site locally (static server + headless Chromium), walked every
page and every primary flow (practice builder incl. NEET, papers browser incl. NEET
papers, mock test run-through, daily challenge, owner bootstrap + login, dashboard,
admin panel, dark mode, mobile viewports). Console was clean and no request failed on
any page. Findings:

### M-1 — PYQ page overflows horizontally on phones (fixed)
`pyq.html` scrolled to 687px on a 390px viewport. Root cause: `.badge` is
`white-space: nowrap`, and a paper card can carry a badge with a long subject list
("Reasoning Ability · Quantitative Aptitude · English Language"), so the flex row's
min-content width inflated the surrounding `1fr` grid track (and the filters column
with it). **Fix:** `.browse-layout > * { min-width: 0 }` plus
`.badge { white-space: normal }` inside the 640px media block. All 16 pages re-checked
at 390px - no horizontal scroll remains (the dashboard reading of 426px was a
transient during chart animation; it settles at 390px).

### M-2 — NEET-era counts were stale across the site (fixed)
The corpus grew from 21,906 to 31,342 previous-year questions (JEE Main 18,006 +
JEE Advanced 3,900 + NEET 9,436) and to 332 real papers, but `index.html` still
hardcoded "21,906+ PYQs / 21,906+ Practice questions / 7 Exams covered", `about.html`
said "21,906+ ... 281 real papers" with NEET missing from the exam list, and the
footer "Exams" column on all 16 pages lacked a NEET link. **Fix:** hardcoded the
current totals (31,342+ PYQs / 31,432+ practice questions incl. the 90 general-bank
questions / 8 exams / 332 papers), added NEET to every list, and added the
`exam.html?exam=NEET` footer link to all 13 standard footers. Meta descriptions now
mention NEET. `README.md` and `docs/TELEGRAM-SERVERLESS.md` were synced (JEE-only
numbers stay correct where they describe `jee_questions.json` alone).

### M-3 — Admin gate printed owner credentials to visitors (fixed)
`admin.js`'s locked gate said "Demo admin: admin@maxelit.com / Admin@123", but since
T1 the account only exists after the hidden owner bootstrap
(`login.html#bootstrap`) - so a visitor following the printed hint always got
"No account found with this email." **Fix:** the gate now explains the owner-only
bootstrap step instead of implying the credentials work out of the box.

### M-4 — NEET answer-key coverage is a data fact to keep in mind (accepted)
28% of NEET shards carry an explicit `option.correct` (source has the same 28% - the
splitter preserves it), and the runtime inference in `data.js` (letter + unambiguous
numeric matching) lifts effective machine-readable keys to 41% at load time. The
remaining 59% use the designed self-assess flow ("Official key unavailable - were you
right?") - honest, but worth knowing: scoring on NEET practice is partial until
official keys are backfilled into the source bank. No code change.
