/* Corpus render test - CI gate (P2-a) + Turso layer gate (Phase 2). Tilexam.
   Part 1 renders every text field of the whole question bank through the math
   renderer (frontend/src/math.ts, built to frontend/dist/math.js) in Node
   (global.katex + module.exports) and fails the build when rendering quality
   regresses:

     - any `katex-error` span in output        (KaTeX could not parse)
     - any `textbackslash` leak in output      (escape corruption class)
     - a bare `\frac{` printed literally       (run-detection miss)
     - MX fallback count > 25                  (math.ts bailed out of KaTeX)

   Baseline: 0 katex-errors, 0 textbackslash, 0 new bare-frac, fallbacks <= 25.
   Two bare-frac leaks exist in the source data today (run-detection corner
   case: `]}` + `^{}` interplay, e.g. JEE Main 2022 #1l6ghx5h6). They are
   listed in KNOWN_BARE_FRAC below - the gate fails only on leaks whose uid
   is NOT in that list. Fix them and remove them from the baseline.

   Part 2 gates the Turso (libSQL) data layer (frontend/src/turso.ts, data.ts
   wiring, scripts/turso/upload.mjs):

     - node --check on frontend/dist/*.js (built) + scripts/turso/*.mjs
     - frontend/dist/turso.js unit tests against a mocked /v2/pipeline
     - importer --dry-run collects exactly the papers/questions
       present in frontend/data/banks + frontend/data/general-*.json
     - every WEB page loading dist/data.js also loads dist/turso-config.js
       and dist/turso.js                                      (page coverage;
       tg.html is exempt - the Mini App feeds through serverless endpoints)
     - data.ts contains the DB-first + static-fallback contract (wiring)

   DUAL LAYOUT: resolves the restructured tree (frontend/src -> frontend/dist,
   frontend/data/banks, frontend/*.html) first and falls back to the legacy
   flat layout (js/*.js, data/banks, root *.html), so the gate works both
   before and after `node scripts/restructure.mjs`.

   Usage: npm run build    (esbuild frontend/src/*.ts --outdir=frontend/dist)
          node scripts/corpus-test/test.js            (from repo root)
   Exit 0 = pass, exit 1 = regression. */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');

/* Dual-layout resolution: prefer the restructured frontend/ tree, fall back
   to the legacy flat layout. */
function pick() {
  for (let i = 0; i < arguments.length; i++) {
    if (fs.existsSync(arguments[i])) return arguments[i];
  }
  return null;
}

const DIST_DIR = path.join(ROOT, 'frontend', 'dist');
const MATH_JS = pick(path.join(DIST_DIR, 'math.js'), path.join(ROOT, 'js', 'math.js'));
const TURSO_JS = pick(path.join(DIST_DIR, 'turso.js'), path.join(ROOT, 'js', 'turso.js'));
const DATA_SRC = pick(path.join(ROOT, 'frontend', 'src', 'data.ts'), path.join(ROOT, 'js', 'data.js'));
const BANKS_DIR = pick(path.join(ROOT, 'frontend', 'data', 'banks'), path.join(ROOT, 'data', 'banks'));
const GENERAL_DIR = pick(path.join(ROOT, 'frontend', 'data'), path.join(ROOT, 'data'));

if (!MATH_JS || !TURSO_JS) {
  console.error('frontend/dist/*.js not found (and legacy js/ is gone).');
  console.error('Build first: npm run build   (esbuild frontend/src/*.ts --outdir=frontend/dist)');
  process.exit(1);
}
if (!DATA_SRC || !BANKS_DIR || !GENERAL_DIR) {
  console.error('bank data not found (expected frontend/data/banks or legacy data/banks)');
  process.exit(1);
}

global.katex = require('katex');
const MXMath = require(MATH_JS);

const GATES = { maxFallbacks: 25 };
/* uids whose bare-\frac leak is accepted until the run-detection heuristic
   gets its own corpus-validated fix. Any new leaking uid fails the gate. */
const KNOWN_BARE_FRAC = new Set([
  '2022.json#1l6ghx5h6', // jee-main 2022: `]}` before f^{'}(...) run
  '2025.json#m6qh1xjp',  // jee-main 2025: nested aligned env, \mathrm mix
]);

