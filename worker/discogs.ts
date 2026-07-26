import { discogsAuthHeader } from './auth-header'

export interface Env {
  DB: D1Database
  // Secrets — from .dev.vars locally.
  DISCOGS_TOKEN: string
  INGEST_TOKEN: string
  // Plain vars — from wrangler.toml.
  DISCOGS_USER_AGENT: string
  /** Expected browser Origin, checked by the proxy allowlist guard. */
  APP_ORIGIN: string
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
