import { Fragment, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CollectorError,
  collectOffers,
  collectorHealth,
  collectorLogin,
  getMarketplaceStats,
  getReleaseListings,
  removeFromWantlist,
  type CachedListing,
  type CollectResult,
  type MarketplaceStats,
} from '../lib/api'
import { useDiscogsUser, useWantlist } from '../lib/hooks'
import OffersTable from '../components/OffersTable'
import BulkCollectBar, { type BulkProgress } from '../components/BulkCollectBar'

/**
 * Your Discogs wantlist, plus the on-demand offer collector.
 *
 * Two questions, two mechanisms:
 *
 * - Aggregates (copies for sale, lowest price) come from the official API, one
 *   release at a time, because at 60 req/min a 200-item wantlist would stall.
 * - Actual per-seller offers do not exist in the API at all, so a separate local
 *   process drives a real browser. Opt-in, per release, on your click.
 */

interface OffersState {
  listings: CachedListing[]
  syncedAt: string | null
}

function describe(result: CollectResult): string {
  return (
    `${result.listings} offer(s) from ${result.sellers} seller(s) across ` +
    `${result.pagesFetched} page(s)` +
    (result.truncated ? ' — more pages exist than the page cap allows' : '') +
    (result.mode === 'visible' ? ' — a visible window was needed for a challenge' : '')
  )
}