function bankFiles() {
  const out = [];
  for (const exam of fs.readdirSync(BANKS_DIR)) {
    const dir = path.join(BANKS_DIR, exam);
    if (!fs.statSync(dir).isDirectory()) continue; // skips index.json
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.json')) out.push(path.join(dir, f));
    }
  }
  return out.sort();
}

function stripTags(html) {
  return String(html).replace(/<[^>]*>/g, '');
}

/* ---------- counters ---------- */
let questions = 0, fields = 0, fallbacksAtStart = MXMath._debug.fallbacks;
let banksPapers = 0;
let katexErrors = 0, textbackslash = 0, bareFrac = 0;
const bareFracNew = [];
const samples = { katexErrors: [], textbackslash: [], bareFracNew: [] };

function renderField(label, text, uid) {
  if (!text) return;
  fields++;
  const html = MXMath.render(String(text));
  if (html == null) return; // renderer had no math trigger - fine
  const visible = stripTags(html);
  if (html.indexOf('katex-error') >= 0) {
    katexErrors++;
    if (samples.katexErrors.length < 5) samples.katexErrors.push(uid + ' ' + label);
  }
  if (visible.indexOf('textbackslash') >= 0) {
    textbackslash++;
    if (samples.textbackslash.length < 5) samples.textbackslash.push(uid + ' ' + label);
  }
  if (visible.indexOf('\\frac{') >= 0) {
    bareFrac++;
    if (!KNOWN_BARE_FRAC.has(uid) && bareFracNew.length < 5) {
      bareFracNew.push(uid + ' ' + label);
      samples.bareFracNew.push(uid + ' ' + label);
    }
  }
}

/* ---------- walk the corpus ---------- */
for (const file of bankFiles()) {
  const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
  const byExam = bank.questions || {};
  for (const exam of Object.keys(byExam)) {
    for (const year of Object.keys(byExam[exam])) {
      for (const paper of byExam[exam][year]) {
        banksPapers++;
        const subjects = paper.subjects || {};
        for (const subj of Object.keys(subjects)) {
          for (const q of subjects[subj] || []) {
            questions++;
            const uid = path.basename(file) + '#' + q.id;
            const text = q.question && q.question.text ? q.question.text.join('\n') : '';
            const opts = (q.question && q.question.options) || [];
            const sol = q.solution && q.solution.text ? q.solution.text.join('\n') : '';
            renderField('text', text, uid);
            opts.forEach((o, i) => renderField('option' + i, (o.text || []).join('\n'), uid));
            renderField('solution', sol, uid);
          }
        }
      }
    }
  }
}

const totalFallbacks = MXMath._debug.fallbacks - fallbacksAtStart;

console.log('Corpus render: ' + questions + ' questions, ' + fields + ' text fields');
console.log('  katex-error spans : ' + katexErrors + (samples.katexErrors.length ? '  e.g. ' + samples.katexErrors.join(' | ') : ''));
console.log('  textbackslash     : ' + textbackslash + (samples.textbackslash.length ? '  e.g. ' + samples.textbackslash.join(' | ') : ''));
console.log('  bare \\frac{ leaks : ' + bareFrac + ' total, ' + bareFracNew.length + ' new (baseline allows ' + KNOWN_BARE_FRAC.size + ' known uids)' + (samples.bareFracNew.length ? '  e.g. ' + samples.bareFracNew.join(' | ') : ''));
console.log('  MX fallbacks      : ' + totalFallbacks + ' (gate: > ' + GATES.maxFallbacks + ')');

const renderFailed = katexErrors > 0 || textbackslash > 0 || bareFracNew.length > 0 || totalFallbacks > GATES.maxFallbacks;
if (renderFailed) { console.error('FAIL: rendering regression detected'); process.exit(1); }

/* ================================================================
   Part 2 - Turso layer gate
   ================================================================ */
const failures = [];
function check(name, ok, detail) {
  if (!ok) failures.push(name + (detail ? ' - ' + detail : ''));
  return !!ok;
}

