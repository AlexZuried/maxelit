/* Tilexam - utils.ts
   Shared helpers: DOM, formatting, seeded randomness, storage. No dependencies.
   Typed exemplar for the frontend/src/*.ts modules - behavior is identical to
   the original js/utils.js. */
'use strict';

const $ = (sel: string, root?: ParentNode): Element | null => (root || document).querySelector(sel);
const $$ = (sel: string, root?: ParentNode): Element[] => Array.from((root || document).querySelectorAll(sel));

function escapeHTML(s: unknown): string {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function slugify(str: unknown): string {
  return String(str || '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled';
}

function prettifySlug(slug: unknown): string {
  return String(slug || '').split('-').filter(Boolean)
    .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

type AnyFn = (...args: any[]) => void;

function debounce(fn: AnyFn, ms?: number): AnyFn {
  let t: ReturnType<typeof setTimeout> | undefined;
  return function (this: any, ...args: any[]) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms || 250);
  };
}

function clamp(n: number, a: number, b: number): number { return Math.min(b, Math.max(a, n)); }
function pct(part: number, total: number): number { return total > 0 ? Math.round((part / total) * 100) : 0; }

function fmtClock(sec: number): string {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

const MONTHS: string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDate(ts: number | string): string {
  const d = new Date(ts);
  return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}

function fmtDateTime(ts: number | string): string {
  const d = new Date(ts);
  return fmtDate(ts) + ', ' + fmtClock((d.getHours() * 3600) + (d.getMinutes() * 60));
}

function relTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  if (diff < 604800000) return Math.floor(diff / 86400000) + 'd ago';
  return fmtDate(ts);
}

function todayStr(): string {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function dateKeyOf(ts: number | string): string {
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* --- Seeded randomness: xmur3 hash + mulberry32 PRNG --- */
function hashStr(str: unknown): number {
  let h = 1779033703 ^ String(str).length;
  for (let i = 0; i < String(str).length; i++) {
    h = Math.imul(h ^ String(str).charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return (h >>> 0);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  };
}

function shuffleSeeded<T>(arr: readonly T[], seedStr: unknown): T[] {
  const rand = mulberry32(hashStr(String(seedStr)));
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function seededPick<T>(arr: readonly T[], n: number, seedStr: unknown): T[] {
  const shuffled = shuffleSeeded(arr, seedStr);
  return n >= shuffled.length ? shuffled : shuffled.slice(0, n);
}

/* --- Safe localStorage wrapper (private-mode friendly) --- */
interface SafeStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, val: unknown): boolean;
  remove(key: string): boolean;
  purgeVolatile?: () => number;
}

const store: SafeStore = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  },
  set(key: string, val: unknown): boolean {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { console.warn('Storage unavailable', e); return false; }
  },
  remove(key: string): boolean {
    try { localStorage.removeItem(key); return true; } catch (e) { return false; }
  }
};

/* Storage versioning (P3-c): derived, per-question data cached in localStorage
   (mock session state, practice resume state, cached answer-recovery results)
   can go stale when the bank is regenerated and question uids shift. data.ts
   compares a bank fingerprint against 'mx_data_version' and calls
   purgeVolatile() when it changes. User data (mx_users, mx_session,
   mx_custom_*, mx_bookmarks, mx_theme) is never touched. */
const VOLATILE_KEY_PREFIXES: string[] = ['mx_mockstate_', 'mx_practicestate_'];

store.purgeVolatile = function purgeVolatile(): number {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && VOLATILE_KEY_PREFIXES.some(function (p: string) { return k.indexOf(p) === 0; })) stale.push(k);
    }
    stale.forEach(k => store.remove(k));
    return stale.length;
  } catch (e) { return 0; }
};

/* --- Query params --- */
function getParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

/* --- Unique id for a question across the app --- */
function uidFor(exam: string, paperId: string, qId: string): string {
  return slugify(exam) + '/' + paperId + '/' + qId;
}

window.MX = window.MX || {};
Object.assign(window.MX, {
  $, $$, escapeHTML, slugify, prettifySlug, debounce, clamp, pct,
  fmtClock, fmtDate, fmtDateTime, relTime, todayStr, dateKeyOf,
  hashStr, mulberry32, shuffleSeeded, seededPick, store, getParams, uidFor, MONTHS
});
