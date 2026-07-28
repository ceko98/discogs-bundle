import { Hono } from 'hono'
import { applyRateHeaders, discogsJson, nowIso, type Env, type RateInfo } from '../discogs'
import { hasToken } from '../auth-header'
import { buildBaskets, type ListingRow } from '../lib/basket'

/**
 * Seller inventory sync + wantlist intersection.
 *
 * Discogs removed the "all listings for release X" endpoint, so the bulk-buy
 * question is answered from the other side: walk the inventories of sellers you
 * track, and intersect them with your wantlist.
 */

/** Workers free plan allows 50 external subrequests per invocation. Stay under. */
const MAX_PAGES_PER_CALL = 20
const PER_PAGE = 100
/** SQLite caps bound parameters per statement; chunk large IN clauses. */
const IN_CHUNK = 50

interface InventoryListing {
  id: number
  uri?: string
  condition?: string
  sleeve_condition?: string
  ships_from?: string
  price?: { value?: number; currency?: string }
  shipping_price?: { value?: number; currency?: string }
  release?: { id: number; description?: string; title?: string }
}

interface InventoryPage {
  pagination: { page: number; pages: number; items: number }
  listings: InventoryListing[]
}

export const sellerRoutes = new Hono<{ Bindings: Env }>()

sellerRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    // `label` is deliberately not selected: nothing has ever written it.
    `SELECT s.username, s.country, s.tracked, s.last_synced_at, s.last_full_sync_at,
            s.last_seen_at, s.item_count,
            (SELECT COUNT(*) FROM listings l WHERE l.seller = s.username) AS cached_listings
     FROM sellers s
     ORDER BY s.username`,
  ).all()
  return c.json({ sellers: results })
})

sellerRoutes.post('/', async (c) => {
  const body = await c.req.json<{ username?: string }>().catch((): { username?: string } => ({}))
  const username = body.username?.trim()
  if (!username) return c.json({ error: 'username required' }, 400)

  await c.env.DB.prepare(
    `INSERT INTO sellers (username, tracked) VALUES (?, 1)
     ON CONFLICT(username) DO UPDATE SET tracked = 1`,
  )
    .bind(username)
    .run()

  return c.json({ ok: true, username })
})

