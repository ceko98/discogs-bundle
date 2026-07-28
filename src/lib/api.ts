/**
 * Client gateway to the Worker. Discogs itself allows CORS and a plain personal
 * token needs no signing, so the browser *could* call it directly — the worker
 * stays in the loop anyway so the token lives only in the login Keychain, never
 * in page JavaScript, and so the path allowlist keeps limiting blast radius.
 */

import { acquire, observeRate } from './rate'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * The user changed their mind. Distinct from ApiError on purpose: stopping a
 * three-minute walk yourself is not a failure, and must not be rendered as one.
 */
export class CancelledError extends Error {
  constructor(message = 'cancelled') {
    super(message)
    this.name = 'CancelledError'
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    })
  } catch (error: unknown) {
    // fetch rejects with an AbortError when a signal fires. Translate it once,
    // here, so no caller has to know what shape an abort arrives in.
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new CancelledError()
    }
    throw error
  }

  const text = await res.text()
  const body = text ? JSON.parse(text) : null

  if (!res.ok) {
    throw new ApiError(res.status, body?.error ?? body?.message ?? res.statusText)
  }

  // Every route that spends the Discogs allowance echoes these back, not just
  // the proxy — so the bucket sees inventory syncs too, which it used to miss.
  const header = (name: string): number | null => {
    const value = res.headers.get(name)
    return value === null ? null : Number(value)
  }
  observeRate(header('X-Discogs-Ratelimit'), header('X-Discogs-Ratelimit-Remaining'))

  return body as T
}

// ---------------------------------------------------------------- session

export interface Me {
  discogs: { username: string } | null
}

export const getMe = (): Promise<Me> => request<Me>('/api/me')

export const getHealth = (): Promise<{
  ok: boolean
  tokenConfigured: boolean
  ingestConfigured: boolean
}> => request('/api/health')

// ---------------------------------------------------------------- discogs

interface Paginated<T> {
  pagination: { page: number; pages: number; items: number }
  wants?: T[]
  releases?: T[]
  results?: T[]
}

export interface BasicInformation {
  id: number
  title: string
  year?: number
  thumb?: string
  cover_image?: string
  formats?: Array<{ name: string; descriptions?: string[] }>
  artists?: Array<{ name: string }>
  labels?: Array<{ name: string; catno?: string }>
}

export interface WantlistEntry {
  id: number
  basic_information: BasicInformation
}

const dg = <T>(path: string, init?: RequestInit): Promise<T> => request<T>(`/api/dg${path}`, init)

/**
 * Walks every page sequentially. Deliberately not parallel: Discogs rate-limits
 * by IP over a 60-second moving window, and bursts only earn 429s.
 */
