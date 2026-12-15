/* Maxelit - math.js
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
  var KATEX_CSS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
  var KATEX_JS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';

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
    '\u2236': ':', '\uff1a': ':',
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
    ldots: 1, cdots: 1, le: 1, leq: 1, ge: 1, geq: 1, ne: 1, neq: 1, approx: 1,
    to: 1, leftarrow: 1, rightarrow: 1, Rightarrow: 1, Leftrightarrow: 1,
    infty: 1, in: 1, notin: 1, cap: 1, cup: 1, subset: 1, subseteq: 1, angle: 1,
    perp: 1, propto: 1, int: 1, sum: 1, equiv: 1, circ: 1, text: 1, mathrm: 1,
    textbackslash: 1, mathbf: 1, overline: 1, underline: 1, vec: 1, hat: 1,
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
    if ('+-*/=<>(){}^_|\'.,%'.indexOf(ch) >= 0) return true;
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
  // A '_' only starts a script when attached to a base (N_{2}, log_{x});
  // standalone/loose underscores are fill-blank markers and stay prose.
  function isScriptUnderscore(text, idx) {
    if (text.charAt(idx) !== '_') return false;
    var prev = text.charAt(idx - 1);
    var next = text.charAt(idx + 1);
    return /[A-Za-z0-9}\)]/.test(prev) && /[\{A-Za-z0-9]/.test(next);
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
    return /\\frac|\\sqrt|\^|_|=|<|>|\u0370-\u03ff|[\u0370-\u03ff]|\u00d7|\u00f7|\u2264|\u2265|\u2260|\u2248|\u2192|\u2190|\u21d2|\u00b7|\u221e|\u2208|\u2229|\u222a|\u2220|\u00b0|\u221a|\u222b|\u2211|\u2032|\u2206|\u2261|\u00b1/.test(run);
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
      var negM = /^[-\u2212]\s*[A-Za-z0-9]+/.exec(s.slice(k));
      if (!negM) return null;
      return { arg: negM[0].replace('\u2212', '-').replace(/\s+/g, ''), end: k + negM[0].length, rootIdx: null };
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

  // rewrite every sqrt glyph through the shared scanner.
  // Returns null when an unresolvable bare \u221a remains.
  function rewriteSqrt(s) {
    var out = '';
    var i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      if (ch !== '\u221a') { out += ch; i++; continue; }
      var r = sqrtConsume(s, i + 1);
      if (!r) return null;
      out += r.rootIdx != null ? '\\sqrt[' + r.rootIdx + ']{' + r.arg + '}' : '\\sqrt{' + r.arg + '}';
      i = r.end;
    }
    return out;
  }
  function toTeX(run) {
    var s = rewriteSqrt(run);
    if (s == null) return null;
    s = s.replace(/\u221a/g, ' ');
    if (s.indexOf('\u221a') >= 0) return null; // bare sqrt char left - unsafe
    // degree/ring glyph already in superscript position: ^{\circ} not ^{^\circ}
    s = s.replace(/\^\{\s*[\u00b0\u2218]\s*\}/g, '^\\circ');
    s = s.replace(/\^[\u00b0\u2218]/g, '^\\circ');
    // combining overline: w\u0304 -> \overline{w}
    s = s.replace(/([A-Za-z\u0370-\u03ff])\s*[\u0304\u0305]/g, '\\overline{$1}');
    s = s.replace(/[\u0304\u0305]/g, '');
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
      if (GREEK[ch]) { out += GREEK[ch]; continue; }
      if (SYM[ch]) { out += SYM[ch]; continue; }
      out += ch;
    }
    s = out;
    // escape TeX-specials that would break typesetting
    s = s.replace(/&/g, '\\&').replace(/#/g, '\\#').replace(/%/g, '\\%').replace(/\$/g, '\\$');
    // unknown backslash commands -> literal text
    s = s.replace(/\\([a-zA-Z]+)/g, function (all, name) {
      if (ALLOWED_CMDS[name]) return all;
      return '\\textbackslash ' + name;
    });
    // JEE prescript notation: ^{47}C_{4} / ^{a}^{b} - scripts without a base or
    // same-type scripts side by side are illegal TeX; give each an empty base.
    for (var guard = 0; guard < 8; guard++) {
      var before = s;
      s = s.replace(/(^|[^\w\}])\s*(\^|_)/g, '$1{}$2');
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
    var text = normalizeScripts(String(raw == null ? '' : raw));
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
      var runEnd = expandRight(text, t);
      runEnd = balanceExtend(text, runStart, runEnd);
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

  /** Plain-text view of bank text (session summaries, pickers, meta rows). */
  function renderPlain(raw) {
    var text = normalizeScripts(String(raw == null ? '' : raw));
    text = text
      .replace(/\u221a\s*\{([^{}]*)\}/g, '\u221a($1)')
      .replace(/\u221a\s*([A-Za-z0-9]+)/g, '\u221a($1)')
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\^\{([^{}]*)\}/g, '^($1)')
      .replace(/_\{([^{}]*)\}/g, '_($1)')
      .replace(/\\([a-zA-Z]+)\s*/g, '')
      .replace(/\\/g, '');
    return text;
  }

  var api = { ready: katexReady, render: render, renderPlain: renderPlain, toTeX: toTeX, _debug: { fallbacks: 0, lastError: null }, _internal: { normalizeScripts: normalizeScripts, expandLeft: expandLeft, expandRight: expandRight, qualifies: qualifies, isTrigger: isTrigger, isScriptUnderscore: isScriptUnderscore } };
  global.MX = global.MX || {};
  global.MX.Math = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
