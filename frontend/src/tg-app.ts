/* Tilexam - tg-app.ts
   Telegram Mini App question feed (tg.html): 8 questions per page, fetched
   ONLY through the bot's serverless endpoints (backend/telegram/tgcloud/
   endpoints/getQuestions.js + getMeta.js running on Telegram's servers,
   querying Turso).

   The call itself is Telegram-gated: the platform verifies initData and
   rejects every caller outside the bot's Mini App with 401 BEFORE our
   endpoint code runs. Without initData (plain browser visit) this page
   stays locked - there is no shard fallback here on purpose, so the gated
   feed is never exposed to the open web.

   Question counts are admin-only: the backend returns `total` / `pages` /
   per-exam counts ONLY to ADMIN_ID (backend/telegram/tgcloud/lib/
   turso-config.js). Everyone else gets `hasMore` instead - the UI below
   renders plain Prev/Next pagination with no totals whenever the counts
   are absent. */
'use strict';

(function () {
  const PAGE_SIZE = 8;                 // must match endpoints/getQuestions.js
  const EXAMS: string[] = ['JEE Main', 'JEE Advanced', 'NEET'];

  /* ---------- wire shapes (endpoints/getQuestions.js, getMeta.js) ---------- */
  interface FeedQuestion {
    uid: string;
    exam: string;
    year: string | number;
    paper_id: string;
    paper_title?: string;
    subject: string;
    number?: string;
    chapter?: string;
    type?: string;
    difficulty?: string;
    data: any;
  }

  interface FeedResponse {
    ok: boolean;
    exam: string;
    subject: string;
    page: number;
    limit: number;
    hasMore?: boolean;
    questions?: FeedQuestion[];
    /* admin-only fields - absent for everyone else */
    pages?: number;
    total?: number;
  }

  interface FeedMetaResponse {
    ok: boolean;
    user?: { name: string };
    exams?: Record<string, number>;   // admin only
  }

  /* Canonical display shape - same fields as data.ts produces for static
     shards, so the MX.UI renderers work unchanged. */
  interface NormalizedQuestion {
    uid: string;
    exam: string;
    examSlug: string;
    year: string;
    paperId: string;
    paperTitle: string;
    paperDate: string;
    subject: string;
    chapter: string;
    chapterDisplay: string;
    number: string;
    type: string;
    difficulty: string;
    marks: number[];
    text: string;
    images: any[];
    options: { label: string; text: string; correct: boolean }[];
    hasAnswer: boolean;
    correctLabels: string[];
    answerInferred: boolean;
    answerText: string;
    solutionText: string;
    solutionImages: any[];
    hasSolution: boolean;
    custom: boolean;
    qid?: string;
  }

  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const initData: string = tg && typeof tg.initData === 'string' ? tg.initData : '';
  const tgUser = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) || null;

  const state = {
    exam: EXAMS[0],
    subject: '',
    page: 1,
    pages: 0,        // 0 = counts hidden (non-admin); set only for ADMIN_ID
    total: 0,        // 0 = counts hidden (non-admin)
    hasMore: true,
    loading: false
  };
  const current = new Map<string, NormalizedQuestion>();   // uid -> canonical question (this page only)
  let booted = false;

  const { $, escapeHTML } = MX;
  const { icon, emptyState, questionHeadHTML, optionsStaticHTML, explanationHTML } = MX.UI;

  /* ---------- Telegram-gated endpoint calls ---------- */
  function callEndpoint(name: string, input: any): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!tg || !tg.Serverless || typeof tg.Serverless.call !== 'function') {
        const e = new Error('The Telegram Serverless bridge is unavailable - update Telegram, or open this page via the bot menu.');
        e.type = 'NO_BRIDGE';
        reject(e);
        return;
      }
      try {
        tg.Serverless.call(name, input || {}, (err: any, result: any) => {
          if (err) {
            const e = new Error(err.message || 'Endpoint call failed');
            e.type = err.type || 'ERROR';
            e.parameters = err.parameters || null;
            reject(e);
          } else resolve(result);
        });
      } catch (e) { reject(e); }
    });
  }

  /* ---------- raw source question -> canonical shape ---------- */
  function prettifySlug(slug: string): string {
    return String(slug || 'general').replace(/-/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
  }

  function chapterDisplay(exam: string, chapter: string): string {
    const m = MX.Bank && MX.Bank.manifestInfo ? MX.Bank.manifestInfo() : null;
    const byExam = m && m.chapters && m.chapters[exam];
    if (byExam) {
      for (const subj of Object.keys(byExam)) {
        const c = byExam[subj] && byExam[subj][chapter];
        if (c && c.name) return c.name;
      }
    }
    return prettifySlug(chapter || 'general');
  }

  function normalizeRow(row: FeedQuestion): NormalizedQuestion {
    const q = row.data || {};
    const options = ((q.question && q.question.options) || []).map((o: any, i: number) => ({
      label: o.label || String.fromCharCode(65 + i),
      text: (o.text || []).join('\n'),
      correct: !!o.correct
    }));
    let correctLabels: string[] = options.filter((o: any) => o.correct).map((o: any) => o.label);
    const answer = (q.solution && q.solution.answer) || {};
    if (!correctLabels.length && Array.isArray(answer.correct_options) && answer.correct_options.length) {
      correctLabels = answer.correct_options.slice();
    }
    const answerText = Array.isArray(answer.text) ? answer.text.join(', ') : '';
    const solutionText = q.solution && q.solution.text ? q.solution.text.join('\n') : '';
    return {
      uid: row.uid,
      exam: row.exam,
      examSlug: (MX.slugify ? MX.slugify(row.exam) : String(row.exam).toLowerCase().replace(/[^a-z0-9]+/g, '-')),
      year: String(row.year),
      paperId: row.paper_id,
      paperTitle: row.paper_title || row.paper_id,
      paperDate: '',
      subject: row.subject,
      chapter: row.chapter || 'general',
      chapterDisplay: chapterDisplay(row.exam, row.chapter || 'general'),
      number: row.number || '',
      type: row.type || 'mcq',
      difficulty: row.difficulty || 'Moderate',
      marks: Array.isArray(q.marks) && q.marks.length === 2 ? q.marks : [1, 0],
      text: ((q.question && q.question.text) || []).join('\n'),
      images: (q.question && Array.isArray(q.question.images)) ? q.question.images : [],
      options,
      hasAnswer: correctLabels.length > 0 || /-?\d/.test(answerText),
      correctLabels,
      answerInferred: false,
      answerText,
      solutionText,
      solutionImages: (q.solution && Array.isArray(q.solution.images)) ? q.solution.images : [],
      hasSolution: !!(q.solution && q.solution.text && q.solution.text.length),
      custom: false,
      qid: q.id
    };
  }

  /* ---------- rendering ---------- */
  /* The MX.UI helpers handle math internally on the pyq page; this guarded
     hook is a no-op safety net when they don't. */
  function renderMath(scope: any) {
    if (!(window.MX && MX.Math)) return;
    try {
      if (typeof MX.Math.renderAll === 'function') MX.Math.renderAll(scope);
      else if (typeof MX.Math.render === 'function') MX.Math.render(scope);
      else if (typeof MX.Math.typeset === 'function') MX.Math.typeset(scope);
    } catch (e) { /* best effort */ }
  }

  function cardHTML(q: NormalizedQuestion): string {
    return '<div class="q-card mb-16" data-uid="' + escapeHTML(q.uid) + '" style="margin-bottom:16px">' +
      questionHeadHTML(q, { yearBadge: true }) +
      '<div class="opt-zone">' + optionsStaticHTML(q, {}) + '</div>' +
      '<div class="explain hidden"></div>' +
      '<div class="mt-16"><button class="btn btn--soft btn--sm qa-toggle" type="button">Show answer</button></div></div>';
  }

  function wireCards(scope: any) {
    scope.querySelectorAll('.qa-toggle').forEach((btn: HTMLElement) => btn.addEventListener('click', () => {
      const card = btn.closest('.q-card') as HTMLElement;
      const q = current.get(card.dataset.uid);
      if (!q) return;
      const reveal = !card.dataset.revealed;
      card.dataset.revealed = reveal ? '1' : '';
      card.querySelector('.opt-zone')!.innerHTML = optionsStaticHTML(q, { reveal });
      const ex = card.querySelector('.explain') as HTMLElement;
      if (reveal) {
        ex.innerHTML = '<div class="explain-title">' + icon('info', 17) + ' Solution</div>' + explanationHTML(q);
        ex.classList.remove('hidden');
        renderMath(ex);
      } else {
        ex.classList.add('hidden');
      }
      btn.textContent = reveal ? 'Hide answer' : 'Show answer';
    }));
  }

  /* The range is shown to everyone; the bank total is appended ONLY when the
     backend sent one (i.e. the caller is ADMIN_ID). */
  function renderStatus(res: FeedResponse, shown: number) {
    const from = shown ? (res.page - 1) * (res.limit || PAGE_SIZE) + 1 : 0;
    const to = from ? from + shown - 1 : 0;
    let html = icon('list', 15) + ' Showing <b>' + from + '\u2013' + to + '</b>';
    if (res.total != null) html += ' of <b>' + Number(res.total).toLocaleString() + '</b>';
    html += ' ' + escapeHTML(res.exam) + (state.subject ? ' / ' + escapeHTML(state.subject) : '') + ' questions';
    $('#tg-status').innerHTML = '<span class="results-count">' + html + '</span>';
  }

  /* Windowed page numbers: 1 ... p-1 p p+1 ... last (admin only). */
  function pageButtons(page: number, total: number): string {
    const nums = new Set([1, total, page - 1, page, page + 1]);
    const ordered = Array.from(nums).filter(n => n >= 1 && n <= total).sort((a, b) => a - b);
    let html = '', last = 0;
    ordered.forEach(n => {
      if (last && n - last > 1) html += '<span class="page-ellipsis">\u2026</span>';
      html += '<button class="page-btn' + (n === page ? ' current' : '') + '" data-page-jump="' + n + '"' +
        (n === page ? ' aria-current="page"' : '') + '>' + n + '</button>';
      last = n;
    });
    return html;
  }

  function renderPager() {
    const pager = $('#tg-pager');
    if (!state.page) { pager.innerHTML = ''; return; }
    let html = '';
    if (state.pages > 1) {
      // Admin: full windowed pagination like pyq.
      html += '<div class="pagination">' +
        '<button class="page-btn" id="tgp-prev"' + (state.page <= 1 ? ' disabled' : '') + ' aria-label="Previous page">&larr;</button>' +
        pageButtons(state.page, state.pages) +
        '<button class="page-btn" id="tgp-next"' + (state.page >= state.pages ? ' disabled' : '') + ' aria-label="Next page">&rarr;</button></div>';
    } else {
      // Counts hidden: plain Prev/Next; Next lights only while hasMore.
      html += '<div class="pagination">' +
        '<button class="page-btn" id="tgp-prev"' + (state.page <= 1 ? ' disabled' : '') + ' aria-label="Previous page">&larr;</button>' +
        '<button class="page-btn" id="tgp-next"' + (state.hasMore === false ? ' disabled' : '') + ' aria-label="Next page">&rarr;</button></div>';
    }
    html += '<div class="page-info center">Page ' + state.page +
      (state.pages ? ' of ' + state.pages : '') +
      ' \u00b7 8 per page' +
      (state.total ? ' \u00b7 ' + Number(state.total).toLocaleString() + ' questions' : '') +
      '</div>';
    pager.innerHTML = html;
    const prev = $('#tgp-prev'), next = $('#tgp-next');
    if (prev) prev.addEventListener('click', () => { if (state.page > 1) { state.page--; loadPage(); } });
    if (next) next.addEventListener('click', () => {
      const more = state.pages ? state.page < state.pages : state.hasMore !== false;
      if (more) { state.page++; loadPage(); }
    });
    pager.querySelectorAll('[data-page-jump]').forEach((btn: HTMLElement) => btn.addEventListener('click', () => {
      state.page = parseInt(btn.dataset.pageJump, 10); loadPage();
    }));
  }

  function friendlyError(err: any): string {
    const t = err && err.type;
    if (t === 'UNAUTHORIZED') return 'Telegram rejected the call. Open this page through the bot - send /practice in the chat or use the bot\'s Mini App menu button.';
    if (t === 'DB_NOT_CONFIGURED') return 'The bot backend has no Turso credentials yet. Fill backend/telegram/tgcloud/lib/turso-config.js locally and run npx tgcloud push (docs/telegram.md, step 3).';
    if (t === 'NO_BRIDGE') return err.message;
    return (err && err.message) || 'Unknown error - check the backend with npx tgcloud status.';
  }

  /* ---------- data flow ---------- */
  async function loadPage() {
    const list = $('#tg-list');
    if (state.loading) return;
    state.loading = true;
    list.innerHTML = '<div class="center muted" style="padding:40px">' + icon('refresh', 18) + ' Loading questions\u2026</div>';
    try {
      const res: FeedResponse = await callEndpoint('getQuestions', {
        exam: state.exam, page: state.page, limit: PAGE_SIZE, subject: state.subject || ''
      });
      state.page = res.page || 1;
      state.pages = res.pages || 0;      // stays 0 (hidden) for non-admins
      state.total = res.total || 0;      // stays 0 (hidden) for non-admins
      state.hasMore = res.hasMore !== false;
      current.clear();
      const qs = (res.questions || []).map(normalizeRow);
      qs.forEach(q => current.set(q.uid, q));
      renderStatus(res, qs.length);
      if (!qs.length) {
        list.innerHTML = emptyState('search', 'No questions here yet',
          'Load the corpus into Turso (docs/turso.md, section 2), then pick another exam or clear filters.');
      } else {
        list.innerHTML = qs.map(cardHTML).join('');
        wireCards(list);
        renderMath(list);
      }
      renderPager();
    } catch (err) {
      console.warn('Tilexam tg-app:', err);
      list.innerHTML = emptyState('info', 'Could not load questions', friendlyError(err));
      renderPager();
    } finally {
      state.loading = false;
    }
  }

  async function refreshMeta() {
    try {
      const res: FeedMetaResponse = await callEndpoint('getMeta', {});
      const exams = res.exams || {};    // {} unless the caller is the admin
      $('#tg-tabs').querySelectorAll('[data-exam]').forEach((btn: HTMLElement) => {
        const n = exams[btn.dataset.exam];
        if (n != null) btn.textContent = btn.dataset.exam + ' \u00b7 ' + Number(n).toLocaleString();
      });
    } catch (e) { /* badges are cosmetic (and admin-only) */ }
  }

  /* ---------- tabs ---------- */
  function syncTabs() {
    $('#tg-tabs').querySelectorAll('[data-exam]').forEach((btn: HTMLElement) =>
      btn.classList.toggle('btn--primary', btn.dataset.exam === state.exam));
  }

  function wireTabs() {
    $('#tg-tabs').querySelectorAll('[data-exam]').forEach((btn: HTMLElement) => btn.addEventListener('click', () => {
      if (state.exam === btn.dataset.exam) return;
      state.exam = btn.dataset.exam;
      state.page = 1;
      syncTabs();
      loadPage();
    }));
  }

  /* ---------- boot ---------- */
  function lockView() {
    $('#tg-app').classList.add('hidden');
    const lock = $('#tg-lock');
    lock.classList.remove('hidden');
    lock.innerHTML =
      '<h3>' + icon('info', 20) + ' Telegram only</h3>' +
      '<p>This page serves the question bank exclusively to Telegram users: the backend endpoints only answer calls that carry Telegram\'s signed initData, and the platform rejects everyone else before our code runs.</p>' +
      '<p>Open it from the bot: send <b>/practice</b> to the bot, or tap its Mini App menu button - Telegram launches this page with your identity attached.</p>';
  }

  async function init() {
    if (booted) return;
    booted = true;
    if (typeof $ !== 'function' || !MX.UI || !MX.Bank) return; // scripts missing - nothing to do

    if (tg) {
      try { tg.ready(); tg.expand(); } catch (e) { /* older clients */ }
      try {
        if (tg.colorScheme === 'dark' && !localStorage.getItem('mx_theme')) {
          document.documentElement.setAttribute('data-theme', 'dark');
        }
      } catch (e) { /* storage unavailable */ }
    }

    if (!initData) { lockView(); return; }

    $('#tg-app').classList.remove('hidden');
    if (tgUser && (tgUser.first_name || tgUser.username)) {
      $('#tg-user-chip').textContent = tgUser.first_name || tgUser.username;
    }

    wireTabs();
    syncTabs();
    try { await MX.Bank.ready; } catch (e) { /* chapter names fall back to prettified slugs */ }
    refreshMeta();
    loadPage();
  }

  if (document.body.dataset.page === 'tg') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
