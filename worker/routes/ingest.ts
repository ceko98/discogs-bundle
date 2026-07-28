import { Hono } from 'hono'
import { z } from 'zod'
import { nowIso, type Env } from '../discogs'

/**
 * Source-agnostic listing cache: write path plus a per-release read.
 *
 * Both collectors post here — the local Playwright collector (`source: 'scrape'`)
 * and any browser extension (`source: 'ext'`) — so readers never care where a
 * listing came from.
 *
 * Deliberately upsert-only: a bad or empty scrape can never delete your data.
 */

const listingSchema = z.object({
  listing_id: z.number().int().positive(),
  seller: z.string().min(1).max(200),
  release_id: z.number().int().positive(),
  title: z.string().max(500).nullish(),
  price_value: z.number().nonnegative().nullish(),
  price_currency: z.string().max(8).nullish(),
  shipping_value: z.number().nonnegative().nullish(),
  condition: z.string().max(100).nullish(),
  sleeve_condition: z.string().max(100).nullish(),
  ships_from: z.string().max(200).nullish(),
  uri: z.string().max(500).nullish(),
})

const payloadSchema = z.object({
  /** Which collector produced these rows. Provenance only — never a permission. */
  source: z.enum(['ext', 'scrape']).default('ext'),
  listings: z.array(listingSchema).min(1).max(2000),
})

export const ingestRoutes = new Hono<{ Bindings: Env }>()

ingestRoutes.post('/ingest', async (c) => {
  const expected = c.env.INGEST_TOKEN
  if (!expected) {
    return c.json({ error: 'INGEST_TOKEN not configured on the worker' }, 500)
  }

  const provided = (c.req.header('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!provided || provided !== expected) {
    return c.json({ error: 'unauthorized' }, 401)
  }

  const json = await c.req.json().catch(() => null)
  const parsed = payloadSchema.safeParse(json)
  if (!parsed.success) {
    return c.json({ error: 'invalid payload', issues: parsed.error.issues }, 400)
  }

  const syncedAt = nowIso()
  const source = parsed.data.source
  const statements = parsed.data.listings.map((l) =>
    c.env.DB.prepare(
      `INSERT INTO listings
         (listing_id, seller, release_id, title, price_value, price_currency,
          shipping_value, condition, sleeve_condition, ships_from, uri, source, synced_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(listing_id) DO UPDATE SET
         seller = excluded.seller,
         release_id = excluded.release_id,
         title = COALESCE(excluded.title, listings.title),
         price_value = excluded.price_value,
         price_currency = excluded.price_currency,
         shipping_value = excluded.shipping_value,
         condition = excluded.condition,
         sleeve_condition = excluded.sleeve_condition,
         ships_from = excluded.ships_from,
         uri = COALESCE(excluded.uri, listings.uri),
         source = excluded.source,
         synced_at = excluded.synced_at`,
    ).bind(
      l.listing_id,
      l.seller,
      l.release_id,
      l.title ?? null,
      l.price_value ?? null,
      l.price_currency ?? null,
      l.shipping_value ?? null,
      l.condition ?? null,
      l.sleeve_condition ?? null,
      l.ships_from ?? null,
      l.uri ?? null,
      source,
      syncedAt,
    ),
  )

  // Chunked to stay well inside D1 statement limits.
  const CHUNK = 100
  for (let i = 0; i < statements.length; i += CHUNK) {
    await c.env.DB.batch(statements.slice(i, i + CHUNK))
  }

  // Remember every seller we saw so they surface in the sellers UI.
  //
  // This stamps last_seen_at, never last_synced_at: seeing one listing of a
  // shop's inventory in a scrape is not the same as having walked it, and
  // conflating the two made the Shops tab claim syncs that never happened.
  const sellers = [...new Set(parsed.data.listings.map((l) => l.seller))]
  await c.env.DB.batch(
    sellers.map((username) =>
      c.env.DB.prepare(
        `INSERT INTO sellers (username, tracked, last_seen_at)
         VALUES (?, 0, ?)
         ON CONFLICT(username) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      ).bind(username, syncedAt),
    ),
  )

  return c.json({
    ok: true,
    source,
    written: parsed.data.listings.length,
    sellers: sellers.length,
    syncedAt,
  })
})

/**
 * Cached offers for one release — what the wantlist row expands to show.
 *
 * Cheapest offer first by total landed cost, because that is the question being
 * asked. Rows carry `synced_at` so the UI can say how stale the snapshot is.
 */
ingestRoutes.get('/release/:releaseId', async (c) => {
  const releaseId = Number(c.req.param('releaseId'))
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return c.json({ error: 'releaseId must be a positive integer' }, 400)
  }

  const { results } = await c.env.DB.prepare(
    `SELECT listing_id, seller, release_id, title, price_value, price_currency,
            shipping_value, condition, sleeve_condition, ships_from, uri, source,
            synced_at
     FROM listings
     WHERE release_id = ?
     ORDER BY COALESCE(price_value, 1e9) + COALESCE(shipping_value, 0) ASC`,
  )
    .bind(releaseId)
    .all()

  const syncedAt = results.reduce(
    (latest: string | null, row) =>
      latest === null || String(row['synced_at']) > latest ? String(row['synced_at']) : latest,
    null,
  )

  return c.json({ releaseId, listings: results, syncedAt })
})
