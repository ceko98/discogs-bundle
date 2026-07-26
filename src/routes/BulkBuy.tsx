import { useState } from 'react'
import { intersectWantlist, type SellerBasket } from '../lib/api'
import { useWantlist } from '../lib/hooks'

/**
 * The headline feature: sellers holding more than one of your wants, so a
 * single shipping fee covers several records.
 *
 * Discogs has no per-release listings endpoint, so this reads the cached
 * `listings` table — filled either by the seller-inventory sync (Sellers tab)
 * or by the browser-extension collector. Cached data is a snapshot: items sell,
 * so every row links out to the live listing.
 */

function ageLabel(iso: string): string {
  if (!iso) return 'unknown'
  const ms = Date.now() - new Date(iso).getTime()
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return 'just now'
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export default function BulkBuy() {
  const wantlist = useWantlist()
  const [baskets, setBaskets] = useState<SellerBasket[] | null>(null)
  const [matched, setMatched] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const releaseIds = (wantlist.data ?? []).map((w) => w.id)

  async function run() {
    setBusy(true)
    setError(null)
    try {
      const result = await intersectWantlist(releaseIds)
      setBaskets(result.sellers)
      setMatched(result.matchedListings)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => void run()}
          disabled={busy || releaseIds.length === 0}
          className="rounded bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-40"
        >
          {busy ? 'Checking…' : 'Find bulk-buy opportunities'}
        </button>
        <span className="text-xs text-neutral-500">
          {wantlist.isFetching
            ? 'Loading wantlist…'
            : `${releaseIds.length} wants to check`}
        </span>
        {baskets && (
          <span className="text-xs text-neutral-500">
            {matched} cached listings matched · {baskets.length} sellers with 2+
          </span>
        )}
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      {baskets && baskets.length === 0 && (
        <p className="text-sm text-neutral-400">
          No seller currently holds two or more of your wants in the local cache. Track
          and sync some sellers on the Sellers tab, or run the extension collector — the
          cache only knows what has been synced.
        </p>
      )}

      <div className="space-y-3">
        {(baskets ?? []).map((basket) => (
          <section
            key={basket.seller}
            className="rounded border border-neutral-800 bg-neutral-900/50 p-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">
                <a
                  href={`https://www.discogs.com/seller/${encodeURIComponent(basket.seller)}/profile`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline decoration-dotted hover:text-white"
                >
                  {basket.seller}
                </a>
                <span className="ml-2 rounded bg-blue-900/40 px-2 py-0.5 text-xs text-blue-300">
                  {basket.count} of your wants
                </span>
              </h2>
              <span className="text-xs text-neutral-500">
                subtotal {basket.subtotal.toFixed(2)} {basket.currency ?? ''} · synced{' '}
                {ageLabel(basket.lastSyncedAt)}
              </span>
            </div>

            <div className="table-scroll mt-2">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="text-neutral-500">
                  <tr>
                    <th className="py-1 pr-3">Item</th>
                    <th className="py-1 pr-3">Condition</th>
                    <th className="py-1 pr-3">Ships from</th>
                    <th className="py-1 pr-3">Price</th>
                    <th className="py-1 pr-3">Source</th>
                    <th className="py-1 pr-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {basket.items.map((item) => (
                    <tr key={item.listing_id} className="border-t border-neutral-800">
                      <td className="py-1.5 pr-3">
                        {item.title ?? `#${item.release_id}`}
                      </td>
                      <td className="py-1.5 pr-3 text-neutral-400">
                        {item.condition ?? '—'}
                        {item.sleeve_condition ? ` / ${item.sleeve_condition}` : ''}
                      </td>
                      <td className="py-1.5 pr-3 text-neutral-400">
                        {item.ships_from ?? '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-neutral-400">
                        {item.price_value ?? '—'} {item.price_currency ?? ''}
                      </td>
                      <td className="py-1.5 pr-3 text-neutral-600">{item.source}</td>
                      <td className="py-1.5 pr-3">
                        <a
                          href={`https://www.discogs.com/sell/item/${item.listing_id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700"
                        >
                          check live ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