async function paginate<T>(
  buildPath: (page: number) => string,
  pick: (page: Paginated<T>) => T[] | undefined,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<T[]> {
  const out: T[] = []
  let page = 1
  let pages = 1

  do {
    // Checked per page rather than only inside fetch, so cancelling a 40-page
    // walk stops at the next page boundary instead of finishing the walk.
    signal?.throwIfAborted()
    await acquire({ ...(signal ? { signal } : {}) })
    const data = await dg<Paginated<T>>(buildPath(page), { signal })
    pages = data.pagination?.pages ?? 1
    out.push(...(pick(data) ?? []))
    onProgress?.(out.length, data.pagination?.items ?? out.length)
    page++
  } while (page <= pages)

  return out
}

export const getWantlist = (
  username: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<WantlistEntry[]> =>
  paginate<WantlistEntry>(
    (page) => `/users/${encodeURIComponent(username)}/wants?per_page=100&page=${page}`,
    (p) => p.wants,
    onProgress,
    signal,
  )

export const getCollection = (
  username: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<WantlistEntry[]> =>
  paginate<WantlistEntry>(
    (page) =>
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases` +
      `?per_page=100&page=${page}`,
    (p) => p.releases,
    onProgress,
    signal,
  )

export interface SearchResult {
  id: number
  title: string
  year?: string | number
  country?: string
  format?: string[]
  label?: string[]
  catno?: string
  barcode?: string[]
  thumb?: string
  cover_image?: string
  community?: { have?: number; want?: number }
  uri?: string
}

export async function searchReleases(
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  await acquire({ ...(signal ? { signal } : {}) })
  const qs = new URLSearchParams(params).toString()
  const data = await dg<{ results?: SearchResult[] }>(`/database/search?${qs}`, { signal })
  return data.results ?? []
}

export interface MarketplaceStats {
  num_for_sale?: number
  lowest_price?: { value?: number; currency?: string } | null
  blocked_from_sale?: boolean
}

export async function getMarketplaceStats(
  releaseId: number,
  signal?: AbortSignal,
): Promise<MarketplaceStats> {
  await acquire({ ...(signal ? { signal } : {}) })
  return dg<MarketplaceStats>(`/marketplace/stats/${releaseId}`, { signal })
}

export interface ReleaseTrack {
  position?: string
  title?: string
  duration?: string
  type_?: string
}

/**
 * One edition, in full.
 *
 * Everything here comes from `/releases/:id`, which the proxy already allow-listed
 * but the app never read — a search result carries a thin summary, and the tracklist,
 * the format descriptions and the notes only exist on the release itself.
 */
export interface ReleaseDetail {
  id: number
  title: string
  year?: number
  country?: string
  /** Discogs' own string — 'YYYY-MM-DD' or just 'YYYY'. Displayed, never parsed. */
  released?: string
  released_formatted?: string
  notes?: string
  formats?: Array<{ name: string; qty?: string; descriptions?: string[] }>
  labels?: Array<{ name: string; catno?: string }>
  images?: Array<{ uri?: string; uri150?: string }>
  tracklist?: ReleaseTrack[]
  community?: { have?: number; want?: number }
  master_id?: number
  uri?: string
}

export async function getRelease(releaseId: number, signal?: AbortSignal): Promise<ReleaseDetail> {
  await acquire({ ...(signal ? { signal } : {}) })
  return dg<ReleaseDetail>(`/releases/${releaseId}`, { signal })
}

export interface MasterVersion {
  id: number
  title?: string
  format?: string
  label?: string
  catno?: string
  country?: string
  released?: string
  thumb?: string
}

/** Every CD pressing of a master, for weighing an edition against its siblings. */
export async function getMasterVersions(
  masterId: number,
  signal?: AbortSignal,
): Promise<MasterVersion[]> {
  await acquire({ ...(signal ? { signal } : {}) })
  const data = await dg<{ versions?: MasterVersion[] }>(
    `/masters/${masterId}/versions?format=CD&per_page=100`,
    { signal },
  )
  return data.versions ?? []
}

export const addToWantlist = (username: string, releaseId: number, notes?: string) =>
  dg(`/users/${encodeURIComponent(username)}/wants/${releaseId}`, {
    method: 'PUT',
    body: JSON.stringify(notes ? { notes } : {}),
  })

export const removeFromWantlist = (username: string, releaseId: number) =>
  dg(`/users/${encodeURIComponent(username)}/wants/${releaseId}`, { method: 'DELETE' })

// ---------------------------------------------------------------- sellers

export interface TrackedSeller {
  username: string
  /** Where their records ship from, derived from the listings themselves. */
  country: string | null
  tracked: number
  /** Moves during a sync, so it is not proof the inventory was walked. */
  last_synced_at: string | null
  /** Stamped only when a walk finished. This is the honest freshness signal. */
  last_full_sync_at: string | null
  /** Seen in a scrape, which is weaker than having been synced. */
  last_seen_at: string | null
  item_count: number | null
  cached_listings: number
}

export const getSellers = (): Promise<{ sellers: TrackedSeller[] }> => request('/api/sellers')

export const trackSeller = (username: string) =>
  request('/api/sellers', { method: 'POST', body: JSON.stringify({ username }) })

export const untrackSeller = (username: string) =>
  request(`/api/sellers/${encodeURIComponent(username)}`, { method: 'DELETE' })

export interface SyncResult {
  username: string
  written: number
  lastPage: number
  totalPages: number
  done: boolean
  nextPage: number | null
}

export const syncSellerChunk = (username: string, page: number): Promise<SyncResult> =>
  request(`/api/sellers/${encodeURIComponent(username)}/sync?page=${page}`, {
    method: 'POST',
  })

/** Drives the chunked sync to completion, one request per chunk. */
export async function syncSeller(
  username: string,
  onProgress?: (r: SyncResult) => void,
): Promise<number> {
  let page = 1
  let total = 0
  for (;;) {
    const result = await syncSellerChunk(username, page)
    total += result.written
    onProgress?.(result)
    if (result.done || result.nextPage === null) break
    page = result.nextPage
  }
  return total
}

export interface SellerBasketItem {
  listing_id: number
  release_id: number
  title: string | null
  price_value: number | null
  price_currency: string | null
  shipping_value: number | null
  condition: string | null
  sleeve_condition: string | null
  ships_from: string | null
  uri: string | null
  source: string
  synced_at: string
  /** Counts toward the totals; other copies of the same release do not. */
  chosen: boolean
}

/** How much of the one-shipping-fee estimate is actually known. */
export type ShippingBasis = 'max-quote' | 'partial' | 'unknown'

/**
 * One shop's basket. Every money field is nullable, and null means "cannot be
 * worked out" rather than zero — see worker/lib/basket.ts for why.
 */
export interface SellerBasket {
  seller: string
  /** Distinct wanted releases. Not the number of listings. */
  wantCount: number
  listingCount: number
  currency: string | null
  currencies: string[]
  mixedCurrency: boolean
  missingPrice: number
  itemsSubtotal: number | null
  shippingOnce: number | null
  shippingSeparate: number | null
  shippingBasis: ShippingBasis
  shippingKnownFor: number
  landedTotal: number | null
  separatelyTotal: number | null
  savings: number | null
  oldestSyncedAt: string
  newestSyncedAt: string
  items: SellerBasketItem[]
}

export interface CacheStats {
  sellers: number
  listings: number
  oldestSyncedAt: string | null
  newestSyncedAt: string | null
}

export interface IntersectResult {
  sellers: SellerBasket[]
  matchedListings: number
  wantsCovered: number
  wantsRequested: number
  sellersConsidered: number
  cacheStats: CacheStats | null
}

// --------------------------------------------------------- market aggregates

export interface ReleaseStatRow {
  release_id: number
  num_for_sale: number | null
  lowest_price: number | null
  currency: string | null
  /** 1 when Discogs blocks sales, which is not the same as nobody selling. */
  blocked_from_sale: number
  fetched_at: string
}

export interface StatsReadResult {
  stats: Record<number, ReleaseStatRow>
  missing: number[]
  stale: number[]
}

/** Local cache only — no network, so this is free and instant. */
export const readReleaseStats = (
  releaseIds: number[],
  signal?: AbortSignal,
): Promise<StatsReadResult> =>
  request('/api/stats/read', {
    method: 'POST',
    body: JSON.stringify({ releaseIds }),
    signal,
  })

export interface StatsRefreshResult {
  fetched: ReleaseStatRow[]
  failed: Array<{ releaseId: number; status: number; message: string }>
  /** Still outstanding after this batch; loop while it is above zero. */
  remaining: number
}

export const refreshReleaseStats = (
  releaseIds: number[],
  options: { limit?: number; maxAgeHours?: number } = {},
  signal?: AbortSignal,
): Promise<StatsRefreshResult> =>
  request('/api/stats/refresh', {
    method: 'POST',
    body: JSON.stringify({ releaseIds, ...options }),
    signal,
  })

export const intersectWantlist = (
  releaseIds: number[],
  signal?: AbortSignal,
): Promise<IntersectResult> =>
  request('/api/sellers/intersect', {
    method: 'POST',
    body: JSON.stringify({ releaseIds }),
    signal,
  })

// ---------------------------------------------------------------- listings

export interface CachedListing {
  listing_id: number
  seller: string
  release_id: number
  title: string | null
  price_value: number | null
  price_currency: string | null
  shipping_value: number | null
  condition: string | null
  sleeve_condition: string | null
  ships_from: string | null
  uri: string | null
  source: string
  synced_at: string
}

export const getReleaseListings = (
  releaseId: number,
): Promise<{ releaseId: number; listings: CachedListing[]; syncedAt: string | null }> =>
  request(`/api/listings/release/${releaseId}`)

// ---------------------------------------------------------------- collector

/**
 * The offer collector is a separate local process driving a real browser —
 * Discogs removed the per-release listings endpoint and challenges plain server
 * fetches. Vite proxies /collector to it, so this stays same-origin.
 */

export class CollectorError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly needsLogin = false,
    readonly blocked = false,
  ) {
    super(message)
    this.name = 'CollectorError'
  }
}

async function collector<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/collector${path}`, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : {},
    })
  } catch {
    throw new CollectorError(0, 'the app stopped answering — check the terminal running `crate`')
  }

  const text = await res.text()
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}

  if (!res.ok) {
    throw new CollectorError(
      res.status,
      String(body['error'] ?? res.statusText),
      body['needsLogin'] === true,
      body['blocked'] === true,
    )
  }
  return body as T
}

