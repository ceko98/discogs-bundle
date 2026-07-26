import { fetchSellPage, sleep } from './browser'
import {
  BROWSER_MODE,
  FALLBACK_VISIBLE,
  MAX_PAGES,
  PAGE_DELAY_MS,
  type BrowserMode,
} from './config'
import { ingestListings } from './ingest'
import { parseSellPage, type ScrapedListing } from './parse'

/**
 * One release, on demand.
 *
 * Deliberately not a crawler: one release per request, one page at a time, a
 * delay between pages, and a hard page cap. This is a personal tool checking
 * offers for records you already chose to want.
 */

export class NeedsLoginError extends Error {
  readonly needsLogin = true
  constructor() {
    super('Discogs asked the collector browser to log in')
    this.name = 'NeedsLoginError'
  }
}

export class ChallengedError extends Error {
  readonly blocked = true
  constructor() {
    super(
      'Discogs served a Cloudflare challenge — solve it in the collector browser window, then retry',
    )
    this.name = 'ChallengedError'
  }
}

export interface CollectResult {
  releaseId: number
  pagesFetched: number
  pagesAvailable: number
  itemCount: number | null
  listings: number
  sellers: number
  /** True when the release has more pages than the cap allows. */
  truncated: boolean
  /** The browser mode the run ended in — 'visible' means something needed you. */
  mode: BrowserMode
}

/**
 * Fetch one page, retrying in a visible window if Discogs blocks the quiet one.
 * A challenge is solvable by a human and by nobody else, so the window has to
 * appear — but only when it is actually needed.
 */
async function fetchPage(
  releaseId: number,
  page: number,
  mode: BrowserMode,
): Promise<{ html: string; mode: BrowserMode }> {
  const first = await fetchSellPage(releaseId, page, mode)
  if (first.status === 'ok') return { html: first.html, mode }

  if (mode === 'visible' || !FALLBACK_VISIBLE) {
    if (first.status === 'login') throw new NeedsLoginError()
    throw new ChallengedError()
  }

  const second = await fetchSellPage(releaseId, page, 'visible')
  if (second.status === 'login') throw new NeedsLoginError()
  if (second.status === 'challenge') throw new ChallengedError()
  return { html: second.html, mode: 'visible' }
}

export async function collectRelease(releaseId: number): Promise<CollectResult> {
  const byId = new Map<number, ScrapedListing>()
  let pagesAvailable = 1
  let itemCount: number | null = null
  let mode: BrowserMode = BROWSER_MODE
  let page = 1

  for (; page <= Math.min(pagesAvailable, MAX_PAGES); page++) {
    if (page > 1) await sleep(PAGE_DELAY_MS)

    const fetched = await fetchPage(releaseId, page, mode)
    // Once a visible window was needed, stay there for the rest of the run.
    mode = fetched.mode

    const parsed = parseSellPage(fetched.html, releaseId)
    pagesAvailable = parsed.pageCount
    itemCount = parsed.itemCount
    for (const listing of parsed.listings) byId.set(listing.listing_id, listing)

    // An empty page means we walked past the end, whatever pagination claimed.
    if (parsed.listings.length === 0) break
  }

  const listings = [...byId.values()]
  const summary = await ingestListings(listings)

  return {
    releaseId,
    pagesFetched: page - 1,
    pagesAvailable,
    itemCount,
    listings: summary.written,
    sellers: summary.sellers,
    truncated: pagesAvailable > MAX_PAGES,
    mode,
  }
}
