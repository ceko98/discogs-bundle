import { discogsAuthHeader } from './auth-header'
// Type-only: these routes still know nothing about how the database is
// implemented. server/ supplies a node:sqlite adapter shaped like D1.
import type { D1Like } from '../server/d1-sqlite'

export interface Env {
  DB: D1Like
  /** Discogs personal access token. Read from the login Keychain at startup. */
  DISCOGS_TOKEN: string
  /** Bearer for the ingest endpoint. Generated on first run, never displayed. */
  INGEST_TOKEN: string
  DISCOGS_USER_AGENT: string
  /** Public Spotify client id, handed to the page by GET /api/config. */
  SPOTIFY_CLIENT_ID: string
  /**
   * Browser Origins the proxy's guard accepts — computed at boot from the
   * address actually bound, because the port is not guaranteed to be 5173.
   */
  ALLOWED_ORIGINS: readonly string[]
}

export const DISCOGS_API = 'https://api.discogs.com'

export interface RateInfo {
  limit: number | null
  used: number | null
  remaining: number | null
}

export function readRateInfo(res: Response): RateInfo {
  const num = (h: string): number | null => {
    const v = res.headers.get(h)
    return v === null ? null : Number(v)
  }
  return {
    limit: num('X-Discogs-Ratelimit'),
    used: num('X-Discogs-Ratelimit-Used'),
    remaining: num('X-Discogs-Ratelimit-Remaining'),
  }
}

/**
 * Pass a rate reading back to the browser.
 *
 * The client paces itself against these headers, so every route that spends the
 * 60 req/min budget has to report what it spent. Only the proxy used to, which
 * left an inventory sync draining the whole allowance invisibly — the client
 * then carried on at full speed and earned the 429.
 */
export function applyRateHeaders(headers: Headers, rate: RateInfo): void {
  if (rate.limit !== null) headers.set('X-Discogs-Ratelimit', String(rate.limit))
  if (rate.used !== null) headers.set('X-Discogs-Ratelimit-Used', String(rate.used))
  if (rate.remaining !== null) {
    headers.set('X-Discogs-Ratelimit-Remaining', String(rate.remaining))
  }
}

export class DiscogsError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Discogs responded ${status}: ${body.slice(0, 300)}`)
    this.name = 'DiscogsError'
  }
}

/**
 * Authenticated request against the Discogs API. `url` may be absolute or a
 * path. Discogs requires a unique User-Agent to grant the full 60 req/min
 * allowance.
 */
export async function discogsFetch(
  env: Env,
  method: string,
  url: string,
  init?: { json?: unknown },
): Promise<{ res: Response; rate: RateInfo }> {
  const absolute = url.startsWith('http') ? url : `${DISCOGS_API}${url}`

  const headers: Record<string, string> = {
    Authorization: discogsAuthHeader(env.DISCOGS_TOKEN),
    'User-Agent': env.DISCOGS_USER_AGENT,
    Accept: 'application/vnd.discogs.v2.discogs+json',
  }
  if (init?.json !== undefined) headers['Content-Type'] = 'application/json'

  const res = await fetch(absolute, {
    method,
    headers,
    ...(init?.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })

  return { res, rate: readRateInfo(res) }
}

/** As above, but parses JSON and throws on non-2xx. */
export async function discogsJson<T>(
  env: Env,
  method: string,
  url: string,
  init?: { json?: unknown },
): Promise<{ data: T; rate: RateInfo }> {
  const { res, rate } = await discogsFetch(env, method, url, init)
  const text = await res.text()
  if (!res.ok) throw new DiscogsError(res.status, text)
  return { data: text ? (JSON.parse(text) as T) : (undefined as T), rate }
}

/** ISO-8601 UTC, e.g. 2026-07-25T03:00:00.000Z — the format stored in D1. */
export const nowIso = (): string => new Date().toISOString()
