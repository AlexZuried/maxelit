/* Corpus render test - CI gate (P2-a).
   Renders every text field of all 21,906 questions through js/math.js in Node
   (global.katex + module.exports) and fails the build when rendering quality
   regresses:

     - any `katex-error` span in output        (KaTeX could not parse)
     - any `textbackslash` leak in output      (escape corruption class)
     - a bare `\frac{` printed literally       (run-detection miss)
     - MX fallback count > 25                  (math.js bailed out of KaTeX)

   Baseline: 0 katex-errors, 0 textbackslash, 0 new bare-frac, fallbacks <= 25.
   Two bare-frac leaks exist in the source data today (run-detection corner
   case: `]}` + `^{}` interplay, e.g. JEE Main 2022 #1l6ghx5h6). They are
   listed in KNOWN_BARE_FRAC below - the gate fails only on leaks whose uid
   is NOT in that list. Fix them and remove them from the baseline.

   Usage: node scripts/corpus-test/test.js            (from repo root)
   Exit 0 = pass, exit 1 = regression. */

'use strict';

const fs = require('fs');
const path = require('path');

global.katex = require('katex');
const MXMath = require(path.join(__dirname, '..', '..', 'js', 'math.js'));

const BANKS_DIR = path.join(__dirname, '..', '..', 'data', 'banks');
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

const failed = katexErrors > 0 || textbackslash > 0 || bareFracNew.length > 0 || totalFallbacks > GATES.maxFallbacks;
if (failed) { console.error('FAIL: rendering regression detected'); process.exit(1); }
console.log('PASS');
