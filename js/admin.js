/* Maxelit - admin.js
   Admin panel: question management (schema v2), mock test builder,
   exam categories and user administration. Core data files are read-only;
   admin edits live in localStorage and merge on top of the core bank.
   Adds a Database tab for the optional Turso question DB (status, write
   token, publish custom questions). */
'use strict';

(function () {
  const { $, $$, escapeHTML, slugify, fmtDate } = MX;
  const { icon, toast, modal, confirmModal, closeModal, emptyState, loginPrompt } = MX.UI;

  const PER_PAGE = 12;
  const TYPES = ['mcq', 'mcqm', 'integer', 'subjective', 'fill-blanks', 't/f'];
  const TYPE_LABELS = { mcq: 'Single correct', mcqm: 'Multiple correct', integer: 'Numerical', subjective: 'Subjective', 'fill-blanks': 'Fill blanks', 't/f': 'True / False' };
  const DIFFS = ['Easy', 'Moderate', 'Hard'];
  const ICON_NAMES = ['book', 'briefcase', 'bank', 'train', 'landmark', 'atom', 'flask', 'target', 'layers', 'zap', 'fileText', 'calendar'];

  const state = {
    tab: 'questions',
    q: { search: '', exam: '', page: 1 },
    pickerSelected: []
  };

  /* ==================== Guard ==================== */
  function init() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(() => {
      if (!MX.Auth.isAdmin()) {
        $('#admin-root').innerHTML =
          '<div class="panel center" style="padding:48px 28px">' +
          '<div class="empty-ic">' + icon('settings', 26) + '</div>' +
          '<h3 style="margin-bottom:8px">Admin access required</h3>' +
          '<p class="muted" style="max-width:46ch;margin:0 auto 8px">Log in with an administrator account to manage questions, mock tests, categories and users.</p>' +
          '<p class="small muted" style="max-width:52ch;margin:0 auto 20px">Admin accounts are not seeded for visitors. The site owner runs the one-time bootstrap - open <code>login.html#bootstrap</code> once on their device - and then logs in with the owner credentials (for the demo instance: <code>admin@maxelit.com</code> / <code>Admin@123</code>).</p>' +
          '<div class="flex" style="justify-content:center">' +
          '<a class="btn btn--primary" href="login.html?next=admin.html">Log in as admin</a>' +
          '<a class="btn btn--ghost" href="index.html">Back to home</a></div></div>';
        return;
      }
      renderTabs();
      renderTab();
    }).catch(err => { console.error(err); toast('Could not load the admin panel.', 'error'); });
  }

  /* ==================== Shell ==================== */
  function renderTabs() {
    $('#admin-root').innerHTML =
      '<div class="tabs" role="tablist">' +
      '<button class="tab active" id="at-questions" role="tab">Questions</button>' +
      '<button class="tab" id="at-mocks" role="tab">Mock tests</button>' +
      '<button class="tab" id="at-exams" role="tab">Exam categories</button>' +
      '<button class="tab" id="at-users" role="tab">Users</button>' +
      '<button class="tab" id="at-database" role="tab">Database</button>' +
      '</div><div id="admin-body"></div>';
    const map = { 'at-questions': 'questions', 'at-mocks': 'mocks', 'at-exams': 'exams', 'at-users': 'users', 'at-database': 'database' };
    Object.keys(map).forEach(id => {
      $('#' + id).addEventListener('click', () => {
        state.tab = map[id];
        $$('#admin-root .tab').forEach(t => t.classList.remove('active'));
        $('#' + id).classList.add('active');
        renderTab();
      });
    });
  }

  function renderTab() {
    if (state.tab === 'questions') renderQuestions();
    else if (state.tab === 'mocks') renderMocks();
    else if (state.tab === 'exams') renderExams();
    else if (state.tab === 'users') renderUsers();
    else if (state.tab === 'database') renderDatabase();
  }

  function originChip(custom) {
    return custom
      ? '<span class="origin-chip origin-chip--custom">custom</span>'
      : '<span class="origin-chip origin-chip--core">core</span>';
  }

  /* ==================== Questions tab ==================== */
  function renderQuestions() {
    const body = $('#admin-body');
    const exams = ['<option value="">All exams</option>'].concat(
      MX.Bank.exams.map(e => '<option value="' + escapeHTML(e.name) + '"' + (state.q.exam === e.name ? ' selected' : '') + '>' + escapeHTML(e.name) + '</option>')).join('');

    body.innerHTML =
      '<div class="admin-toolbar">' +
      '<div class="search-box">' +
      '<svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
      '<input class="input" id="aq-search" type="search" placeholder="Search question text…" value="' + escapeHTML(state.q.search) + '"></div>' +
      '<select class="select" id="aq-exam" style="max-width:220px">' + exams + '</select>' +
      '<button class="btn btn--primary" id="aq-add">' + icon('plus', 16) + ' Add question</button>' +
      '</div><div id="aq-table"></div><div id="aq-pager"></div>' +
      '<p class="hint" style="margin-top:14px">' + icon('info', 14) + ' Core questions come from the data files and are read-only here. Add or edit your own questions - they are stored in this browser and merged on top of the core bank for every page.</p>';

    const rerender = () => { state.q.page = 1; drawQTable(); };
    $('#aq-search').addEventListener('input', MX.debounce(() => { state.q.search = $('#aq-search').value.trim(); rerender(); }, 250));
    $('#aq-exam').addEventListener('change', () => { state.q.exam = $('#aq-exam').value; rerender(); });
    $('#aq-add').addEventListener('click', () => questionForm(null));
    drawQTable();
  }

  function drawQTable() {
    const list = MX.Bank.filter({ search: state.q.search, exam: state.q.exam });
    const totalPages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    state.q.page = MX.clamp(state.q.page, 1, totalPages);
    const slice = list.slice((state.q.page - 1) * PER_PAGE, state.q.page * PER_PAGE);
    const wrap = $('#aq-table');

    if (!list.length) {
      wrap.innerHTML = emptyState('search', 'No questions found', 'Adjust the search or add a new question.');
      $('#aq-pager').innerHTML = '';
      return;
    }

    wrap.innerHTML = '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Question</th><th>Exam</th><th>Subject</th><th>Type</th><th>Marks</th><th>Origin</th><th></th>' +
      '</tr></thead><tbody>' + slice.map(q =>
        '<tr><td class="t-strong" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        escapeHTML(q.text.replace(/\n/g, ' ').slice(0, 80)) + (q.text.length > 80 ? '…' : '') + '</td>' +
        '<td>' + escapeHTML(q.exam) + '</td><td>' + escapeHTML(q.subject) + '</td>' +
        '<td>' + escapeHTML(TYPE_LABELS[q.type] || q.type) + '</td>' +
        '<td>+' + q.marks[0] + ' / ' + q.marks[1] + '</td>' +
        '<td>' + originChip(q.custom) + '</td>' +
        '<td><div class="row-actions">' +
        (q.custom ? '<button class="icon-btn" data-edit="' + escapeHTML(q.uid) + '" title="Edit" aria-label="Edit">' + icon('edit', 15) + '</button>' +
          '<button class="icon-btn" data-del="' + escapeHTML(q.uid) + '" title="Delete" aria-label="Delete">' + icon('trash', 15) + '</button>' : '') +
        '</div></td></tr>').join('') + '</tbody></table></div>';

    $('#aq-pager').innerHTML = totalPages > 1 ?
      '<div class="pagination">' +
      '<button class="page-btn" id="aq-prev"' + (state.q.page <= 1 ? ' disabled' : '') + '>&larr; Prev</button>' +
      '<span class="page-info">Page ' + state.q.page + ' of ' + totalPages + ' · ' + list.length + ' questions</span>' +
      '<button class="page-btn" id="aq-next"' + (state.q.page >= totalPages ? ' disabled' : '') + '>Next &rarr;</button></div>' : '';

    const pv = $('#aq-prev'); if (pv) pv.addEventListener('click', () => { state.q.page--; drawQTable(); });
    const nx = $('#aq-next'); if (nx) nx.addEventListener('click', () => { state.q.page++; drawQTable(); });
    wrap.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => questionForm(MX.Bank.get(b.dataset.edit))));
    wrap.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => deleteQuestion(b.dataset.del)));
  }

  /* ---------- question add/edit form ---------- */
  function questionForm(q) {
    const isEdit = !!q;
    const file = MX.Bank.customBankFile();

    const examNames = MX.Bank.exams.map(e => e.name);
    const paperTitles = [];
    Object.keys(file.questions || {}).forEach(ex => {
      Object.keys(file.questions[ex] || {}).forEach(yr => {
        (file.questions[ex][yr] || []).forEach(p => paperTitles.push(p.title));
      });
    });

    const root = modal({
      title: isEdit ? 'Edit question' : 'Add question',
      html:
      '<form id="qf" novalidate>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="qf-exam">Exam <span class="req">*</span></label><select class="select" id="qf-exam">' +
      examNames.map(n => '<option' + (q && q.exam === n ? ' selected' : '') + '>' + escapeHTML(n) + '</option>').join('') +
      '<option value="__new">+ New exam…</option></select></div>' +
      '<div class="field" id="qf-newexam-wrap" hidden><label for="qf-newexam">New exam name <span class="req">*</span></label><input class="input" id="qf-newexam" placeholder="e.g. State PSC"></div>' +
      '<div class="field"><label for="qf-year">Year <span class="req">*</span></label><input class="input" id="qf-year" value="' + (q ? escapeHTML(q.year) : '2026') + '"></div>' +
      '<div class="field"><label for="qf-paper">Paper title <span class="req">*</span></label><input class="input" id="qf-paper" list="qf-papers" value="' + (q ? escapeHTML(q.paperTitle) : '') + '" placeholder="e.g. Practice Set 1"><datalist id="qf-papers">' + paperTitles.map(t => '<option value="' + escapeHTML(t) + '">').join('') + '</datalist></div>' +
      '<div class="field"><label for="qf-subject">Subject <span class="req">*</span></label><input class="input" id="qf-subject" value="' + (q ? escapeHTML(q.subject) : '') + '" placeholder="e.g. Physics"></div>' +
      '<div class="field"><label for="qf-chapter">Chapter (slug)</label><input class="input" id="qf-chapter" value="' + (q ? escapeHTML(q.chapter) : 'general') + '" placeholder="e.g. thermodynamics"></div>' +
      '<div class="field"><label for="qf-diff">Difficulty</label><select class="select" id="qf-diff">' + DIFFS.map(d => '<option' + (q && q.difficulty === d ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></div>' +
      '<div class="field"><label for="qf-type">Type</label><select class="select" id="qf-type">' + TYPES.map(t => '<option value="' + t + '"' + (q && q.type === t ? ' selected' : '') + '>' + TYPE_LABELS[t] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label for="qf-mp">Marks for correct</label><input class="input" id="qf-mp" type="number" step="0.25" value="' + (q ? q.marks[0] : 1) + '"></div>' +
      '<div class="field"><label for="qf-mn">Marks for wrong (negative)</label><input class="input" id="qf-mn" type="number" step="0.25" value="' + (q ? q.marks[1] : 0) + '"></div>' +
      '</div>' +
      '<div class="field"><label for="qf-text">Question text <span class="req">*</span> <span class="hint" style="display:inline">- one line per row</span></label><textarea class="textarea" id="qf-text" required>' + (q ? escapeHTML(q.text) : '') + '</textarea></div>' +
      '<div id="qf-answers"></div>' +
      '<div class="field"><label for="qf-sol">Solution (one line per row)</label><textarea class="textarea" id="qf-sol" style="min-height:80px">' + (q ? escapeHTML(q.solutionText) : '') + '</textarea></div>' +
      '<p class="error-text" id="qf-error" role="alert"></p>' +
      '<div class="flex" style="justify-content:flex-end;gap:10px">' +
      '<button class="btn btn--ghost" type="button" id="qf-cancel">Cancel</button>' +
      '<button class="btn btn--primary" type="submit">' + (isEdit ? 'Save changes' : 'Add question') + '</button></div>' +
      '</form>',
      dismissible: true
    });

    const typeSel = $('#qf-type', root);
    const examSel = $('#qf-exam', root);

    examSel.addEventListener('change', () => {
      $('#qf-newexam-wrap', root).hidden = examSel.value !== '__new';
      if (examSel.value !== '__new' && !$('#qf-subject', root).value) {
        const subs = MX.Bank.subjects(examSel.value);
        $('#qf-subject', root).value = subs[0] || '';
      }
    });

    function drawAnswers() {
      const type = typeSel.value;
      const box = $('#qf-answers', root);
      const mkOpts = (multi) => {
        const count = Math.max(2, (q && q.type === type && q.options.length) ? q.options.length : 4);
        let html = '<div class="field"><label>Options <span class="req">*</span> <span class="hint" style="display:inline">- mark the correct ' + (multi ? 'options' : 'option') + '</span></label><div id="qf-opts" style="display:grid;gap:10px">';
        for (let i = 0; i < count; i++) {
          const label = String.fromCharCode(65 + i);
          const o = q && q.type === type && q.options[i] ? q.options[i] : null;
          html += '<div class="flex" style="gap:8px;align-items:center">' +
            '<span class="opt-label" style="width:30px;height:30px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;background:var(--surface-2);border:1px solid var(--border);font-weight:700">' + label + '</span>' +
            '<input class="input qf-opt-text" data-label="' + label + '" style="flex:1" placeholder="Option ' + label + ' text" value="' + (o ? escapeHTML(o.text.replace(/\n/g, ' ')) : '') + '">' +
            '<input class="qf-opt-correct" type="' + (multi ? 'checkbox' : 'radio') + '" name="qf-correct" data-label="' + label + '" aria-label="Option ' + label + ' is correct"' + (o && o.correct ? ' checked' : '') + ' style="width:17px;height:17px;accent-color:var(--primary)">' +
            '</div>';
        }
        html += '</div></div>';
        return html;
      };
      if (type === 'mcq' || type === 'mcqm') box.innerHTML = mkOpts(type === 'mcqm');
      else if (type === 't/f') box.innerHTML =
        '<div class="field"><label>Correct answer</label><div class="flex" style="gap:16px">' +
        '<label class="check-row"><input type="radio" name="tf" value="A"' + (q && q.correctLabels[0] === 'A' ? ' checked' : '') + '> True</label>' +
        '<label class="check-row"><input type="radio" name="tf" value="B"' + (q && q.correctLabels[0] === 'B' ? ' checked' : '') + '> False</label></div></div>';
      else if (type === 'integer') box.innerHTML =
        '<div class="field"><label for="qf-ans">Correct answer (number)</label><input class="input" id="qf-ans" inputmode="decimal" value="' + (q && q.correctLabels.length ? escapeHTML(q.correctLabels[0]) : '') + '" placeholder="e.g. 42"></div>';
      else if (type === 'fill-blanks') box.innerHTML =
        '<div class="field"><label for="qf-ans">Correct answer (text)</label><input class="input" id="qf-ans" value="' + (q && q.correctLabels.length ? escapeHTML(q.correctLabels[0]) : '') + '" placeholder="Exact expected text"></div>';
      else box.innerHTML = '<p class="hint">Subjective questions are self-assessed by students - write the model solution below.</p>';
    }
    typeSel.addEventListener('change', drawAnswers);
    drawAnswers();

    $('#qf-cancel', root).addEventListener('click', closeModal);
    $('#qf', root).addEventListener('submit', e => {
      e.preventDefault();
      const err = $('#qf-error', root);
      err.textContent = '';

      const type = typeSel.value;
      const examName = examSel.value === '__new' ? $('#qf-newexam', root).value.trim() : examSel.value;
      const year = $('#qf-year', root).value.trim();
      const paperTitle = $('#qf-paper', root).value.trim();
      const subject = $('#qf-subject', root).value.trim();
      const text = $('#qf-text', root).value.trim();
      const solution = $('#qf-sol', root).value.trim();

      if (!examName) { err.textContent = 'Please provide the exam.'; return; }
      if (!/^\d{4}$/.test(year)) { err.textContent = 'Year must be a 4-digit number.'; return; }
      if (!paperTitle) { err.textContent = 'Please provide a paper title.'; return; }
      if (!subject) { err.textContent = 'Please provide a subject.'; return; }
      if (!text) { err.textContent = 'Question text is required.'; return; }

      const mp = parseFloat($('#qf-mp', root).value) || 1;
      const mn = parseFloat($('#qf-mn', root).value) || 0;

      let options = [];
      let correctOptions = [];
      if (type === 'mcq' || type === 'mcqm') {
        $$('#qf-opts .qf-opt-text', root).forEach(inp => {
          const label = inp.dataset.label;
          const t = inp.value.trim();
          if (!t) return;
          options.push({ label, text: [t], correct: false });
        });
        if (options.length < 2) { err.textContent = 'Provide at least two non-empty options.'; return; }
        $$('#qf-opts .qf-opt-correct', root).forEach(c => {
          if (c.checked) correctOptions.push(c.dataset.label);
        });
        if (!correctOptions.length) { err.textContent = 'Mark at least one correct option.'; return; }
        if (type === 'mcq' && correctOptions.length > 1) { err.textContent = 'Single-correct questions need exactly one correct option.'; return; }
        options.forEach(o => { o.correct = correctOptions.includes(o.label); });
      } else if (type === 't/f') {
        const tf = root.querySelector('input[name="tf"]:checked');
        if (!tf) { err.textContent = 'Select whether the statement is true or false.'; return; }
        options = [
          { label: 'A', text: ['True'], correct: tf.value === 'A' },
          { label: 'B', text: ['False'], correct: tf.value === 'B' }
        ];
        correctOptions = [tf.value];
      } else if (type === 'integer' || type === 'fill-blanks') {
        const ans = $('#qf-ans', root).value.trim();
        if (type === 'integer' && ans && isNaN(parseFloat(ans))) { err.textContent = 'The numerical answer must be a number.'; return; }
        if (ans) correctOptions = [ans];
      }

      const question = {
        id: q ? q.qid : 'cq-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        type,
        difficulty: $('#qf-diff', root).value,
        chapter: slugify($('#qf-chapter', root).value || 'general'),
        marks: [mp, mn],
        question: { text: text.split('\n').map(s => s.trim()).filter(Boolean), options }
      };
      question.solution = { text: solution ? solution.split('\n').map(s => s.trim()).filter(Boolean) : [] };
      if (correctOptions.length) question.solution.answer = { correct_options: correctOptions };

      const customFile = MX.Bank.customBankFile();
      customFile.questions = customFile.questions || {};
      const ex = customFile.questions[examName] = customFile.questions[examName] || {};
      const yr = ex[year] = ex[year] || [];
      let paper = yr.find(p => p.title === paperTitle);
      if (!paper) {
        paper = { id: slugify(examName) + '-' + year + '-' + slugify(paperTitle), title: paperTitle, subjects: {} };
        yr.push(paper);
      }
      paper.subjects = paper.subjects || {};
      const arr = paper.subjects[subject] = paper.subjects[subject] || [];
      if (isEdit) {
        // remove the old copy anywhere in the custom file (same id)
        Object.keys(customFile.questions).forEach(e2 => Object.keys(customFile.questions[e2]).forEach(y2 => {
          (customFile.questions[e2][y2] || []).forEach(p2 => Object.keys(p2.subjects || {}).forEach(s2 => {
            p2.subjects[s2] = (p2.subjects[s2] || []).filter(x => x.id !== question.id);
          }));
        }));
        arr.push(question);
      } else {
        arr.push(question);
      }
      MX.Bank.saveCustomBankFile(customFile);
      closeModal();
      toast(isEdit ? 'Question updated.' : 'Question added to the bank.', 'success');
      renderTab();
    });
  }

  function deleteQuestion(uid) {
    const q = MX.Bank.get(uid);
    if (!q || !q.custom) return;
    confirmModal('Delete this question?', '<p>"' + escapeHTML(q.text.replace(/\n/g, ' ').slice(0, 90)) + '…"</p><p class="small muted">This only removes your custom question. Core bank questions cannot be deleted from here.</p>', 'Delete', true)
      .then(ok => {
        if (!ok) return;
        const file = MX.Bank.customBankFile();
        Object.keys(file.questions || {}).forEach(ex => Object.keys(file.questions[ex] || {}).forEach(yr => {
          (file.questions[ex][yr] || []).forEach(p => {
            Object.keys(p.subjects || {}).forEach(s => {
              p.subjects[s] = (p.subjects[s] || []).filter(x => x.id !== q.qid);
            });
          });
        }));
        MX.Bank.saveCustomBankFile(file);
        toast('Question deleted.', 'info');
        renderTab();
      });
  }

  /* ==================== Mock tests tab ==================== */
  function renderMocks() {
    const body = $('#admin-body');
    const mocks = MX.Bank.mocks();
    body.innerHTML =
      '<div class="admin-toolbar">' +
      '<p class="muted mb-0" style="flex:1">' + mocks.length + ' mock test' + (mocks.length === 1 ? '' : 's') + ' available to students</p>' +
      '<button class="btn btn--primary" id="mt-add">' + icon('plus', 16) + ' New mock test</button></div>' +
      '<div id="mt-table"></div>';

    $('#mt-add').addEventListener('click', () => mockForm());
    drawMockTable();
  }

  function drawMockTable() {
    const mocks = MX.Bank.mocks();
    $('#mt-table').innerHTML = '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Title</th><th>Questions</th><th>Duration</th><th>Origin</th><th></th></tr></thead><tbody>' +
      (mocks.length ? mocks.map(m =>
        '<tr><td class="t-strong">' + escapeHTML(m.title) + '</td>' +
        '<td>' + m.displayCount + '</td><td>' + m.duration_minutes + ' min</td>' +
        '<td>' + originChip(m.custom) + '</td>' +
        '<td><div class="row-actions">' +
        (m.custom ? '<button class="icon-btn" data-delm="' + escapeHTML(m.id) + '" title="Delete" aria-label="Delete">' + icon('trash', 15) + '</button>' : '') +
        '</div></td></tr>').join('') :
        '<tr><td colspan="5" class="muted center" style="padding:22px">No mock tests yet.</td></tr>') +
      '</tbody></table></div>';
    $$('#mt-table [data-delm]').forEach(b => b.addEventListener('click', () => {
      confirmModal('Delete this mock test?', '<p>Students will no longer see it. This cannot be undone.</p>', 'Delete', true).then(ok => {
        if (!ok) return;
        MX.Bank.saveCustomTests(MX.Bank.customTests().filter(t => t.id !== b.dataset.delm));
        toast('Mock test deleted.', 'info');
        drawMockTable();
      });
    }));
  }

  function mockForm() {
    const exams = MX.Bank.exams.map(e => e.name);
    const root = modal({
      title: 'New mock test',
      html:
      '<form id="mf" novalidate>' +
      '<div class="field"><label for="mf-title">Title <span class="req">*</span></label><input class="input" id="mf-title" placeholder="e.g. SSC CGL Speed Test 2"></div>' +
      '<div class="field"><label for="mf-desc">Description</label><input class="input" id="mf-desc" placeholder="Short line shown on the test card"></div>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="mf-mins">Duration (minutes) <span class="req">*</span></label><input class="input" id="mf-mins" type="number" min="1" value="15"></div>' +
      '<div class="field"><label for="mf-mode">Build from</label><select class="select" id="mf-mode"><option value="picker">Hand-picked questions</option><option value="source">Exam + subject filters</option></select></div>' +
      '</div>' +
      '<div id="mf-picker" class="field"><label>Pick questions <span class="hint" style="display:inline">- search and check the ones to include</span></label>' +
      '<input class="input" id="mf-qsearch" type="search" placeholder="Filter questions…">' +
      '<div class="qpicker mt-8" id="mf-qlist" style="margin-top:8px"></div>' +
      '<p class="hint" id="mf-qcount">0 selected</p></div>' +
      '<div id="mf-source" hidden>' +
      '<div class="field"><label for="mf-exam">Exam</label><select class="select" id="mf-exam">' + exams.map(n => '<option>' + escapeHTML(n) + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Subjects (leave empty for all)</label><div id="mf-subjects" class="flex" style="gap:8px;flex-wrap:wrap"></div></div>' +
      '<div class="field"><label for="mf-count">Number of questions</label><input class="input" id="mf-count" type="number" min="1" value="20"></div>' +
      '</div>' +
      '<p class="error-text" id="mf-error" role="alert"></p>' +
      '<div class="flex" style="justify-content:flex-end;gap:10px">' +
      '<button class="btn btn--ghost" type="button" id="mf-cancel">Cancel</button>' +
      '<button class="btn btn--primary" type="submit">Create test</button></div></form>'
    });

    state.pickerSelected = [];
    const modeSel = $('#mf-mode', root);
    modeSel.addEventListener('change', () => {
      $('#mf-picker', root).hidden = modeSel.value !== 'picker';
      $('#mf-source', root).hidden = modeSel.value !== 'source';
    });

    const drawSubjects = () => {
      const subs = MX.Bank.subjects($('#mf-exam', root).value);
      $('#mf-subjects', root).innerHTML = subs.map(s => '<label class="check-row"><input type="checkbox" value="' + escapeHTML(s) + '"> ' + escapeHTML(s) + '</label>').join('') || '<p class="hint">No subjects in this exam yet.</p>';
    };
    $('#mf-exam', root).addEventListener('change', drawSubjects);
    drawSubjects();

    const drawQList = () => {
      const term = $('#mf-qsearch', root).value.trim().toLowerCase();
      let list = MX.Bank.filter({ search: term }).slice(0, 60);
      $('#mf-qlist', root).innerHTML = list.map(q =>
        '<label class="qpicker-item' + (state.pickerSelected.includes(q.uid) ? ' selected' : '') + '">' +
        '<input type="checkbox" data-uid="' + escapeHTML(q.uid) + '"' + (state.pickerSelected.includes(q.uid) ? ' checked' : '') + '>' +
        '<span><span class="qp-meta"><span class="badge">' + escapeHTML(q.exam) + '</span><span class="badge">' + escapeHTML(q.subject) + '</span></span>' +
        '<span class="qp-text">' + escapeHTML(q.text.replace(/\n/g, ' ').slice(0, 110)) + '</span></span></label>'
      ).join('') || '<p class="muted small" style="padding:14px">No questions match.</p>';
      $('#mf-qlist', root).querySelectorAll('input[type="checkbox"]').forEach(cb => cb.addEventListener('change', () => {
        const uid = cb.dataset.uid;
        if (cb.checked && !state.pickerSelected.includes(uid)) state.pickerSelected.push(uid);
        if (!cb.checked) state.pickerSelected = state.pickerSelected.filter(x => x !== uid);
        cb.closest('.qpicker-item').classList.toggle('selected', cb.checked);
        $('#mf-qcount', root).textContent = state.pickerSelected.length + ' selected';
      }));
    };
    $('#mf-qsearch', root).addEventListener('input', MX.debounce(drawQList, 200));
    drawQList();

    $('#mf-cancel', root).addEventListener('click', closeModal);
    $('#mf', root).addEventListener('submit', e => {
      e.preventDefault();
      const err = $('#mf-error', root); err.textContent = '';
      const title = $('#mf-title', root).value.trim();
      const mins = parseInt($('#mf-mins', root).value, 10);
      if (!title) { err.textContent = 'Title is required.'; return; }
      if (!mins || mins < 1) { err.textContent = 'Duration must be at least 1 minute.'; return; }

      const def = {
        id: 'custom-' + slugify(title) + '-' + Date.now().toString(36),
        title,
        description: $('#mf-desc', root).value.trim(),
        duration_minutes: mins
      };
      if (modeSel.value === 'picker') {
        if (!state.pickerSelected.length) { err.textContent = 'Pick at least one question.'; return; }
        def.question_uids = state.pickerSelected.slice();
      } else {
        const exam = $('#mf-exam', root).value;
        const subjects = $$('#mf-subjects input:checked', root).map(i => i.value);
        const count = parseInt($('#mf-count', root).value, 10) || 20;
        def.sources = [{ exam }];
        if (subjects.length) def.sources[0].subjects = subjects;
        def.sources[0].count = count;
      }
      const list = MX.Bank.customTests();
      list.push(def);
      MX.Bank.saveCustomTests(list);
      closeModal();
      toast('Mock test created - it is live for every visitor.', 'success');
      drawMockTable();
    });
  }

  /* ==================== Exam categories tab ==================== */
  function renderExams() {
    const body = $('#admin-body');
    const customs = MX.Bank.customExams();
    body.innerHTML =
      '<div class="admin-toolbar">' +
      '<p class="muted mb-0" style="flex:1">Core categories come from <code>data/exams.json</code>; your edits and additions are stored locally.</p>' +
      '<button class="btn btn--primary" id="ex-add">' + icon('plus', 16) + ' Add exam</button></div>' +
      '<div id="ex-table"></div>';
    $('#ex-add').addEventListener('click', () => examForm(null));
    drawExamTable();
  }

  function drawExamTable() {
    const customs = MX.Bank.customExams().map(e => e.name);
    const exams = MX.Bank.exams;
    $('#ex-table').innerHTML = '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Exam</th><th>Full name</th><th>Category</th><th>Subjects</th><th>Origin</th><th></th></tr></thead><tbody>' +
      exams.map(e =>
        '<tr><td class="t-strong">' + escapeHTML(e.name) + '</td>' +
        '<td>' + escapeHTML(e.full_name || '') + '</td>' +
        '<td>' + escapeHTML(e.category || '') + '</td>' +
        '<td class="small">' + (e.subjects || []).length + '</td>' +
        '<td>' + originChip(customs.includes(e.name)) + '</td>' +
        '<td><div class="row-actions">' +
        (customs.includes(e.name)
          ? '<button class="icon-btn" data-editex="' + escapeHTML(e.name) + '" title="Edit" aria-label="Edit">' + icon('edit', 15) + '</button>' +
            '<button class="icon-btn" data-delex="' + escapeHTML(e.name) + '" title="Delete" aria-label="Delete">' + icon('trash', 15) + '</button>'
          : '') +
        '</div></td></tr>').join('') +
      '</tbody></table></div>';
    $$('#ex-table [data-editex]').forEach(b => b.addEventListener('click', () => examForm(MX.Bank.customExams().find(x => x.name === b.dataset.editex))));
    $$('#ex-table [data-delex]').forEach(b => b.addEventListener('click', () => {
      confirmModal('Remove this exam category?', '<p>"' + escapeHTML(b.dataset.delex) + '" disappears from exam listings for students in this browser. Its questions (if any) stay in the bank.</p>', 'Remove', true)
        .then(ok => {
          if (!ok) return;
          MX.Bank.saveCustomExams(MX.Bank.customExams().filter(x => x.name !== b.dataset.delex));
          toast('Exam category removed.', 'info');
          drawExamTable();
        });
    }));
  }

  function examForm(existing) {
    const e = existing || {};
    const root = modal({
      title: existing ? 'Edit exam category' : 'Add exam category',
      html:
      '<form id="ef" novalidate>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="ef-name">Name <span class="req">*</span></label><input class="input" id="ef-name" value="' + escapeHTML(e.name || '') + '" placeholder="e.g. SSC CHSL"' + (existing ? ' disabled' : '') + '></div>' +
      '<div class="field"><label for="ef-full">Full name</label><input class="input" id="ef-full" value="' + escapeHTML(e.full_name || '') + '" placeholder="e.g. SSC Combined Higher Secondary Level"></div>' +
      '<div class="field"><label for="ef-cat">Category</label><input class="input" id="ef-cat" value="' + escapeHTML(e.category || '') + '" placeholder="e.g. Government Recruitment"></div>' +
      '<div class="field"><label for="ef-tag">Tagline</label><input class="input" id="ef-tag" value="' + escapeHTML(e.tagline || '') + '" placeholder="One line shown on the card"></div>' +
      '<div class="field"><label for="ef-icon">Icon</label><select class="select" id="ef-icon">' + ICON_NAMES.map(n => '<option value="' + n + '"' + (e.icon === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
      '<div class="field"><label for="ef-accent">Accent color</label><input class="input" id="ef-accent" type="color" value="' + (e.accent || '#0F5257') + '" style="height:42px;padding:4px"></div>' +
      '<div class="field"><label for="ef-mp">Marks (correct)</label><input class="input" id="ef-mp" type="number" step="0.25" value="' + (e.marks ? e.marks[0] : 1) + '"></div>' +
      '<div class="field"><label for="ef-mn">Marks (wrong)</label><input class="input" id="ef-mn" type="number" step="0.25" value="' + (e.marks ? e.marks[1] : 0) + '"></div>' +
      '</div>' +
      '<div class="field"><label for="ef-subjects">Subjects (comma separated)</label><input class="input" id="ef-subjects" value="' + escapeHTML((e.subjects || []).join(', ')) + '" placeholder="e.g. Physics, Chemistry, Mathematics"></div>' +
      '<div class="field"><label for="ef-desc">Description</label><textarea class="textarea" id="ef-desc" style="min-height:70px">' + escapeHTML(e.description || '') + '</textarea></div>' +
      '<p class="error-text" id="ef-error" role="alert"></p>' +
      '<div class="flex" style="justify-content:flex-end;gap:10px">' +
      '<button class="btn btn--ghost" type="button" id="ef-cancel">Cancel</button>' +
      '<button class="btn btn--primary" type="submit">Save exam</button></div></form>'
    });
    $('#ef-cancel', root).addEventListener('click', closeModal);
    $('#ef', root).addEventListener('submit', ev => {
      ev.preventDefault();
      const err = $('#ef-error', root); err.textContent = '';
      const name = existing ? existing.name : $('#ef-name', root).value.trim();
      if (!name) { err.textContent = 'Name is required.'; return; }
      const def = {
        id: existing ? existing.id : slugify(name),
        name,
        full_name: $('#ef-full', root).value.trim() || name,
        category: $('#ef-cat', root).value.trim() || 'Uncategorized',
        tagline: $('#ef-tag', root).value.trim(),
        description: $('#ef-desc', root).value.trim(),
        subjects: $('#ef-subjects', root).value.split(',').map(s => s.trim()).filter(Boolean),
        icon: $('#ef-icon', root).value,
        accent: $('#ef-accent', root).value,
        marks: [parseFloat($('#ef-mp', root).value) || 1, parseFloat($('#ef-mn', root).value) || 0]
      };
      const list = MX.Bank.customExams().filter(x => x.name !== name);
      list.push(def);
      MX.Bank.saveCustomExams(list);
      closeModal();
      toast(existing ? 'Exam category updated.' : 'Exam category added.', 'success');
      drawExamTable();
    });
  }

  /* ==================== Users tab ==================== */
  function renderUsers() {
    const me = MX.Auth.user();
    const users = MX.Auth.allUsers().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    $('#admin-body').innerHTML =
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th></th></tr></thead><tbody>' +
      users.map(u =>
        '<tr><td class="t-strong">' + escapeHTML(u.name) + (u.id === me.id ? ' <span class="badge badge--info">you</span>' : '') + '</td>' +
        '<td>' + escapeHTML(u.email) + '</td>' +
        '<td><span class="badge ' + (u.role === 'admin' ? 'badge--primary' : '') + '">' + escapeHTML(u.role) + '</span></td>' +
        '<td class="small muted">' + fmtDate(u.createdAt) + '</td>' +
        '<td><div class="row-actions">' +
        '<button class="icon-btn" data-role="' + u.id + '" title="' + (u.role === 'admin' ? 'Demote to student' : 'Promote to admin') + '">' + icon(u.role === 'admin' ? 'user' : 'settings', 15) + '</button>' +
        (u.id === me.id ? '' : '<button class="icon-btn" data-delu="' + u.id + '" title="Delete account" aria-label="Delete">' + icon('trash', 15) + '</button>') +
        '</div></td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="hint" style="margin-top:14px">' + icon('info', 14) + ' Users are stored in this browser (demo auth). Connect a real backend in <code>js/auth.js</code> for production.</p>';

    $$('#admin-body [data-role]').forEach(b => b.addEventListener('click', () => {
      const u = MX.Auth.allUsers().find(x => x.id === b.dataset.role);
      if (!u) return;
      const newRole = u.role === 'admin' ? 'student' : 'admin';
      confirmModal('Change role?', '<p>Make <b>' + escapeHTML(u.name) + '</b> a <b>' + newRole + '</b>?</p>', 'Change').then(ok => {
        if (!ok) return;
        MX.Auth.updateUser(u.id, { role: newRole });
        toast(u.name + ' is now a ' + newRole + '.', 'success');
        renderUsers();
      });
    }));
    $$('#admin-body [data-delu]').forEach(b => b.addEventListener('click', () => {
      const u = MX.Auth.allUsers().find(x => x.id === b.dataset.delu);
      if (!u) return;
      confirmModal('Delete this account?', '<p>' + escapeHTML(u.name) + ' (' + escapeHTML(u.email) + ') will lose their bookmarks, attempts and results in this browser.</p>', 'Delete account', true)
        .then(ok => {
          if (!ok) return;
          if (MX.Auth.deleteUser(u.id)) { toast('Account deleted.', 'info'); renderUsers(); }
          else toast('Could not delete this account.', 'error');
        });
    }));
  }

  /* ==================== Database tab (Turso) ==================== */
  function dbStatusHTML() {
    const t = window.MX.Turso;
    const inf = t ? t.info() : { configured: false, enabled: false };
    if (!t) {
      return '<div class="demo-hint"><b>Turso client not loaded.</b> js/turso.js is missing from this page.</div>';
    }
    if (!inf.configured) {
      return '<div class="demo-hint"><b>Database not configured.</b> Set <code>enabled: true</code>, <code>url</code> and a read-only ' +
        '<code>readToken</code> in <code>js/turso-config.js</code>, then walk through <code>docs/TURSO.md</code>. ' +
        'Until then the site serves questions from the static JSON shards.</div>';
    }
    return '<div class="skeleton" style="height:76px"></div>';
  }

  async function drawDbStatus() {
    const box = $('#db-status');
    if (!box) return;
    const t = window.MX.Turso;
    const inf = t.info();
    if (!inf.configured) return; // static notice already rendered

    let inner;
    try {
      const ping = await t.ping();
      const stats = await t.stats();
      inner =
        '<div class="flex flex-wrap" style="gap:16px">' +
        '<span class="badge badge--success">' + icon('check', 14) + ' Connected · ' + ping.latencyMs + ' ms</span>' +
        (stats
          ? '<span class="badge">' + stats.questions.toLocaleString() + ' questions</span>' +
            '<span class="badge">' + stats.papers.toLocaleString() + ' papers</span>' +
            '<span class="badge">' + stats.exams + ' exams</span>'
          : '<span class="badge badge--accent">schema empty - run scripts/turso/upload.mjs</span>') +
        (inf.hasWriteToken ? '<span class="badge badge--primary">write token active</span>' : '<span class="badge">read-only</span>') +
        '</div>' +
        '<p class="hint" style="margin:10px 0 0">' + escapeHTML(inf.url) + '</p>';
    } catch (err) {
      inner = '<div class="demo-hint"><b>Connection failed.</b> ' + escapeHTML(String(err.message || err)) +
        ' - the site keeps serving the static shards until this works.</div>';
    }
    box.innerHTML = '<div class="panel--flat" style="border:1px solid var(--border);border-radius:var(--radius-sm);padding:14px 16px">' + inner + '</div>';
  }

  function customBankCounts() {
    const qs = (MX.Bank.customBankFile().questions) || {};
    let papers = 0, questions = 0;
    Object.keys(qs).forEach(ex => Object.keys(qs[ex]).forEach(yr => {
      (qs[ex][yr] || []).forEach(p => { papers++; questions += Object.keys(p.subjects || {}).reduce((a, s) => a + (p.subjects[s] || []).length, 0); });
    }));
    return { papers, questions };
  }

  function renderDatabase() {
    const body = $('#admin-body');
    body.innerHTML =
      '<div class="panel" style="max-width:760px">' +
      '<h3 style="margin-bottom:4px">Turso question database</h3>' +
      '<p class="muted small" style="margin-bottom:16px">Serve the question bank from a Turso (libSQL) database with automatic fallback to the static JSON shards. Full setup: <code>docs/TURSO.md</code>.</p>' +
      '<div id="db-status">' + dbStatusHTML() + '</div>' +

      '<h4 style="margin:24px 0 8px">Write access</h4>' +
      '<p class="small muted" style="margin-bottom:10px">Publishing needs a <b>write token</b> (<code>turso db tokens create maxelit</code>). ' +
      'It lives in sessionStorage for this tab session only and is never stored on disk or committed.</p>' +
      '<div class="flex flex-wrap" style="gap:10px;margin-bottom:10px">' +
      '<input class="input grow" id="db-token" type="password" placeholder="eyJhbGciOi... paste write token" autocomplete="off" style="min-width:260px">' +
      '<button class="btn btn--ghost btn--sm" id="db-token-save">Save token</button>' +
      '<button class="btn btn--ghost btn--sm" id="db-token-clear">Clear</button>' +
      '</div>' +
      '<div class="flex flex-wrap" style="gap:10px">' +
      '<button class="btn btn--ghost" id="db-test-write">Test write access</button>' +
      '<button class="btn btn--primary" id="db-publish">' + icon('layers', 16) + ' Publish custom questions (<span id="db-custom-count">0</span>)</button>' +
      '</div>' +
      '<p class="hint" style="margin-top:16px">' + icon('info', 14) + ' For the full corpus use the bulk importer: <code>node scripts/turso/upload.mjs</code> (reads the repo data files, needs TURSO_DATABASE_URL + a write token in the environment).</p>' +
      '</div>';

    const counts = customBankCounts();
    $('#db-custom-count').textContent = counts.questions + ' Qs / ' + counts.papers + ' papers';
    $('#db-token').value = window.MX.Turso.writeToken || '';

    $('#db-token-save').addEventListener('click', () => {
      const v = $('#db-token').value.trim();
      if (!v) { toast('Paste a token first.', 'info'); return; }
      window.MX.Turso.setWriteToken(v);
      toast('Write token saved for this browser session.', 'success');
      drawDbStatus();
    });
    $('#db-token-clear').addEventListener('click', () => {
      window.MX.Turso.setWriteToken('');
      $('#db-token').value = '';
      toast('Write token cleared.', 'info');
      drawDbStatus();
    });
    $('#db-test-write').addEventListener('click', async () => {
      const btn = $('#db-test-write');
      btn.disabled = true;
      try {
        await window.MX.Turso.execBatch([
          { sql: 'CREATE TABLE IF NOT EXISTS mx_write_probe (ok INTEGER)' },
          { sql: 'DROP TABLE IF EXISTS mx_write_probe' }
        ], window.MX.Turso.writeToken, 10);
        toast('Write access confirmed.', 'success');
      } catch (err) {
        toast('Write test failed: ' + String(err.message || err).slice(0, 120), 'error');
      } finally {
        btn.disabled = false;
        drawDbStatus();
      }
    });
    $('#db-publish').addEventListener('click', async () => {
      const t = window.MX.Turso;
      if (!t.info().hasWriteToken) { toast('Save a write token first.', 'info'); return; }
      const counts2 = customBankCounts();
      if (!counts2.papers) { toast('No custom questions to publish yet - add some in the Questions tab.', 'info'); return; }
      const ok = await confirmModal('Publish to database?',
        '<p>Upsert <b>' + counts2.questions + '</b> custom question(s) across <b>' + counts2.papers + '</b> paper(s) into Turso.</p>' +
        '<p class="small muted">Existing rows with the same question id are overwritten (INSERT OR REPLACE). Everyone loading that exam/year will then get these from the DB.</p>',
        'Publish');
      if (!ok) return;
      const btn = $('#db-publish');
      btn.disabled = true;
      const counter = $('#db-custom-count');
      try {
        const res = await t.publishCustomBank(MX.Bank.customBankFile(), (papers, questions) => {
          counter.textContent = questions + ' Qs / ' + papers + ' papers';
        });
        toast('Published ' + res.questions + ' question(s) from ' + res.papers + ' paper(s).', 'success');
      } catch (err) {
        toast('Publish failed: ' + String(err.message || err).slice(0, 140), 'error');
      } finally {
        btn.disabled = false;
        drawDbStatus();
      }
    });

    drawDbStatus();
  }

  if (document.body.dataset.page === 'admin') document.addEventListener('DOMContentLoaded', init);
})();
