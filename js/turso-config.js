/* Maxelit - Turso DB connection config
   ----------------------------------------------------------------------------
   Fill this in to serve question banks from a Turso (libSQL) database instead
   of (and with automatic fallback to) the static JSON shards under data/banks.

   1. Create a database:            turso db create maxelit
   2. Create a READ-ONLY token:     turso db tokens create maxelit --read-only
      -> paste it below as readToken (safe to ship in the browser; it can
         never modify data).
   3. Upload the corpus:            node scripts/turso/upload.mjs
      (run from the repo root with TURSO_DATABASE_URL + a WRITE token in env -
      see docs/TURSO.md for the full walkthrough).
   4. Flip enabled to true.

   The client (js/turso.js) queries the DB over Turso's SQL-over-HTTP API.
   If the DB is unreachable, misconfigured or returns nothing for a year,
   data.js silently falls back to the static shard - the site never breaks. */
window.MX_TURSO_CONFIG = {
  enabled: false,
  url: '',        // e.g. 'https://maxelit-<your-org>.turso.io'  (turso db show maxelit --http-url)
  readToken: ''   // read-only JWT from: turso db tokens create maxelit --read-only
};
