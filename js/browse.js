/* Maxelit - browse.js
   Home page (hero stats, featured exams), exams listing and exam detail page.
   The exam detail page renders from the bank manifest (subjects, chapters
   grouped by unit, papers per year) without downloading any question chunks;
   questions are only fetched when the student starts practicing. */
'use strict';

(function () {
  const { $, escapeHTML, getParams } = MX;
  const { icon, examBadge, examAccent, emptyState } = MX.UI;

  const EXAM_ORDER = ['JEE Main', 'JEE Advanced', 'NEET', 'SSC CGL', 'IBPS PO', 'RRB NTPC', 'UPSC CSE Prelims', 'CUET (UG)'];

  function examCardHTML(e, counts) {
    const n = counts.byExam[e.name] || 0;
    const subjects = e.subjects && e.subjects.length ? e.subjects : MX.Bank.subjects(e.name);
    return '<article class="exam-card reveal" style="--exam-accent:' + (e.accent || '#0F5257') + '">' +
      '<div class="flex between"><div class="exam-ic">' + icon(e.icon || 'book', 22) + '</div>' +
      (n ? '<span class="badge">' + n.toLocaleString() + ' questions</span>' : '<span class="coming-soon">Coming soon</span>') + '</div>' +
      '<div><h3>' + escapeHTML(e.name) + '</h3><p class="exam-full">' + escapeHTML(e.full_name || '') + '</p></div>' +
      '<p class="exam-tag">' + escapeHTML(e.tagline || '') + '</p>' +
      '<div class="exam-meta-row"><span>' + subjects.length + ' subjects</span>' +
      '<a class="btn btn--soft btn--sm" href="exam.html?exam=' + encodeURIComponent(e.name) + '">Explore ' + icon('arrowRight', 14) + '</a></div>' +
      '</article>';
  }

  /* ---------- Home ---------- */
  function initHome() {
    MX.Bank.ready.then(() => {
      const counts = MX.Bank.counts();
      const mocks = MX.Bank.mocks();
      $('#hero-stats').innerHTML =
        '<div class="hero-stat"><div class="hs-value">' + counts.total.toLocaleString() + '+</div><div class="hs-label">Practice questions</div></div>' +
        '<div class="hero-stat"><div class="hs-value">' + counts.exams + '</div><div class="hs-label">Exams covered</div></div>' +
        '<div class="hero-stat"><div class="hs-value">' + mocks.length + '</div><div class="hs-label">Timed mock tests</div></div>' +
        '<div class="hero-stat"><div class="hs-value">100%</div><div class="hs-label">Free, forever</div></div>';

      const featured = EXAM_ORDER.map(n => MX.Bank.exams.find(e => e.name === n)).filter(Boolean)
        .concat(MX.Bank.exams.filter(e => !EXAM_ORDER.includes(e.name)));
      $('#featured-exams').innerHTML = featured.slice(0, 6).map(e => examCardHTML(e, counts)).join('');
      document.querySelectorAll('.reveal').forEach(el => el.classList.add('in-view'));
    });
  }

  /* ---------- Exams listing ---------- */
  function initExams() {
    MX.Bank.ready.then(() => {
      const counts = MX.Bank.counts();
      const grid = $('#exams-grid');
      const ordered = EXAM_ORDER.map(n => MX.Bank.exams.find(e => e.name === n)).filter(Boolean)
        .concat(MX.Bank.exams.filter(e => !EXAM_ORDER.includes(e.name)));
      grid.innerHTML = ordered.map(e => examCardHTML(e, counts)).join('');
      document.querySelectorAll('.reveal').forEach(el => el.classList.add('in-view'));
    });
  }

  /* ---------- Exam detail ---------- */
  function initExam() {
    MX.Bank.ready.then(() => {
      const params = getParams();
      const name = params.get('exam') || '';
      const meta = MX.Bank.examMeta(name);
      const root = $('#exam-root');

      if (!meta) {
        // distinguish a bad link from a failed catalog fetch
        const dataFailed = !MX.Bank.exams.length;
        root.innerHTML = emptyState(dataFailed ? 'refresh' : 'search',
          dataFailed ? 'Exam data failed to load' : 'Exam not found',
          dataFailed ? 'The question catalog could not be fetched. Check your connection and refresh the page.'
                     : 'The exam you are looking for is not in the catalog.',
          '<a class="btn btn--primary" href="exams.html">Browse all exams</a>');
        return;
      }

      const counts = MX.Bank.counts();
      const total = counts.byExam[meta.name] || 0;
      const papers = MX.Bank.papersFor(meta.name);
      const manifestExam = MX.Bank.isManifestExam(meta.name);
      const years = MX.Bank.years(meta.name);
      const subjects = (meta.subjects && meta.subjects.length ? meta.subjects : MX.Bank.subjects(meta.name));
      const practiceBase = 'practice.html?exam=' + encodeURIComponent(meta.name);
      const latestYear = years.length ? years[0] : null;

      /* Subject cards - counts from the manifest when available */
      const subjectCards = subjects.map(s => {
        let n = 0;
        const m = MX.Bank.manifestInfo();
        if (manifestExam && m && m.exams[meta.name] && m.exams[meta.name].subjects[s]) {
          n = m.exams[meta.name].subjects[s];
        } else {
          n = MX.Bank.filter({ exam: meta.name, subject: s }).length;
        }
        return '<a class="feature-card reveal in-view" href="' + practiceBase + '&subject=' + encodeURIComponent(s) + '" style="text-decoration:none">' +
          '<div class="feature-ic" style="--exam-accent:' + (meta.accent || '#0F5257') + '">' + icon('book', 20) + '</div>' +
          '<h3>' + escapeHTML(s) + '</h3><p>' + (n ? n.toLocaleString() + ' question' + (n === 1 ? '' : 's') + ' available' : 'Questions coming soon') + '</p></a>';
      }).join('');

      /* Chapters grouped by unit (manifest banks) or flat (small banks) */
      let chapterHTML = '';
      const chapters = MX.Bank.chapters(meta.name, null);
      if (chapters.length) {
        if (manifestExam) {
          const bySubject = {};
          chapters.forEach(c => { (bySubject[c.subject] = bySubject[c.subject] || []).push(c); });
          chapterHTML = Object.keys(bySubject).map(s => {
            const byUnit = {};
            bySubject[s].forEach(c => {
              const u = c.unit || 'Other';
              (byUnit[u] = byUnit[u] || []).push(c);
            });
            return '<div class="panel mb-16" style="margin-bottom:16px"><h4 style="margin-bottom:12px">' + escapeHTML(s) + '</h4>' +
              Object.keys(byUnit).sort().map(u =>
                '<details style="margin-bottom:8px"><summary style="cursor:pointer;font-weight:600;color:var(--muted);font-size:0.88rem;padding:4px 0">' + escapeHTML(u) +
                ' <span class="badge">' + byUnit[u].length + ' chapters</span></summary>' +
                '<div class="grid-2 mt-8" style="gap:10px;margin-top:8px">' + byUnit[u].map(c =>
                  '<a class="review-item" href="' + practiceBase + '&subject=' + encodeURIComponent(s) + '&chapter=' + encodeURIComponent(c.chapter) + '">' +
                  '<span class="ri-text">' + escapeHTML(c.display) + '</span>' +
                  '<span class="ri-ans">' + c.count + ' Qs ' + icon('arrowRight', 14) + '</span></a>').join('') +
                '</div></details>').join('') + '</div>';
          }).join('');
        } else {
          chapterHTML = '<div class="grid-2" style="gap:12px">' + chapters.map(c =>
            '<a class="review-item" href="' + practiceBase + '&chapter=' + encodeURIComponent(c.chapter) + '">' +
            '<span class="ri-text">' + escapeHTML(c.display) + '</span>' +
            '<span class="ri-ans">' + c.count + ' Qs ' + icon('arrowRight', 14) + '</span></a>').join('') + '</div>';
        }
      }

      /* Papers by year - latest year expanded, older years collapsed */
      const byYear = {};
      papers.forEach(p => { (byYear[p.year] = byYear[p.year] || []).push(p); });
      const yearKeys = Object.keys(byYear).sort((a, b) => b.localeCompare(a));
      const paperSection = yearKeys.map((y, i) =>
        '<details class="panel" style="margin-bottom:12px"' + (i === 0 ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;font-family:var(--font-display);font-weight:700;color:var(--ink)">' + escapeHTML(y) +
        ' <span class="badge">' + byYear[y].length + ' paper' + (byYear[y].length === 1 ? '' : 's') + '</span></summary>' +
        '<div class="grid-2 mt-16" style="gap:14px;margin-top:14px">' + byYear[y].map(p =>
          '<article class="paper-card"><div class="paper-info"><h3>' + escapeHTML(p.title) + '</h3>' +
          '<div class="paper-meta"><span class="badge">' + (p.questionCount != null ? p.questionCount : p.questions.length) + ' questions</span>' +
          ((p.languages || []).length ? '<span class="badge">' + escapeHTML(p.languages.join(', ')) + '</span>' : '') + '</div></div>' +
          '<div class="paper-actions"><a class="btn btn--soft btn--sm" href="pyq.html?paper=' + encodeURIComponent(p.id) + '">Browse</a>' +
          '<a class="btn btn--primary btn--sm" href="practice.html?paper=' + encodeURIComponent(p.id) + '">' + icon('play', 14) + ' Practice</a></div></article>'
        ).join('') + '</div></details>'
      ).join('');

      const marksInfo = meta.marks ? ' +' + meta.marks[0] + ' / ' + meta.marks[1] + ' marking' : '';
      root.innerHTML =
        '<div class="page-head"><div class="crumbs"><a href="index.html">Home</a> / <a href="exams.html">Exams</a> / <span>' + escapeHTML(meta.name) + '</span></div>' +
        '<div class="page-head-row"><div><h1>' + escapeHTML(meta.name) + '</h1>' +
        '<p class="lead">' + escapeHTML(meta.description || meta.tagline || '') + '</p></div>' +
        '<div class="flex" style="gap:10px;flex-wrap:wrap">' +
        (total ? '<a class="btn btn--primary" href="' + practiceBase + (latestYear ? '&year=' + latestYear : '') + '">' + icon('play', 15) + ' Practice now</a>' : '') +
        '<a class="btn btn--ghost" href="pyq.html?exam=' + encodeURIComponent(meta.name) + '">Previous papers</a></div></div>' +
        '<div class="flex mt-24" style="gap:10px;flex-wrap:wrap">' +
        '<span class="badge badge--exam" style="--exam-accent:' + (meta.accent || '#0F5257') + '">' + escapeHTML(meta.category || 'Exam') + '</span>' +
        '<span class="badge">' + total.toLocaleString() + ' questions</span>' +
        (years.length ? '<span class="badge">' + years[years.length - 1] + ' - ' + years[0] + '</span>' : '') +
        (papers.length ? '<span class="badge">' + papers.length + ' papers</span>' : '') +
        (marksInfo ? '<span class="badge badge--primary">' + marksInfo.trim() + '</span>' : '') +
        '</div></div>' +

        '<section class="section" style="padding-top:26px"><h2 class="section-title" style="font-size:1.3rem">Subjects</h2>' +
        '<div class="grid-3 mt-16">' + (subjectCards || '<p class="muted">No subjects yet.</p>') + '</div></section>' +

        (chapterHTML ? '<section class="section section--alt" style="padding:44px 0"><div class="container"><h2 class="section-title" style="font-size:1.3rem">Topics / Chapters</h2>' +
          '<p class="section-sub" style="margin-bottom:20px">Practice chapter-wise' + (latestYear ? ' - latest year by default, change it after you start' : '') + '.</p>' +
          chapterHTML + '</div></section>' : '') +

        (paperSection ? '<section class="section" style="padding-top:10px"><h2 class="section-title" style="font-size:1.3rem">Previous year papers</h2>' +
          '<p class="section-sub" style="margin-bottom:20px">Browse and attempt complete papers' + (yearKeys.length > 6 ? ' - older years are collapsed' : '') + '.</p>' +
          paperSection + '</section>' : '');
    });
  }

  const page = document.body.dataset.page;
  if (page === 'home') document.addEventListener('DOMContentLoaded', initHome);
  if (page === 'exams') document.addEventListener('DOMContentLoaded', initExams);
  if (page === 'exam') document.addEventListener('DOMContentLoaded', initExam);
})();
