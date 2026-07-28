import { fetchPage } from './browser'
import { ChallengedError, NeedsLoginError } from './collect'
import { BROWSER_MODE, FALLBACK_VISIBLE } from './config'
import { makeFramable } from './embed-html'
import { embedUrl, waitSelectorFor, type EmbedTarget } from './embed-target'

/**
 * Render one Discogs page for display inside the app.
 *
 * The sibling of collect.ts: same browser, same login, same challenge handling — but
 * where that one parses a page into listings and throws the markup away, this one
 * keeps the markup and throws the parsing away.
 */

/** A render costs a real browser navigation, so remember it for a little while. */
const CACHE_TTL_MS = 10 * 60 * 1000
/** Enough to flip between a handful of candidates; not a page store. */
const CACHE_LIMIT = 20

export class EmbedTimeoutError extends Error {
  readonly timedOut = true
  constructor() {
    super('Discogs took too long to render that page')
    this.name = 'EmbedTimeoutError'
  }
}

export interface RenderedEmbed {
  html: string
  /** The URL that was actually rendered, after any redirect. */
  url: string
  /** True when this came from the cache and no browser was involved. */
  cached: boolean
}

interface CacheEntry {
  html: string
  url: string
  at: number
}

const cache = new Map<string, CacheEntry>()

function cacheKey(target: EmbedTarget, id: number): string {
  return `${target}:${id}`
}

function readCache(key: string): CacheEntry | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return entry
}

function writeCache(key: string, entry: CacheEntry): void {
  // A Map iterates in insertion order, so the first key is the oldest.
  if (cache.size >= CACHE_LIMIT && !cache.has(key)) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  cache.set(key, entry)
}

/** Only used by the tests, which must not inherit another case's cache. */
export function clearEmbedCache(): void {
  cache.clear()
}

function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'TimeoutError' || /timeout/i.test(error.message)
}

/**
 * Fetch a page, retrying in a visible window if the quiet one is blocked.
 *
 * The same reasoning as collect.ts:51-73 — a Cloudflare challenge is solvable by a
 * human and by nobody else, so the window has to appear, but only when it is
 * genuinely needed.
 */
async function fetchWithFallback(
  url: string,
  waitFor: string | null,
): Promise<{ html: string; url: string }> {
  const first = await fetchPage(url, waitFor, BROWSER_MODE)
  if (first.status === 'ok') return { html: first.html, url: first.url }

  if (BROWSER_MODE === 'visible' || !FALLBACK_VISIBLE) {
    if (first.status === 'login') throw new NeedsLoginError()
    throw new ChallengedError()
  }

  const second = await fetchPage(url, waitFor, 'visible')
  if (second.status === 'login') throw new NeedsLoginError()
  if (second.status === 'challenge') throw new ChallengedError()
  return { html: second.html, url: second.url }
}

export async function renderEmbed(target: EmbedTarget, id: number): Promise<RenderedEmbed> {
  // embedUrl validates both the target and the id, and throws if either is not one
  // of the shapes this app is willing to render.
  const url = embedUrl(target, id)

  const key = cacheKey(target, id)
  const hit = readCache(key)
  if (hit) return { html: hit.html, url: hit.url, cached: true }

  let fetched: { html: string; url: string }
  try {
    fetched = await fetchWithFallback(url, waitSelectorFor(target))
  } catch (error: unknown) {
    // A timeout is the one failure the user can simply retry, so name it apart from
    // the login and challenge cases, which need them to do something first.
    if (isTimeout(error)) throw new EmbedTimeoutError()
    throw error
  }

  const html = makeFramable(fetched.html)
  writeCache(key, { html, url: fetched.url, at: Date.now() })
  return { html, url: fetched.url, cached: false }
}