/* ---------- 1. syntax gate: node --check on built + node scripts ---------- */
let syntaxFiles = 0;
const syntaxFails = [];
const syntaxDirs = [];
if (fs.existsSync(DIST_DIR)) syntaxDirs.push([DIST_DIR, 'frontend/dist']);
if (fs.existsSync(path.join(ROOT, 'js'))) syntaxDirs.push([path.join(ROOT, 'js'), 'js']);
for (const [dir, label] of syntaxDirs) {
  for (const rel of fs.readdirSync(dir).sort()) {
    if (!rel.endsWith('.js')) continue;
    syntaxFiles++;
    const r = spawnSync(process.execPath, ['--check', path.join(dir, rel)], { encoding: 'utf8' });
    if (r.status !== 0) syntaxFails.push(label + '/' + rel + ': ' + String(r.stderr).split('\n')[0]);
  }
}
for (const rel of fs.readdirSync(path.join(ROOT, 'scripts', 'turso')).sort()) {
  if (!rel.endsWith('.mjs')) continue;
  syntaxFiles++;
  const r = spawnSync(process.execPath, ['--check', path.join(ROOT, 'scripts', 'turso', rel)], { encoding: 'utf8' });
  if (r.status !== 0) syntaxFails.push('scripts/turso/' + rel + ': ' + String(r.stderr).split('\n')[0]);
}

/* ---------- 2. client unit tests against a mocked /v2/pipeline ---------- */
/* Build a minimal browser-ish global surface, then require the built
   frontend/dist/turso.js (legacy js/turso.js pre-restructure). */
const sessStore = new Map();
global.window = global.window || {};
global.window.MX = global.window.MX || {};
global.window.MX.slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/* Browser truth: bare `MX` and `window.MX` are one binding. In Node they are
   not - the math module already created global.MX above, so alias it to
   window.MX before turso.js loads, exactly like the browser would. */
global.MX = global.window.MX;
global.window.MX_TURSO_CONFIG = { enabled: false, url: '', readToken: '' };
global.sessionStorage = {
  getItem: k => (sessStore.has(k) ? sessStore.get(k) : null),
  setItem: (k, v) => sessStore.set(k, String(v)),
  removeItem: k => sessStore.delete(k)
};

/* Captures every pipeline call; returns a canned Turso result per execute
   request: results[i] = { type:'ok', response:{ type:'execute', result } }. */
