/* Tilexam - mock.js
   Mock tests: listing page + timed test runner with countdown, question
   palette, mark-for-review, auto-submit, resume and detailed result analysis.
   Papers are materialized (and lazy bank files loaded) when Start is pressed;
   the seed is deterministic so a resumed test shows the same paper. */
'use strict';

(function () {
  const { $, escapeHTML, getParams, fmtClock, pct, store } = MX;
  const { icon, toast, modal, confirmModal, closeModal, emptyState, questionHeadHTML, optionsStaticHTML, explanationHTML } = MX.UI;

  /* ==================== LISTING PAGE ==================== */
  function initList() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(() => {
      const wrap = $('#mock-list');
      const mocks = MX.Bank.mocks();
      if (!mocks.length) {
        wrap.innerHTML = emptyState('clock', 'No mock tests yet', 'Mock tests will appear here once questions are added to the bank.');
        return;
      }
      wrap.innerHTML = mocks.map(m => {
        const meta = m.exam ? MX.Bank.examMeta(m.exam) : null;
        const accent = meta && meta.accent ? meta.accent : '#4A3AFF';
        const marking = meta && meta.marks ? '+' + meta.marks[0] + ' / ' + meta.marks[1] : 'mixed marking';
        return '<article class="test-card reveal in-view">' +
          '<div class="flex between" style="flex-wrap:wrap">' +
          '<div class="exam-ic" style="--exam-accent:' + accent + ';background:color-mix(in srgb,' + accent + ' 13%,transparent);color:' + accent + '">' + icon(meta && meta.icon ? meta.icon : 'layers', 22) + '</div>' +
          (m.custom ? '<span class="badge badge--primary">Custom</span>' : '') + '</div>' +
          '<h3>' + escapeHTML(m.title) + '</h3>' +
          '<p class="muted small" style="flex:1">' + escapeHTML(m.description || '') + '</p>' +
          '<div class="exam-meta-row">' +
          '<span>' + icon('list', 14) + ' ' + m.displayCount + ' Qs</span>' +
          '<span>' + icon('clock', 14) + ' ' + m.duration_minutes + ' min</span>' +
          '<span>' + icon('trophy', 14) + ' ' + marking + '</span>' +
          '<a class="btn btn--primary btn--sm" href="mock-test.html?test=' + encodeURIComponent(m.id) + '">' + icon('play', 14) + ' Start</a>' +
          '</div></article>';
      }).join('');
    });
  }

  /* ==================== RUNNER PAGE ==================== */
  let def = null;
  let questions = [];
  let run = null;
  let timerInt = null;
  let submitted = false;
  let mockKeyHandler = null; // C2: keyboard shortcuts in the timed runner

  function stateKey(id) { return 'mx_mockstate_' + id; }

  function loadState() {
    const saved = store.get(stateKey(def.id), null);
    const deadline = Date.now() + def.duration_minutes * 60000;
    if (saved && saved.submitted && saved.result) {
      // keep submitted runs reviewable after a reload (renderResult uses
      // Bank.getAsync so the lazy year chunks load on demand)
      return saved;
    }
    if (saved && !saved.submitted && saved.started) {
      if (saved.deadline > Date.now() + 1000) return saved;
      // the clock ran out while the page was closed: restore the run and
      // auto-submit it. resetting here would hand back a full timer with a
      // clean answer sheet - an easy way to cheat the duration.
      saved.expired = true;
      return saved;
    }
    return { started: false, deadline, answers: {}, marked: [], idx: 0, submitted: false };
  }

  function saveState() { if (run) store.set(stateKey(def.id), run); }

  async function materialize() {
    const qs = await MX.Bank.materializeMock(def.id);
    if (!qs || !qs.length) throw new Error('no-questions');
    questions = qs;
    return qs;
  }

  function initRunner() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(async () => {
      const id = getParams().get('test');
      def = MX.Bank.mockById(id);
      const root = $('#test-root');
      if (!def) {
        root.innerHTML = emptyState('clock', 'Test not found', 'This mock test does not exist or has no questions.',
          '<a class="btn btn--primary" href="mock-tests.html">Back to mock tests</a>');
        return;
      }
      run = loadState();
      document.title = def.title + ' - Tilexam';
      if (run.submitted) {
        submitted = true;
        questions = [];
        renderResult(run.result);
      } else if (run.started && run.expired) {
        // grade what was answered instead of offering a fresh timer
        try {
          await materialize();
          run.deadline = Date.now();
          submit(true);
        } catch (e) {
          console.warn('Tilexam: could not grade expired attempt', e);
          store.remove(stateKey(def.id));
          run = { started: false, deadline: Date.now() + def.duration_minutes * 60000, answers: {}, marked: [], idx: 0, submitted: false };
          renderInstructions(false);
        }
      } else if (run.started) {
        renderInstructions(true);
      } else {
        renderInstructions(false);
      }
    });
  }

  function renderInstructions(resumable) {
    const meta = def.exam ? MX.Bank.examMeta(def.exam) : null;
    const marking = meta && meta.marks ? '+' + meta.marks[0] + ' for correct, ' + meta.marks[1] + ' for wrong' : 'real per-question marking';
    $('#test-root').innerHTML =
      '<div class="panel" style="max-width:760px;margin:0 auto">' +
      '<div class="center"><h2 style="font-size:1.5rem">' + escapeHTML(def.title) + '</h2>' +
      '<p class="muted" style="margin-top:6px">' + escapeHTML(def.description || 'Timed mock test') + '</p></div>' +
      '<div class="meta-grid mt-24">' +
      '<div class="meta-cell"><div class="mv" id="mi-count">' + def.displayCount + '</div><div class="ml">Questions</div></div>' +
      '<div class="meta-cell"><div class="mv">' + def.duration_minutes + ' min</div><div class="ml">Duration</div></div>' +
      '<div class="meta-cell"><div class="mv">' + (meta ? '+' + meta.marks[0] : 'Real') + '</div><div class="ml">Per correct</div></div>' +
      '<div class="meta-cell"><div class="mv">' + (meta ? meta.marks[1] : 'Neg.') + '</div><div class="ml">Per wrong</div></div>' +
      '</div>' +
      '<ul class="instructions-list">' +
      '<li>' + icon('clock', 17) + '<span>The timer starts as soon as you begin. The test <b>auto-submits</b> when time runs out.</span></li>' +
      '<li>' + icon('check', 17) + '<span>Questions carry <b>' + marking + '</b>, taken from the real exam pattern. Skipped questions score 0.</span></li>' +
      '<li>' + icon('flag', 17) + '<span>Use <b>Mark for review</b> to flag questions you want to revisit before submitting.</span></li>' +
      '<li>' + icon('zap', 17) + '<span>Keyboard shortcuts work here too: <b>1-4</b> / <b>A-D</b> to pick, <b>Enter</b> to save &amp; next, <b>&larr;</b>/<b>&rarr;</b> to move.</span></li>' +
      '<li>' + icon('refresh', 17) + '<span>' + (resumable ? 'You have a <b>test in progress</b> - your answers and the remaining time are saved.' : 'Your progress is saved in this browser tab, so an accidental refresh will not lose your answers.') + '</span></li>' +
      '</ul>' +
      (!MX.Auth.isLoggedIn() ? '<div class="demo-hint">You are not logged in - you can still take the test, but the result will not be saved to your dashboard. <a href="login.html?next=' + encodeURIComponent('mock-test.html?test=' + def.id) + '">Log in first</a>.</div>' : '') +
      '<p class="hint center" id="mi-note" style="margin-top:10px"></p>' +
      '<div class="center mt-24">' +
      (resumable ? '<button class="btn btn--primary btn--lg" id="resume-test">' + icon('play', 16) + ' Resume test</button>' +
        '<button class="btn btn--ghost" id="restart-test" style="margin-left:10px">Start over</button>'
        : '<button class="btn btn--primary btn--lg" id="start-test">' + icon('play', 16) + ' Start test</button>') +
      '</div></div>';

    const begin = async btn => {
      btn.disabled = true; btn.innerHTML = icon('refresh', 15) + ' Preparing your paper…';
      try {
        await materialize();
        if (!run.started) {
          run.started = true;
          run.deadline = Date.now() + def.duration_minutes * 60000;
        }
        saveState();
        renderRunning();
      } catch (err) {
        console.error(err);
        toast('Could not load the questions for this test. The bank file may be missing - see the README about generating data/banks/.', 'error');
        btn.disabled = false; btn.innerHTML = icon('play', 16) + (resumable ? ' Resume test' : ' Start test');
      }
    };
    const startBtn = $('#start-test');
    if (startBtn) startBtn.addEventListener('click', () => begin(startBtn));
    const resumeBtn = $('#resume-test');
    if (resumeBtn) resumeBtn.addEventListener('click', () => begin(resumeBtn));
    const restartBtn = $('#restart-test');
    if (restartBtn) restartBtn.addEventListener('click', () => {
      store.remove(stateKey(def.id));
      run = { started: false, deadline: Date.now() + def.duration_minutes * 60000, answers: {}, marked: [], idx: 0, submitted: false };
      renderInstructions(false);
    });

    // F4: fetch the paper in the background so the instructions show the real
    // gradeable count before the timer starts - a "50 Qs" card can materialize
    // fewer questions when some lack a machine-readable answer key
    if (!run.started && !run.submitted) {
      materialize().then(qs => {
        const cell = $('#mi-count');
        if (!cell) return;
        cell.textContent = qs.length;
        const note = $('#mi-note');
        if (note && qs.length !== def.displayCount) {
          const diff = def.displayCount - qs.length;
          note.innerHTML = 'This paper serves <b>' + qs.length + ' gradeable</b> questions - ' +
            diff + ' listed question' + (diff === 1 ? '' : 's') +
            ' lack a machine-readable answer key and are excluded from timed runs.';
        }
      }).catch(() => { /* Start surfaces the load error */ });
    }
  }

  function renderRunning() {
    const root = $('#test-root');
    root.innerHTML =
      '<div class="test-topbar"><div class="container test-topbar-inner">' +
      '<span class="t-title">' + escapeHTML(def.title) + '</span>' +
      '<div class="flex">' +
      '<span class="timer" id="t-timer" role="timer" aria-live="off">' + icon('clock', 16) + '<span id="t-time">--:--</span></span>' +
      '<button class="btn btn--danger btn--sm" id="t-submit">Submit test</button></div></div></div>' +
      '<div class="container test-layout">' +
      '<div><div id="t-qarea"></div>' +
      '<div class="test-q-actions">' +
      '<button class="btn btn--ghost" id="t-clear">Clear response</button>' +
      '<button class="btn btn--ghost" id="t-prev">' + icon('arrowLeft', 15) + ' Previous</button>' +
      '<button class="btn btn--soft" id="t-mark">' + icon('flag', 15) + ' Mark &amp; next</button>' +
      '<button class="btn btn--primary" id="t-next">Save &amp; next ' + icon('arrowRight', 15) + '</button>' +
      '</div></div>' +
      '<aside class="palette-panel panel"><h4 style="margin-bottom:12px">Question palette</h4>' +
      '<div class="palette" id="t-palette"></div>' +
      '<div class="pal-legend">' +
      '<div class="lg"><i class="lg--answered"></i> Answered</div>' +
      '<div class="lg"><i class="lg--marked"></i> Marked for review</div>' +
      '<div class="lg"><i></i> Not answered</div>' +
      '<div class="lg"><i class="lg--current"></i> Current question</div>' +
      '</div></aside></div>';

    $('#t-submit').addEventListener('click', () => confirmSubmit());
    // one delegated listener survives every paintPalette() innerHTML rebuild
    $('#t-palette').addEventListener('click', e => {
      const b = e.target.closest('.pal-btn');
      if (!b) return;
      run.idx = parseInt(b.dataset.i, 10);
      renderQuestion(); paintPalette(); saveState();
    });
    $('#t-clear').addEventListener('click', () => { run.answers[questions[run.idx].uid] = []; paintPalette(); renderQuestion(); saveState(); });
    $('#t-prev').addEventListener('click', () => { if (run.idx > 0) { run.idx--; renderQuestion(); paintPalette(); saveState(); } });
    $('#t-next').addEventListener('click', () => { if (run.idx < questions.length - 1) { run.idx++; renderQuestion(); paintPalette(); saveState(); } else confirmSubmit(); });
    $('#t-mark').addEventListener('click', () => {
      const uid = questions[run.idx].uid;
      run.marked = run.marked.includes(uid) ? run.marked.filter(x => x !== uid) : run.marked.concat([uid]);
      if (run.idx < questions.length - 1) run.idx++;
      renderQuestion(); paintPalette(); saveState();
    });

    // C2: the timed mode is where speed matters most - port the practice keys
    mockKeyHandler = e => {
      if (submitted) return;
      if (document.querySelector('.modal-root')) return; // a dialog is open
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
      const q = questions[run.idx];
      if (!q) return;
      const keyMap = { '1': 'A', '2': 'B', '3': 'C', '4': 'D', a: 'A', b: 'B', c: 'C', d: 'D' };
      const k = e.key.toLowerCase();
      if (keyMap[k] && q.options.length) {
        const target = Array.from($('#t-qarea').querySelectorAll('.opt')).find(b => b.dataset.label === keyMap[k]);
        if (target) { e.preventDefault(); target.click(); return; }
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        // flush a not-yet-debounced integer answer before Save & next
        const intIn = $('#t-int');
        if (intIn && intIn.value.trim()) {
          run.answers[q.uid] = [intIn.value.trim()];
          paintPalette();
        }
        $('#t-next').click();
        return;
      }
      if (e.key === 'ArrowRight') { e.preventDefault(); $('#t-next').click(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); $('#t-prev').click(); }
    };
    document.addEventListener('keydown', mockKeyHandler);

    renderQuestion();
    paintPalette();
    startTimer();
    window.addEventListener('beforeunload', beforeUnloadGuard);
  }

  function beforeUnloadGuard(e) {
    if (!submitted) { e.preventDefault(); e.returnValue = ''; }
  }

  function renderQuestion() {
    const q = questions[run.idx];
    const picked = (run.answers[q.uid] || []);

    let inputHTML;
    if (q.type === 'mcqm') {
      inputHTML = '<div class="options">' + q.options.map(o =>
        '<button type="button" class="opt' + (picked.includes(o.label) ? ' is-selected' : '') + '" data-label="' + escapeHTML(o.label) + '">' +
        '<span class="opt-label">' + escapeHTML(o.label) + '</span><span class="opt-text">' + MX.UI.mrender(o.text) + '</span></button>').join('') + '</div>';
    } else if (q.type === 'integer') {
      inputHTML = '<div class="flex mt-16" style="gap:10px"><input class="input" id="t-int" type="text" inputmode="decimal" placeholder="Type your answer" style="max-width:320px" value="' + escapeHTML(picked[0] || '') + '"></div>';
    } else {
      inputHTML = '<div class="options">' + q.options.map(o =>
        '<button type="button" class="opt' + (picked[0] === o.label ? ' is-selected' : '') + '" data-label="' + escapeHTML(o.label) + '">' +
        '<span class="opt-label">' + escapeHTML(o.label) + '</span><span class="opt-text">' + MX.UI.mrender(o.text) + '</span></button>').join('') + '</div>';
    }

    $('#t-qarea').innerHTML = '<div class="q-card">' + questionHeadHTML(q, { index: run.idx, total: questions.length }) + inputHTML + '</div>';

    $('#t-qarea').querySelectorAll('.opt').forEach(btn => btn.addEventListener('click', () => {
      const uid = q.uid;
      if (q.type === 'mcqm') {
        const cur = new Set(run.answers[uid] || []);
        if (cur.has(btn.dataset.label)) cur.delete(btn.dataset.label); else cur.add(btn.dataset.label);
        run.answers[uid] = Array.from(cur);
        btn.classList.toggle('is-selected');
      } else {
        run.answers[uid] = [btn.dataset.label];
        $('#t-qarea').querySelectorAll('.opt').forEach(b => b.classList.remove('is-selected'));
        btn.classList.add('is-selected');
      }
      paintPalette(); saveState();
    }));
    const intIn = $('#t-int');
    if (intIn) intIn.addEventListener('input', debounce(() => {
      run.answers[q.uid] = intIn.value.trim() ? [intIn.value.trim()] : [];
      paintPalette(); saveState();
    }, 250));
  }

  function paintPalette() {
    const pal = $('#t-palette');
    if (!pal) return;
    pal.innerHTML = questions.map((q, i) => {
      const answered = (run.answers[q.uid] || []).length > 0;
      const marked = run.marked.includes(q.uid);
      let cls = 'pal-btn';
      if (answered) cls += ' answered';
      if (marked) cls += ' marked';
      if (i === run.idx) cls += ' current';
      return '<button class="' + cls + '" data-i="' + i + '" aria-label="Question ' + (i + 1) + (answered ? ', answered' : '') + (marked ? ', marked' : '') + '">' + (i + 1) + '</button>';
    }).join('');
  }

  function startTimer() {
    stopTimer();
    const tick = () => {
      const remaining = Math.floor((run.deadline - Date.now()) / 1000);
      const t = $('#t-time');
      if (t) t.textContent = fmtClock(remaining);
      const timerEl = $('#t-timer');
      if (timerEl) timerEl.classList.toggle('warn', remaining <= 60);
      if (remaining <= 0) {
        stopTimer();
        if (!submitted) {
          modal({
            title: "Time's up!",
            html: '<p>The duration of this test is over. Your answers have been submitted automatically.</p>',
            dismissible: false,
            actions: [{ label: 'View result', cls: 'btn--primary', onClick: () => { submit(true); } }]
          });
        }
      }
    };
    tick();
    timerInt = setInterval(tick, 1000);
  }
  function stopTimer() { if (timerInt) { clearInterval(timerInt); timerInt = null; } }

  function confirmSubmit() {
    const answered = questions.filter(q => (run.answers[q.uid] || []).length > 0).length;
    const marked = run.marked.length;
    confirmModal('Submit test?',
      '<div class="meta-grid" style="grid-template-columns:repeat(3,1fr)">' +
      '<div class="meta-cell"><div class="mv" style="color:var(--success)">' + answered + '</div><div class="ml">Answered</div></div>' +
      '<div class="meta-cell"><div class="mv" style="color:var(--danger)">' + (questions.length - answered) + '</div><div class="ml">Unanswered</div></div>' +
      '<div class="meta-cell"><div class="mv" style="color:#B47700">' + marked + '</div><div class="ml">Marked</div></div></div>' +
      '<p class="small muted" style="margin:10px 0 0">You cannot change answers after submitting.</p>',
      'Submit now', true).then(ok => { if (ok) submit(false); });
  }

  function submit(auto) {
    if (submitted) return;
    submitted = true;
    stopTimer();
    closeModal();
    if (mockKeyHandler) { document.removeEventListener('keydown', mockKeyHandler); mockKeyHandler = null; }
    window.removeEventListener('beforeunload', beforeUnloadGuard);

    let correct = 0, wrong = 0, skipped = 0, score = 0, maxScore = 0;
    const perSubject = {};
    const details = questions.map(q => {
      const picked = run.answers[q.uid] || [];
      maxScore += q.marks[0];
      const subj = perSubject[q.subject] = perSubject[q.subject] || { total: 0, correct: 0 };
      subj.total++;
      let status = 'skipped';
      if (picked.length) {
        let ok;
        if (q.type === 'mcqm') ok = picked.slice().sort().join('|') === q.correctLabels.slice().sort().join('|');
        else if (q.type === 'integer') {
          const targets = ((q.correctLabels.join(', ') || q.answerText).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
          const given = parseFloat(picked[0]);
          ok = !isNaN(given) && targets.some(t => Math.abs(t - given) < 1e-6);
        } else ok = q.correctLabels.includes(picked[0]);
        status = ok ? 'correct' : 'wrong';
        if (ok) { correct++; score += q.marks[0]; subj.correct++; } else { wrong++; score += q.marks[1]; }
      } else skipped++;
      return { uid: q.uid, picked, status };
    });
    score = Math.round(score * 100) / 100;
    const attempted = correct + wrong;
    const result = {
      testId: def.id, title: def.title, exam: def.exam,
      score, maxScore, correct, wrong, skipped, total: questions.length,
      accuracy: pct(correct, attempted), timeUsed: def.duration_minutes * 60 - Math.max(0, Math.floor((run.deadline - Date.now()) / 1000)),
      auto, details, perSubject
    };

    if (MX.Auth.isLoggedIn()) {
      MX.UserData.addResult(result);
      details.forEach(d => {
        const q = MX.Bank.get(d.uid);
        if (!q || d.status === 'skipped') return;
        MX.UserData.addAttempt({
          uid: q.uid, exam: q.exam, subject: q.subject, chapter: q.chapter,
          correct: d.status === 'correct' ? 1 : 0, mode: 'mock'
        });
      });
    }
    run.submitted = true;
    run.result = result;
    saveState();
    renderResult(result);
  }

  function renderResult(r) {
    stopTimer();
    const root = $('#test-root');
    const attempted = r.correct + r.wrong;
    const subjRows = Object.keys(r.perSubject).map(s => {
      const v = r.perSubject[s];
      return '<tr><td class="t-strong">' + escapeHTML(s) + '</td><td>' + v.total + '</td><td style="color:var(--success)">' + v.correct + '</td><td style="color:var(--danger)">' + (v.total - v.correct) + '</td><td><b>' + pct(v.correct, v.total) + '%</b></td></tr>';
    }).join('');

    root.innerHTML =
      '<div class="panel result-hero">' +
      '<div class="score-ring"><canvas id="ring-canvas" width="168" height="168"></canvas>' +
      '<div class="ring-center"><span class="sc-value">' + pct(r.score, r.maxScore) + '%</span><span class="sc-label">Score</span></div></div>' +
      '<h2 style="font-size:1.45rem">' + escapeHTML(r.title) + (r.auto ? ' <span class="badge badge--danger">Auto-submitted</span>' : '') + '</h2>' +
      '<p class="muted">' + r.score + ' out of ' + r.maxScore + ' marks · finished in ' + fmtClock(r.timeUsed) + '</p>' +
      '<div class="stat-chips">' +
      '<div class="stat-chip stat-chip--ok"><span class="v">' + r.correct + '</span><span class="l">Correct</span></div>' +
      '<div class="stat-chip stat-chip--bad"><span class="v">' + r.wrong + '</span><span class="l">Wrong</span></div>' +
      '<div class="stat-chip"><span class="v">' + r.skipped + '</span><span class="l">Skipped</span></div>' +
      '<div class="stat-chip"><span class="v">' + r.accuracy + '%</span><span class="l">Accuracy (' + attempted + ' attempted)</span></div>' +
      '</div>' +
      (Object.keys(r.perSubject).length > 1 ? '<div class="table-wrap mt-32" style="max-width:560px;margin-left:auto;margin-right:auto"><table class="table"><thead><tr><th>Subject</th><th>Qs</th><th>Correct</th><th>Wrong</th><th>Accuracy</th></tr></thead><tbody>' + subjRows + '</tbody></table></div>' : '') +
      '<div class="flex mt-32" style="justify-content:center;flex-wrap:wrap">' +
      '<a class="btn btn--ghost" href="mock-tests.html">More tests</a>' +
      '<button class="btn btn--soft" id="r-retake">' + icon('refresh', 15) + ' Retake</button>' +
      (MX.Auth.isLoggedIn() ? '<a class="btn btn--primary" href="dashboard.html">View dashboard</a>' : '<a class="btn btn--primary" href="register.html">Create account to save results</a>') +
      '</div></div>' +
      '<h3 class="year-group-title mt-32">' + icon('list', 18) + ' Detailed review</h3>' +
      '<div id="r-review"></div>';

    const canvas = $('#ring-canvas');
    if (canvas && MX.Charts) {
      MX.Charts.donut(canvas, [
        { value: r.correct, color: '#0E9F6E' },
        { value: r.wrong, color: '#E5484D' },
        { value: r.skipped, color: '#B6BCCF' }
      ], { size: 168, center: { value: r.score, label: 'of ' + r.maxScore }, centerSize: 26 });
    }

    const review = $('#r-review');
    // details reference lazy-bank questions; after a reload the year chunks are
    // not loaded yet, so plain Bank.get() would silently drop every card.
    Promise.all(r.details.map(d => MX.Bank.getAsync(d.uid))).then(qs => {
      r.details.forEach((d, i) => {
        const q = qs[i];
        if (!q) return;
        const card = document.createElement('div');
        card.className = 'q-card';
        card.style.marginBottom = '16px';
        const yourPick = d.picked.length ? d.picked : null;
      const optsHTML = q.options.length ? '<div class="options options--static">' + q.options.map(o => {
        let cls = 'opt';
        if (q.hasAnswer && o.correct) cls += ' is-correct';
        else if (yourPick && yourPick.includes(o.label) && !o.correct) cls += ' is-wrong';
        return '<div class="' + cls + '"><span class="opt-label">' + escapeHTML(o.label) + '</span><span class="opt-text">' + MX.UI.mrender(o.text) + '</span><span class="opt-state">' + icon('check', 18) + '</span></div>';
      }).join('') + '</div>' : '';
        card.innerHTML = questionHeadHTML(q, { index: i, total: r.total }) + optsHTML +
          (yourPick ? '<p class="small muted mb-0 mt-16"><b>Your answer:</b> ' + escapeHTML(yourPick.join(', ')) + ' &nbsp;·&nbsp; <b>Status:</b> ' + d.status + '</p>' : '<p class="small muted mb-0 mt-16"><b>Not attempted</b></p>') +
          (q.hasAnswer || q.solutionText ? '<div class="explain">' + '<div class="explain-title">' + icon('info', 17) + ' Solution</div>' + explanationHTML(q, yourPick) + '</div>' : '');
        review.appendChild(card);
      });
    });

    $('#r-retake').addEventListener('click', () => {
      store.remove(stateKey(def.id));
      window.location.reload();
    });
  }

  const page = document.body.dataset.page;
  if (page === 'mock-tests') document.addEventListener('DOMContentLoaded', initList);
  if (page === 'mock-test') document.addEventListener('DOMContentLoaded', initRunner);
})();
