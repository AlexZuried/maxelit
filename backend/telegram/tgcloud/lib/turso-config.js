/* Turso question-bank credentials + server-only identity/admin configuration.
   ----------------------------------------------------------------------------
   THIS FILE IS COMMITTED WITH EMPTY VALUES. Fill it in LOCALLY, deploy, and
   keep your real values out of git:

     1. Fill the two Turso constants below (docs/turso.md, section 1):
          TURSO_DATABASE_URL  <- turso db show tilexam --http-url
          TURSO_AUTH_TOKEN    <- turso db tokens create tilexam   (WRITE token)
     2. Set ADMIN_ID to YOUR numeric Telegram user id - send /id to the bot
        and it replies with the number. Only this user sees question counts
        anywhere (/stats, Mini App exam badges, per-page totals); every other
        user gets the questions without any counts. Leave it empty and
        nobody is an admin.
     3. Set ACCOUNT_ID_SECRET to a random value of at least 32 UTF-8 bytes
        (for example, openssl rand -hex 32). It is never sent to the Mini App.
     4. Tell git to stop tracking your local edits so they can never be pushed:
          git update-index --skip-worktree tgcloud/lib/turso-config.js
     5. Deploy code and review the additive SQLite migration separately:
          npx tgcloud push
          npx tgcloud migrate
        (to pull future repo updates of this file first run:
         git update-index --no-skip-worktree tgcloud/lib/turso-config.js)

   The values live only inside the deployed isolate on Telegram's servers.
   They are never shipped to the browser, never embedded in the Mini App,
   and never committed. */

export const TURSO_DATABASE_URL = '';   // e.g. 'https://tilexam-<org>.turso.io'
export const TURSO_AUTH_TOKEN   = '';   // WRITE token - server-side only
export const ADMIN_ID           = '';   // numeric Telegram user id of the top admin

/* Universal server-only key for non-sequential numeric account-ID candidates.
 * Generate a random value with `openssl rand -hex 32` and fill it locally before
 * pushing.  Never put this value in frontend code, a Mini App response, or git.
 * Existing IDs are stored in SQLite; rotation affects only future candidates
 * and must still be planned rather than performed during a normal deploy. */
export const ACCOUNT_ID_SECRET  = '';

/* True only when tgUser is the configured admin. Count visibility is gated
   on this in every endpoint and handler; with ADMIN_ID empty nobody is an
   admin, so counts stay hidden from everyone. */
export function isAdmin(tgUser) {
  return !!ADMIN_ID && String(tgUser && tgUser.id) === String(ADMIN_ID);
}
