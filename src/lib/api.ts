/**
 * Client gateway to the Worker. Discogs itself allows CORS and a plain personal
 * token needs no signing, so the browser *could* call it directly — the worker
 * stays in the loop anyway so the token lives only in .dev.vars, never in page
 * JavaScript, and so the path allowlist keeps limiting blast radius.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const rateLimit = { remaining: Number.POSITIVE_INFINITY }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })

  const text = await res.text()
  const body = text ? JSON.parse(text) : null

  if (!res.ok) {
    throw new ApiError(res.status, body?.error ?? body?.message ?? res.statusText)
  }

  const remaining = res.headers.get('X-Discogs-Ratelimit-Remaining')
  if (remaining !== null) rateLimit.remaining = Number(remaining)

  return body as T
}

/** Discogs allows 60 req/min. Back off before we get 429'd, not after. */
async function respectRateLimit(): Promise<void> {
  if (rateLimit.remaining <= 3) {
    await new Promise((r) => setTimeout(r, 2000))
    rateLimit.remaining = 10 // optimistic; the next response corrects it
  }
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

const dg = <T>(path: string, init?: RequestInit): Promise<T> =>
  request<T>(`/api/dg${path}`, init)

/**
 * Walks every page sequentially. Deliberately not parallel: Discogs rate-limits
 * by IP over a 60-second moving window, and bursts only earn 429s.
 */
async function paginate<T>(
  buildPath: (page: number) => string,
  pick: (page: Paginated<T>) => T[] | undefined,
  onProgress?: (loaded: number, total: number) => void,
): Promise<T[]> {
  const out: T[] = []
  let page = 1
  let pages = 1

  do {
    await respectRateLimit()
    const data = await dg<Paginated<T>>(buildPath(page))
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
): Promise<WantlistEntry[]> =>
  paginate<WantlistEntry>(
    (page) => `/users/${encodeURIComponent(username)}/wants?per_page=100&page=${page}`,
    (p) => p.wants,
    onProgress,
  )

export const getCollection = (
  username: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<WantlistEntry[]> =>
  paginate<WantlistEntry>(
    (page) =>
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases` +
      `?per_page=100&page=${page}`,
    (p) => p.releases,
    onProgress,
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
): Promise<SearchResult[]> {
  await respectRateLimit()
  const qs = new URLSearchParams(params).toString()
  const data = await dg<{ results?: SearchResult[] }>(`/database/search?${qs}`)
  return data.results ?? []
}

export interface MarketplaceStats {
  num_for_sale?: number
  lowest_price?: { value?: number; currency?: string } | null
  blocked_from_sale?: boolean
}

export async function getMarketplaceStats(
  releaseId: number,
): Promise<MarketplaceStats> {
  await respectRateLimit()
  return dg<MarketplaceStats>(`/marketplace/stats/${releaseId}`)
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
  country: string | null
  tracked: number
  last_synced_at: string | null
  item_count: number | null
  cached_listings: number
}

export const getSellers = (): Promise<{ sellers: TrackedSeller[] }> =>
  request('/api/sellers')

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
  condition: string | null
  sleeve_condition: string | null
  ships_from: string | null
  uri: string | null
  source: string
  synced_at: string
}

export interface SellerBasket {
  seller: string
  count: number
  subtotal: number
  currency: string | null
  lastSyncedAt: string
  items: SellerBasketItem[]
}

export const intersectWantlist = (
  releaseIds: number[],
): Promise<{ sellers: SellerBasket[]; matchedListings: number }> =>
  request('/api/sellers/intersect', {
    method: 'POST',
    body: JSON.stringify({ releaseIds }),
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
    throw new CollectorError(
      0,
      'the app stopped answering — check the terminal running `crate`',
    )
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
