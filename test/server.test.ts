import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../server/d1-sqlite'
import { allowedOrigins, startServer, type RunningServer } from '../server/serve'
import { SCHEMA_SQL } from '../worker/db/schema'
import { buildBaskets, type ListingRow } from '../worker/lib/basket'

/**
 * The pieces that used to be somebody else's problem: D1 was Cloudflare's, and
 * serving the page was Vite's. Both are ours now, so both are tested.
 */

const SYNCED_AT = '2026-07-25T03:00:00.000Z'

function tempDb() {
  return openDatabase(join(mkdtempSync(join(tmpdir(), 'crate-test-')), 'test.db'), SCHEMA_SQL)
}

/**
 * Proves the wiring, not the arithmetic: that the SQL, the pure basket builder
 * and the JSON response actually meet. The maths itself is covered exhaustively
 * and without a database in test/basket.test.ts.
 */
describe('the bulk-buy intersect, over a seeded cache', () => {
  let opened: ReturnType<typeof tempDb>

  beforeEach(() => {
    opened = tempDb()
  })
  afterEach(() => {
    opened.close()
  })

  async function seed(
    rows: Array<{
      seller: string
      listing_id: number
      release_id: number
      price: number | null
      shipping: number | null
      currency?: string
    }>,
  ): Promise<void> {
    for (const row of rows) {
      await opened.db
        .prepare(
          `INSERT INTO listings
             (listing_id, seller, release_id, title, price_value, price_currency,
              shipping_value, source, synced_at)
           VALUES (?,?,?,?,?,?,?,'api',?)`,
        )
        .bind(
          row.listing_id,
          row.seller,
          row.release_id,
          'A Record',
          row.price,
          row.currency ?? 'EUR',
          row.shipping,
          SYNCED_AT,
        )
        .run()
    }
  }

  /** The same query the route runs, so the SQL itself is under test. */
  async function intersect(ids: number[]) {
    const placeholders = ids.map(() => '?').join(',')
    const { results } = await opened.db
      .prepare(
        `SELECT l.seller, l.listing_id, l.release_id, l.title, l.price_value,
                l.price_currency, l.shipping_value, l.condition, l.sleeve_condition,
                l.ships_from, l.uri, l.source, l.synced_at
         FROM listings l
         WHERE l.release_id IN (${placeholders})`,
      )
      .bind(...ids)
      .all()
    return buildBaskets(results as unknown as ListingRow[], ids)
  }

  it('offers a shop holding two different wants, with a landed total', async () => {
    await seed([
      { seller: 'shop_a', listing_id: 1, release_id: 100, price: 10, shipping: 4 },
      { seller: 'shop_a', listing_id: 2, release_id: 200, price: 20, shipping: 7 },
    ])

    const result = await intersect([100, 200])
    expect(result.sellers).toHaveLength(1)
    expect(result.sellers[0]?.wantCount).toBe(2)
    expect(result.sellers[0]?.landedTotal).toBe(37)
    expect(result.sellers[0]?.savings).toBe(4)
  })

  it('does not offer a shop holding two copies of one want', async () => {
    await seed([
      { seller: 'shop_a', listing_id: 1, release_id: 100, price: 10, shipping: 4 },
      { seller: 'shop_a', listing_id: 2, release_id: 100, price: 12, shipping: 4 },
    ])

    const result = await intersect([100])
    expect(result.sellers).toHaveLength(0)
    expect(result.sellersConsidered).toBe(1)
  })

  it('reports how much of the wantlist the cache actually covers', async () => {
    await seed([{ seller: 'shop_a', listing_id: 1, release_id: 100, price: 10, shipping: 4 }])

    const result = await intersect([100, 200, 300])
    expect(result.wantsRequested).toBe(3)
    expect(result.wantsCovered).toBe(1)
  })
})

