# Maxelit — Practice Smarter for Competitive Exams

A modern, fully responsive **educational platform for competitive exam preparation and MCQ practice**, built with pure HTML, CSS and JavaScript — no frameworks, no build step, no dependencies. Deployable to GitHub Pages in one click.

Maxelit covers **SSC CGL, IBPS PO, RRB NTPC, UPSC CSE Prelims, CUET (UG), JEE Main and JEE Advanced** with exam-pattern questions, real negative marking, timed mock tests and honest performance analytics.

> Maxelit is an independent, original platform. It is inspired by the *functionality* of modern exam-prep sites but uses its own design system, branding and content.

---

## Features

**For students**

- **Interactive MCQ engine** — four options, instant answer verification, step-by-step explanations and a live score bar with accuracy tracking. Supports single-correct, multi-correct, numerical and self-assessed question types.
- **Timed mock tests** — countdown timer with warning state, question palette (answered / marked / current), mark for review, auto-submit on timeout, resume-after-refresh and a detailed result analysis with per-subject breakdown.
- **Daily practice challenge** — a deterministic 5-question set per day across all exams, with streak tracking and a last-7-days strip.
- **Previous-year papers browser** — papers grouped by exam and year, plus full-text search with filters for exam, year, subject, topic and difficulty.
- **Student dashboard** — accuracy donut, 14-day activity trend, subject-wise accuracy bars, weak-chapter detection, mock score history and recent activity.
- **Bookmarks** — star any question and revisit it in a dedicated revision list (also practisable as a set).
- **Keyboard shortcuts** — `1–4` / `A–D` to answer, `←` / `→` to navigate while practicing.
- **Dark mode**, mobile-first responsive layout, accessibility (skip links, ARIA roles, focus states, reduced-motion support) and per-page SEO meta + sitemap + robots.txt.

**For admins**

- **Question management** — add / edit / delete questions in the same schema-v2 JSON format used by the data files (exam, year, paper, subject, chapter, difficulty, marks, options, solution). Core file questions are read-only; custom ones are stored in the browser.
- **Mock test builder** — pick any questions from the bank, set title and duration, done.
- **Exam categories** — add or edit exam metadata (name, tagline, subjects, icon, accent color).
- **User management** — view registered users, toggle admin/student roles, delete accounts.

## Quick start (local)

The question bank is loaded with `fetch()`, so the site must be served over HTTP (opening `index.html` directly from disk will not load questions):

```bash
cd maxelit
python3 -m http.server 8080
# or: npx serve .
```

Then open <http://localhost:8080>.

## Deploy to GitHub Pages

1. Push this repository to GitHub.
2. **Settings → Pages → Source: `main` branch, `/ (root)` → Save.**
3. Your site goes live at `https://<username>.github.io/maxelit/`.

If you use a custom domain, update the canonical URLs in the `<head>` of each HTML file, `robots.txt` and `sitemap.xml`.

## Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@maxelit.com` | `Admin@123` |

The admin account is seeded automatically the first time the site runs in a browser. Register normally to create student accounts. **Change or remove the seed before using this in production** (see `js/auth.js`).

> Authentication, bookmarks and analytics are intentionally front-end only (localStorage) to keep the project deployable anywhere as a static site. For production, back the same interfaces in `js/auth.js` with a real authentication service and database.

## Project structure

```
├── index.html                  # Homepage (hero, featured exams, features, CTA)
├── exams.html                  # All exam categories
├── exam.html                   # Exam detail: subjects, topics, papers (?exam=)
├── practice.html               # Practice builder + MCQ engine (?exam=&subject=&chapter=&paper=&mode=)
├── pyq.html                    # Previous papers + question bank search
├── mock-tests.html             # Mock test catalog
├── mock-test.html              # Timed test runner (?test=)
├── daily.html                  # Daily challenge + streak
├── bookmarks.html              # Personal revision list
├── dashboard.html              # Performance analytics
├── login.html / register.html  # Auth pages
├── admin.html                  # Admin panel (questions, tests, categories, users)
├── css/style.css               # Complete design system (tokens, dark mode, responsive)
├── js/
│   ├── utils.js                # DOM helpers, seeded RNG, storage, formatting
│   ├── auth.js                 # Demo auth + per-user data (bookmarks/attempts/results)
│   ├── data.js                 # Bank loader, normalizer, filters, mock resolver
│   ├── ui.js                   # Icons, theme, nav, toasts, modals, shared renderers
│   ├── engine.js               # PracticeSession (MCQ engine with explanations)
│   ├── charts.js               # Dependency-free canvas charts (donut, line)
│   ├── practice.js / pyq.js / mock.js / daily.js / bookmarks.js
│   ├── dashboard.js / admin.js / browse.js / auth-page.js
├── data/
│   ├── exams.json              # Exam category metadata
│   ├── jee_questions.json      # JEE Main bank (schema v2)
│   ├── general_questions.json  # SSC / IBPS / RRB / UPSC / CUET sample bank (schema v2)
│   └── mock_tests.json         # Mock test definitions
├── favicon.svg / robots.txt / sitemap.xml / LICENSE / .gitignore
```

## Question data format (schema v2)

Questions are grouped by **exam → year → paper → subject** with shared metadata at the parent level:

```json
{
  "schema": { "version": 2 },
  "questions": {
    "SSC CGL": {
      "2024": [
        {
          "id": "ssc-cgl-2024-tier1-sample",
          "title": "SSC CGL 2024 Tier-1 Sample Paper",
          "subjects": {
            "General Awareness": [
              {
                "id": "ssc-ga-art51a",
                "type": "mcq",
                "difficulty": "Easy",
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
                  "answer": { "text": ["B"], "correct_options": ["B"], "source": "explicit" }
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
- Absent fields are empty/null — the normalizer tolerates missing solutions and answers.

**To add a new bank:** drop a schema-v2 JSON file into `data/` and add its path to `BANK_FILES` in `js/data.js`. Practice, papers, search, analytics and mocks pick it up automatically.

## Design system

All styling lives in `css/style.css` on CSS custom properties — change the brand in seconds:

```css
:root {
  --primary: #4A3AFF;   /* electric indigo */
  --accent: #FFB020;    /* amber */
  --ink: #0E1130;       /* near-black navy */
  ...
}
```

Dark mode is a token override on `[data-theme="dark"]`, toggled from the header and persisted per browser. Typography uses Plus Jakarta Sans (display) + Inter (body) with system fallbacks.

## Roadmap

- KaTeX rendering for LaTeX question text
- Hindi and other language variants
- Real backend (auth + database) behind the existing `Auth`/`UserData` interfaces
- Import/export of bookmark lists and custom banks (JSON download/upload)

## License

[MIT](LICENSE) — free to use, modify and deploy. The sample question bank in `data/general_questions.json` consists of original demo items; `data/jee_questions.json` contains public exam questions in the schema-v2 format described above.
