import { useCallback, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CancelledError,
  CollectorError,
  collectOffers,
  collectorHealth,
  collectorLogin,
  getReleaseListings,
  readReleaseStats,
  refreshReleaseStats,
  removeFromWantlist,
  type CollectResult,
  type ReleaseStatRow,
} from '../../lib/api'
import { finishTask, startTask, updateTask, withProgress } from '../../lib/progress'

/**
 * The Wants screen's moving parts, taken out of a 453-line component.
 *
 * Six concerns used to share one file and one `error` string, so a failed stats
 * run would erase the record of a failed bulk collect.
 */

// ------------------------------------------------------------- market stats

export interface MarketStats {
  stats: Record<number, ReleaseStatRow>
  missing: number[]
  stale: number[]
  isPending: boolean
  error: unknown
  refreshing: boolean
  failures: Array<{ releaseId: number; message: string }>
  refresh: (options?: { onlyStale?: boolean }) => Promise<void>
  cancel: () => void
}

/**
 * Copies for sale and lowest price, read from the local cache and refreshed on
 * demand.
 *
 * The read costs nothing, so opening this tab is instant and the numbers survive
 * a reload — previously they lived in component state and a page refresh threw
 * away three minutes of rate-limited fetching.
 */
export function useMarketStats(releaseIds: number[]): MarketStats {
  const queryClient = useQueryClient()
  const key = useMemo(() => [...releaseIds].sort((a, b) => a - b).join(','), [releaseIds])

  const query = useQuery({
    queryKey: ['release-stats', key],
    queryFn: ({ signal }) => readReleaseStats(releaseIds, signal),
    enabled: releaseIds.length > 0,
    // A local database read; there is nothing to gain from holding it stale.
    staleTime: 0,
  })

  const [refreshing, setRefreshing] = useState(false)
  const [failures, setFailures] = useState<Array<{ releaseId: number; message: string }>>([])
  const controller = useRef<AbortController | null>(null)
  const staleIds = query.data?.stale

  const cancel = useCallback(() => controller.current?.abort(), [])

  const refresh = useCallback(
    async (options: { onlyStale?: boolean } = {}) => {
      if (releaseIds.length === 0) return

      const ids = options.onlyStale ? (staleIds ?? []) : releaseIds
      if (ids.length === 0) return

      const abort = new AbortController()
      controller.current = abort
      setRefreshing(true)
      setFailures([])

      const taskId = 'market-stats'
      startTask({
        id: taskId,
        kind: 'market-stats',
        label: 'Pricing your wants',
        total: ids.length,
        cancel: () => abort.abort(),
      })

      let done = 0
      try {
        // Batched and resumable: the server fetches a slice, we loop. Cancelling
        // stops at a batch boundary rather than all-or-nothing.
        for (;;) {
          const result = await refreshReleaseStats(ids, { limit: 20 }, abort.signal)
          done += result.fetched.length
          if (result.failed.length > 0) {
            setFailures((prev) => [
              ...prev,
              ...result.failed.map((f) => ({ releaseId: f.releaseId, message: f.message })),
            ])
          }
          updateTask(taskId, {
            loaded: done,
            detail: `${result.remaining} left · about ${Math.ceil(result.remaining * 1.1)}s`,
          })
          await queryClient.invalidateQueries({ queryKey: ['release-stats', key] })
          if (result.remaining === 0 || abort.signal.aborted) break
        }
      } catch (error: unknown) {
        // A cancel is the user's decision, not a failure to report.
        if (!(error instanceof CancelledError)) {
          setFailures((prev) => [
            ...prev,
            { releaseId: 0, message: error instanceof Error ? error.message : String(error) },
          ])
        }
      } finally {
        finishTask(taskId)
        setRefreshing(false)
        controller.current = null
      }
    },
    [releaseIds, staleIds, queryClient, key],
  )

  return {
    stats: query.data?.stats ?? {},
    missing: query.data?.missing ?? [],
    stale: query.data?.stale ?? [],
    isPending: query.isPending,
    error: query.error,
    refreshing,
    failures,
    refresh,
    cancel,
  }
}

// ---------------------------------------------------------------- collector

export interface BulkProgress {
  total: number
  done: number
  currentTitle: string
  collected: number
  failures: Array<{ title: string; message: string }>
  finished: boolean
}

/** How long a collect can honestly take, from the collector's own config. */
export function collectBound(maxPages: number, pageDelayMs: number): string {
  const seconds = Math.ceil((maxPages * (pageDelayMs + 1500)) / 1000)
  return `up to ~${seconds}s — ${maxPages} pages max, ${(pageDelayMs / 1000).toFixed(1)}s apart`
}

export function describeResult(result: CollectResult): string {
  const pages = result.pagesFetched === 1 ? 'page' : 'pages'
  return (
    `${result.listings} offers from ${result.sellers} sellers across ${result.pagesFetched} ${pages}` +
    (result.truncated ? ' — more pages exist than the page cap allows' : '') +
    (result.mode === 'visible' ? ' — a visible window was needed for a challenge' : '')
  )
}

