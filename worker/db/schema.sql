-- Non-personal caches only. Your wantlist / Spotify library stay client-side.
-- All timestamps are ISO-8601 UTC strings, e.g. '2026-07-25T03:00:00Z'.

CREATE TABLE IF NOT EXISTS sellers (
  username        TEXT PRIMARY KEY,
  label           TEXT,
  country         TEXT,
  tracked         INTEGER NOT NULL DEFAULT 1,
  last_synced_at  TEXT,
  item_count      INTEGER
);

-- Source-agnostic: both the official-API inventory walk (source='api') and the
-- browser extension (source='ext') upsert here. Readers never care which.
CREATE TABLE IF NOT EXISTS listings (
  listing_id       INTEGER PRIMARY KEY,
  seller           TEXT NOT NULL,
  release_id       INTEGER NOT NULL,
  title            TEXT,
  price_value      REAL,
  price_currency   TEXT,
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

CREATE TABLE IF NOT EXISTS release_stats (
  release_id    INTEGER PRIMARY KEY,
  num_for_sale  INTEGER,
  lowest_price  REAL,
  currency      TEXT,
  fetched_at    TEXT NOT NULL
);