let captured = [];
let cannedResults = [];   // one result object per execute statement
let cannedStatus = 200;   // 500 -> respond !ok with error text
function stubFetch() {
  global.fetch = async (url, init) => {
    captured.push({ url, init, body: JSON.parse(init.body) });
    if (cannedStatus !== 200) {
      return { ok: false, status: cannedStatus, text: async () => 'mock failure' };
    }
    const nExecute = captured[captured.length - 1].body.requests.filter(r => r.type === 'execute').length;
    const results = [];
    for (let i = 0; i < nExecute; i++) {
      const res = cannedResults[i] || { cols: [], rows: [], affected: 0 };
      results.push({
        type: 'ok',
        response: {
          type: 'execute',
          result: {
            cols: (res.cols || []).map(name => ({ name })),
            rows: (res.rows || []).map(row => row.map(c => {
              if (c === null) return { type: 'null', value: null };
              if (typeof c === 'number') return { type: Number.isInteger(c) ? 'integer' : 'float', value: String(c) };
              return { type: 'text', value: String(c) };
            })),
            affected_row_count: res.affected || 0
          }
        }
      });
    }
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
}
stubFetch();

require(TURSO_JS); // IIFE - exports via window.MX.Turso
const Turso = global.window.MX.Turso;

async function unitTests() {
  let passed = 0, ran = 0;
  const t = async (name, fn) => {
    ran++;
    try { await fn(); passed++; }
    catch (e) { failures.push('turso client: ' + name + ' - ' + e.message); }
  };
  const eq = (a, b, msg) => { if (a !== b) throw new Error((msg || 'eq') + ' (' + JSON.stringify(a) + ' !== ' + JSON.stringify(b) + ')'); };

  await t('disabled by default', () => {
    global.window.MX_TURSO_CONFIG = { enabled: false, url: 'https://db.example.turso.io', readToken: 'rt' };
    eq(Turso.enabled(), false, 'enabled should be false');
  });

  await t('enabled when configured', () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: 'rt' };
    eq(Turso.enabled(), true, 'enabled should be true');
  });

  await t('query decodes cells + sends bearer token', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: 'rt' };
    captured = [];
    cannedResults = [{ cols: ['n', 's', 'z'], rows: [[42, 'hello', null]] }];
    const res = await Turso.query('SELECT 1', [], 'rt');
    eq(captured[0].url, 'https://db.example.turso.io/v2/pipeline', 'pipeline url');
    eq(captured[0].init.headers.Authorization, 'Bearer rt', 'auth header');
    eq(captured[0].body.requests[captured[0].body.requests.length - 1].type, 'close', 'pipeline ends with close');
    eq(res.rows[0][0], 42, 'integer decode');
    eq(res.rows[0][1], 'hello', 'text decode');
    eq(res.rows[0][2], null, 'null decode');
    eq(res.cols.join(','), 'n,s,z', 'col names');
  });

  await t('libsql:// url is normalized to https', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'libsql://db.example.turso.io', readToken: 'rt' };
    captured = [];
    cannedResults = [{ cols: ['1'], rows: [[1]] }];
    await Turso.query('SELECT 1', [], 'rt');
    eq(captured[0].url, 'https://db.example.turso.io/v2/pipeline', 'normalized url');
  });

  await t('HTTP 500 surfaces as rejection', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: 'rt' };
    cannedStatus = 500;
    let threw = '';
    try { await Turso.query('SELECT 1', [], 'rt'); } catch (e) { threw = e.message; }
    cannedStatus = 200;
    check('rejection message', /HTTP 500/.test(threw), threw);
    if (!/HTTP 500/.test(threw)) throw new Error('expected HTTP 500 rejection, got: ' + threw);
  });

  await t('no token configured -> rejection', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: '' };
    sessStore.delete('mx_turso_write');
    let threw = '';
    try { await Turso.query('SELECT 1', [], null); } catch (e) { threw = e.message; }
    check('no-token rejection', /no auth token/.test(threw), threw);
    if (!/no auth token/.test(threw)) throw new Error('expected no-token rejection, got: ' + threw);
  });

  await t('write token stored at runtime doubles as read token', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: '' };
    Turso.setWriteToken('wt123');
    eq(Turso.writeToken, 'wt123', 'writeToken getter');
    captured = [];
    cannedResults = [{ cols: ['1'], rows: [[1]] }];
    await Turso.ping(); // ping() uses readToken(), which falls back to the write token
    eq(captured[0].init.headers.Authorization, 'Bearer wt123', 'write token used as bearer');
    Turso.setWriteToken('');
  });

  await t('fetchYearBank rebuilds the bank-file shape', async () => {
    global.window.MX_TURSO_CONFIG = { enabled: true, url: 'https://db.example.turso.io', readToken: 'rt' };
    captured = [];
    /* column order mirrors YEAR_BANK_SQL:
       paper_id, title, date, languages, listed, subject_counts, pdf_url, url, subject, data */
    const q1 = { id: 'q1', number: '1', chapter: 'Kinematics', type: 'mcq', difficulty: 'Easy', question: { text: ['hi'] } };
    const q2 = { id: 'q2', number: '2', chapter: 'Moles', type: 'mcq', difficulty: 'Moderate', question: { text: ['ho'] } };
    cannedResults = [{
      cols: ['paper_id', 'title', 'date', 'languages', 'listed', 'subject_counts', 'pdf_url', 'url', 'subject', 'data'],
      rows: [
        ['p1', 'Paper One', '2025-01-24', '["English"]', 75, '{"Physics":1}', '', 'https://x/p1', 'Physics', JSON.stringify(q1)],
        ['p1', 'Paper One', '2025-01-24', '["English"]', 75, '{"Physics":1}', '', 'https://x/p1', 'Chemistry', JSON.stringify(q2)]
      ]
    }];
    const bank = await Turso.fetchYearBank('JEE Main', '2025');
    const papers = bank.questions['JEE Main']['2025'];
    eq(papers.length, 1, 'one paper rebuilt');
    eq(papers[0].id, 'p1', 'paper id');
    eq(papers[0].languages[0], 'English', 'languages JSON parsed');
    eq(papers[0].subject_counts.Physics, 1, 'subject_counts JSON parsed');
    eq(papers[0].listed_questions, 75, 'listed pass-through');
    eq(papers[0].subjects.Physics.length, 1, 'physics group');
    eq(papers[0].subjects.Chemistry.length, 1, 'chemistry group');
    eq(papers[0].subjects.Physics[0].id, 'q1', 'question payload round-trip');
  });

  await t('fetchYearBank returns null for an empty year', async () => {
    captured = [];
    cannedResults = [{ cols: ['paper_id'], rows: [] }];
    const bank = await Turso.fetchYearBank('JEE Main', '1999');
    eq(bank, null, 'empty year -> null');
  });

  await t('publishPaper upserts paper + one row per question', async () => {
    Turso.setWriteToken('wt');
    captured = [];
    cannedResults = [{ cols: [], rows: [], affected: 1 }, { cols: [], rows: [], affected: 1 }, { cols: [], rows: [], affected: 1 }];
    const paper = {
      id: 'p1', title: 'Paper One', languages: ['English'], subject_counts: { Physics: 2 },
      subjects: {
        Physics: [
          { id: 'q1', number: '1', chapter: 'Kinematics', type: 'mcq', difficulty: 'Easy', question: { text: ['hi'] } },
          { id: 'q2', number: '2', question: { text: ['ho'] } }
        ]
      }
    };
    const n = await Turso.publishPaper('JEE Main', 2025, paper);
    eq(n, 2, 'question rows written');
    const execs = captured[0].body.requests.filter(r => r.type === 'execute');
    eq(execs.length, 3, '1 paper + 2 question statements');
    eq(execs[1].stmt.args[0].value, 'jee-main/p1/q1', 'uid uses slugified exam');
    eq(execs[1].stmt.args[4].value, 'Physics', 'subject');
    eq(JSON.parse(execs[1].stmt.args[9].value).id, 'q1', 'data JSON round-trip');
    eq(execs[2].stmt.args[6].value, 'general', 'default chapter');
    Turso.setWriteToken('');
  });

  await t('publishPaper without write token -> rejection', async () => {
    sessStore.delete('mx_turso_write');
    let threw = '';
    try { await Turso.publishPaper('JEE Main', 2025, { id: 'p1', subjects: {} }); } catch (e) { threw = e.message; }
    check('no-write-token rejection', /no write token/.test(threw), threw);
    if (!/no write token/.test(threw)) throw new Error('expected no-write-token rejection, got: ' + threw);
  });

  return { passed, ran };
}

