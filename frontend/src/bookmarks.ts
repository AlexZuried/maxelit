/* Tilexam - bookmarks.js
   Personal revision list: view, remove and practice bookmarked questions. */
'use strict';

(function () {
  const { $, escapeHTML } = MX;
  const { icon, emptyState, loginPrompt, questionHeadHTML, optionsStaticHTML, explanationHTML, bookmarkBtn } = MX.UI;

  function render() {
    const root = $('#bm-root');
    const user = MX.Auth.user();
    if (!user) {
      root.innerHTML = loginPrompt('Your revision list', 'Log in to bookmark tricky questions during practice and revisit them here before the exam.');
      return;
    }
    const uids = MX.UserData.getBookmarks();
    root.innerHTML = '<div class="center muted" style="padding:40px">' + icon('refresh', 18) + ' Loading your bookmarks…</div>';
    Promise.all(uids.map(uid => MX.Bank.getAsync(uid))).then(qs => {
      qs = qs.filter(Boolean);
      drawList(root, qs);
    });
  }

  function drawList(root, qs) {

    if (!qs.length) {
      root.innerHTML = emptyState('star', 'No bookmarks yet',
        'Tap the star icon on any question while practicing or browsing to add it to this revision list.',
        '<a class="btn btn--primary" href="practice.html">Start practicing</a> <a class="btn btn--ghost" href="pyq.html">Browse questions</a>');
      return;
    }

    root.innerHTML =
      '<div class="flex between mb-16" style="flex-wrap:wrap">' +
      '<p class="muted mb-0">' + qs.length + ' question' + (qs.length === 1 ? '' : 's') + ' saved for revision</p>' +
      '<div class="flex">' +
      '<a class="btn btn--primary btn--sm" href="practice.html?mode=bookmarks">' + icon('play', 14) + ' Practice all</a>' +
      '<button class="btn btn--danger btn--sm" id="bm-clear">' + icon('trash', 14) + ' Clear all</button></div></div>' +
      '<div id="bm-list"></div>';

    const list = $('#bm-list');
    qs.forEach(q => {
      const card = document.createElement('div');
      card.className = 'q-card';
      card.dataset.uid = q.uid; // the Show-answer toggle looks the question up through this
      card.style.marginBottom = '16px';
      card.innerHTML = questionHeadHTML(q) +
        '<div class="opt-zone">' + optionsStaticHTML(q, {}) + '</div>' +
        '<div class="explain hidden"></div>' +
        '<div class="mt-16 flex">' +
        '<button class="btn btn--soft btn--sm qa-toggle">Show answer</button></div>';
      const actions = card.querySelector('.q-actions');
      actions.appendChild(bookmarkBtn(q.uid));
      actions.appendChild(MX.UI.reportBtn(q.uid, q)); // F-5
      card.addEventListener('bmchange', e => { if (!e.detail.on) { card.remove(); refreshCount(); } });
      list.appendChild(card);
    });

    function refreshCount() {
      const n = root.querySelectorAll('.q-card').length;
      if (!n) { render(); return; }
      root.querySelector('p.muted').textContent = n + ' question' + (n === 1 ? '' : 's') + ' saved for revision';
    }

    root.querySelectorAll('.qa-toggle').forEach(btn => btn.addEventListener('click', () => {
      const card = btn.closest('.q-card');
      const q = MX.Bank.get(card.dataset.uid) || qs.find(x => x.uid === card.dataset.uid);
      const reveal = !card.dataset.revealed;
      card.dataset.revealed = reveal ? '1' : '';
      card.querySelector('.opt-zone').innerHTML = optionsStaticHTML(q, { reveal });
      const ex = card.querySelector('.explain');
      if (reveal) {
        ex.innerHTML = '<div class="explain-title">' + icon('info', 17) + ' Solution</div>' + explanationHTML(q);
        ex.classList.remove('hidden');
      } else ex.classList.add('hidden');
      btn.textContent = reveal ? 'Hide answer' : 'Show answer';
    }));

    $('#bm-clear').addEventListener('click', () => {
      MX.UI.confirmModal('Clear all bookmarks?', '<p>This removes all ' + qs.length + ' questions from your revision list. This cannot be undone.</p>', 'Clear all', true)
        .then(ok => { if (ok) { MX.UserData.clearBookmarks(); render(); MX.UI.toast('Bookmarks cleared.', 'info'); } });
    });
  }

  function init() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(render).catch(console.error);
    if (MX.Auth) MX.Auth.onChange(() => { if (document.body.dataset.page === 'bookmarks') render(); });
  }

  if (document.body.dataset.page === 'bookmarks') document.addEventListener('DOMContentLoaded', init);
})();
