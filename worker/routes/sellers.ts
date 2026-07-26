import { Hono } from 'hono'
import { discogsJson, nowIso, type Env } from '../discogs'
import type { Session } from '../session'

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

export const sellerRoutes = new Hono<{
  Bindings: Env
  Variables: { session: Session | null }
}>()

sellerRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.username, s.country, s.tracked, s.last_synced_at, s.item_count,
            (SELECT COUNT(*) FROM listings l WHERE l.seller = s.username) AS cached_listings
     FROM sellers s
     ORDER BY s.username`,
  ).all()
  return c.json({ sellers: results })
})

sellerRoutes.post('/', async (c) => {
  const body = await c.req
    .json<{ username?: string }>()
    .catch((): { username?: string } => ({}))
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
  const session = c.get('session')
  if (!session) return c.json({ error: 'not authenticated with Discogs' }, 401)

  const username = c.req.param('username')
  const startPage = Number(c.req.query('page') ?? '1') || 1
  const syncedAt = nowIso()

  let page = startPage
  let totalPages = 1
  let written = 0

  while (page < startPage + MAX_PAGES_PER_CALL) {
    const url =
      `/users/${encodeURIComponent(username)}/inventory` +
      `?status=For%20Sale&per_page=${PER_PAGE}&page=${page}`

    const { data } = await discogsJson<InventoryPage>(c.env, session, 'GET', url)
    totalPages = data.pagination.pages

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
  await c.env.DB.prepare(
    `INSERT INTO sellers (username, tracked, last_synced_at)
     VALUES (?, 1, ?)
     ON CONFLICT(username) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
  )
    .bind(username, syncedAt)
    .run()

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
  if (ids.length === 0) return c.json({ sellers: [], matchedListings: 0 })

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

  const bySeller = new Map<string, Array<Record<string, unknown>>>()
  for (const row of rows) {
    const seller = String(row['seller'])
    const list = bySeller.get(seller) ?? []
    list.push(row)
    bySeller.set(seller, list)
  }

  const sellers = [...bySeller.entries()]
    .map(([seller, items]) => ({
      seller,
      count: items.length,
      subtotal: items.reduce((sum, i) => sum + (Number(i['price_value']) || 0), 0),
      currency: items[0]?.['price_currency'] ?? null,
      lastSyncedAt: items.reduce(
        (latest, i) =>
          String(i['synced_at']) > latest ? String(i['synced_at']) : latest,
        '',
      ),
      items,
    }))
    .filter((s) => s.count > 1)
    .sort((a, b) => b.count - a.count)

  return c.json({ sellers, matchedListings: rows.length })
})
