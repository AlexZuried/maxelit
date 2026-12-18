#!/usr/bin/env node
/* Tilexam - one-shot repo restructure (run ONCE from the repo root).
   ----------------------------------------------------------------------------
   The new layout (already committed) is:

     frontend/          everything Cloudflare Pages serves (pages_build_output_dir)
       index.html ...   pages (tilexam branding, dist/ script refs)
       src/*.ts         TypeScript sources (esbuild -> dist/*.js at deploy)
       css/ vendor/     styles + self-hosted fonts/KaTeX   (moved by THIS script)
       data/banks/      generated question shards           (moved by THIS script)
       _headers robots.txt sitemap.xml favicon.svg site.webmanifest
     backend/telegram/  tgcloud bot backend (tgcloud.jsonc + tgcloud/)
     data/              source question banks (NOT served; regeneration inputs)
     docs/ scripts/     documentation + tooling

   The GitHub API cannot move big immutable blobs (the ~60 MB shard tree,
   vendor assets, the 20 MB NEET source), so this script performs every
   physical move with plain `git mv` (history-preserving), deletes the
   replaced flat-layout files, flips wrangler.toml to the frontend/ output
   directory, and commits + pushes in ONE atomic commit - the live site goes
   straight from the old flat layout to the new one with no broken deploy in
   between.

   BEFORE running: set the Pages Build command to
         npx -y esbuild frontend/src/*.ts --outdir=frontend/dist
   (Build output directory comes from wrangler.toml; Deploy command stays
   `npx wrangler pages deploy` - see docs/DEPLOYMENT.md).

   Idempotent: paths that are already moved/deleted are skipped.

   Usage:  npm install          (once, for esbuild locally)
           node scripts/restructure.mjs
*/
'use strict';

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function git(args, { allowFail = false } = {}) {
  try {
    return execSync('git ' + args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  } catch (err) {
    if (allowFail) return null;
    console.error('\nFAILED: git ' + args);
    console.error(err.stderr ? err.stderr.toString() : err.message);
    process.exit(1);
  }
}

/* Old path -> new path via `git mv` (history-preserving). */
const MOVES = [
  ['data/banks', 'frontend/data/banks'],
  ['vendor', 'frontend/vendor'],
  ['css', 'frontend/css'],
  ['data/exams.json', 'frontend/data/exams.json'],
  ['data/general-cuet.json', 'frontend/data/general-cuet.json'],
  ['data/general-ibps-po.json', 'frontend/data/general-ibps-po.json'],
  ['data/general-rrb-ntpc.json', 'frontend/data/general-rrb-ntpc.json'],
  ['data/general-ssc-cgl.json', 'frontend/data/general-ssc-cgl.json'],
  ['data/general-upsc-prelims.json', 'frontend/data/general-upsc-prelims.json'],
  ['data/mock_tests.json', 'frontend/data/mock_tests.json'],
  ['NEET_questions.json', 'data/NEET_questions.json'],
  ['favicon.svg', 'frontend/favicon.svg'],
];

/* Old flat-layout paths whose replacement already lives at its new home
   (pushed separately) - removed so Pages stops uploading duplicates. */
const DELETIONS = [
  // pages (frontend/*.html already pushed)
  'index.html', 'about.html', 'admin.html', 'bookmarks.html', 'daily.html',
  'dashboard.html', 'exam.html', 'exams.html', 'login.html', 'mock-test.html',
  'mock-tests.html', 'practice.html', 'privacy.html', 'pyq.html', 'register.html',
  'tg.html', '404.html',
  // replaced trees / files
  'js', 'tgcloud', 'tgcloud.jsonc',
  '_headers', 'robots.txt', 'sitemap.xml', 'site.webmanifest',
  // consolidated doc stubs (content lives in docs/telegram.md + docs/turso.md)
  'docs/TELEGRAM-SERVERLESS.md', 'docs/TURSO.md',
];

function main() {
  console.log('Tilexam restructure');

  if (!existsSync('frontend/index.html')) {
    console.error('frontend/index.html is missing - `git pull` the latest main first (the new\nstructure is pushed separately, this script only moves the big assets).');
    process.exit(1);
  }

  const pull = git('pull --ff-only', { allowFail: true });
  if (pull !== null) console.log('  pulled latest main');

  let moved = 0, deleted = 0;

  for (const [src, dst] of MOVES) {
    if (!existsSync(src)) { console.log('  skip (already moved): ' + src); continue; }
    mkdirSync(path.dirname(dst), { recursive: true });
    git('mv "' + src + '" "' + dst + '"');
    moved++;
    console.log('  moved:  ' + src + ' -> ' + dst);
  }

  for (const p of DELETIONS) {
    if (!existsSync(p)) { console.log('  skip (already gone): ' + p); continue; }
    git('rm -r -q -- "' + p + '"');
    deleted++;
    console.log('  removed: ' + p);
  }

  // Flip the Pages output directory to frontend/ (last step: the deploy that
  // picks this up also has the new tree).
  const wt = readFileSync('wrangler.toml', 'utf8');
  if (wt.includes('pages_build_output_dir = "."')) {
    writeFileSync('wrangler.toml', wt.replace('pages_build_output_dir = "."', 'pages_build_output_dir = "frontend"'));
    console.log('  wrangler.toml: pages_build_output_dir -> "frontend"');
  }

  git('add -A');
  if (git('diff --cached --quiet', { allowFail: true }) === null) {
    git('commit -m "chore: restructure into frontend/ backend/ data/ (tilexam)"');
    git('push origin main');
    console.log('\nDone: ' + moved + ' move(s), ' + deleted + ' removal(s); committed + pushed.');
  } else {
    console.log('\nNothing to commit - the restructure is already complete.');
  }

  console.log('\nNEXT (one-time, Cloudflare dashboard -> tilexam -> Settings):');
  console.log('  Build command: npx -y esbuild frontend/src/*.ts --outdir=frontend/dist');
  console.log('  Deploy command: npx wrangler pages deploy   (unchanged)');
  console.log('Then also update .github/workflows paths (docs/DEPLOYMENT.md section 6).');
}

main();
