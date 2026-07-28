import { describe, it, expect } from 'vitest'
import { buildBaskets, type ListingRow } from '../worker/lib/basket'

/**
 * The app's whole claim is "one shipping fee covers several records", so these
 * assertions are about the honesty of that claim: the count means distinct
 * records, the shipping figure is an estimate derived one specific way, and
 * anything unknowable stays null instead of quietly becoming zero.
 */

let nextListingId = 1

function row(over: Partial<ListingRow> = {}): ListingRow {
  return {
    seller: 'shop_a',
    listing_id: nextListingId++,
    release_id: 100,
    title: 'A Record',
    price_value: 10,
    price_currency: 'EUR',
    shipping_value: 4,
    condition: 'Very Good Plus (VG+)',
    sleeve_condition: 'Very Good Plus (VG+)',
    ships_from: 'Netherlands',
    uri: null,
    source: 'scrape',
    synced_at: '2026-07-20T00:00:00.000Z',
    ...over,
  }
}

describe('buildBaskets — the count', () => {
  it('counts distinct releases, not listings', () => {
    // Three copies of ONE record is not three of your wants.
    const rows = [
      row({ release_id: 100, price_value: 10 }),
      row({ release_id: 100, price_value: 12 }),
      row({ release_id: 100, price_value: 14 }),
    ]

    const result = buildBaskets(rows, [100])
    expect(result.sellers).toHaveLength(0)
    expect(result.sellersConsidered).toBe(1)
  })

  it('qualifies a shop holding two different records', () => {
    const result = buildBaskets([row({ release_id: 100 }), row({ release_id: 200 })], [100, 200])

    expect(result.sellers).toHaveLength(1)
    expect(result.sellers[0]?.wantCount).toBe(2)
  })

  it('never adds up two copies of the same record', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, shipping_value: 4 }),
      row({ release_id: 100, price_value: 99, shipping_value: 4 }),
      row({ release_id: 200, price_value: 20, shipping_value: 6 }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    // The 99 copy is an alternate, not a line in the total.
    expect(basket?.itemsSubtotal).toBe(30)
    expect(basket?.listingCount).toBe(3)
    expect(basket?.wantCount).toBe(2)
    expect(basket?.items.filter((i) => i.chosen)).toHaveLength(2)
  })

  it('picks the cheapest copy by price plus its own postage', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, shipping_value: 20 }),
      row({ release_id: 100, price_value: 15, shipping_value: 1 }),
      row({ release_id: 200, price_value: 5, shipping_value: 1 }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    // 15 + 1 lands cheaper than 10 + 20.
    expect(basket?.itemsSubtotal).toBe(20)
  })

  it('breaks a price tie on the better graded record', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, shipping_value: 2, condition: 'Good (G)' }),
      row({
        release_id: 100,
        price_value: 10,
        shipping_value: 2,
        condition: 'Near Mint (NM or M-)',
      }),
      row({ release_id: 200, price_value: 10, shipping_value: 2 }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    const chosen = basket?.items.find((i) => i.chosen && i.release_id === 100)
    expect(chosen?.condition).toBe('Near Mint (NM or M-)')
  })
})

describe('buildBaskets — shipping', () => {
  it('takes one shipping fee as the highest single-item quote', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, shipping_value: 4 }),
      row({ release_id: 200, price_value: 20, shipping_value: 7 }),
      row({ release_id: 300, price_value: 30, shipping_value: 5 }),
    ]

    const basket = buildBaskets(rows, [100, 200, 300]).sellers[0]
    expect(basket?.shippingBasis).toBe('max-quote')
    expect(basket?.shippingOnce).toBe(7)
    expect(basket?.shippingSeparate).toBe(16)
    expect(basket?.itemsSubtotal).toBe(60)
    expect(basket?.landedTotal).toBe(67)
    expect(basket?.separatelyTotal).toBe(76)
    // The saving is the two shipping fees you did not pay.
    expect(basket?.savings).toBe(9)
  })

  it('suppresses every total when no shipping is quoted at all', () => {
    // The state existing users land in: API-sourced rows carry no postage.
    const rows = [
      row({ release_id: 100, shipping_value: null }),
      row({ release_id: 200, shipping_value: null }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.shippingBasis).toBe('unknown')
    expect(basket?.shippingOnce).toBeNull()
    expect(basket?.landedTotal).toBeNull()
    expect(basket?.savings).toBeNull()
    // The item prices are still known and still worth showing.
    expect(basket?.itemsSubtotal).toBe(20)
  })

  it('reports a floor when shipping is known for only some items', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, shipping_value: 5 }),
      row({ release_id: 200, price_value: 20, shipping_value: null }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.shippingBasis).toBe('partial')
    expect(basket?.shippingKnownFor).toBe(1)
    expect(basket?.shippingOnce).toBe(5)
    expect(basket?.landedTotal).toBe(35)
  })

  it('never treats a missing quote as free shipping', () => {
    const rows = [
      row({ release_id: 100, shipping_value: null }),
      row({ release_id: 200, shipping_value: null }),
    ]
    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.shippingOnce).not.toBe(0)
  })
})

