/**
 * The arithmetic behind the whole app: what a box of records from one shop
 * actually costs, versus buying them one at a time.
 *
 * Pure on purpose. It is the only part of Crate where being wrong costs the user
 * money, and it is the only part that can be tested without a database or a
 * network.
 *
 * Two rules run through all of it:
 *
 *   1. A missing number is null, never zero. A basket with unknown shipping
 *      treated as free shipping would win a cheapest-first sort and be a lie.
 *   2. Two currencies are never added together. There are no exchange rates
 *      available offline, and inventing one in a tool whose entire purpose is
 *      arithmetic honesty is not on.
 */

export interface ListingRow {
  seller: string
  listing_id: number
  release_id: number
  title: string | null
  price_value: number | null
  price_currency: string | null
  /** What it costs to ship THIS item alone. See the note on shippingOnce. */
  shipping_value: number | null
  condition: string | null
  sleeve_condition: string | null
  ships_from: string | null
  uri: string | null
  source: string
  synced_at: string
}

export interface BasketItem extends ListingRow {
  /**
   * One listing per release counts toward the totals; other copies of the same
   * release ride along so the UI can offer them, but are not added up.
   */
  chosen: boolean
}

/** How much of the one-shipping-fee figure is actually known. */
export type ShippingBasis = 'max-quote' | 'partial' | 'unknown'

export interface SellerBasket {
  seller: string
  /** Distinct wanted releases this shop holds. The number that matters. */
  wantCount: number
  /** Rows behind it, including duplicate copies. */
  listingCount: number
  currency: string | null
  currencies: string[]
  mixedCurrency: boolean
  /** Chosen items with no price at all; any of these voids the totals. */
  missingPrice: number
  itemsSubtotal: number | null
  /**
   * One shipping charge, taken as the highest single-item quote in the basket.
   *
   * An estimate, and the UI must say so. Discogs quotes postage per item and
   * never exposes a shop's combined-shipping policy, so the true figure is not
   * knowable here. The heaviest item's own quote is the closest defensible
   * single number: most combined-shipping rules land at or above it. `max`, not
   * `sum` — summing is the thing this whole app argues against — and not `min`,
   * which would understate a box containing something heavy.
   */
  shippingOnce: number | null
  /** What postage would cost buying each record separately. */
  shippingSeparate: number | null
  shippingBasis: ShippingBasis
  shippingKnownFor: number
  landedTotal: number | null
  separatelyTotal: number | null
  savings: number | null
  oldestSyncedAt: string
  newestSyncedAt: string
  items: BasketItem[]
}

export interface BasketResult {
  sellers: SellerBasket[]
  matchedListings: number
  /** Distinct wanted releases found in the cache at any shop. */
  wantsCovered: number
  wantsRequested: number
  /** Shops holding at least one want, before the more-than-one filter. */
  sellersConsidered: number
}

/**
 * Discogs' condition ladder, best first. Used only to break a tie between two
 * copies that would land at the same price.
 */
const CONDITION_RANK: readonly string[] = [
  'Mint',
  'Near Mint',
  'Very Good Plus',
  'Very Good',
  'Good Plus',
  'Good',
  'Fair',
  'Poor',
]

function conditionScore(condition: string | null): number {
  if (!condition) return CONDITION_RANK.length
  // "Near Mint" must win over "Mint" for the string "Near Mint (NM or M-)", so
  // the longest matching name is taken rather than the first.
  let best = CONDITION_RANK.length
  CONDITION_RANK.forEach((name, index) => {
    if (condition.includes(name) && index < best) best = index
  })
  return best
}

/** Price plus this item's own postage, for picking the cheapest copy. */
function landedCost(row: ListingRow): number {
  if (row.price_value === null) return Number.POSITIVE_INFINITY
  return row.price_value + (row.shipping_value ?? 0)
}

