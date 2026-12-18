#!/usr/bin/env node
/* Tilexam CI - bank integrity gate (scripts/ci/check-bank.mjs)
   Validates the question-bank data so a missing or corrupt shard, or a
   stale manifest, can never ship. data.ts degrades to its "question bank
   failed to load" banner when a shard 404s in production - this job catches
   that before users do. No dependencies, plain node.

   Fatal (exit 1):
     - eager files (exams.json, mock_tests.json, general-*.json) missing/invalid
     - data/banks/index.json missing/invalid, or a year entry without a file
     - a shard referenced by the manifest missing or invalid JSON
     - a year's paper counts summing to something other than its year total
     - exams.<name>.question_count differing from that exam's year totals
     - manifest.papers entry pointing at an unknown exam/year
   Notes (printed, non-fatal):
     - question objects actually parsed from a shard vs the manifest total
     - manifest.papers ids not listed inside their year's papers array
     - papers without an explicit questions count

   Manifest shard paths are PUBLIC URL paths ("data/banks/..."); on disk the
   shards live under frontend/data/banks - resolveRepoPath() handles both the
   pre- and post-restructure layouts.

   Run locally:  node scripts/ci/check-bank.mjs  (from the repo root) */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function resolveRepoPath(rel) {
  const direct = path.join(ROOT, rel);
  if (existsSync(direct)) return direct;
  const underFrontend = path.join(ROOT, 'frontend', rel);
  if (existsSync(underFrontend)) return underFrontend;
  return direct;
}

const errors = [];
const notes = [];

function readJSON(relPath) {
  try {
    return JSON.parse(readFileSync(resolveRepoPath(relPath), 'utf8'));
  } catch (e) {
    errors.push(relPath + ': invalid JSON (' + String(e.message).split('\n')[0] + ')');
    return null;
  }
}

/* 1) Eager files - fetched on every visit by data.ts */
const EAGER = [
  'data/exams.json',
  'data/mock_tests.json',
  'data/general-ssc-cgl.json',
  'data/general-ibps-po.json',
  'data/general-rrb-ntpc.json',
  'data/general-upsc-prelims.json',
  'data/general-cuet.json'
];
for (const file of EAGER) {
  if (!existsSync(resolveRepoPath(file))) { errors.push('missing eager file: ' + file); continue; }
  const j = readJSON(file);
  if (!j) continue;
  if (file === 'data/exams.json' && !Array.isArray(j.exams))
    errors.push('data/exams.json: missing "exams" array');
  if (file === 'data/mock_tests.json' && !Array.isArray(j.tests))
    errors.push('data/mock_tests.json: missing "tests" array');
}

/* 2) Manifest + shards (ym.file carries the public data/banks/ prefix) */
const man = readJSON('data/banks/index.json');
if (man) {
  const byExam = {};
  let chunks = 0, manifestTotal = 0, shardTotal = 0;

  for (const [exam, years] of Object.entries(man.years || {})) {
    byExam[exam] = 0;
    for (const [year, ym] of Object.entries(years)) {
      chunks++;
      byExam[exam] += ym.questions || 0;
      manifestTotal += ym.questions || 0;

      if (!ym.file) { errors.push(exam + ' ' + year + ': manifest entry has no shard file'); continue; }
      if (!existsSync(resolveRepoPath(ym.file))) { errors.push(exam + ' ' + year + ': shard missing (' + ym.file + ')'); continue; }
      const shard = readJSON(ym.file);
      if (!shard) continue;

      const papers = (shard.questions && shard.questions[exam] && shard.questions[exam][year]) || [];
      if (!papers.length)
        notes.push(exam + ' ' + year + ': shard holds no papers under questions.' + exam + '.' + year);
      let actual = 0;
      for (const paper of papers) {
        if (!paper.id) errors.push(exam + ' ' + year + ': paper without "id" in ' + ym.file);
        for (const list of Object.values(paper.subjects || {})) actual += (list || []).length;
      }
      shardTotal += actual;
      if (ym.questions != null && actual !== ym.questions)
        notes.push(exam + ' ' + year + ': shard holds ' + actual + ' question objects, manifest says ' + ym.questions);

      /* generated invariant: per-year total == sum of its papers' counts */
      if (!Array.isArray(ym.papers)) {
        notes.push(exam + ' ' + year + ': manifest entry has no papers array');
      } else {
        let sum = 0, missing = 0;
        for (const p of ym.papers) {
          if (p.questions == null) missing++;
          else sum += p.questions;
        }
        if (missing) notes.push(exam + ' ' + year + ': ' + missing + ' paper(s) without a questions count');
        if (!missing && sum !== ym.questions)
          errors.push(exam + ' ' + year + ': paper counts sum to ' + sum + ', manifest year total is ' + ym.questions);
      }
    }
  }

  /* 3) exams metadata vs the sum of year totals */
  for (const [exam, meta] of Object.entries(man.exams || {})) {
    if (meta.question_count != null && byExam[exam] !== meta.question_count)
      errors.push('exams.' + exam + '.question_count is ' + meta.question_count + ', years sum to ' + byExam[exam]);
  }

  /* 4) the papers index must resolve into the years tree */
  for (const [id, entry] of Object.entries(man.papers || {})) {
    const ym = man.years && man.years[entry.exam] && man.years[entry.exam][entry.year];
    if (!ym) errors.push('manifest.papers/' + id + ': points at unknown ' + entry.exam + ' ' + entry.year);
    else if (Array.isArray(ym.papers) && !ym.papers.some(p => p.id === id))
      notes.push('manifest.papers/' + id + ': not listed in ' + entry.exam + ' ' + entry.year + '.papers');
  }

  console.log('bank fingerprint: ' + (man.schema && man.schema.version) + ':' + chunks + ':' + manifestTotal);
  console.log('shard files hold ' + shardTotal + ' question objects');
}

if (notes.length) {
  console.log('\nNotes (non-fatal): ' + notes.length);
  notes.forEach(n => console.log('  - ' + n));
}
if (errors.length) {
  console.error('\nBank integrity FAILED: ' + errors.length + ' problem(s)');
  errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
console.log('\nBank integrity OK.');
