/* Maxelit - practice.js
   Configurable practice page: filter by exam / year / subject / topic / difficulty,
   or practice a whole paper (?paper=), or practice bookmarks (?mode=bookmarks).
   Large per-year banks are lazy-loaded when the corresponding year is selected. */
'use strict';

(function () {
  const { $, escapeHTML, getParams, seededPick } = MX;
  const { icon, toast, emptyState } = MX.UI;

  let currentLoad = null; // {exam, year, promise} - the bank file being fetched in the background

  function populateExamSelect(sel) {
    sel.innerHTML = '<option value="">All exams</option>' + MX.Bank.exams.map(e =>
      '<option value="' + escapeHTML(e.name) + '">' + escapeHTML(e.name) + '</option>').join('');
  }

  function populateYearSelect(sel, exam) {
    const years = MX.Bank.years(exam);
    if (!years.length) { sel.innerHTML = '<option value="">All years</option>'; return; }
    let totalBytes = 0, totalQ = 0;
    let html = years.map(y => {
      const ym = MX.Bank.yearMeta(exam, y);
      if (ym) { totalBytes += ym.bytes; totalQ += ym.questions; }
      return '<option value="' + y + '">' + y + ' - ' + (ym ? ym.questions + ' questions' : '') + '</option>';
    }).join('');
    const mb = (totalBytes / 1048576).toFixed(1);
    html += '<option value="">All years (' + totalQ + ' questions, ~' + mb + ' MB)</option>';
    sel.innerHTML = html;
    sel.value = years[0]; // default: latest year
  }

  function populateSubjectSelect(sel, exam, year) {
    // one pass over the bank instead of one full filter per subject option
    const counts = {};
    if (year) {
      MX.Bank.all().forEach(q => {
        if (q.exam === exam && q.year === String(year)) counts[q.subject] = (counts[q.subject] || 0) + 1;
      });
    }
    const subjects = MX.Bank.subjects(exam || null).filter(s => !year || (counts[s] || 0) > 0);
    sel.innerHTML = '<option value="">All subjects</option>' +
      subjects.map(s => '<option value="' + escapeHTML(s) + '">' + escapeHTML(s) + '</option>').join('');
  }

  function populateChapterSelect(sel, exam, subject, year) {
    const counts = {};
    if (year && exam) {
      MX.Bank.all().forEach(q => {
        if (q.exam === exam) counts[q.chapter] = (counts[q.chapter] || 0) + 1;
      });
    }
    const chapters = MX.Bank.chapters(exam || null, subject || null)
      .filter(c => !year || !exam || (counts[c.chapter] || 0) > 0)
      .sort((a, b) => a.display.localeCompare(b.display));
    sel.innerHTML = '<option value="">All topics</option>' + chapters.map(c =>
      '<option value="' + escapeHTML(c.chapter) + '">' + escapeHTML(c.display) + (c.count ? ' (' + c.count + ')' : '') + '</option>').join('');
    sel.disabled = !chapters.length;
  }

  /* Load the bank file(s) for the current selection in the background so the
     preview and the subject/chapter selects reflect real data. */
  function backgroundLoad(exam, year) {
    if (!exam || !MX.Bank.isManifestExam(exam)) { currentLoad = null; return; }
    if (currentLoad && currentLoad.exam === exam && currentLoad.year === year) return;
    let promise;
    if (year) {
      promise = MX.Bank.loadYear(exam, year);
    } else {
      promise = Promise.resolve(); // "all years" loads on Start only
    }
    currentLoad = { exam, year, promise };
    if (year) {
      updatePreviewLoading();
      promise.then(() => { refreshDependents(); });
    }
  }

  function refreshDependents() {
    const exam = $('#f-exam').value, year = $('#f-year') ? $('#f-year').value : '';
    populateSubjectSelect($('#f-subject'), exam, year || null);
    $('#f-subject').value = '';
    populateChapterSelect($('#f-chapter'), exam, '', year || null);
    updateCountPreview(readCfg());
  }

  function updatePreviewLoading() {
    const el = $('#p-preview');
    if (el) el.innerHTML = icon('refresh', 15) + ' Loading question bank for this year…';
    const start = $('#p-start');
    if (start) { start.disabled = true; start.innerHTML = icon('refresh', 15) + ' Loading…'; }
  }

  function updateCountPreview(cfg) {
    const el = $('#p-preview');
    if (!el) return;
    const start = $('#p-start');
    const list = MX.Bank.filter(cfg);
    if (list.length) {
      el.innerHTML = icon('zap', 15) + ' <b>' + list.length + '</b> question' + (list.length === 1 ? '' : 's') + ' match your filters';
    } else {
      const meta = cfg.exam && cfg.year ? MX.Bank.yearMeta(cfg.exam, cfg.year) : null;
      el.innerHTML = icon('info', 15) + ' No questions match - try widening the filters' +
        (meta ? ' (this year has ' + meta.questions + ' questions)' : '');
    }
    if (start) {
      start.disabled = !list.length;
      start.innerHTML = icon('play', 15) + ' Start practicing';
    }
  }

  function readCfg() {
    const yearSel = $('#f-year');
    return {
      exam: $('#f-exam').value,
      year: yearSel && yearSel.closest('#f-year-wrap') && !yearSel.closest('#f-year-wrap').hidden && yearSel.value ? yearSel.value : null,
      subject: $('#f-subject').value,
      chapter: $('#f-chapter').value,
      difficulty: $('#f-difficulty').value,
      count: parseInt($('#f-count').value, 10) || 0
    };
  }

  async function ensureLoaded(cfg, progressCb) {
    if (!cfg.exam || !MX.Bank.isManifestExam(cfg.exam)) return;
    if (cfg.year) {
      await MX.Bank.loadYear(cfg.exam, cfg.year);
    } else if (currentLoad && currentLoad.exam === cfg.exam && currentLoad.promise) {
      await currentLoad.promise;
    } else {
      await MX.Bank.loadExamAll(cfg.exam, progressCb);
    }
  }

  function startSession(questions, meta) {
    const area = $('#practice-area');
    const config = $('#practice-config');
    config.classList.add('hidden');
    area.classList.remove('hidden');
    area.innerHTML = '';
    const session = new MX.PracticeSession({
      questions, mode: 'practice', title: meta.title, subtitle: meta.subtitle
    });
    session.mount(area);
    const back = document.createElement('button');
    back.className = 'btn btn--ghost btn--sm';
    back.innerHTML = icon('arrowLeft', 15) + ' Change filters';
    back.style.marginTop = '16px';
    back.addEventListener('click', () => {
      session.destroy();
      area.classList.add('hidden');
      config.classList.remove('hidden');
      updateCountPreview(readCfg());
    });
    area.appendChild(back);
  }

  function init() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(async () => {
      const params = getParams();

      /* ---- Paper mode ---- */
      if (params.get('paper')) {
        const paper = await MX.Bank.loadPaper(params.get('paper'));
        if (paper) {
          $('#practice-config').classList.add('hidden');
          $('#practice-area').classList.remove('hidden');
          new MX.PracticeSession({
            questions: seededPick(paper.questions, paper.questions.length, paper.id),
            mode: 'practice',
            title: paper.title,
            subtitle: 'Full paper practice'
          }).mount($('#practice-area'));
          return;
        }
        toast('Paper not found - showing the practice builder instead.', 'error');
      }

      /* ---- Bookmarks mode ---- */
      if (params.get('mode') === 'bookmarks') {
        $('#practice-config').classList.add('hidden');
        const uids = MX.UserData.getBookmarks();
        const qs = (await Promise.all(uids.map(uid => MX.Bank.getAsync(uid)))).filter(Boolean);
        const area = $('#practice-area');
        area.classList.remove('hidden');
        if (qs.length) {
          new MX.PracticeSession({
            questions: qs, mode: 'bookmarks', title: 'Bookmark revision', subtitle: 'Your saved questions'
          }).mount(area);
        } else {
          area.innerHTML = emptyState('star', 'No bookmarks yet',
            'Bookmark questions while practicing to build your personal revision list.',
            '<a class="btn btn--primary" href="practice.html">Start practicing</a>');
        }
        return;
      }

      /* ---- Normal config mode ---- */
      const examSel = $('#f-exam'), subjSel = $('#f-subject'), chapSel = $('#f-chapter'), yearSel = $('#f-year'), yearWrap = $('#f-year-wrap');
      populateExamSelect(examSel);
      populateSubjectSelect(subjSel, null, null);
      populateChapterSelect(chapSel, null, null, null);

      const onExamChange = () => {
        const exam = examSel.value;
        if (exam && MX.Bank.isManifestExam(exam)) {
          yearWrap.hidden = false;
          populateYearSelect(yearSel, exam);
          backgroundLoad(exam, yearSel.value);
        } else {
          yearWrap.hidden = true;
          currentLoad = null;
          populateSubjectSelect(subjSel, exam || null, null);
          populateChapterSelect(chapSel, exam || null, null, null);
          updateCountPreview(readCfg());
        }
      };

      // preselect from query params (links from exam pages etc.)
      if (params.get('exam')) { examSel.value = params.get('exam'); }
      onExamChange();
      if (params.get('year') && !yearWrap.hidden) { yearSel.value = params.get('year'); backgroundLoad(examSel.value, yearSel.value); }
      if (params.get('subject')) { subjSel.value = params.get('subject'); }
      populateChapterSelect(chapSel, examSel.value, subjSel.value, readCfg().year);
      if (params.get('chapter')) chapSel.value = params.get('chapter');
      if (params.get('difficulty')) $('#f-difficulty').value = params.get('difficulty');
      if (params.get('count')) $('#f-count').value = params.get('count');
      if (currentLoad && currentLoad.promise) {
        currentLoad.promise.then(() => {
          // reapply subject preselect once the year data is in
          if (params.get('subject')) { populateSubjectSelect(subjSel, examSel.value, readCfg().year); subjSel.value = params.get('subject'); }
          populateChapterSelect(chapSel, examSel.value, subjSel.value, readCfg().year);
          if (params.get('chapter')) chapSel.value = params.get('chapter');
          updateCountPreview(readCfg());
        });
      } else {
        updateCountPreview(readCfg());
      }

      examSel.addEventListener('change', onExamChange);
      yearSel.addEventListener('change', () => {
        const exam = examSel.value;
        subjSel.value = ''; chapSel.innerHTML = '<option value="">All topics</option>';
        backgroundLoad(exam, yearSel.value);
        updatePreviewLoading();
        if (!yearSel.value) {
          // "All years" - subject/chapter selects from aggregate metadata
          populateSubjectSelect(subjSel, exam, null);
          populateChapterSelect(chapSel, exam, subjSel.value, null);
        }
      });
      subjSel.addEventListener('change', () => {
        populateChapterSelect(chapSel, examSel.value, subjSel.value, readCfg().year);
        updateCountPreview(readCfg());
      });
      chapSel.addEventListener('change', () => updateCountPreview(readCfg()));
      $('#f-difficulty').addEventListener('change', () => updateCountPreview(readCfg()));

      $('#p-form').addEventListener('submit', async e => {
        e.preventDefault();
        const startBtn = $('#p-start');
        const cfg = readCfg();
        startBtn.disabled = true;
        startBtn.innerHTML = icon('refresh', 15) + ' Loading questions…';
        try {
          await ensureLoaded(cfg, (done, total) => {
            startBtn.innerHTML = icon('refresh', 15) + ' Loading ' + done + '/' + total + ' years…';
          });
          const list = MX.Bank.filter(cfg);
          if (!list.length) { toast('No questions match these filters.', 'error'); return; }
          const questions = cfg.count > 0
            ? MX.Bank.practiceSet(Object.assign({}, cfg, { count: cfg.count, seed: 'p' + Date.now() }))
            : MX.Bank.practiceSet(Object.assign({}, cfg, { seed: 'p' + Date.now() }));
          const bits = [cfg.exam || 'All exams'];
          if (cfg.year) bits.push(cfg.year);
          if (cfg.subject) bits.push(cfg.subject);
          if (cfg.chapter) bits.push(MX.Bank.chapters(cfg.exam, null).find(c => c.chapter === cfg.chapter) ? MX.Bank.chapters(cfg.exam, null).find(c => c.chapter === cfg.chapter).display : cfg.chapter);
          if (cfg.difficulty) bits.push(cfg.difficulty);
          startSession(questions, { title: bits.join(' · ') });
        } finally {
          startBtn.disabled = false;
          startBtn.innerHTML = icon('play', 15) + ' Start practicing';
        }
      });
    }).catch(err => { console.error(err); toast('Could not load the question bank.', 'error'); });
  }

  if (document.body.dataset.page === 'practice') document.addEventListener('DOMContentLoaded', init);
})();
