/**
 * The whole database, as a string.
 *
 * It lives in TypeScript rather than a .sql file so it travels inside the
 * bundled CLI: there is no path to resolve at runtime and no file that can be
 * missing from a published package.
 *
 * Non-personal caches only — your wantlist and Spotify library stay
 * client-side. All timestamps are ISO-8601 UTC strings, e.g.
 * '2026-07-25T03:00:00.000Z'.
 *
 * There is no migration story on purpose. Every row in here can be re-fetched,
 * so when the shape changes the old file is thrown away and rebuilt rather than
 * altered in place — see CACHE_SCHEMA_VERSION below. The one piece of state that
 * is NOT cheap to rebuild, the collector's Discogs login, lives outside this
 * file entirely (see profileDir() in server/db.ts).
 */

/**
 * Bump this whenever the shape below changes.
 *
 * On boot, a file stamped with a different version is dropped and recreated.
 * `CREATE TABLE IF NOT EXISTS` cannot add a column to a table that already
 * exists, so without this a shape change would leave older installs throwing
 * "no such column" on their first query after an upgrade.
 */
export const CACHE_SCHEMA_VERSION = 2

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sellers (
  username           TEXT PRIMARY KEY,
  label              TEXT,
  -- Where this shop's records ship from: the best available proxy for what
  -- postage will cost. Derived from the listings themselves during a sync.
  country            TEXT,
  tracked            INTEGER NOT NULL DEFAULT 1,
  -- Written after every chunk of an inventory walk, so it moves during a sync.
  last_synced_at     TEXT,
  -- Written only when a walk finishes, so an interrupted sync cannot read as a
  -- complete one.
  last_full_sync_at  TEXT,
  -- A shop merely seen in a scrape, which is not the same as one we have walked.
  last_seen_at       TEXT,
  item_count         INTEGER
);

-- Source-agnostic: the official-API inventory walk (source='api'), the local
-- collector (source='scrape') and any extension (source='ext') all upsert here.
-- Readers never care which.
CREATE TABLE IF NOT EXISTS listings (
  listing_id       INTEGER PRIMARY KEY,
  seller           TEXT NOT NULL,
  release_id       INTEGER NOT NULL,
  title            TEXT,
  price_value      REAL,
  price_currency   TEXT,
  -- What it costs to ship THIS item on its own. Never assume 0 when null: a
  -- fabricated free-shipping basket would win a cheapest-first sort and be a lie.
  shipping_value   REAL,
  condition        TEXT,
  sleeve_condition TEXT,
  ships_from       TEXT,
  uri              TEXT,
  source           TEXT NOT NULL DEFAULT 'api',
  synced_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_listings_release ON listings(release_id);
CREATE INDEX IF NOT EXISTS idx_listings_seller  ON listings(seller);
-- The bulk-buy question is "which shops hold these releases", so it reads both
-- columns together.
CREATE INDEX IF NOT EXISTS idx_listings_release_seller ON listings(release_id, seller);

CREATE TABLE IF NOT EXISTS release_stats (
  release_id        INTEGER PRIMARY KEY,
  num_for_sale      INTEGER,
  lowest_price      REAL,
  currency          TEXT,
  -- Discogs blocks marketplace sales for some releases. That is not the same as
  -- "nobody is selling one", and the UI has to say so rather than show a zero.
  blocked_from_sale INTEGER NOT NULL DEFAULT 0,
  fetched_at        TEXT NOT NULL
);
`