export default function Wantlist() {
  const username = useDiscogsUser()
  const wantlist = useWantlist()
  const queryClient = useQueryClient()

  const [stats, setStats] = useState<Record<number, MarketplaceStats>>({})
  const [loadingStats, setLoadingStats] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [expanded, setExpanded] = useState<number | null>(null)
  const [offers, setOffers] = useState<Record<number, OffersState>>({})
  const [collecting, setCollecting] = useState<number | null>(null)
  const [collectorNote, setCollectorNote] = useState<string | null>(null)
  const [needsLogin, setNeedsLogin] = useState(false)

  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulk, setBulk] = useState<BulkProgress | null>(null)
  // A ref, not state: the running loop must observe a stop request immediately.
  const stopRequested = useRef(false)

  const health = useQuery({
    queryKey: ['collector-health'],
    queryFn: collectorHealth,
    retry: false,
    refetchInterval: 20_000,
  })

  const entries = wantlist.data ?? []
  const collectorUp = health.data?.ok === true
  const isBulkRunning = bulk !== null && !bulk.finished

  async function loadStats(): Promise<void> {
    setLoadingStats(true)
    setError(null)
    try {
      // Sequential on purpose — see the note at the top of this file.
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (!entry || stats[entry.id]) continue
        setProgress(`${i + 1} / ${entries.length}`)
        const s = await getMarketplaceStats(entry.id)
        setStats((prev) => ({ ...prev, [entry.id]: s }))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingStats(false)
      setProgress(null)
    }
  }

  /**
   * Re-fetch the wantlist from Discogs on demand. The market aggregates are
   * dropped with it: they were fetched for the old set of releases, and keeping
   * them would attach stale numbers to a list that just changed.
   */
  async function refresh(): Promise<void> {
    setError(null)
    setStats({})
    try {
      await wantlist.refetch()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function loadOffers(releaseId: number): Promise<void> {
    const cached = await getReleaseListings(releaseId)
    setOffers((prev) => ({
      ...prev,
      [releaseId]: { listings: cached.listings, syncedAt: cached.syncedAt },
    }))
  }

  async function toggleOffers(releaseId: number): Promise<void> {
    const next = expanded === releaseId ? null : releaseId
    setExpanded(next)
    if (next === null || offers[releaseId]) return
    try {
      await loadOffers(releaseId)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** One release. Shared by the per-row button and the bulk run. */
  async function collectOne(releaseId: number): Promise<CollectResult> {
    setCollecting(releaseId)
    try {
      const result = await collectOffers(releaseId)
      await loadOffers(releaseId)
      setNeedsLogin(false)
      // Bulk buy reads the same cache.
      await queryClient.invalidateQueries({ queryKey: ['bulk'] })
      return result
    } finally {
      setCollecting(null)
    }
  }

  async function collect(releaseId: number): Promise<void> {
    setCollectorNote(null)
    setError(null)
    try {
      const result = await collectOne(releaseId)
      setExpanded(releaseId)
      setCollectorNote(describe(result))
    } catch (e) {
      if (e instanceof CollectorError) setNeedsLogin(e.needsLogin)
      setError((e as Error).message)
    }
  }

  /**
   * Collect the selected releases one after another.
   *
   * Sequential by design: the collector accepts one job at a time, and firing
   * these in parallel would only multiply the request rate against Discogs.
   * Failures are recorded and the run continues — one bad release should not
   * abandon the rest.
   */
  async function collectSelected(): Promise<void> {
    const queue = entries.filter((e) => selected.has(e.id))
    if (queue.length === 0) return

    setError(null)
    setCollectorNote(null)
    stopRequested.current = false
    setBulk({
      total: queue.length,
      done: 0,
      currentTitle: '',
      collected: 0,
      failures: [],
      finished: false,
    })

    for (const entry of queue) {
      if (stopRequested.current) break
      const title = entry.basic_information.title
      setBulk((prev) => (prev ? { ...prev, currentTitle: title } : prev))

      try {
        const result = await collectOne(entry.id)
        setBulk((prev) =>
          prev
            ? { ...prev, done: prev.done + 1, collected: prev.collected + result.listings }
            : prev,
        )
      } catch (e) {
        if (e instanceof CollectorError && e.needsLogin) setNeedsLogin(true)
        const message = (e as Error).message
        setBulk((prev) =>
          prev
            ? {
                ...prev,
                done: prev.done + 1,
                failures: [...prev.failures, { title, message }],
              }
            : prev,
        )
        // A collector that is down or logged out will fail for every release;
        // stop rather than hammering it once per want.
        if (e instanceof CollectorError && (e.status === 0 || e.needsLogin)) break
      }
    }

    setBulk((prev) => (prev ? { ...prev, currentTitle: '', finished: true } : prev))
  }

  async function login(): Promise<void> {
    setError(null)
    try {
      const result = await collectorLogin()
      setNeedsLogin(!result.loggedIn)
      setCollectorNote(result.loggedIn ? 'collector is logged in' : null)
      await health.refetch()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  function toggleSelected(releaseId: number): void {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(releaseId)) next.delete(releaseId)
      else next.add(releaseId)
      return next
    })
  }

  function toggleAll(): void {
    setSelected((prev) =>
      prev.size === entries.length ? new Set() : new Set(entries.map((e) => e.id)),
    )
  }

  async function remove(releaseId: number): Promise<void> {
    if (!username) return
    try {
      await removeFromWantlist(username, releaseId)
      await queryClient.invalidateQueries({ queryKey: ['wantlist', username] })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!username) {
    return <p className="text-sm text-neutral-400">Set DISCOGS_TOKEN in .dev.vars.</p>
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-neutral-500">
          {wantlist.isFetching ? 'Loading wantlist…' : `${entries.length} wants`}
        </span>
        <button
          onClick={() => void refresh()}
          disabled={wantlist.isFetching}
          title="re-fetch the wantlist from Discogs"
          className="rounded bg-neutral-800 px-3 py-1.5 text-xs hover:bg-neutral-700 disabled:opacity-40"
        >
          {wantlist.isFetching ? 'Refreshing…' : 'Refresh wantlist'}
        </button>
        <button
          onClick={() => void loadStats()}
          disabled={loadingStats || entries.length === 0}
          className="rounded bg-neutral-800 px-3 py-1.5 text-xs hover:bg-neutral-700 disabled:opacity-40"
        >
          {loadingStats ? `Loading market stats ${progress ?? ''}` : 'Load market stats'}
        </button>
        <span className="text-xs text-neutral-600">
          Discogs exposes only copies-for-sale and lowest price per release.
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded border border-neutral-800 bg-neutral-900/40 px-3 py-2">
        {collectorUp ? (
          <span className="rounded bg-green-900/40 px-2 py-1 text-xs text-green-300">
            Collector up
            {health.data?.loggedIn ? ' · logged in' : ' · not logged in'}
            {health.data?.busy ? ' · busy' : ''}
          </span>
        ) : (
          <span className="rounded bg-amber-900/40 px-2 py-1 text-xs text-amber-300">
            Collector unavailable — it needs Google Chrome installed; run{' '}
            <code className="font-mono">crate doctor</code> to check
          </span>
        )}

        {collectorUp && (needsLogin || health.data?.loggedIn === false) && (
          <button
            onClick={() => void login()}
            className="rounded bg-blue-700 px-2 py-1 text-xs font-medium text-white hover:bg-blue-600"
          >
            Log in to Discogs in the collector browser
          </button>
        )}

        <span className="text-xs text-neutral-600">
          {
            {
              hidden: 'Browser runs off-screen; it appears only for a login or challenge.',
              visible: 'Browser window is visible (CRATE_BROWSER=visible).',
              headless: 'Headless — Discogs challenges this; expect fallbacks.',
            }[health.data?.mode ?? 'hidden']
          }
        </span>
      </div>

      <BulkCollectBar
        selectedCount={selected.size}
        running={isBulkRunning}
        canCollect={collectorUp}
        progress={bulk}
        onClearSelection={() => setSelected(new Set())}
        onCollect={() => void collectSelected()}
        onStop={() => {
          stopRequested.current = true
        }}
      />

      {collectorNote && <p className="text-xs text-green-400">{collectorNote}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="table-scroll">
        <table className="w-full min-w-[820px] text-left text-xs">
          <thead className="text-neutral-500">
            <tr>
              <th className="py-1 pr-2">
                <input
                  type="checkbox"
                  checked={entries.length > 0 && selected.size === entries.length}
                  onChange={toggleAll}
                  title="select all / none"
                  className="align-middle"
                />
              </th>
              <th className="py-1 pr-3">Release</th>
              <th className="py-1 pr-3">Year</th>
              <th className="py-1 pr-3">Format</th>
              <th className="py-1 pr-3">Label / cat#</th>
              <th className="py-1 pr-3">For sale</th>
              <th className="py-1 pr-3">Lowest</th>
              <th className="py-1 pr-3"></th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const info = entry.basic_information
              const s = stats[entry.id]
              const cached = offers[entry.id]
              const isOpen = expanded === entry.id

              return (
                <Fragment key={entry.id}>
                  <tr
                    className={`border-t border-neutral-800 ${
                      selected.has(entry.id) ? 'bg-neutral-900/60' : ''
                    }`}
                  >
                    <td className="py-1.5 pr-2">
                      <input
                        type="checkbox"
                        checked={selected.has(entry.id)}
                        onChange={() => toggleSelected(entry.id)}
                        className="align-middle"
                      />
                    </td>
                    <td className="py-1.5 pr-3">
                      <a
                        href={`https://www.discogs.com/release/${entry.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted hover:text-white"
                      >
                        {info.title}
                      </a>
                    </td>
                    <td className="py-1.5 pr-3 text-neutral-400">{info.year ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-neutral-400">
                      {(info.formats ?? []).map((f) => f.name).join(', ') || '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-neutral-400">
                      {info.labels?.[0]?.name} {info.labels?.[0]?.catno}
                    </td>
                    <td className="py-1.5 pr-3 text-neutral-400">
                      {s ? (s.num_for_sale ?? 0) : '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-neutral-400">
                      {s?.lowest_price
                        ? `${s.lowest_price.value ?? '?'} ${s.lowest_price.currency ?? ''}`
                        : '—'}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <button
                        onClick={() => void collect(entry.id)}
                        disabled={!collectorUp || collecting !== null || isBulkRunning}
                        className="mr-2 rounded bg-blue-800 px-2 py-1 hover:bg-blue-700 disabled:opacity-40"
                      >
                        {collecting === entry.id ? 'collecting…' : 'collect offers'}
                      </button>
                      <button
                        onClick={() => void toggleOffers(entry.id)}
                        className="mr-2 rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700"
                      >
                        {isOpen
                          ? 'hide'
                          : `offers${cached ? ` (${cached.listings.length})` : ''}`}
                      </button>
                      <a
                        href={`https://www.discogs.com/sell/release/${entry.id}`}
                        target="_blank"
                        rel="noreferrer"
                        title="open the live marketplace page"
                        className="mr-2 rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700"
                      >
                        ↗
                      </a>
                      <button
                        onClick={() => void remove(entry.id)}
                        className="rounded px-2 py-1 text-neutral-500 hover:bg-neutral-800 hover:text-red-400"
                      >
                        remove
                      </button>
                    </td>
                  </tr>

                  {isOpen && (
                    <tr className="bg-neutral-900/40">
                      <td colSpan={8} className="px-3">
                        <OffersTable
                          listings={cached?.listings ?? []}
                          syncedAt={cached?.syncedAt ?? null}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
