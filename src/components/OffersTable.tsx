import type { CachedListing } from '../lib/api'

/**
 * Collected offers for one release, cheapest landed cost first.
 *
 * Every row links to the live listing on purpose: this table is a snapshot of a
 * marketplace that moves, and items sell.
 */

interface OffersTableProps {
  listings: readonly CachedListing[]
  syncedAt: string | null
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function relativeAge(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never'
  const ms = now - Date.parse(iso)
  if (!Number.isFinite(ms)) return 'unknown'
  if (ms < MINUTE) return 'just now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m ago`
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ago`
  return `${Math.floor(ms / DAY)}d ago`
}

function money(value: number | null, currency: string | null): string {
  if (value === null) return '—'
  return `${value.toFixed(2)} ${currency ?? ''}`.trim()
}

function total(listing: CachedListing): string {
  if (listing.price_value === null) return '—'
  return money(listing.price_value + (listing.shipping_value ?? 0), listing.price_currency)
}

export default function OffersTable({ listings, syncedAt }: OffersTableProps) {
  if (listings.length === 0) {
    return (
      <p className="py-2 text-xs text-neutral-500">
        Nothing collected for this release yet — hit <strong>collect offers</strong>.
      </p>
    )
  }

  return (
    <div className="space-y-2 py-2">
      <p className="text-xs text-neutral-500">
        {listings.length} offer{listings.length === 1 ? '' : 's'} · collected{' '}
        {relativeAge(syncedAt)} · a snapshot, so buy from the live link
      </p>

      <div className="table-scroll">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="text-neutral-500">
            <tr>
              <th className="py-1 pr-3">Seller</th>
              <th className="py-1 pr-3">Price</th>
              <th className="py-1 pr-3">Shipping</th>
              <th className="py-1 pr-3">Total</th>
              <th className="py-1 pr-3">Media</th>
              <th className="py-1 pr-3">Sleeve</th>
              <th className="py-1 pr-3">Ships from</th>
              <th className="py-1 pr-3"></th>
            </tr>
          </thead>
          <tbody>
            {listings.map((listing) => (
              <tr key={listing.listing_id} className="border-t border-neutral-800/70">
                <td className="py-1.5 pr-3">
                  <a
                    href={`https://www.discogs.com/seller/${listing.seller}/profile`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-dotted hover:text-white"
                  >
                    {listing.seller}
                  </a>
                </td>
                <td className="py-1.5 pr-3 text-neutral-300">
                  {money(listing.price_value, listing.price_currency)}
                </td>
                <td className="py-1.5 pr-3 text-neutral-400">
                  {money(listing.shipping_value, listing.price_currency)}
                </td>
                <td className="py-1.5 pr-3 font-medium text-neutral-100">
                  {total(listing)}
                </td>
                <td className="py-1.5 pr-3 text-neutral-400">{listing.condition ?? '—'}</td>
                <td className="py-1.5 pr-3 text-neutral-400">
                  {listing.sleeve_condition ?? '—'}
                </td>
                <td className="py-1.5 pr-3 text-neutral-400">
                  {listing.ships_from ?? '—'}
                </td>
                <td className="py-1.5 pr-3">
                  {listing.uri && (
                    <a
                      href={listing.uri}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700"
                    >
                      listing ↗
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