export function useCollector() {
  const queryClient = useQueryClient()

  const health = useQuery({
    queryKey: ['collector-health'],
    queryFn: collectorHealth,
    retry: false,
    refetchInterval: 20_000,
  })

  const [collecting, setCollecting] = useState<number | null>(null)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bulk, setBulk] = useState<BulkProgress | null>(null)
  // A ref, not state: the running loop must observe a stop request immediately.
  const stopRequested = useRef(false)

  const up = health.data?.ok === true
  const bound = health.data?.maxPages
    ? collectBound(health.data.maxPages, health.data.pageDelayMs)
    : null
  // No live browser means the next collect pays a full Chrome launch.
  const coldStart = up && health.data?.browserMode === null

  const login = useMutation({
    mutationFn: collectorLogin,
    onSuccess: (result) => {
      setNeedsLogin(!result.loggedIn)
      setNote(result.loggedIn ? 'The collector is logged in.' : null)
    },
    onError: (e: Error) => setError(e.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['collector-health'] }),
  })

  /** One release. Shared by the per-row button and the bulk run. */
  const collectOne = useCallback(
    async (releaseId: number, label: string): Promise<CollectResult> => {
      setCollecting(releaseId)
      try {
        // Indeterminate on purpose: the collector holds the request open for the
        // whole scrape and reports nothing until it is done, so a page counter
        // here would be invented. The bound and the elapsed time are honest.
        return await withProgress(
          {
            id: `collect:${releaseId}`,
            kind: 'collect',
            label: `Collecting offers for ${label}`,
            total: null,
          },
          async (report) => {
            report(0, null, coldStart ? 'First run — starting Chrome takes longer' : (bound ?? ''))
            const result = await collectOffers(releaseId)
            await queryClient.invalidateQueries({ queryKey: ['listings', releaseId] })
            await queryClient.invalidateQueries({ queryKey: ['slips'] })
            setNeedsLogin(false)
            return result
          },
        )
      } finally {
        setCollecting(null)
      }
    },
    [queryClient, bound, coldStart],
  )

  const collect = useCallback(
    async (releaseId: number, label: string): Promise<void> => {
      setNote(null)
      setError(null)
      try {
        setNote(describeResult(await collectOne(releaseId, label)))
      } catch (e: unknown) {
        if (e instanceof CollectorError) setNeedsLogin(e.needsLogin)
        setError(e instanceof Error ? e.message : String(e))
      }
    },
    [collectOne],
  )

  /**
   * Collect several, one after another.
   *
   * Sequential by design: the collector accepts one job at a time, and firing
   * these in parallel would only multiply the request rate against Discogs.
   */
  const collectMany = useCallback(
    async (queue: Array<{ id: number; title: string }>): Promise<void> => {
      if (queue.length === 0) return

      setError(null)
      setNote(null)
      stopRequested.current = false
      setBulk({
        total: queue.length,
        done: 0,
        currentTitle: '',
        collected: 0,
        failures: [],
        finished: false,
      })

      for (const item of queue) {
        if (stopRequested.current) break
        setBulk((prev) => (prev ? { ...prev, currentTitle: item.title } : prev))

        try {
          const result = await collectOne(item.id, item.title)
          setBulk((prev) =>
            prev
              ? { ...prev, done: prev.done + 1, collected: prev.collected + result.listings }
              : prev,
          )
        } catch (e: unknown) {
          if (e instanceof CollectorError && e.needsLogin) setNeedsLogin(true)
          const message = e instanceof Error ? e.message : String(e)
          setBulk((prev) =>
            prev
              ? {
                  ...prev,
                  done: prev.done + 1,
                  failures: [...prev.failures, { title: item.title, message }],
                }
              : prev,
          )
          // A collector that is down or logged out fails for every release;
          // stop rather than hammering it once per want.
          if (e instanceof CollectorError && (e.status === 0 || e.needsLogin)) break
        }
      }

      setBulk((prev) => (prev ? { ...prev, currentTitle: '', finished: true } : prev))
    },
    [collectOne],
  )

  return {
    health,
    up,
    bound,
    coldStart,
    needsLogin: needsLogin || health.data?.loggedIn === false,
    busy: health.data?.busy === true,
    note,
    error,
    setError,
    collecting,
    collect,
    collectMany,
    bulk,
    isBulkRunning: bulk !== null && !bulk.finished,
    requestStop: () => {
      stopRequested.current = true
    },
    login,
  }
}

// ------------------------------------------------------------ row selection

export function useRowSelection(allIds: readonly number[]) {
  const [selected, setSelected] = useState<Set<number>>(new Set())

  return {
    selected,
    isAll: allIds.length > 0 && selected.size === allIds.length,
    // Partial selection needs its own visual state, which a plain checked
    // boolean cannot express.
    isIndeterminate: selected.size > 0 && selected.size < allIds.length,
    toggle: (id: number) =>
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    toggleAll: () =>
      setSelected((prev) => (prev.size === allIds.length ? new Set() : new Set(allIds))),
    clear: () => setSelected(new Set()),
  }
}

// -------------------------------------------------------------------- offers

/** Cached offers for one release, keyed so Desk and Wants share the fetch. */
export function useOffers(releaseId: number | null) {
  return useQuery({
    queryKey: ['listings', releaseId],
    queryFn: () => getReleaseListings(releaseId as number),
    enabled: releaseId !== null,
  })
}

export function useRemoveWant(username: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (releaseId: number) => removeFromWantlist(username as string, releaseId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['wantlist', username] }),
  })
}