/* ---------- 3. importer dry-run must collect exactly what the data holds ---------- */
function walkGeneral() {
  let papers = 0, qs = 0;
  const dir = GENERAL_DIR;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.startsWith('general-') || !f.endsWith('.json')) continue;
    const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const exam of Object.keys(data.questions || {})) {
      for (const year of Object.keys(data.questions[exam])) {
        for (const paper of data.questions[exam][year]) {
          papers++;
          for (const subj of Object.keys(paper.subjects || {})) qs += (paper.subjects[subj] || []).length;
        }
      }
    }
  }
  return { papers, qs };
}

function importerGate() {
  const general = walkGeneral();
  const expPapers = banksPapers + general.papers;
  const expQuestions = questions + general.qs;
  const r = spawnSync(process.execPath, ['scripts/turso/upload.mjs', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    failures.push('importer dry-run exited ' + r.status + ': ' + String(r.stderr).split('\n')[0]);
    return { expPapers, expQuestions, gotPapers: 0, gotQuestions: 0, ok: false };
  }
  const m = String(r.stdout).match(/collected:\s*(\d+)\s*papers,\s*([\d,]+)\s*questions/);
  if (!m) {
    failures.push('importer dry-run output did not include the collected line');
    return { expPapers, expQuestions, gotPapers: 0, gotQuestions: 0, ok: false };
  }
  const gotPapers = parseInt(m[1], 10);
  const gotQuestions = parseInt(m[2].replace(/,/g, ''), 10);
  if (gotPapers !== expPapers || gotQuestions !== expQuestions) {
    failures.push('importer/data mismatch: importer ' + gotPapers + 'p/' + gotQuestions + 'q vs data ' + expPapers + 'p/' + expQuestions + 'q');
    return { expPapers, expQuestions, gotPapers, gotQuestions, ok: false };
  }
  return { expPapers, expQuestions, gotPapers, gotQuestions, ok: true };
}

/* ---------- 4. page coverage: web data pages must ship the Turso layer ---------- */
function pageCoverage() {
  let withData = 0, ok = 0;
  const pageDirs = [];
  if (fs.existsSync(path.join(ROOT, 'frontend'))) pageDirs.push([path.join(ROOT, 'frontend'), 'frontend']);
  pageDirs.push([ROOT, 'root']);
  for (const [dir, label] of pageDirs) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.html')) continue;
      /* tg.html is the Telegram Mini App shell: its question feed comes ONLY
         through the bot's serverless endpoints (tg-app.js -> Serverless.call),
         and data.js is loaded there for MX.Bank chapter metadata only. The
         browser Turso layer would be dead weight on that page, so it is
         exempt from the turso-config + turso coverage rule. */
      if (f === 'tg.html') continue;
      const html = fs.readFileSync(path.join(dir, f), 'utf8');
      const usesData = html.indexOf('dist/data.js') >= 0 || html.indexOf('js/data.js') >= 0;
      if (!usesData) continue;
      withData++;
      const hasCfg = html.indexOf('dist/turso-config.js') >= 0 || html.indexOf('js/turso-config.js') >= 0;
      const hasTurso = html.indexOf('dist/turso.js') >= 0 || html.indexOf('js/turso.js') >= 0;
      if (hasCfg && hasTurso) ok++;
      else failures.push('page coverage: ' + label + '/' + f + ' loads data without turso.js + turso-config.js');
    }
  }
  return { withData, ok };
}

