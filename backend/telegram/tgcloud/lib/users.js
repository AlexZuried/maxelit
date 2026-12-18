/* Telegram identity -> Turso `users` row (docs/turso.md section 3).
   initData is verified BY THE PLATFORM before endpoints run - ctx.initData
   is trustworthy and a call without valid init data is rejected with 401
   before our code executes (Telegram's built-in verification - no custom
   auth code here). We upsert on tg_id: the first fetch from the Mini App
   records the user in Turso - their user_id AND username - and later
   fetches refresh the display name/username. No foreign keys anywhere
   (platform constraint) - integrity is app-level. */

import { query } from './turso.js';

const UPSERT_SQL =
  'INSERT INTO users (id, tg_id, email, name, username, source, created_at) ' +
  "VALUES ('u_tg_' || ?, ?, '', ?, ?, 'telegram', unixepoch()) " +
  'ON CONFLICT(tg_id) DO UPDATE SET name = excluded.name, username = excluded.username';

export function displayNameOf(tgUser) {
  if (!tgUser) return '';
  return [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ')
    || tgUser.username || ('TG ' + tgUser.id);
}

/* The @username exactly as Telegram reports it ('' when the user has none). */
export function usernameOf(tgUser) {
  return (tgUser && tgUser.username) ? String(tgUser.username) : '';
}

/* Statement form - lets endpoints upsert the user in the SAME pipeline
   round trip as their other statements. */
export function upsertTelegramUserStmt(tgUser) {
  const tgId = tgUser && tgUser.id;
  if (!tgId) return { sql: 'SELECT 1', args: [] };
  return { sql: UPSERT_SQL, args: [tgId, tgId, displayNameOf(tgUser), usernameOf(tgUser)] };
}

/* Standalone form (own round trip). Returns the canonical user shape. */
export async function upsertTelegramUser(tgUser) {
  const tgId = tgUser && tgUser.id;
  if (!tgId) return null;
  const name = displayNameOf(tgUser);
  const username = usernameOf(tgUser);
  await query(UPSERT_SQL, [tgId, tgId, name, username]);
  return { id: 'u_tg_' + tgId, tgId, name, username, source: 'telegram' };
}