describe('the D1-shaped SQLite adapter', () => {
  let opened: ReturnType<typeof tempDb>

  beforeEach(() => {
    opened = tempDb()
  })
  afterEach(() => {
    opened.close()
  })

  it('creates the schema, so the first run needs no setup step', async () => {
    const { results } = await opened.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all<{ name: string }>()

    expect(results.map((r) => r.name)).toEqual(['listings', 'release_stats', 'sellers'])
  })

  it('round-trips a bound insert through all() as plain objects', async () => {
    await opened.db
      .prepare(`INSERT INTO sellers (username, tracked, last_synced_at) VALUES (?,?,?)`)
      .bind('example_seller', 1, SYNCED_AT)
      .run()

    const { results } = await opened.db
      .prepare(`SELECT username, last_synced_at FROM sellers`)
      .all<{ username: string; last_synced_at: string }>()

    expect(results).toEqual([{ username: 'example_seller', last_synced_at: SYNCED_AT }])
    // D1 hands back ordinary objects; node:sqlite hands back null-prototype ones,
    // which break spreads and assertions in surprising places.
    expect(Object.getPrototypeOf(results[0])).toBe(Object.prototype)
  })

  it('reports affected rows from run(), like D1 does', async () => {
    const result = await opened.db
      .prepare(`INSERT INTO sellers (username) VALUES (?)`)
      .bind('example_seller')
      .run()

    expect(result.meta.changes).toBe(1)
    expect(result.success).toBe(true)
  })

  it('maps undefined onto a bindable null', async () => {
    await opened.db
      .prepare(
        `INSERT INTO listings
           (listing_id, seller, release_id, title, price_value, synced_at)
         VALUES (?,?,?,?,?,?)`,
      )
      .bind(1001, 'example_seller', 249504, undefined, 12.5, SYNCED_AT)
      .run()

    const row = await opened.db
      .prepare(`SELECT title, price_value FROM listings WHERE listing_id = ?`)
      .bind(1001)
      .first<{ title: string | null; price_value: number }>()

    expect(row).toEqual({ title: null, price_value: 12.5 })
  })

  it('returns null from first() when nothing matches', async () => {
    const row = await opened.db
      .prepare(`SELECT username FROM sellers WHERE username = ?`)
      .bind('nobody')
      .first()

    expect(row).toBeNull()
  })

  it('applies a batch as one transaction', async () => {
    await opened.db.batch([
      opened.db.prepare(`INSERT INTO sellers (username) VALUES (?)`).bind('seller_a'),
      opened.db.prepare(`INSERT INTO sellers (username) VALUES (?)`).bind('seller_b'),
    ])

    const { results } = await opened.db.prepare(`SELECT COUNT(*) AS n FROM sellers`).all<{
      n: number
    }>()
    expect(results[0]?.n).toBe(2)
  })

  it('rolls the whole batch back when one statement fails', async () => {
    const duplicate = [
      opened.db.prepare(`INSERT INTO sellers (username) VALUES (?)`).bind('seller_a'),
      // Same primary key: the second insert must take the first one down with it,
      // or a half-written sync would look like a finished one.
      opened.db.prepare(`INSERT INTO sellers (username) VALUES (?)`).bind('seller_a'),
    ]

    await expect(opened.db.batch(duplicate)).rejects.toThrow()

    const { results } = await opened.db.prepare(`SELECT COUNT(*) AS n FROM sellers`).all<{
      n: number
    }>()
    expect(results[0]?.n).toBe(0)
  })
})

describe('allowedOrigins', () => {
  it('accepts the loopback literal on the port actually bound', () => {
    expect(allowedOrigins(5173)).toContain('http://127.0.0.1:5173')
    expect(allowedOrigins(5174)).toContain('http://127.0.0.1:5174')
    expect(allowedOrigins(5174)).not.toContain('http://127.0.0.1:5173')
  })

  it('accepts crate.localhost, which browsers resolve without an /etc/hosts entry', () => {
    expect(allowedOrigins(5173)).toContain('http://crate.localhost:5173')
  })

  it('narrows to the named host in https mode', () => {
    expect(allowedOrigins(5173, 'spotify-discogs')).toEqual(['https://spotify-discogs:5173'])
  })
})

describe('starting the app', () => {
  let server: RunningServer | null = null
  const previousDataDir = process.env['CRATE_DATA_DIR']

  beforeEach(() => {
    process.env['CRATE_DATA_DIR'] = mkdtempSync(join(tmpdir(), 'crate-data-'))
  })

  afterEach(async () => {
    await server?.close()
    server = null
    if (previousDataDir === undefined) delete process.env['CRATE_DATA_DIR']
    else process.env['CRATE_DATA_DIR'] = previousDataDir
  })

  const options = (port: number, spotifyClientId = '') => ({
    discogsToken: 'test-discogs-token',
    ingestToken: 'test-ingest-token',
    spotifyClientId,
    port,
  })

  it('serves health and config from one port, creating the cache on the way', async () => {
    server = await startServer(options(45173, '00000000000000000000000000000000'))

    const health = await fetch(`${server.origin}/api/health`).then((r) => r.json())
    expect(health).toMatchObject({
      ok: true,
      tokenConfigured: true,
      ingestConfigured: true,
      spotifyConfigured: true,
    })

    const config = (await fetch(`${server.origin}/api/config`).then((r) => r.json())) as {
      spotifyClientId: string
      allowedOrigins: string[]
    }
    expect(config.spotifyClientId).toBe('00000000000000000000000000000000')
    expect(config.allowedOrigins).toContain(server.origin)
  })

  it('refuses a proxy request coming from another page in the browser', async () => {
    server = await startServer(options(45174))

    const res = await fetch(`${server.origin}/api/dg/users/someone/wants`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(res.status).toBe(403)
  })

  it('keeps the Discogs allowlist in force', async () => {
    server = await startServer(options(45175))

    const res = await fetch(`${server.origin}/api/dg/users/someone/collection/folders/1`, {
      method: 'DELETE',
    })
    expect(res.status).toBe(403)
  })

  it('answers unknown API paths with JSON rather than the SPA', async () => {
    server = await startServer(options(45176))

    const res = await fetch(`${server.origin}/api/nope`)
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toContain('application/json')
  })

  /**
   * The embed endpoint renders a page in a real browser, so only its front gate is
   * exercised here — every case below is refused before any browser is launched,
   * which is precisely why they are safe to assert in a unit test. The URL building
   * and the HTML rewrite behind the gate are covered in embed-target.test.ts and
   * embed-html.test.ts.
   */
  it.each([
    ['no target', 'id=1'],
    ['an unknown target', 'target=evil&id=1'],
    ['a target differing only in case', 'target=Release&id=1'],
    ['no id', 'target=release'],
    ['a non-numeric id', 'target=release&id=abc'],
    ['a negative id', 'target=release&id=-1'],
    ['a fractional id', 'target=release&id=1.5'],
  ])('refuses an embed request with %s', async (_label, query) => {
    server = await startServer(options(45177))

    const res = await fetch(`${server.origin}/collector/embed?${query}`)
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/json')
  })
})
