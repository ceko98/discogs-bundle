import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getSellers,
  syncSeller,
  trackSeller,
  untrackSeller,
  type SyncResult,
  type TrackedSeller,
} from '../lib/api'
import { exactTimestamp, formatAge, freshness } from '../lib/age'
import { formatCount } from '../lib/format'
import { useSlips, useWantlist } from '../lib/hooks'
import { finishTask, startTask, updateTask } from '../lib/progress'
import {
  Badge,
  Button,
  ConfirmButton,
  EmptyState,
  Field,
  LinkOut,
  QueryError,
  SectionHeader,
  Table,
  Td,
  TdNum,
  TextInput,
  Th,
  THead,
  Toolbar,
  Tr,
} from '../ui'

/**
 * The shops you watch, and how much of your wantlist each one covers.
 *
 * Discogs will not say who is selling a given release, so the question is
 * inverted: pick shops worth watching, cache what they hold, and intersect that
 * against the wantlist. This screen is therefore where the Desk gets its data,
 * which is why it now shows how many wants each shop actually holds rather than
 * only when it was last touched.
 */

/** How the freshness of a sync should read. */
function syncTone(seller: TrackedSeller): { tone: 'ok' | 'warn' | 'neutral'; label: string } {
  if (!seller.last_full_sync_at) {
    return seller.last_seen_at
      ? { tone: 'neutral', label: `seen ${formatAge(seller.last_seen_at)}` }
      : { tone: 'warn', label: 'never synced' }
  }
  const state = freshness(seller.last_full_sync_at, 'sellerSync')
  return {
    tone: state === 'stale' ? 'warn' : 'ok',
    label: formatAge(seller.last_full_sync_at),
  }
}

export default function Shops() {
  const queryClient = useQueryClient()
  const sellersQuery = useQuery({ queryKey: ['sellers'], queryFn: getSellers })

  // Read from the cache the Desk already filled, so this costs no new request.
  const wantlist = useWantlist()
  const slips = useSlips((wantlist.data ?? []).map((entry) => entry.id))

  const [name, setName] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sellers'] })

  const heldWants = useMemo(() => {
    const counts = new Map<string, number>()
    for (const basket of slips.data?.sellers ?? []) counts.set(basket.seller, basket.wantCount)
    return counts
  }, [slips.data])

  async function add(): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) return
    setError(null)
    try {
      await trackSeller(trimmed)
      setName('')
      await refresh()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function sync(shop: string): Promise<void> {
    setBusy(shop)
    setError(null)

    const taskId = `seller-sync:${shop}`
    startTask({ id: taskId, kind: 'seller-sync', label: `Syncing ${shop}`, total: null })

    try {
      await syncSeller(shop, (r: SyncResult) =>
        // Indeterminate until the first chunk reports how many pages there are.
        updateTask(taskId, {
          loaded: r.lastPage,
          total: r.totalPages,
          detail: `page ${r.lastPage} of ${r.totalPages} · ${formatCount(r.written)} cached`,
        }),
      )
      await refresh()
      await queryClient.invalidateQueries({ queryKey: ['slips'] })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      finishTask(taskId)
      setBusy(null)
    }
  }

  async function remove(shop: string): Promise<void> {
    setError(null)
    try {
      await untrackSeller(shop)
      await refresh()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  // Never a zero for a query that failed — and the heading stays, so a failed
  // screen is still a page with a title rather than a bare error box.
  if (sellersQuery.isError) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Shops" />
        <QueryError
          error={sellersQuery.error}
          what="your tracked shops"
          onRetry={() => void sellersQuery.refetch()}
        />
      </div>
    )
  }

  const sellers = [...(sellersQuery.data?.sellers ?? [])].sort(
    (a, b) => (heldWants.get(b.username) ?? 0) - (heldWants.get(a.username) ?? 0),
  )

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Shops"
        count={sellersQuery.isPending ? undefined : `${sellers.length} tracked`}
      />

      <Toolbar
        left={
          <Field label="Discogs seller username">
            {(id) => (
              <TextInput
                id={id}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void add()
                }}
                placeholder="e.g. a_record_shop"
                className="w-64"
              />
            )}
          </Field>
        }
        right={
          <Button variant="primary" onClick={() => void add()} disabled={!name.trim()}>
            Track shop
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-stamp-text text-xs">
          {error}
        </p>
      )}

      {sellers.length === 0 && !sellersQuery.isPending ? (
        <EmptyState
          title="No shops tracked yet"
          body="A shop is a Discogs seller whose stock Crate keeps a local copy of. That copy is the only thing the desk can search, so nothing appears there until at least one shop is synced. Start with shops you have bought from before, or ones in your own country where postage is cheap. A 5,000-item inventory takes roughly a minute at Discogs' 60 requests a minute."
        />
      ) : (
        <Table caption="Shops whose inventory Crate has cached" minWidth={820}>
          <THead>
            <Th>Shop</Th>
            <Th align="right">Holds</Th>
            <Th>Ships from</Th>
            <Th align="right">Inventory</Th>
            <Th align="right">Cached</Th>
            <Th>Last full sync</Th>
            <Th />
          </THead>
          <tbody>
            {sellers.map((seller) => {
              const held = heldWants.get(seller.username) ?? 0
              const sync_ = syncTone(seller)

              return (
                <Tr key={seller.username}>
                  <Td className="text-chalk">
                    <LinkOut
                      href={`https://www.discogs.com/seller/${encodeURIComponent(seller.username)}/profile`}
                      label={`${seller.username} on Discogs`}
                    >
                      {seller.username}
                    </LinkOut>
                    {!seller.tracked && (
                      <span className="ml-2">
                        <Badge tone="neutral">seen in a scrape</Badge>
                      </span>
                    )}
                  </Td>
                  <TdNum className={held > 1 ? 'text-sticker' : ''}>{held > 0 ? held : '—'}</TdNum>
                  <Td>{seller.country ?? '—'}</Td>
                  <TdNum>{formatCount(seller.item_count)}</TdNum>
                  <TdNum>{formatCount(seller.cached_listings)}</TdNum>
                  <Td title={exactTimestamp(seller.last_full_sync_at)}>
                    <Badge tone={sync_.tone}>{sync_.label}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void sync(seller.username)}
                      disabled={busy !== null}
                      loading={busy === seller.username}
                    >
                      {busy === seller.username ? 'Syncing…' : 'Sync inventory'}
                    </Button>
                    {/* Says what it destroys: untracking deletes every cached
                        listing for the shop, and nothing used to mention that. */}
                    <ConfirmButton
                      size="sm"
                      className="ml-2"
                      disabled={busy !== null}
                      armedLabel={`Delete ${formatCount(seller.cached_listings)} cached listings?`}
                      onConfirm={() => void remove(seller.username)}
                    >
                      Remove
                    </ConfirmButton>
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      )}

      <p className="text-chalk-faint max-w-prose text-xs">
        Syncing walks a shop&rsquo;s inventory through the official API and caches it locally. It is
        paced to Discogs&rsquo; 60 requests a minute, so a large shop takes about a minute.
      </p>
    </div>
  )
}
