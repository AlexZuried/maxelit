/* getMeta - Mini App tab metadata.
   Called by tg.html with Telegram.WebApp.Serverless.call('getMeta').

   Per-exam QUESTION COUNTS are admin-only: the `exams` map is returned only
   when the platform-verified caller's Telegram id matches ADMIN_ID
   (tgcloud/lib/turso-config.js). Every caller still gets auto-verified and
   upserted into Turso `users`, but non-admins receive no counts at all.

   Input:  {}
   Output: { ok, user: { name } }                                  (everyone)
           { ok, user: { name }, exams: { 'JEE Main': n, ... } }   (admin only) */

import { EndpointError } from 'sdk';
import { configured, pipeline, q } from '../lib/turso.js';
import { isAdmin } from '../lib/turso-config.js';
import { upsertTelegramUserStmt, displayNameOf } from '../lib/users.js';

export default async function (input, ctx) {
  const tgUser = ctx && ctx.initData && ctx.initData.user;
  if (!tgUser) {
    throw new EndpointError('Telegram identity missing - open the Mini App from the bot.', { code: 'UNAUTHORIZED' });
  }
  if (!configured()) {
    throw new EndpointError('Database not configured on the bot backend yet.', { code: 'DB_NOT_CONFIGURED' });
  }

  if (isAdmin(tgUser)) {
    const [, metaRes] = await pipeline([
      upsertTelegramUserStmt(tgUser),
      q('SELECT exam, COUNT(*) FROM questions GROUP BY exam')
    ]);
    const exams = {};
    metaRes.rows.forEach(r => { exams[r[0]] = r[1]; });
    return { ok: true, user: { name: displayNameOf(tgUser) }, exams };
  }

  // Non-admin: record the verified identity, reveal no counts.
  await pipeline([upsertTelegramUserStmt(tgUser)]);
  return { ok: true, user: { name: displayNameOf(tgUser) } };
}