function pickCheapest(rows: readonly ListingRow[]): ListingRow {
  return rows.reduce((best, row) => {
    const delta = landedCost(row) - landedCost(best)
    if (delta < 0) return row
    if (delta > 0) return best
    // Same money: take the better-graded record.
    return conditionScore(row.condition) < conditionScore(best.condition) ? row : best
  })
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

function buildOne(seller: string, rows: readonly ListingRow[]): SellerBasket {
  const byRelease = new Map<number, ListingRow[]>()
  for (const row of rows) {
    const list = byRelease.get(row.release_id) ?? []
    list.push(row)
    byRelease.set(row.release_id, list)
  }

  const chosen = [...byRelease.values()].map(pickCheapest)
  const chosenIds = new Set(chosen.map((row) => row.listing_id))

  const currencies = [
    ...new Set(chosen.map((row) => row.price_currency).filter((c): c is string => Boolean(c))),
  ].sort()
  const mixedCurrency = currencies.length > 1

  const missingPrice = chosen.filter((row) => row.price_value === null).length

  // Any unpriceable or mixed-currency basket refuses to print a total at all.
  // Half a subtotal is more misleading than none.
  const priceable = !mixedCurrency && missingPrice === 0
  const itemsSubtotal = priceable ? sum(chosen.map((row) => row.price_value as number)) : null

  const quotes = chosen
    .map((row) => row.shipping_value)
    .filter((value): value is number => value !== null)

  const shippingBasis: ShippingBasis =
    quotes.length === 0 ? 'unknown' : quotes.length === chosen.length ? 'max-quote' : 'partial'

  const shippingOnce = quotes.length === 0 ? null : Math.max(...quotes)
  const shippingSeparate = quotes.length === 0 ? null : sum(quotes)

  const landedTotal =
    itemsSubtotal === null || shippingOnce === null ? null : itemsSubtotal + shippingOnce
  const separatelyTotal =
    itemsSubtotal === null || shippingSeparate === null ? null : itemsSubtotal + shippingSeparate
  const savings =
    landedTotal === null || separatelyTotal === null ? null : separatelyTotal - landedTotal

  const stamps = rows.map((row) => row.synced_at).sort()

  return {
    seller,
    wantCount: byRelease.size,
    listingCount: rows.length,
    currency: mixedCurrency ? null : (currencies[0] ?? null),
    currencies,
    mixedCurrency,
    missingPrice,
    itemsSubtotal,
    shippingOnce,
    shippingSeparate,
    shippingBasis,
    shippingKnownFor: quotes.length,
    landedTotal,
    separatelyTotal,
    savings,
    oldestSyncedAt: stamps[0] ?? '',
    newestSyncedAt: stamps[stamps.length - 1] ?? '',
    items: rows.map((row) => ({ ...row, chosen: chosenIds.has(row.listing_id) })),
  }
}

/**
 * Rank by what the user came here to find out: how much one parcel saves.
 *
 * Baskets whose savings cannot be worked out sort into a second tier rather than
 * being mixed in, because a null among numbers silently reads as zero.
 */
function compareBaskets(a: SellerBasket, b: SellerBasket): number {
  const aKnown = a.savings !== null
  const bKnown = b.savings !== null
  if (aKnown !== bKnown) return aKnown ? -1 : 1

  if (aKnown && bKnown) {
    if (b.savings !== a.savings) return (b.savings as number) - (a.savings as number)
    if (a.landedTotal !== b.landedTotal) {
      return (a.landedTotal as number) - (b.landedTotal as number)
    }
  }

  if (b.wantCount !== a.wantCount) return b.wantCount - a.wantCount
  return (
    (a.itemsSubtotal ?? Number.POSITIVE_INFINITY) - (b.itemsSubtotal ?? Number.POSITIVE_INFINITY)
  )
}

export function buildBaskets(
  rows: readonly ListingRow[],
  requestedIds: readonly number[],
): BasketResult {
  const bySeller = new Map<string, ListingRow[]>()
  for (const row of rows) {
    const list = bySeller.get(row.seller) ?? []
    list.push(row)
    bySeller.set(row.seller, list)
  }

  const baskets = [...bySeller.entries()].map(([seller, sellerRows]) =>
    buildOne(seller, sellerRows),
  )

  return {
    // More than one DISTINCT want. Counting listings, as this once did, made a
    // shop holding three copies of one record look like a bulk-buy opportunity.
    sellers: baskets.filter((basket) => basket.wantCount > 1).sort(compareBaskets),
    matchedListings: rows.length,
    wantsCovered: new Set(rows.map((row) => row.release_id)).size,
    wantsRequested: requestedIds.length,
    sellersConsidered: baskets.length,
  }
}