describe('buildBaskets — refusing to lie', () => {
  it('adds up nothing when a shop quotes in two currencies', () => {
    const rows = [
      row({ release_id: 100, price_value: 10, price_currency: 'EUR' }),
      row({ release_id: 200, price_value: 20, price_currency: 'GBP' }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.mixedCurrency).toBe(true)
    expect(basket?.currencies).toEqual(['EUR', 'GBP'])
    expect(basket?.currency).toBeNull()
    expect(basket?.itemsSubtotal).toBeNull()
    expect(basket?.landedTotal).toBeNull()
    expect(basket?.savings).toBeNull()
  })

  it('voids the totals when any chosen item has no price', () => {
    const rows = [
      row({ release_id: 100, price_value: null }),
      row({ release_id: 200, price_value: 20 }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.missingPrice).toBe(1)
    expect(basket?.itemsSubtotal).toBeNull()
    expect(basket?.landedTotal).toBeNull()
  })
})

describe('buildBaskets — ranking', () => {
  it('ranks by savings, and never mixes an unknown in among numbers', () => {
    const rows: ListingRow[] = [
      // shop_small: saves 2
      row({ seller: 'shop_small', release_id: 100, price_value: 10, shipping_value: 2 }),
      row({ seller: 'shop_small', release_id: 200, price_value: 10, shipping_value: 2 }),
      // shop_big: saves 20
      row({ seller: 'shop_big', release_id: 100, price_value: 10, shipping_value: 20 }),
      row({ seller: 'shop_big', release_id: 200, price_value: 10, shipping_value: 20 }),
      // shop_unknown holds three wants but cannot be priced at all
      row({ seller: 'shop_unknown', release_id: 100, shipping_value: null }),
      row({ seller: 'shop_unknown', release_id: 200, shipping_value: null }),
      row({ seller: 'shop_unknown', release_id: 300, shipping_value: null }),
    ]

    const { sellers } = buildBaskets(rows, [100, 200, 300])
    expect(sellers.map((s) => s.seller)).toEqual(['shop_big', 'shop_small', 'shop_unknown'])
    // Sorting by raw count would have put the three-want shop first, even though
    // nobody can tell what it would cost.
    expect(sellers[2]?.wantCount).toBe(3)
  })
})

describe('buildBaskets — coverage reporting', () => {
  it('reports what was asked for and what the cache actually held', () => {
    const rows = [
      row({ seller: 'shop_a', release_id: 100 }),
      row({ seller: 'shop_b', release_id: 200 }),
    ]

    const result = buildBaskets(rows, [100, 200, 300, 400])
    expect(result.wantsRequested).toBe(4)
    expect(result.wantsCovered).toBe(2)
    expect(result.matchedListings).toBe(2)
    expect(result.sellersConsidered).toBe(2)
    // Neither shop holds two, so there is nothing to offer.
    expect(result.sellers).toHaveLength(0)
  })

  it('returns nothing for an empty cache without inventing a basket', () => {
    const result = buildBaskets([], [100, 200])
    expect(result.sellers).toHaveLength(0)
    expect(result.wantsCovered).toBe(0)
    expect(result.wantsRequested).toBe(2)
  })

  it('tracks the oldest and newest sync behind a basket', () => {
    const rows = [
      row({ release_id: 100, synced_at: '2026-07-01T00:00:00.000Z' }),
      row({ release_id: 200, synced_at: '2026-07-25T00:00:00.000Z' }),
    ]

    const basket = buildBaskets(rows, [100, 200]).sellers[0]
    expect(basket?.oldestSyncedAt).toBe('2026-07-01T00:00:00.000Z')
    expect(basket?.newestSyncedAt).toBe('2026-07-25T00:00:00.000Z')
  })
})
