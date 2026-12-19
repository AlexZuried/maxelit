/* Tilexam - math.js
   Math rendering for the question bank. The bank stores math as plain text
   with un-delimited LaTeX fragments (`\frac{}{}`, `^{}`, `_{}`) mixed with
   unicode operators and greek letters (survey of all 21,906 questions found
   zero $...$ or \(..\) delimiters). This module:
     1. loads KaTeX from CDN asynchronously (fault-tolerant, never blocks or
        breaks the page if the CDN is unreachable),
     2. scans text for math-ish runs with prose-aware boundaries,
     3. converts runs to TeX (unicode -> commands) and typesets them.
   All prose is HTML-escaped here; the only HTML injected from question
   content comes from katex.renderToString(throwOnError:false).
   Also usable in Node (module.exports) for offline corpus testing. */
'use strict';

(function (global) {
  /* Self-hosted KaTeX 0.16.11 (P3-b): no CDN dependency for the rendering
     path. Font binaries are fetched from the pinned CDN by the vendored CSS
     until vendor/katex/fonts/ is committed - see PR notes. */
  var KATEX_CSS = 'vendor/katex/katex.min.css';
  var KATEX_JS = 'vendor/katex/katex.min.js';

  /* ---------- unicode -> TeX maps ---------- */
  var GREEK = {
    '\u03b1': '\\alpha', '\u03b2': '\\beta', '\u03b3': '\\gamma', '\u03b4': '\\delta',
    '\u03b5': '\\varepsilon', '\u03b6': '\\zeta', '\u03b7': '\\eta', '\u03b8': '\\theta',
    '\u03b9': '\\iota', '\u03ba': '\\kappa', '\u03bb': '\\lambda', '\u03bc': '\\mu',
    '\u03bd': '\\nu', '\u03be': '\\xi', '\u03c0': '\\pi', '\u03c1': '\\rho',
    '\u03c3': '\\sigma', '\u03c4': '\\tau', '\u03c5': '\\upsilon', '\u03c6': '\\varphi',
    '\u03c7': '\\chi', '\u03c8': '\\psi', '\u03c9': '\\omega',
    '\u0393': '\\Gamma', '\u0394': '\\Delta', '\u0398': '\\Theta', '\u039b': '\\Lambda',
    '\u039e': '\\Xi', '\u03a0': '\\Pi', '\u03a3': '\\Sigma', '\u03a6': '\\Phi',
    '\u03a8': '\\Psi', '\u03a9': '\\Omega'
  };
  var SYM = {
    '\u2212': '-', '\u2013': '-', '\u2014': '-', '\u00d7': '\\times', '\u00f7': '\\div',
    '\u2264': '\\le', '\u2265': '\\ge', '\u2260': '\\ne', '\u2248': '\\approx',
    '\u2192': '\\to', '\u2190': '\\leftarrow', '\u21d2': '\\Rightarrow', '\u2194': '\\leftrightarrow',
    '\u00b1': '\\pm', '\u2213': '\\mp', '\u00b7': '\\cdot', '\u22c5': '\\cdot',
    '\u2026': '\\ldots', '\u221e': '\\infty', '\u2208': '\\in', '\u2209': '\\notin',
    '\u2229': '\\cap', '\u222a': '\\cup', '\u2282': '\\subset', '\u2286': '\\subseteq',
    '\u2220': '\\angle', '\u22a5': '\\perp', '\u221d': '\\propto', '\u00b0': '^\\circ', '\u2218': '^\\circ',
    '\u2032': "'", '\u2033': "''", '\u221a': '\\sqrt ', '\u222b': '\\int ', '\u2211': '\\sum ',
    '\u2206': '\\Delta', '\u21d4': '\\Leftrightarrow', '\u2261': '\\equiv',
    '\u2236': ':', '\uff1a': ':', '\u2223': '|', '\u2016': '\\|',
    '\u27f6': '\\longrightarrow', '\u27f5': '\\longleftarrow', '\u27f8': '\\Longrightarrow'
  };
  var SUP = { '\u2070': '0', '\u00b9': '1', '\u00b2': '2', '\u00b3': '3', '\u2074': '4',
    '\u2075': '5', '\u2076': '6', '\u2077': '7', '\u2078': '8', '\u2079': '9',
    '\u207a': '+', '\u207b': '-', '\u207f': 'n', '\u2071': 'i' };
  var SUB = { '\u2080': '0', '\u2081': '1', '\u2082': '2', '\u2083': '3', '\u2084': '4',
    '\u2085': '5', '\u2086': '6', '\u2087': '7', '\u2088': '8', '\u2089': '9',
    '\u208a': '+', '\u208b': '-', '\u2099': 'n', '\u1d62': 'i' };

  var FUNCS = { sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, log: 1, ln: 1, lim: 1,
    exp: 1, max: 1, min: 1, mod: 1, gcd: 1, sinh: 1, cosh: 1, tanh: 1, lcm: 1, arg: 1 };
  var UNITS = { kg: 1, gm: 1, g: 1, mg: 1, cm: 1, mm: 1, km: 1, m: 1, mol: 1, atm: 1,
    litre: 1, litres: 1, liter: 1, liters: 1, sec: 1, secs: 1, min: 1, mins: 1,
    hour: 1, hours: 1, rad: 1, deg: 1, cal: 1, joule: 1, joules: 1, newton: 1,
    volts: 1, volt: 1, ohm: 1, ohms: 1, hertz: 1, rpm: 1, kmh: 1, joules_: 1 };
  var ALLOWED_CMDS = { frac: 1, sqrt: 1, times: 1, div: 1, pm: 1, mp: 1, cdot: 1,
    ldots: 1, cdots: 1, dots: 1, le: 1, leq: 1, ge: 1, geq: 1, ne: 1, neq: 1, approx: 1,
    to: 1, leftarrow: 1, rightarrow: 1, Rightarrow: 1, Leftrightarrow: 1,
    infty: 1, in: 1, notin: 1, cap: 1, cup: 1, subset: 1, subseteq: 1, angle: 1,
    perp: 1, propto: 1, int: 1, sum: 1, equiv: 1, circ: 1, text: 1, mathrm: 1,
    mathbf: 1, overline: 1, underline: 1, vec: 1, overrightarrow: 1, overleftarrow: 1,
    hat: 1, dot: 1, ddot: 1, begin: 1, end: 1, left: 1, right: 1,
    aligned: 1, align: 1, alignat: 1, array: 1, cases: 1, darray: 1, displaylines: 1,
    eqnarray: 1, gathered: 1, matrix: 1, pmatrix: 1, bmatrix: 1, Bmatrix: 1, vmatrix: 1,
    Vmatrix: 1, smallmatrix: 1, split: 1, substack: 1, hline: 1, hdashline: 1,
    partial: 1, nabla: 1, prime: 1, degree: 1, quad: 1, qquad: 1, space: 1 };
  for (var g in GREEK) ALLOWED_CMDS[GREEK[g].slice(1)] = 1;

  var TRIGGER_RE = /[\\^_\u221a=\u2260\u2264\u2265\u2248\u00d7\u00f7\u00b1\u2192\u2190\u21d2\u00b7\u2026\u221e\u2208\u2209\u2229\u222a\u2282\u2286\u2220\u22a5\u221d\u00b0\u2032\u2033\u2206\u2236\uff1a\u21d4\u2261\u222b\u2211]|\u0370-\u03ff\u0000|[\u0370-\u03ff\u1d00-\u1d7f\u2070-\u209f\u00b2\u00b3\u00b9]/;
  // explicit, readable trigger set (unicode ranges above kept for safety)
  function isTrigger(ch) {
    if (ch === '\\' || ch === '^' || ch === '_' || ch === '=' ||
        ch === '\u221a' || ch === '\u00b0' || ch === '\u00d7' || ch === '\u00f7' ||
        ch === '\u2264' || ch === '\u2265' || ch === '\u2260' || ch === '\u2248' ||
        ch === '\u2212' || ch === '\u00b1' || ch === '\u2192' || ch === '\u2190' ||
        ch === '\u21d2' || ch === '\u00b7' || ch === '\u2026' || ch === '\u221e' ||
        ch === '\u2208' || ch === '\u2229' || ch === '\u222a' || ch === '\u2220' ||
        ch === '\u2032' || ch === '\u2206' || ch === '\u2261' || ch === '\u222b' ||
        ch === '\u2211' || ch === '\u2218' || ch === '\u27f6' || ch === '\u27f5' || ch === '\u27f8') return true;
    var c = ch.charCodeAt(0);
    return (c >= 0x0370 && c <= 0x03ff) || (c >= 0x2070 && c <= 0x209f) ||
      c === 0x00b2 || c === 0x00b3 || c === 0x00b9;
  }
  function isMathyChar(ch) {
    if (/[0-9A-Za-z]/.test(ch)) return true;
    if ('+-*/=<>(){}^_\'.,%'.indexOf(ch) >= 0) return true;
    if (ch === ' ') return true;
    var c = ch.charCodeAt(0);
    if (c >= 0x0300 && c <= 0x036f) return true; // combining marks (overline etc.)
    if (isTrigger(ch)) return true;
    return false;
  }
  function wordAt(text, endIdx) { // letters immediately before endIdx
    var i = endIdx;
    while (i > 0 && /[A-Za-z]/.test(text.charAt(i - 1))) i--;
    return { start: i, word: text.slice(i, endIdx) };
  }
  var SHORT_ENGLISH = { on: 1, of: 1, in: 1, is: 1, at: 1, by: 1, to: 1, as: 1,
    an: 1, or: 1, if: 1, it: 1, be: 1, no: 1, so: 1, do: 1, we: 1, up: 1,
    the: 1, and: 1, are: 1, for: 1, but: 1, not: 1, can: 1, has: 1, had: 1,
    was: 1, its: 1, all: 1, any: 1, out: 1, per: 1, via: 1 };
  function isProseWord(w) {
    if (!w) return false;
    var lw = w.toLowerCase();
    if (SHORT_ENGLISH[lw]) return true;
    if (w.length < 3) return false;
    if (FUNCS[lw]) return false;
    if (UNITS[lw]) return false;
    // concatenated function+variable tokens are standard in this bank:
    // tanx, sinx, cosmx, logx, cosecx - require a trailing x so real words
    // like "limits" or "logic" stay prose
    if (/^(sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lim|exp)[a-z]{0,2}x$/i.test(w)) return false;
    return true;
  }
  function matchingBrace(text, openIdx, maxDepth) {
    // openIdx points at '{'; returns index of matching '}' or -1
    var depth = 0, i = openIdx;
    for (; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\\') { i++; continue; }
      if (ch === '{') { depth++; if (depth > (maxDepth || 6)) return -1; }
      else if (ch === '}') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }
  function matchingBraceLeft(text, closeIdx, maxDepth) {
    // closeIdx points at '}'; returns index of matching '{' or -1
    var depth = 0, i = closeIdx;
    for (; i >= 0; i--) {
      var ch = text.charAt(i);
      if (i < closeIdx && ch === '\\') { i--; continue; }
      if (ch === '}') { depth++; if (depth > (maxDepth || 6)) return -1; }
      else if (ch === '{') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  /* ---------- run expansion ---------- */
  function atBlankRun(text, idx) {
    // fill-in-the-blank markers: two or more consecutive underscores
    return text.charAt(idx) === '_' && text.charAt(idx + 1) === '_';
  }
  // A '_' only starts a script when attached to a base (N_{2}, log_{x},
  // \int_{a}^{b}, \alpha_{i}); standalone/loose underscores are fill-blank
  // markers and stay prose. Script bases include operator symbols (\int,
  // \sum, \sqrt, greek letters) - not just alnum/bracket closers.
  function isScriptUnderscore(text, idx) {
    if (text.charAt(idx) !== '_') return false;
    var prev = text.charAt(idx - 1);
    var next = text.charAt(idx + 1);
    if (!/[\{A-Za-z0-9]/.test(next)) return false;
    return /[A-Za-z0-9}\)\]]/.test(prev) || isTrigger(prev);
  }
  function expandLeft(text, idx) {
    var j = idx, guard = 0;
    while (j > 0 && guard++ < 80) {
      var ch = text.charAt(j - 1);
      if (atBlankRun(text, j - 1)) break; // never absorb blank markers into math
      if (ch === '_' && !isScriptUnderscore(text, j - 1)) break;
      if (ch === '}') {
        // escaped literal brace \} : absorb both chars
        if (text.charAt(j - 2) === '\\' && text.charAt(j - 1) !== '\\') { j++; continue; }
        // absorb a complete brace group only; a bare closer means the run is
        // crossing an outer group boundary (set-builder notation etc.)
        var open = matchingBraceLeft(text, j - 1, 6);
        if (open < 0) break;
        if (text.charAt(open - 1) === '\\') j = open - 1; else j = open;
        continue;
      }
      if (ch === '{') break; // unbalanced opener to the left
      if (ch === ' ') {
        var k = j - 1;
        while (k > 0 && text.charAt(k - 1) === ' ') k--;
        if (k === 0) { j = k; break; }
        var w = wordAt(text, k);
        if (w.word && isProseWord(w.word)) break; // prose word before the space
        j = k;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) {
        var w2 = wordAt(text, j);
        if (isProseWord(w2.word)) break;
        j = w2.start;
        continue;
      }
      if (isMathyChar(ch)) { j--; continue; }
      break;
    }
    return j;
  }
  function expandRight(text, idx) {
    var n = text.length, j = idx, guard = 0;
    while (j < n && guard++ < 160) {
      var ch = text.charAt(j);
      if (atBlankRun(text, j)) break; // never absorb blank markers into math
      if (ch === '_' && !isScriptUnderscore(text, j)) break;
      if (ch === '}') break; // bare closer: unbalanced from here on
      if (ch === '{') {
        var close = matchingBrace(text, j, 6);
        if (close < 0) break;
        j = close + 1;
        continue;
      }
      if (ch === '\\') {
        var m = /^\\[a-zA-Z]+/.exec(text.slice(j));
        if (m) { j += m[0].length; continue; }
        var c5 = text.charAt(j + 1);
        if (c5 === '{') {
          // escaped literal brace starting a group: \{0} -> absorb whole
          var closeE = matchingBrace(text, j + 1, 6);
          if (closeE > 0) { j = closeE + 1; continue; }
        }
        if (c5 === '{' || c5 === '}') { j += 2; continue; }
        j += 2;
        continue;
      }
      if (ch === '\u221a') {
        // keep the run aligned with the shared sqrt-argument scanner
        var r = sqrtConsume(text, j + 1);
        if (r) { j = r.end; continue; }
        j++;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) {
        var i2 = j;
        while (i2 < n && /[A-Za-z]/.test(text.charAt(i2))) i2++;
        var word = text.slice(j, i2);
        if (isProseWord(word)) break;
        j = i2;
        continue;
      }
      if (ch === ' ') {
        var k2 = j;
        while (k2 < n && text.charAt(k2) === ' ') k2++;
        if (k2 >= n) break;
        var c3 = text.charAt(k2);
        if (/[A-Za-z]/.test(c3)) {
          var i3 = k2;
          while (i3 < n && /[A-Za-z]/.test(text.charAt(i3))) i3++;
          if (isProseWord(text.slice(k2, i3))) break;
          j = k2;
          continue;
        }
        if (isMathyChar(c3) && c3 !== ' ') { j = k2; continue; }
        break;
      }
      if (ch === '.') { // decimal point or stray dots: absorb only between digits
        var prev = text.charAt(j - 1), next = text.charAt(j + 1);
        if (/[0-9)]/.test(prev) && /[0-9(]/.test(next)) { j++; continue; }
        if (/^\.{2,}/.test(text.slice(j))) { var dots = /\.{2,}/.exec(text.slice(j)); j += dots[0].length; continue; }
        break;
      }
      if (ch === ',') { // absorb only when followed by mathy (e.g. "1,2" / "(m,n)")
        var c4 = text.charAt(j + 1);
        if (c4 && (/[0-9A-Za-z(\u0370-\u03ff]/.test(c4))) { j++; continue; }
        break;
      }
      if (isMathyChar(ch)) { j++; continue; }
      break;
    }
    return j;
  }

  function qualifies(run) {
    // any backslash command qualifies: preNormalize produces \vec,
    // \overrightarrow, \hat which carry no ^,_,= so the legacy checks miss them
    if (/\\[a-zA-Z]+/.test(run)) return true;
    return /\^|_|=|<|>|[\u0370-\u03ff]|\u00d7|\u00f7|\u2264|\u2265|\u2260|\u2248|\u2192|\u2190|\u21d2|\u00b7|\u221e|\u2208|\u2229|\u222a|\u2220|\u00b0|\u221a|\u222b|\u2211|\u2032|\u2206|\u2261|\u00b1/.test(run);
  }

  /* ---------- unicode sup/sub pre-normalization ---------- */
  function normalizeScripts(s) {
    return s.replace(/[\u2070-\u209f\u00b2\u00b3\u00b9\u207a\u207b\u207f\u2071]/g, function (ch) {
      var v = SUP[ch] || SUB[ch];
      if (!v) return ch;
      // decide sup vs sub by exact char
      return SUB[ch] !== undefined && SUP[ch] === undefined ? '_{' + v + '}' : '^{' + v + '}';
    });
  }

  /* ---------- bank notation pre-normalization ----------
     JEE vectors are stored in three shapes that must become real commands
     BEFORE run detection; left raw, they split runs and leave dangling
     combining marks (the "\textbackslashalpha..." class of bugs):
       i\u02c6        -> \hat{i}                    (unit vectors, U+02C6)
       p\u20d7 / AB\u20d7   -> \vec{p} / \overrightarrow{AB}  (combining arrow, U+20D7)
       A\u2192,B\u2192+C\u2192  -> \overrightarrow{A}         (tight postfix U+2192 = vector)
     Tight U+2192 must stay an arrow to its argument (\to) when the letter is
     approaching something: h\u21920, n\u2192\u221e, x\u2192a^{+}, x\u2192\frac{\u03c0}{2}, O\u2192Ca(OH)_{2}.
     Corpus-validated (all 21,906 questions): letter\u2192 is a vector exactly when
     followed by space/punctuation/math-op, and a limit exactly when followed
     by an alphanumeric/`(`/`\`/\u221e/\u2190/\u2192 argument. */
  function preNormalize(s) {
    s = s.replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\u00a0/g, ' ');
    /* KaTeX has no metrics for the tall-delimiter font pieces (U+239B-23AA)
       and the radical-bottom glyph (U+23B7): they render as blank boxes.
       They are unambiguous math, so map to their ASCII twins - the existing
       paren/bracket/sqrt machinery then handles them. */
    s = s.replace(/[\u23b7\u239b-\u23aa]/g, function (ch) {
      return { '\u23b7': '\u221a', '\u239b': '(', '\u239c': '|', '\u239d': '(',
               '\u239e': ')', '\u239f': ')', '\u23a0': ')',
               '\u23a1': '[', '\u23a2': '|', '\u23a3': '[',
               '\u23a4': ']', '\u23a5': ']', '\u23a6': ']' }[ch] || ch;
    });
    /* Bullet (U+2022): 87 corpus hits. In scripts it is a radical dot
       (C_{6}H_{5}^{•}) - always math -> \bullet. Otherwise it is a list
       marker: raw bullet has no KaTeX metrics -> blank box, but ONLY when
       the line gets typeset (it contains a LaTeX command). Prose bullets
       render fine escaped, so map to \bullet on LaTeX lines only
       (0 corpus hits inside \text{}). */
    s = s.replace(/([_^])\{?\u2022\}?/g, '$1{\\bullet}');
    if (s.indexOf('\u2022') >= 0) {
      s = s.split('\n').map(function (line) {
        return /\\[a-zA-Z]/.test(line) ? line.replace(/\u2022/g, '\\bullet ') : line;
      }).join('\n');
    }
    s = s.replace(/([A-Za-z\u0370-\u03ff])\u02c6/g, '\\hat{$1}');
    s = s.replace(/([A-Za-z\u0370-\u03ff]{2,})\u20d7/g, '\\overrightarrow{$1}');
    s = s.replace(/([A-Za-z\u0370-\u03ff])\u20d7/g, '\\vec{$1}');
    s = s.replace(/([A-Za-z\u0370-\u03ff])\u2192/g, function (all, base, offset, full) {
      var i = offset + all.length;
      var c = full.charAt(i);
      if (c === '+' || c === '\u2212' || c === '-') {
        // A\u2192+B\u2192 chains vectors; x\u2192+\u221e / x\u2192\u22125 is a limit
        var c2 = full.charAt(i + 1);
        if (c2 && !/[0-9\u221e]/.test(c2)) return '\\overrightarrow{' + base + '}';
        return all;
      }
      if (c === '' || /[\s.,;:|\u2223&?\]\)]/.test(c) ||
          '\u2260\u22a5\u2225\u221d\u00b1\u00d7\u00b7\u22c5\u2219\u21d2\u223c\u27c2\u2032<>=\u2016'.indexOf(c) >= 0) {
        return '\\overrightarrow{' + base + '}';
      }
      return all;
    });
    return s;
  }

  /* ---------- run -> TeX ---------- */
  function extractBraceGroup(s, idx) {
    var close = matchingBrace(s, idx, 8);
    return close < 0 ? null : s.slice(idx + 1, close);
  }
  var FUNC_HEAD = /^(sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lim|exp)/;

  /**
   * Shared scanner for the argument of a sqrt glyph. `k` points just after
   * the '\u221a'. Returns {arg, end, rootIdx} or null when no safe argument
   * follows. Used by BOTH expandRight (run boundaries) and rewriteSqrt
   * (TeX conversion) so the two can never disagree.
   */
  function sqrtConsume(s, k) {
    while (k < s.length && s.charAt(k) === ' ') k++;
    var ch = s.charAt(k);
    if (ch === '\\') {
      var m = /^\\(frac|sqrt|mathrm|text)/.exec(s.slice(k));
      if (!m) return null;
      var pos = k + m[0].length, parts = [];
      var want = m[1] === 'frac' ? 2 : 1;
      for (var gi = 0; gi < want; gi++) {
        while (pos < s.length && s.charAt(pos) === ' ') pos++;
        if (s.charAt(pos) !== '{') return null;
        var g = extractBraceGroup(s, pos);
        if (g == null) return null;
        parts.push(g);
        pos = matchingBrace(s, pos, 8) + 1;
      }
      return { arg: '\\' + m[1] + '{' + parts[0] + '}' + (parts[1] != null ? '{' + parts[1] + '}' : ''), end: pos, rootIdx: null };
    }
    if (ch === '{') {
      var g1 = extractBraceGroup(s, k);
      if (g1 == null) return null;
      return { arg: g1, end: matchingBrace(s, k, 8) + 1, rootIdx: null };
    }
    if (ch === '(') {
      var closeP = s.indexOf(')', k);
      if (closeP < 0) return null;
      return { arg: s.slice(k, closeP + 1), end: closeP + 1, rootIdx: null };
    }
    if (ch === '^') {
      // nth-root shorthand: \u221a^{3}x -> \sqrt[3]{x}
      var rootM = /^\^\{\s*(\d+)\s*\}/.exec(s.slice(k));
      if (!rootM) return null;
      var inner = sqrtConsume(s, k + rootM[0].length);
      if (!inner) return null;
      return { arg: inner.arg, end: inner.end, rootIdx: rootM[1] };
    }
    if (ch === '\u2212' || ch === '-') {
      // operand after the sign: reuse the argument scanner so -\frac{a}{b},
      // -(x+3), -\sqrt{x}, -5 all resolve into the root
      var k2 = k + 1;
      while (k2 < s.length && s.charAt(k2) === ' ') k2++;
      var sub = sqrtConsume(s, k2);
      if (!sub) return null;
      return { arg: '-' + sub.arg, end: sub.end, rootIdx: null };
    }
    if (ch === '\u221a') {
      // stacked roots: \u221a\u221ax -> \sqrt{\sqrt{x}}
      var innerS = sqrtConsume(s, k + 1);
      if (!innerS) return null;
      return { arg: '\\sqrt{' + innerS.arg + '}', end: innerS.end, rootIdx: null };
    }
    if (ch === '|') {
      var closeBar = s.indexOf('|', k + 1);
      if (closeBar < 0) return null;
      return { arg: s.slice(k + 1, closeBar), end: closeBar + 1, rootIdx: null };
    }
    if (/[A-Za-z0-9\u0370-\u03ff]/.test(ch)) {
      var e = k;
      while (e < s.length && /[A-Za-z0-9\u0370-\u03ff]/.test(s.charAt(e))) e++;
      var seg = s.slice(k, e);
      // \u221axlog_{e}(x) is \u221ax * log_{e}(x): trim a trailing function name,
      // but only when it is genuinely used as one (followed by a non-letter)
      var trimmed = seg;
      for (var p = 1; p < seg.length; p++) {
        var fm = FUNC_HEAD.exec(seg.slice(p));
        if (fm && !/[A-Za-z]/.test(seg.charAt(p + fm[1].length) || ' ')) { trimmed = seg.slice(0, p); break; }
      }
      var end2 = k + trimmed.length;
      // a script directly attached to the variable belongs inside the root:
      // \u221amkR^{2} -> \sqrt{mkR^{2}}
      if (s.charAt(end2) === '^' && s.charAt(end2 + 1) === '{') {
        var g2 = extractBraceGroup(s, end2);
        if (g2 != null) { trimmed += s.slice(end2, matchingBrace(s, end2, 8) + 1); end2 = matchingBrace(s, end2, 8) + 1; }
      }
      return { arg: trimmed, end: end2, rootIdx: null };
    }
    return null;
  }

  // rewrite every sqrt glyph through the shared scanner. `lenient` degrades an
  // unresolvable bare \u221a (data typo like "\u222b_{0}^{\u221a}") to an empty
  // radical instead of failing the whole run.
  // Returns null when an unresolvable bare \u221a remains (non-lenient).
  function rewriteSqrt(s, lenient) {
    var out = '';
    var i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      if (ch !== '\u221a') { out += ch; i++; continue; }
      var r = sqrtConsume(s, i + 1);
      if (!r) {
        if (!lenient) return null;
        out += '\\sqrt{}';
        i++;
        continue;
      }
      out += r.rootIdx != null ? '\\sqrt[' + r.rootIdx + ']{' + r.arg + '}' : '\\sqrt{' + r.arg + '}';
      i = r.end;
    }
    return out;
  }
  function toTeX(run) {
    var s = rewriteSqrt(run);
    if (s == null) s = rewriteSqrt(run, true);
    if (s == null) return null;
    s = s.replace(/\u221a/g, ' ');
    if (s.indexOf('\u221a') >= 0) return null; // bare sqrt char left - unsafe
    // degree/ring glyph already in superscript position: ^{\circ} not ^{^\circ}
    // (trailing space = command boundary: 1^{\circ}C must not fuse into \circC)
    s = s.replace(/\^\{\s*[\u00b0\u2218]\s*\}/g, '^\\circ ');
    s = s.replace(/\^[\u00b0\u2218]/g, '^\\circ ');
    // combining overline: w\u0304 / w\u00af -> \overline{w}
    s = s.replace(/([A-Za-z\u0370-\u03ff])\s*[\u0304\u0305\u00af]/g, '\\overline{$1}');
    // derivative dots and hats: \u1e8b-style combining marks -> commands
    s = s.replace(/([A-Za-z\u0370-\u03ff])\s*\u0307/g, '\\dot{$1}');
    s = s.replace(/([A-Za-z\u0370-\u03ff])\s*\u0308/g, '\\ddot{$1}');
    s = s.replace(/([A-Za-z\u0370-\u03ff])\s*\u0302/g, '\\hat{$1}');
    s = s.replace(/[\u0300-\u036f]/g, '');
    // bar notation written as scripts/dashes: C^{__} and \u0394v\u2013_{max}
    s = s.replace(/([A-Za-z0-9\)}\]])\s*\^\{\s*_+\s*\}/g, '\\overline{$1}');
    s = s.replace(/([A-Za-z0-9\)}\]])\s*[\u2013\u2014](?=\s*[\^_])/g, '\\overline{$1}');
    // functions
    s = s.replace(/(^|[^\\])(sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lim|exp|max|min|mod|gcd|arg)\(/g, '$1\\$2(');
    s = s.replace(/(^|[^\\a-zA-Z])(log|ln)(?=[_\s])/g, '$1\\$2');
    // greek + symbols
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      // command/variable boundary: without it \alpha followed by p would fuse
      // into the bogus command \alphap (KaTeX then displays
      // "\textbackslashalphap"). The space is added ONLY when a letter
      // follows - a space inside ^{double-prime} would break it
      // (KaTeX: double superscript error). TeX ignores spaces in math mode.
      if (GREEK[ch]) {
        out += /[a-zA-Z]/.test(s.charAt(i + 1) || '') ? GREEK[ch] + ' ' : GREEK[ch];
        continue;
      }
      if (SYM[ch]) {
        out += /[a-zA-Z]/.test(s.charAt(i + 1) || '') ? SYM[ch] + ' ' : SYM[ch];
        continue;
      }
      out += ch;
    }
    s = out;
    // fill-in-the-blank underscore runs are TeX subscripts unless escaped;
    // KaTeX errors on them both in math mode and inside \text{...}
    s = s.replace(/_{2,}/g, function (m) { return new Array(m.length + 1).join('\\_'); });
    // KaTeX rejects a function-with-arguments as a bare script argument
    // ("^\overrightarrow{c}" -> "Got function with no arguments as
    // superscript"): wrap single-arg commands in an explicit group.
    s = s.replace(/(\^|_)\s*(\\(?:overrightarrow|overleftarrow|vec|dot|ddot|hat|overline|underline|mathbf|mathrm|text)\s*\{[^{}]*\})/g, '$1{$2}');
    s = s.replace(/(\^|_)\s*\\sqrt\s*\{([^{}]*)\}/g, '$1{\\sqrt{$2}}');
    s = s.replace(/(\^|_)\s*\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1{\\frac{$2}{$3}}');
    // escape TeX-specials that would break typesetting; inside environments
    // (& between \begin{aligned} and \end{aligned}) & is the alignment
    // marker and must stay raw, EXCEPT inside \text{...} where KaTeX errors
    // on a bare &. Never double-escape data that already has \&.
    var hasEnv = /\\begin\s*\{/.test(s);
    if (!hasEnv) {
      s = s.replace(/(^|[^\\])&/g, '$1\\&');
    } else {
      // bare & inside \text{...} is a KaTeX parse error; escape every & within
      // each text group in one pass (a loop here would re-escape \& forever)
      s = s.replace(/\\text\s*\{[^{}]*\}/g, function (m) { return m.replace(/&/g, '\\&'); });
    }
    s = s.replace(/(^|[^\\])#/g, '$1\\#').replace(/(^|[^\\])%/g, '$1\\%').replace(/(^|[^\\])\$/g, '$1\\$');
    // JEE prescript notation: ^{47}C_{4} / ^{a}^{b} - scripts without a base or
    // same-type scripts side by side are illegal TeX; give each an empty base.
    // An escaped \_ / \^ (from the blank-marker pass) must NOT be touched.
    for (var guard = 0; guard < 8; guard++) {
      var before = s;
      s = s.replace(/(^|[^\w\}])\s*(\^|_)/g, function (all, pre, sc) {
        if (pre === '\\') return all;
        return pre + '{}' + sc;
      });
      s = s.replace(/\^\{([^{}]*)\}\s*\^/g, '^{$1}{}^');
      s = s.replace(/_\{([^{}]*)\}\s*_/g, '_{$1}{}_');
      // sup-sub-sup chains (chemistry arrows): ^{..}_{2}^{(-)} -> ^{..}_{2}{}^{(-)}
      s = s.replace(/\^\{([^{}]*)\}((?:\s*_\{[^{}]*\})+)\s*\^/g, '^{$1}$2{}^');
      s = s.replace(/_\{([^{}]*)\}((?:\s*\^\{[^{}]*\})+)\s*_/g, '_{$1}$2{}_');
      if (s === before) break;
    }
    // brace balance + length sanity (skip TeX-escaped braces \{ \})
    var depth = 0;
    for (var k = 0; k < s.length; k++) {
      var ck = s.charAt(k);
      if (ck === '\\') { k++; continue; }
      if (ck === '{') depth++;
      else if (ck === '}') { depth--; if (depth < 0) return null; }
    }
    if (depth !== 0 || s.length > 500) return null;
    return s;
  }

  /* ---------- public renderer ---------- */
  var katexReady = new Promise(function (resolve) {
    function done(ok) { resolve(ok ? global.katex || null : null); }
    if (typeof document === 'undefined') { done(false); return; } // Node test mode
    try {
      var head = document.head || document.getElementsByTagName('head')[0];
      if (!document.querySelector('link[data-mx-katex]')) {
        var link = document.createElement('link');
        link.rel = 'stylesheet'; link.href = KATEX_CSS;
        link.setAttribute('data-mx-katex', '1');
        head.appendChild(link);
      }
      if (global.katex) { done(true); return; }
      var script = document.createElement('script');
      script.src = KATEX_JS; script.async = true;
      script.onload = function () { done(true); };
      script.onerror = function () { done(false); };
      head.appendChild(script);
      setTimeout(function () { done(!!global.katex); }, 7000);
    } catch (e) { done(false); }
  });

  function escapeHTML(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Extend a run so its braces balance: piecewise definitions like
   *  {[(x-1)^{...}, x>1; k, x=2]} start inside an outer group whose closer
   *  sits to the right of the trigger. Capped to avoid runaway absorption. */
  function balanceExtend(text, L, R) {
    var depth = 0, i;
    for (i = L; i < R; i++) {
      var c = text.charAt(i);
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    if (depth > 0) {
      for (i = R; i < text.length && depth > 0 && i - R < 600; i++) {
        var c2 = text.charAt(i);
        if (c2 === '\\') { i++; continue; }
        if (c2 === '{') depth++;
        else if (c2 === '}') { depth--; if (depth === 0) return i + 1; }
      }
    } else if (depth < 0) {
      for (i = L - 1; i >= 0 && depth < 0 && L - i < 600; i--) {
        var c3 = text.charAt(i);
        if (c3 === '}') depth--;
        else if (c3 === '{') { depth++; if (depth === 0) return i; }
      }
    }
    return R;
  }

  var cache = new Map(); // raw text -> html
  var CACHED_MAX = 4000;

  function typeset(run) {
    var katex = global.katex;
    var tex = toTeX(run);
    if (!tex || !katex) return null;
    try {
      var html = katex.renderToString(tex, {
        throwOnError: false, strict: 'ignore',
        displayMode: false, output: 'html'
      });
      if (html.indexOf('katex-error') >= 0) return null;
      return html;
    } catch (e) { return null; }
  }

  /**
   * Render bank text (question, option, solution) to safe HTML with typeset math.
   * Never throws; falls back to escaped plain text when KaTeX is unavailable
   * or a run cannot be typeset safely.
   */
  function render(raw) {
    var text = normalizeScripts(preNormalize(String(raw == null ? '' : raw)));
    if (!text) return '';
    var hit = cache.get(text);
    if (hit !== undefined) return hit;
    var out = '';
    var i = 0, n = text.length;
    var katex = global.katex;
    while (i < n) {
      // find next trigger (blank-marker underscore runs are prose, not triggers)
      var t = -1;
      for (var j = i; j < n; j++) {
        if (atBlankRun(text, j)) { j++; continue; }
        if (text.charAt(j) === '_' && !isScriptUnderscore(text, j)) continue;
        if (isTrigger(text.charAt(j))) { t = j; break; }
      }
      if (t < 0) { out += escapeHTML(text.slice(i)); break; }
      var runStart = expandLeft(text, t);
      // never re-absorb content already emitted by the previous run/prose
      // segment: expandLeft may reach back across the boundary (e.g. a comma
      // before a complete \cmd{..} group) and the same glyphs would render
      // twice (vector list showing "AA,B")
      if (runStart < i) runStart = i;
      var runEnd = expandRight(text, t);
      runEnd = balanceExtend(text, runStart, runEnd);
      // whole-environment spans: \begin{..}..\end{..} must stay ONE run, or
      // the prose scanner splits them at spaces/&/\\ and leaves unbalanced
      // braces that can never typeset. Nesting-aware: count begin/end pairs
      // of the SAME environment name.
      if (text.slice(t, t + 6) === '\\begin') {
        var envM = /^\\begin\s*\{([a-zA-Z*]+)\}/.exec(text.slice(t));
        if (envM) {
          var envSeg = text.slice(t);
          var envScan = new RegExp('\\\\(begin|end)\\s*\\{\\s*' + envM[1].replace(/\*/g, '\\*') + '\\s*\\}', 'g');
          envScan.lastIndex = envM[0].length;
          var envDepth = 1, envMM, envEnd = -1;
          while ((envMM = envScan.exec(envSeg)) != null) {
            envDepth += envMM[1] === 'begin' ? 1 : -1;
            if (envDepth === 0) { envEnd = t + envMM.index + envMM[0].length; break; }
          }
          if (envEnd > runEnd) runEnd = envEnd;
        }
      }
      var run = text.slice(runStart, runEnd);
      var html = null;
      if (katex && qualifies(run)) {
        html = typeset(run);
        if (html == null) api._debug.fallbacks++;
      }
      if (html != null) {
        // CRITICAL: emit the prose preceding the run, then the run itself.
        // Skipping text.slice(i, runStart) here silently drops words like
        // "centred at P with distance" between two math runs.
        out += escapeHTML(text.slice(i, runStart)) + '<span class="mx-math">' + html + '</span>';
        i = runEnd;
      } else {
        // prose: emit everything up to past the trigger, then continue
        var adv = Math.max(runEnd, t + 1);
        out += escapeHTML(text.slice(i, adv));
        i = adv;
      }
    }
    if (cache.size > CACHED_MAX) cache.clear();
    cache.set(text, out);
    return out;
  }

  /* Commands whose plain-text reading is a named symbol, not the empty
     string. Without this a LaTeX-heavy answer like "\alpha\beta\gamma"
     collapsed to "   " and a summary row showed nothing at all. */
  var PLAIN_CMDS = {
    alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', delta: '\u03b4', theta: '\u03b8',
    lambda: '\u03bb', mu: '\u03bc', nu: '\u03bd', pi: '\u03c0', rho: '\u03c1',
    sigma: '\u03c3', tau: '\u03c4', phi: '\u03c6', chi: '\u03c7', psi: '\u03c8', omega: '\u03c9',
    Delta: '\u0394', Omega: '\u03a9', Sigma: '\u03a3', Pi: '\u03a0', Theta: '\u0398', Lambda: '\u039b', Phi: '\u03a6', Gamma: '\u0393',
    times: '\u00d7', cdot: '\u00b7', div: '\u00f7', pm: '\u00b1', mp: '\u2213',
    le: '\u2264', leq: '\u2264', ge: '\u2265', geq: '\u2265', ne: '\u2260', neq: '\u2260',
    approx: '\u2248', equiv: '\u2261', propto: '\u221d',
    infty: '\u221e', to: '\u2192', rightarrow: '\u2192', Rightarrow: '\u21d2', leftarrow: '\u2190', mapsto: '\u21a6',
    degree: '\u00b0', circ: '\u00b0', angle: '\u2220', perp: '\u22a5', parallel: '\u2225',
    in: '\u2208', cap: '\u2229', cup: '\u222a', int: '\u222b', sum: '\u2211', prod: '\u220f',
    hbar: '\u210f', ell: '\u2113', ldots: '\u2026', cdots: '\u22ef', dots: '\u2026', partial: '\u2202',
    sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc',
    log: 'log', ln: 'ln', lim: 'lim', exp: 'exp', max: 'max', min: 'min', mod: 'mod', gcd: 'gcd'
  };

  /** Plain-text view of bank text (session summaries, pickers, meta rows).
   *  Unwraps commands innermost-first in a fixpoint loop so nesting resolves:
   *  \frac{R}{\sqrt{LC}} -> (R)/(√(LC)) in two passes (a single pass failed on
   *  the nested braces and left "{R}{{LC}}"). Output is HTML-escaped. */
  function renderPlain(raw) {
    var text = normalizeScripts(preNormalize(String(raw == null ? '' : raw)));
    var prev;
    do {
      prev = text;
      text = text
        .replace(/\\overrightarrow\s*\{([^{}]*)\}/g, '$1\u2192')
        .replace(/\\vec\s*\{([^{}]*)\}/g, '$1\u2192')
        .replace(/\\hat\s*\{([^{}]*)\}/g, '$1\u02c6')
        .replace(/\\(?:text|mathrm|mathbf)\s*\{([^{}]*)\}/g, '$1')
        .replace(/\u221a\s*\{([^{}]*)\}/g, '\u221a($1)')
        .replace(/\u221a\s*([A-Za-z0-9]+)/g, '\u221a($1)')
        .replace(/\\sqrt\s*\{([^{}]*)\}/g, '\u221a($1)')
        .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
        .replace(/\^\{([^{}]*)\}/g, '^($1)')
        .replace(/_\{([^{}]*)\}/g, '_($1)');
    } while (text !== prev);
    text = text
      .replace(/\\begin\s*\{[^{}]*\}|\\end\s*\{[^{}]*\}/g, ' ')
      .replace(/\\\\/g, ' ')
      .replace(/\\([a-zA-Z]+)\s*/g, function (m, name) {
        var v = PLAIN_CMDS[name];
        return v !== undefined ? v + ' ' : ' ';
      })
      .replace(/\\/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return text;
  }

  var api = { ready: katexReady, render: render, renderPlain: renderPlain, toTeX: toTeX, _debug: { fallbacks: 0, lastError: null }, _internal: { normalizeScripts: normalizeScripts, expandLeft: expandLeft, expandRight: expandRight, qualifies: qualifies, isTrigger: isTrigger, isScriptUnderscore: isScriptUnderscore } };
  global.MX = global.MX || {};
  global.MX.Math = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
