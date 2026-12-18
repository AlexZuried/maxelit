/* Turso credentials for the Telegram serverless backend.
   ----------------------------------------------------------------------------
   THIS FILE IS COMMITTED WITH EMPTY VALUES. Fill it in LOCALLY, deploy, and
   keep your real values out of git:

     1. Fill the two constants below (docs/turso.md, section 1):
          TURSO_DATABASE_URL  <- turso db show maxelit --http-url
          TURSO_AUTH_TOKEN    <- turso db tokens create maxelit   (WRITE token)
     2. Tell git to stop tracking your local edits so they can never be pushed:
          git update-index --skip-worktree tgcloud/lib/turso-config.js
     3. Deploy:
          npx tgcloud push
        (to pull future repo updates of this file first run:
         git update-index --no-skip-worktree tgcloud/lib/turso-config.js)
   The values live only inside the deployed isolate on Telegram's servers.   They are never shipped to the browser, never embedded in the Mini App,   and never committed. */
export const TURSO_DATABASE_URL = '';   // e.g. 'https://maxelit-<org>.turso.io'export const TURSO_AUTH_TOKEN   = '';   // WRITE token - server-side only