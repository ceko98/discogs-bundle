import type { SellerBasket, SellerBasketItem } from '../lib/api'
import { formatAge, freshness } from '../lib/age'
import { money } from '../lib/format'
import { CAVEATS } from '../lib/copy'
import { Badge, LinkOut, Num, Stamp } from '../ui'

/**
 * The landed-cost slip: the one thing this app is for, printed as a document.
 *
 * A carbon-copy order slip rather than another dark table, because this is the
 * screen where the user commits money. It is the only light surface in the app,
 * and the only place the `text-total` size is used.
 *
 * What it must never do is print a confident total from a guessed number. Where
 * shipping is unknown the total is withheld and the reason is given.
 */

interface SlipProps {
  basket: SellerBasket
  /** Watermarked and inert, for the cold-install Desk. */
  example?: boolean
}

function SlipRule() {
  return <div className="border-carbon-line my-2 border-t border-dashed" />
}

/** Where this shop posts from, as the commonest value across its listings. */
function shipsFrom(items: readonly SellerBasketItem[]): string | null {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (!item.ships_from) continue
    counts.set(item.ships_from, (counts.get(item.ships_from) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const [place, count] of counts) {
    if (count > bestCount) {
      best = place
      bestCount = count
    }
  }
  return best
}

export default function Slip({ basket, example = false }: SlipProps) {
  const chosen = basket.items.filter((item) => item.chosen)
  const alternates = basket.listingCount - chosen.length
  const age = freshness(basket.oldestSyncedAt, 'slip')
  const origin = shipsFrom(basket.items)

  return (
    <section
      className="on-carbon slip-edge max-w-slip bg-carbon text-carbon-ink shadow-slip pb-4"
      aria-label={`Order slip for ${basket.seller}`}
    >
      <div className="px-4 pt-4">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-lg font-semibold tracking-wide uppercase">
            {example ? (
              basket.seller
            ) : (
              <LinkOut
                href={`https://www.discogs.com/seller/${encodeURIComponent(basket.seller)}/profile`}
                label={`${basket.seller} on Discogs`}
                className="hover:text-carbon-ink"
              >
                {basket.seller}
              </LinkOut>
            )}
          </h3>
          {example ? <Stamp tone="neutral">Example</Stamp> : null}
          {!example && age === 'stale' ? (
            <Stamp tone="danger">
              Snapshot {formatAge(basket.oldestSyncedAt, { compact: true })}
            </Stamp>
          ) : null}
        </header>

        <p className="text-micro mt-1 opacity-70">
          {basket.wantCount} of your wants
          {origin ? ` · ships from ${origin}` : ''}
          {/* The worked example has no real sync behind it, and claiming
              "synced never" about invented data reads as a bug. */}
          {basket.newestSyncedAt ? ` · synced ${formatAge(basket.newestSyncedAt)}` : ''}
        </p>

        <SlipRule />

        <ul className="space-y-1">
          {chosen.map((item) => (
            <li key={item.listing_id} className="flex items-baseline gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{item.title ?? `#${item.release_id}`}</span>
              <span className="text-micro shrink-0 opacity-70">{item.condition ?? '—'}</span>
              <Num className="w-24 shrink-0 text-right">
                {money(item.price_value, item.price_currency)}
              </Num>
            </li>
          ))}
        </ul>

        {alternates > 0 && (
          <p className="text-micro mt-2 opacity-70">
            {alternates} other {alternates === 1 ? 'copy' : 'copies'} at this shop, not counted
          </p>
        )}

        <SlipRule />

        {/* Mixed currencies cannot be added up, and saying so beats a wrong sum. */}
        {basket.mixedCurrency ? (
          <p className="text-sm">
            <span className="font-semibold">Can’t total this shop.</span> It quotes in{' '}
            {basket.currencies.join(' and ')}, and there is no exchange rate here to convert with.
            Re-syncing the shop usually resolves it.
          </p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span>items ({chosen.length})</span>
              <Num>{money(basket.itemsSubtotal, basket.currency)}</Num>
            </div>

            {basket.shippingBasis === 'unknown' ? (
              <div className="border-carbon-line mt-3 border border-dashed p-3">
                <p className="text-sm font-semibold">Shipping not known yet</p>
                <p className="text-micro mt-1">
                  These listings came from an inventory sync, which does not carry postage. Collect
                  offers for these releases and the slip can total itself.
                </p>
              </div>
            ) : (
              <>
                <div className="mt-1 flex items-baseline justify-between gap-2 text-sm">
                  <span>shipping, once</span>
                  <Num>{money(basket.shippingOnce, basket.currency)}</Num>
                </div>

                <div className="border-carbon-ink mt-3 border-2 px-3 py-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-display text-sm font-semibold tracking-widest uppercase">
                      Landed total
                    </span>
                    <Num className="text-total leading-none font-semibold">
                      {money(basket.landedTotal, basket.currency)}
                    </Num>
                  </div>
                </div>

                <div className="mt-2 space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2 text-sm opacity-70">
                    <span>
                      separately: {chosen.length} orders, {chosen.length} shipping fees
                    </span>
                    <Num>{money(basket.separatelyTotal, basket.currency)}</Num>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-sm font-semibold">
                    <span>you keep</span>
                    <Num>≈ {money(basket.savings, basket.currency)}</Num>
                  </div>
                </div>

                {/* Load-bearing, so it expands in place rather than hiding in a
                    tooltip: the shipping figure is an estimate. */}
                <details className="mt-2">
                  <summary className="text-micro cursor-pointer underline decoration-dotted">
                    How this shipping figure was worked out
                  </summary>
                  <p className="text-micro mt-1">{CAVEATS.shippingEstimated}</p>
                  {basket.shippingBasis === 'partial' && (
                    <p className="text-micro mt-1 font-semibold">
                      Postage is known for only {basket.shippingKnownFor} of {chosen.length} items,
                      so this total is a floor rather than a figure.
                    </p>
                  )}
                </details>
              </>
            )}
          </>
        )}

        {!example && <p className="text-micro mt-3 opacity-70">{CAVEATS.snapshot}</p>}
      </div>
    </section>
  )
}

function exampleItem(
  listing_id: number,
  release_id: number,
  title: string,
  price_value: number,
  shipping_value: number,
  condition: string,
  chosen: boolean,
): SellerBasketItem {
  return {
    listing_id,
    release_id,
    title,
    price_value,
    price_currency: 'EUR',
    shipping_value,
    condition,
    sleeve_condition: condition,
    ships_from: 'Netherlands',
    uri: null,
    source: 'scrape',
    synced_at: '',
    chosen,
  }
}

/** A worked example, so a cold install can still make the argument. */
const EXAMPLE_BASKET: SellerBasket = {
  seller: 'a_record_shop',
  wantCount: 3,
  listingCount: 4,
  currency: 'EUR',
  currencies: ['EUR'],
  mixedCurrency: false,
  missingPrice: 0,
  itemsSubtotal: 45.5,
  shippingOnce: 5.9,
  shippingSeparate: 13.7,
  shippingBasis: 'max-quote',
  shippingKnownFor: 3,
  landedTotal: 51.4,
  separatelyTotal: 59.2,
  savings: 7.8,
  oldestSyncedAt: '',
  newestSyncedAt: '',
  items: [
    exampleItem(1, 1, 'Miles Davis — Kind of Blue', 14, 4.2, 'VG+', true),
    exampleItem(2, 2, 'Alice Coltrane — Journey in Satchidananda', 22.5, 5.9, 'NM', true),
    exampleItem(3, 3, 'Pharoah Sanders — Karma', 9, 3.6, 'VG+', true),
    exampleItem(4, 3, 'Pharoah Sanders — Karma', 15, 3.6, 'NM', false),
  ],
}

/**
 * Shown on Desk before there is any real data.
 *
 * Without it a cold install opens on an empty page, which teaches the user the
 * app is empty rather than what the app is for.
 */
export function SlipExample() {
  return (
    <div className="space-y-2">
      <Slip basket={EXAMPLE_BASKET} example />
      <p className="text-chalk-faint text-xs">
        <Badge tone="warn">Example</Badge> Made-up numbers, shown so the idea is clear before your
        own shops are synced.
      </p>
    </div>
  )
}
