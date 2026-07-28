import { Hono } from 'hono'
import { applyRateHeaders, discogsJson, nowIso, type Env, type RateInfo } from '../discogs'
import { hasToken } from '../auth-header'

/**
 * Copies for sale and the lowest price, per release, kept.
 *
 * Discogs has no batch endpoint for this, so it costs one rate-limited request
 * per release: a 200-item wantlist is over three minutes of waiting. The client
 * used to pay that on every page load and throw the answers away, because
 * `release_stats` was defined in the schema and never once written to.
 *
 * So: reads are free and local, refreshes are batched and resumable, and one bad
 * release no longer abandons the rest of the run.
 */

/** Refetch a figure older than this. Aggregates move slowly. */
const DEFAULT_MAX_AGE_HOURS = 24

/** Releases fetched per refresh call. At ~1.05s each, about 21 seconds. */
const DEFAULT_BATCH = 20

/** Just over the 1s Discogs allows, so a batch cannot outrun the allowance. */
const SPACING_MS = 1050

const IN_CHUNK = 50

interface StatRow {
  release_id: number
  num_for_sale: number | null
  lowest_price: number | null
  currency: string | null
  blocked_from_sale: number
  fetched_at: string
}

interface MarketplaceStats {
  num_for_sale?: number
  lowest_price?: { value?: number; currency?: string } | null
  blocked_from_sale?: boolean
}

export const statsRoutes = new Hono<{ Bindings: Env }>()

function parseIds(body: { releaseIds?: number[] }): number[] {
  return [...new Set((body.releaseIds ?? []).filter((n) => Number.isFinite(n)))]
}

async function readCached(db: Env['DB'], ids: readonly number[]): Promise<Map<number, StatRow>> {
  const found = new Map<number, StatRow>()

  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    const placeholders = chunk.map(() => '?').join(',')
    const { results } = await db
      .prepare(
        `SELECT release_id, num_for_sale, lowest_price, currency, blocked_from_sale, fetched_at
         FROM release_stats WHERE release_id IN (${placeholders})`,
      )
      .bind(...chunk)
      .all<StatRow>()

    for (const row of results) found.set(row.release_id, row)
  }

  return found
}

function isStale(row: StatRow, maxAgeHours: number, now: number): boolean {
  const fetched = Date.parse(row.fetched_at)
  if (!Number.isFinite(fetched)) return true
  return now - fetched >= maxAgeHours * 3_600_000
}

/**
 * Pure cache read: no network, so opening the Wants tab costs nothing and the
 * figures survive a reload.
 */
statsRoutes.post('/read', async (c) => {
  const ids = parseIds(await c.req.json<{ releaseIds?: number[] }>().catch(() => ({})))
  if (ids.length === 0) return c.json({ stats: {}, missing: [], stale: [] })

  const maxAgeHours = Number(c.req.query('maxAgeHours') ?? DEFAULT_MAX_AGE_HOURS)
  const found = await readCached(c.env.DB, ids)
  const now = Date.now()

  const stats: Record<number, StatRow> = {}
  const missing: number[] = []
  const stale: number[] = []

  for (const id of ids) {
    const row = found.get(id)
    if (!row) {
      missing.push(id)
      continue
    }
    stats[id] = row
    if (isStale(row, maxAgeHours, now)) stale.push(id)
  }

  return c.json({ stats, missing, stale })
})

/**
 * Fetch a batch of the releases that need it and store them.
 *
 * The client loops while `remaining > 0`, which makes a long run resumable and
 * abortable at a batch boundary rather than all-or-nothing.
 */
statsRoutes.post('/refresh', async (c) => {
  if (!hasToken(c.env.DISCOGS_TOKEN)) return c.json({ error: 'no Discogs token' }, 400)

  interface RefreshBody {
    releaseIds?: number[]
    maxAgeHours?: number
    limit?: number
  }

  const body: RefreshBody = await c.req.json<RefreshBody>().catch((): RefreshBody => ({}))

  const ids = parseIds(body)
  if (ids.length === 0) return c.json({ fetched: [], failed: [], remaining: 0 })

  const maxAgeHours = body.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS
  const limit = Math.max(1, Math.min(body.limit ?? DEFAULT_BATCH, 50))

  const found = await readCached(c.env.DB, ids)
  const now = Date.now()

  // Never-fetched first: a blank cell is worse than a slightly old number.
  const neverFetched = ids.filter((id) => !found.has(id))
  const staleIds = ids.filter((id) => {
    const row = found.get(id)
    return row !== undefined && isStale(row, maxAgeHours, now)
  })
  const queue = [...neverFetched, ...staleIds]

  const batch = queue.slice(0, limit)
  const fetched: StatRow[] = []
  const failed: Array<{ releaseId: number; status: number; message: string }> = []
  let lastRate: RateInfo | null = null

  for (const [index, releaseId] of batch.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, SPACING_MS))

    try {
      const { data, rate } = await discogsJson<MarketplaceStats>(
        c.env,
        'GET',
        `/marketplace/stats/${releaseId}`,
      )
      lastRate = rate

      const row: StatRow = {
        release_id: releaseId,
        num_for_sale: data.num_for_sale ?? null,
        lowest_price: data.lowest_price?.value ?? null,
        currency: data.lowest_price?.currency ?? null,
        blocked_from_sale: data.blocked_from_sale ? 1 : 0,
        fetched_at: nowIso(),
      }

      await c.env.DB.prepare(
        `INSERT INTO release_stats
           (release_id, num_for_sale, lowest_price, currency, blocked_from_sale, fetched_at)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(release_id) DO UPDATE SET
           num_for_sale      = excluded.num_for_sale,
           lowest_price      = excluded.lowest_price,
           currency          = excluded.currency,
           blocked_from_sale = excluded.blocked_from_sale,
           fetched_at        = excluded.fetched_at`,
      )
        .bind(
          row.release_id,
          row.num_for_sale,
          row.lowest_price,
          row.currency,
          row.blocked_from_sale,
          row.fetched_at,
        )
        .run()

      fetched.push(row)
    } catch (error: unknown) {
      // Collected, not thrown. One blocked or deleted release used to discard
      // every remaining fetch in a three-minute run.
      const raw =
        typeof error === 'object' && error !== null && 'status' in error
          ? Number((error as { status: unknown }).status)
          : 0
      failed.push({
        releaseId,
        status: Number.isFinite(raw) ? raw : 0,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (lastRate) applyRateHeaders(c.res.headers, lastRate)

  return c.json({
    fetched,
    failed,
    // What is still outstanding after this batch, so the client knows to loop.
    remaining: Math.max(0, queue.length - batch.length),
  })
})
