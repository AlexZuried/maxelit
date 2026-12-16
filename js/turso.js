/* Maxelit - turso.js
   Turso (libSQL) data source for the question bank, speaking the SQL-over-HTTP
   v2 protocol directly (POST {url}/v2/pipeline) - no SDK, no build step.

   Read path:  data.js asks this module for a per-(exam, year) bank file; if the
               DB is disabled/unreachable/empty the caller falls back to the
               static JSON shard, so the site degrades gracefully.
   Write path: the admin panel uses publishPaper/publishCustomBank to push
               custom questions into the DB with a write token that the admin
               pastes at runtime (kept in sessionStorage, never committed).

   Schema (created by scripts/turso/upload.mjs, idempotent):
     papers(exam, year, paper_id, title, date, languages, listed, subject_counts, pdf_url, url)
     questions(uid, exam, year, paper_id, subject, number, chapter, type, difficulty, data)
   `data` holds the raw source-format question JSON; the client rebuilds bank
   files from it and feeds them through the same normalization as static files. */
'use strict';

(function () {
  const K_WRITE_OVERRIDE = 'mx_turso_write'; // sessionStorage key: runtime admin write token

  /* ---------- config ---------- */
  function baseConfig() {
    const c = (typeof window !== 'undefined' && window.MX_TURSO_CONFIG) || {};
    return { enabled: !!c.enabled, url: String(c.url || ''), readToken: String(c.readToken || '') };
  }

  function httpUrl(raw) {
    return String(raw || '').trim()
      .replace(/^libsql:\/\//i, 'https://')
      .replace(/^turso:\/\//i, 'https://')
      .replace(/\/+$/, '');
  }

  function readToken() {
    const cfg = baseConfig();
    if (cfg.readToken) return cfg.readToken;
    return writeToken(); // an admin write token also grants read access
  }

  function writeToken() {
    try { return sessionStorage.getItem(K_WRITE_OVERRIDE) || ''; } catch (e) { return ''; }
  }

  function setWriteToken(token) {
    try {
      if (token) sessionStorage.setItem(K_WRITE_OVERRIDE, token);
      else sessionStorage.removeItem(K_WRITE_OVERRIDE);
    } catch (e) { /* storage unavailable */ }
  }

  function enabled() {
    const cfg = baseConfig();
    return !!(cfg.enabled && httpUrl(cfg.url));
  }

  function info() {
    const cfg = baseConfig();
    return {
      enabled: enabled(),
      configured: !!(cfg.enabled && httpUrl(cfg.url)),
      url: httpUrl(cfg.url),
      hasReadToken: !!cfg.readToken || !!writeToken(),
      hasWriteToken: !!writeToken()
    };
  }

  /* ---------- wire protocol ---------- */
  function encodeArg(v) {
    if (v === null || v === undefined) return { type: 'null', value: null };
    if (typeof v === 'number') {
      return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: String(v) };
    }
    if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
    return { type: 'text', value: String(v) };
  }

  function decodeCell(cell) {
    if (!cell || typeof cell !== 'object') return null;
    switch (cell.type) {
      case 'null': return null;
      case 'integer':
      case 'float': return cell.value === null ? null : Number(cell.value);
      case 'blob': return cell.base64 || null; // unused by the bank schema
      default: return cell.value;              // text
    }
  }

  function decodeRow(row) { return (row || []).map(decodeCell); }

  /* One HTTP round-trip: execute a batch of statements, then close the
     connection. Returns one decoded result per executed statement, in order:
     { cols: [name...], rows: [[value...]], affectedRowCount: n }. */
  async function pipeline(statements, token) {
    const cfg = baseConfig();
    const url = httpUrl(cfg.url);
    if (!url) throw new Error('turso: no database URL configured');
    if (!token) throw new Error('turso: no auth token configured');

    const body = {
      requests: statements.map(stmt => ({ type: 'execute', stmt: stmt })).concat([{ type: 'close' }])
    };

    const res = await fetch(url + '/v2/pipeline', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch (e) { /* ignore */ }
      throw new Error('turso: HTTP ' + res.status + (detail ? ' - ' + detail : ''));
    }
    const payload = await res.json();
    const results = (payload && payload.results) || [];
    const out = [];
    for (let i = 0; i < statements.length; i++) {
      const r = results[i];
      if (!r) throw new Error('turso: missing result for statement ' + i);
      if (r.type === 'error') throw new Error('turso: ' + (r.error || 'statement failed'));
      if (r.type !== 'ok' || !r.response || r.response.type !== 'execute') {
        throw new Error('turso: unexpected result type ' + (r.type || '?'));
      }
      const result = r.response.result || {};
      out.push({
        cols: (result.cols || []).map(c => c.name),
        rows: (result.rows || []).map(decodeRow),
        affectedRowCount: result.affected_row_count || 0
      });
    }
    return out;
  }

  /* Execute one statement, return {cols, rows}. */
  async function query(sqlStr, args, token) {
    const [res] = await pipeline([{ sql: sqlStr, args: (args || []).map(encodeArg) }], token);
    return { cols: res.cols, rows: res.rows };
  }

  async function exec(sqlStr, args, token) {
    const [res] = await pipeline([{ sql: sqlStr, args: (args || []).map(encodeArg) }], token);
    return res;
  }

  /* Split a statement list into pipeline-sized chunks (keeps single requests
     well under body limits for big uploads). */
  async function execBatch(statements, token, chunkSize) {
    const size = chunkSize || 100;
    let affected = 0;
    for (let i = 0; i < statements.length; i += size) {
      const results = await pipeline(statements.slice(i, i + size), token);
      results.forEach(r => { affected += r.affectedRowCount || 0; });
    }
    return affected;
  }

  function safeParse(text, fallback) {
    try { const v = JSON.parse(text); return v === null ? fallback : v; } catch (e) { return fallback; }
  }

  /* ---------- read path: rebuild a bank file from the DB ---------- */
  const YEAR_BANK_SQL =
    'SELECT p.paper_id, p.title, p.date, p.languages, p.listed, p.subject_counts, p.pdf_url, p.url, ' +
    'q.subject, q.data ' +
    'FROM papers p JOIN questions q ON q.exam = p.exam AND q.paper_id = p.paper_id ' +
    'WHERE p.exam = ? AND p.year = ? ' +
    'ORDER BY p.paper_id, CAST(q.number AS INTEGER), q.uid';

  /* Returns a bank-file-shaped object:
     { questions: { [exam]: { [year]: [paper, ...] } } } - the exact shape
     registerFile() normalizes, identical to a static data/banks shard. */
  async function fetchYearBank(exam, year) {
    const token = readToken();
    const { rows } = await query(YEAR_BANK_SQL, [exam, String(year)], token);
    if (!rows.length) return null;
    const byPaper = new Map();
    rows.forEach(r => {
      const [paperId, title, date, languages, listed, subjectCounts, pdfUrl, url, subject, data] = r;
      let paper = byPaper.get(paperId);
      if (!paper) {
        paper = {
          id: paperId,
          title: title || paperId,
          url: url || '',
          pdf_url: pdfUrl || '',
          date: date || '',
          languages: typeof languages === 'string' ? safeParse(languages, []) : (languages || []),
          listed_questions: listed == null ? null : listed,
          subject_counts: typeof subjectCounts === 'string' ? safeParse(subjectCounts, {}) : (subjectCounts || {}),
          subjects: {}
        };
        byPaper.set(paperId, paper);
      }
      const q = typeof data === 'string' ? safeParse(data, null) : data;
      if (!q) return;
      if (!paper.subjects[subject]) paper.subjects[subject] = [];
      paper.subjects[subject].push(q);
    });
    return { questions: { [exam]: { [String(year)]: Array.from(byPaper.values()) } } };
  }

  /* ---------- write path: push papers/questions into the DB ---------- */
  const PAPER_UPSERT =
    'INSERT OR REPLACE INTO papers (exam, year, paper_id, title, date, languages, listed, subject_counts, pdf_url, url) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
  const QUESTION_UPSERT =
    'INSERT OR REPLACE INTO questions (uid, exam, year, paper_id, subject, number, chapter, type, difficulty, data) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

  /* Upsert one paper (metadata row + one row per question). Uses the write
     token; throws when no write token is configured or the DB rejects. */
  async function publishPaper(exam, year, paper) {
    const token = writeToken();
    if (!token) throw new Error('turso: no write token - paste one in the admin Database tab first');
    const stmts = [{
      sql: PAPER_UPSERT,
      args: [
        exam, String(year), paper.id, paper.title || paper.id, paper.date || '',
        JSON.stringify(paper.languages || []),
        paper.listed_questions == null ? null : paper.listed_questions,
        JSON.stringify(paper.subject_counts || {}),
        paper.pdf_url || '', paper.url || ''
      ].map(encodeArg)
    }];
    const subjects = paper.subjects || {};
    Object.keys(subjects).forEach(subj => {
      (subjects[subj] || []).forEach(q => {
        stmts.push({
          sql: QUESTION_UPSERT,
          args: [
            (window.MX && MX.slugify ? MX.slugify(exam) : exam.toLowerCase()) + '/' + paper.id + '/' + q.id,
            exam, String(year), paper.id, subj,
            q.number == null ? '' : String(q.number),
            q.chapter || 'general', q.type || 'mcq', q.difficulty || 'Moderate',
            JSON.stringify(q)
          ].map(encodeArg)
        });
      });
    });
    await execBatch(stmts, token);
    return stmts.length - 1; // question rows written
  }

  /* Push a whole custom bank file (the admin panel's localStorage shape:
     { schema, questions: { exam: { year: [paper, ...] } } }). */
  async function publishCustomBank(file, onProgress) {
    const qs = (file && file.questions) || {};
    let papers = 0, questions = 0;
    for (const exam of Object.keys(qs)) {
      for (const year of Object.keys(qs[exam])) {
        for (const paper of (qs[exam][year] || [])) {
          const n = await publishPaper(exam, year, paper);
          papers++; questions += n;
          if (onProgress) onProgress(papers, questions);
        }
      }
    }
    return { papers, questions };
  }

  /* ---------- status helpers (admin Database tab) ---------- */
  async function ping() {
    const t0 = Date.now();
    await query('SELECT 1', [], readToken());
    return { ok: true, latencyMs: Date.now() - t0 };
  }

  async function stats() {
    const token = readToken();
    try {
      const [q] = await query('SELECT COUNT(*) FROM questions', [], token);
      const [p] = await query('SELECT COUNT(*) FROM papers', [], token);
      const [e] = await query('SELECT COUNT(DISTINCT exam) FROM papers', [], token);
      return { questions: q.rows[0][0], papers: p.rows[0][0], exams: e.rows[0][0] };
    } catch (e) {
      return null; // schema not uploaded yet
    }
  }

  /* ---------- export ---------- */
  window.MX = window.MX || {};
  window.MX.Turso = {
    enabled, info, ping, stats,
    fetchYearBank, publishPaper, publishCustomBank,
    query, exec, execBatch,
    /* admin runtime token management */
    get writeToken() { return writeToken(); },
    setWriteToken
  };
})();
