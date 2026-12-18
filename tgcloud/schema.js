/* Telegram serverless - built-in SQLite schema (bot-local state ONLY).
   User data (users / attempts / bookmarks / results / streak_days) lives in
   Turso - see tgcloud/lib/turso.js and docs/turso.md. This file is for small,
   bot-local counters and settings that never need to leave Telegram's infra.

   Deploy code with `npx tgcloud push`; apply THIS file's tables to the
   database separately with `npx tgcloud migrate` (a code deploy never
   touches the database). */

import { table, text } from 'sdk/db';

/* Generic key/value table for bot-local settings (per-chat prefs, feature
   flags, spam dampers). One row per key. */
export const appMeta = table('app_meta', {
  key:   text('key').primaryKey(),
  value: text('value'),
});