/**
 * `hidden` is a real browser parked off-screen — the default, because true
 * `headless` is refused by Discogs' Cloudflare challenge.
 */
export type BrowserMode = 'hidden' | 'visible' | 'headless'

export interface CollectorHealth {
  ok: boolean
  loggedIn: boolean
  busy: boolean
  profileDir: string
  maxPages: number
  pageDelayMs: number
  /** Configured mode; browserMode is the live browser's mode, null if none runs. */
  mode: BrowserMode
  browserMode: BrowserMode | null
}

export const collectorHealth = (): Promise<CollectorHealth> => collector('/health')

export const collectorLogin = (): Promise<{ loggedIn: boolean }> =>
  collector('/login', { method: 'POST' })

export interface CollectResult {
  releaseId: number
  pagesFetched: number
  pagesAvailable: number
  itemCount: number | null
  listings: number
  sellers: number
  truncated: boolean
  /** Mode the run ended in — 'visible' means a challenge needed your eyes. */
  mode: BrowserMode
}

export const collectOffers = (releaseId: number): Promise<CollectResult> =>
  collector('/collect', { method: 'POST', body: JSON.stringify({ releaseId }) })

/** The three Discogs pages the collector will render for framing. */
export type EmbedTarget = 'release' | 'marketplace' | 'versions'

/**
 * Where the iframe points.
 *
 * A URL rather than a fetch, because the iframe does the loading itself — which is
 * also what makes the document same-origin, and therefore framable at all. `versions`
 * takes a master id; the other two take a release id.
 */
export const embedPageUrl = (target: EmbedTarget, id: number): string =>
  `/collector/embed?target=${target}&id=${id}`