sellerRoutes.delete('/:username', async (c) => {
  const username = c.req.param('username')
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM listings WHERE seller = ?`).bind(username),
    c.env.DB.prepare(`DELETE FROM sellers WHERE username = ?`).bind(username),
  ])
  return c.json({ ok: true })
})

/**
 * Sync one chunk of a seller's inventory. Returns a cursor so the client drives
 * the next chunk — this is what keeps us under the subrequest cap.
 */
sellerRoutes.post('/:username/sync', async (c) => {
  if (!hasToken(c.env.DISCOGS_TOKEN)) {
    return c.json({ error: 'DISCOGS_TOKEN not configured on the worker' }, 500)
  }

  const username = c.req.param('username')
  const startPage = Number(c.req.query('page') ?? '1') || 1
  const syncedAt = nowIso()

  let page = startPage
  let totalPages = 1
  let written = 0
  let lastRate: RateInfo | null = null
  let totalItems: number | null = null

  while (page < startPage + MAX_PAGES_PER_CALL) {
    const url =
      `/users/${encodeURIComponent(username)}/inventory` +
      `?status=For%20Sale&per_page=${PER_PAGE}&page=${page}`

    const { data, rate } = await discogsJson<InventoryPage>(c.env, 'GET', url)
    totalPages = data.pagination.pages
    // The shop's whole inventory size, which Discogs reports on every page.
    totalItems = data.pagination.items
    // An inventory walk spends the same 60 req/min the browser is pacing itself
    // against, so the last reading travels back with the response.
    lastRate = rate

    const statements = data.listings.map((l) =>
      c.env.DB.prepare(
        `INSERT INTO listings
           (listing_id, seller, release_id, title, price_value, price_currency,
            shipping_value, condition, sleeve_condition, ships_from, uri, source, synced_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,'api',?)
         ON CONFLICT(listing_id) DO UPDATE SET
           price_value = excluded.price_value,
           price_currency = excluded.price_currency,
           shipping_value = excluded.shipping_value,
           condition = excluded.condition,
           sleeve_condition = excluded.sleeve_condition,
           ships_from = excluded.ships_from,
           source = 'api',
           synced_at = excluded.synced_at`,
      ).bind(
        l.id,
        username,
        l.release?.id ?? 0,
        l.release?.title ?? null,
        l.price?.value ?? null,
        l.price?.currency ?? null,
        l.shipping_price?.value ?? null,
        l.condition ?? null,
        l.sleeve_condition ?? null,
        l.ships_from ?? null,
        l.uri ?? null,
        syncedAt,
      ),
    )

    if (statements.length > 0) {
      await c.env.DB.batch(statements)
      written += statements.length
    }

    if (page >= totalPages) break
    page++
  }

  const done = page >= totalPages

  // Where this shop's records ship from, taken as the commonest value across the
  // listings just written. Costs no extra request, and is a better proxy for
  // postage than a profile's free-text location would be. COALESCE keeps a known
  // country rather than letting a page of blanks erase it.
  const shipsFrom = await c.env.DB.prepare(
    `SELECT ships_from FROM listings
     WHERE seller = ? AND ships_from IS NOT NULL
     GROUP BY ships_from ORDER BY COUNT(*) DESC LIMIT 1`,
  )
    .bind(username)
    .first<{ ships_from: string }>()

  await c.env.DB.prepare(
    `INSERT INTO sellers (username, tracked, last_synced_at, last_full_sync_at, country, item_count)
     VALUES (?, 1, ?, ?, ?, ?)
     ON CONFLICT(username) DO UPDATE SET
       last_synced_at    = excluded.last_synced_at,
       -- Only stamped when the walk finished, so an interrupted sync cannot
       -- read as a complete one.
       last_full_sync_at = COALESCE(excluded.last_full_sync_at, sellers.last_full_sync_at),
       country           = COALESCE(excluded.country, sellers.country),
       item_count        = COALESCE(excluded.item_count, sellers.item_count)`,
  )
    .bind(
      username,
      syncedAt,
      done ? syncedAt : null,
      shipsFrom?.ships_from ?? null,
      totalItems ?? null,
    )
    .run()

  if (lastRate) applyRateHeaders(c.res.headers, lastRate)

  return c.json({
    username,
    written,
    lastPage: page,
    totalPages,
    done,
    nextPage: done ? null : page + 1,
  })
})

/**
 * The bulk-buy question: of the releases on my wantlist, which sellers hold
 * more than one? The wantlist lives client-side, so it is posted in.
 */
sellerRoutes.post('/intersect', async (c) => {
  const body = await c.req
    .json<{ releaseIds?: number[] }>()
    .catch((): { releaseIds?: number[] } => ({}))
  const ids = (body.releaseIds ?? []).filter((n: number) => Number.isFinite(n))
  if (ids.length === 0) {
    return c.json({
      sellers: [],
      matchedListings: 0,
      wantsCovered: 0,
      wantsRequested: 0,
      sellersConsidered: 0,
      cacheStats: null,
    })
  }

  const rows: Array<Record<string, unknown>> = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    const placeholders = chunk.map(() => '?').join(',')
    const { results } = await c.env.DB.prepare(
      `SELECT l.seller, l.listing_id, l.release_id, l.title, l.price_value,
              l.price_currency, l.shipping_value, l.condition, l.sleeve_condition,
              l.ships_from, l.uri, l.source, l.synced_at
       FROM listings l
       WHERE l.release_id IN (${placeholders})`,
    )
      .bind(...chunk)
      .all()
    rows.push(...results)
  }

  // All the arithmetic lives in a pure module so it can be tested without a
  // database. This route is only SQL and JSON.
  const result = buildBaskets(rows as unknown as ListingRow[], ids)

  // What the cache actually covers. Without it, "no shop holds two of your
  // wants" is a dead end rather than something the user can act on.
  const cacheStats = await c.env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM sellers)  AS sellers,
            (SELECT COUNT(*) FROM listings) AS listings,
            (SELECT MIN(synced_at) FROM listings) AS oldestSyncedAt,
            (SELECT MAX(synced_at) FROM listings) AS newestSyncedAt`,
  ).first<{
    sellers: number
    listings: number
    oldestSyncedAt: string | null
    newestSyncedAt: string | null
  }>()

  return c.json({ ...result, cacheStats })
})