/* ---------- 5. data wiring contract ---------- */
function wiringGate() {
  const src = fs.readFileSync(DATA_SRC, 'utf8');
  const required = [
    'MX.Turso.fetchYearBank',                 // DB-first read path
    'tursoSourceFor',                         // file -> (exam, year) mapping
    'falling back to static shard',           // explicit fallback log
    'loadYearFromDb'                          // DB-only years (admin publishes)
  ];
  const missing = required.filter(s => src.indexOf(s) < 0);
  missing.forEach(s => failures.push('data wiring: missing contract string "' + s + '"'));
  return { missing };
}

(async () => {
  console.log('');
  console.log('Turso layer:');
  check('syntax gate', syntaxFails.length === 0, syntaxFails.join(' | '));
  console.log('  syntax (node --check) : ' + (syntaxFiles - syntaxFails.length) + '/' + syntaxFiles + ' files OK' + (syntaxFails.length ? '  FAILED: ' + syntaxFails.join(' | ') : ''));

  const ut = await unitTests();
  console.log('  client unit tests     : ' + ut.passed + '/' + ut.ran + ' passed' + (ut.passed === ut.ran ? '' : '  (see failures)'));

  const imp = importerGate();
  console.log('  importer dry-run      : ' + (imp.ok
    ? imp.gotPapers + ' papers, ' + imp.gotQuestions + ' questions - in sync with data (' + banksPapers + ' banks + ' + (imp.expPapers - banksPapers) + ' general)'
    : 'MISMATCH - see failures'));

  const pg = pageCoverage();
  console.log('  page coverage         : ' + pg.ok + '/' + pg.withData + ' web pages load turso-config + turso alongside data (tg.html exempt)');

  const wire = wiringGate();
  console.log('  data wiring           : ' + (wire.missing.length ? 'MISSING contract strings' : 'DB-first + static fallback contract present'));

  if (failures.length) {
    console.error('');
    failures.forEach(f => console.error('FAIL: ' + f));
    process.exit(1);
  }
  console.log('PASS');
})().catch(e => { console.error('FAIL: turso gate crashed -', e && e.stack || e); process.exit(1); });
