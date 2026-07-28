import { useMemo, useState } from 'react'
import { useSlips, useWantlist } from '../lib/hooks'
import { freshness } from '../lib/age'
import type { SellerBasket } from '../lib/api'
import { EmptyState, Field, QueryError, SectionHeader, Select, Skeleton, Toolbar } from '../ui'
import Slip from '../components/Slip'

/**
 * Every shop holding more than one of your wants.
 *
 * Desk shows the best four and links here, because a landing page needs an
 * editorial answer and this needs a complete one.
 */

type SortKey = 'savings' | 'wants' | 'landed' | 'freshness'

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: 'savings', label: 'Biggest saving' },
  { key: 'wants', label: 'Most of my wants' },
  { key: 'landed', label: 'Cheapest box' },
  { key: 'freshness', label: 'Most recently synced' },
]

/** Null money always sorts last, never as if it were zero. */
function byNumberDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return b - a
}

function sortBaskets(baskets: readonly SellerBasket[], key: SortKey): SellerBasket[] {
  const copy = [...baskets]
  switch (key) {
    case 'wants':
      return copy.sort((a, b) => b.wantCount - a.wantCount)
    case 'landed':
      return copy.sort((a, b) => byNumberDesc(b.landedTotal, a.landedTotal))
    case 'freshness':
      return copy.sort((a, b) => b.newestSyncedAt.localeCompare(a.newestSyncedAt))
    case 'savings':
    default:
      return copy.sort((a, b) => byNumberDesc(a.savings, b.savings))
  }
}

export default function Slips() {
  const wantlist = useWantlist()
  const releaseIds = (wantlist.data ?? []).map((entry) => entry.id)
  const slips = useSlips(releaseIds)

  const [sort, setSort] = useState<SortKey>('savings')
  const [hideStale, setHideStale] = useState(false)

  const baskets = useMemo(() => {
    const all = slips.data?.sellers ?? []
    const kept = hideStale
      ? all.filter((basket) => freshness(basket.oldestSyncedAt, 'slip') !== 'stale')
      : all
    return sortBaskets(kept, sort)
  }, [slips.data, sort, hideStale])

  if (wantlist.isError || slips.isError) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Slips" />
        {wantlist.isError ? (
          <QueryError
            error={wantlist.error}
            what="your wantlist"
            onRetry={() => void wantlist.refetch()}
          />
        ) : (
          <QueryError error={slips.error} what="the shops" onRetry={() => void slips.refetch()} />
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <SectionHeader title="Slips" count={`${baskets.length} shops`} />

      <Toolbar
        left={
          <Field label="Order by">
            {(id) => (
              <Select id={id} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                {SORTS.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        }
        right={
          <label className="text-chalk-muted flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={hideStale}
              onChange={(e) => setHideStale(e.target.checked)}
            />
            Hide shops synced over a week ago
          </label>
        }
      />

      {wantlist.isPending || (slips.isPending && releaseIds.length > 0) ? (
        <Skeleton className="max-w-slip h-64 w-full" />
      ) : baskets.length === 0 ? (
        <EmptyState
          title="Nothing to show"
          body={
            hideStale
              ? 'Every shop holding two of your wants was synced over a week ago. Clear the filter to see them anyway.'
              : 'No shop in your cache holds two or more of your wants yet.'
          }
        />
      ) : (
        <div className="flex flex-wrap gap-4">
          {baskets.map((basket) => (
            <Slip key={basket.seller} basket={basket} />
          ))}
        </div>
      )}
    </div>
  )
}
