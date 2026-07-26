import { Hono } from 'hono'
import { DISCOGS_API, discogsFetch, type Env } from '../discogs'
import { hasToken } from '../auth-header'

/**
 * Allow-listed passthrough to the Discogs API.
 *
 * No session gates this any more — the token is a single machine-wide secret,
 * so the allowlist is what stands between "the app can read your wantlist" and
 * "anything on this machine can delete your collection". Only these exact
 * method/path shapes are forwarded, and the Origin guard below refuses anyone
 * but the app itself.
 */
export const ALLOWED: ReadonlyArray<{ method: RegExp; path: RegExp }> = [
  { method: /^GET$/, path: /^\/oauth\/identity$/ },
  { method: /^GET$/, path: /^\/users\/[^/]+\/wants$/ },
  { method: /^(PUT|DELETE)$/, path: /^\/users\/[^/]+\/wants\/\d+$/ },
  { method: /^GET$/, path: /^\/users\/[^/]+\/collection\/folders$/ },
  { method: /^GET$/, path: /^\/users\/[^/]+\/collection\/folders\/\d+\/releases$/ },
  { method: /^GET$/, path: /^\/users\/[^/]+\/inventory$/ },
  { method: /^GET$/, path: /^\/database\/search$/ },
  { method: /^GET$/, path: /^\/releases\/\d+$/ },
  { method: /^GET$/, path: /^\/masters\/\d+$/ },
  { method: /^GET$/, path: /^\/masters\/\d+\/versions$/ },
  { method: /^GET$/, path: /^\/marketplace\/stats\/\d+$/ },
  { method: /^GET$/, path: /^\/marketplace\/listings\/\d+$/ },
  { method: /^GET$/, path: /^\/marketplace\/orders$/ },
]

export function isAllowed(method: string, path: string): boolean {
  return ALLOWED.some((r) => r.method.test(method) && r.path.test(path))
}

export const proxyRoutes = new Hono<{ Bindings: Env }>()

proxyRoutes.all('/*', async (c) => {
  if (!hasToken(c.env.DISCOGS_TOKEN)) {
    return c.json({ error: 'DISCOGS_TOKEN not configured on the worker' }, 500)
  }

  // Requests without an Origin header (curl, the collector) are unaffected —
  // this only stops another page in your browser from riding the proxy.
  const origin = c.req.header('Origin')
  if (origin && !c.env.ALLOWED_ORIGINS.includes(origin)) {
    return c.json({ error: `origin not allowed: ${origin}` }, 403)
  }

  const url = new URL(c.req.url)
  // Everything after the /api/dg mount point.
  const path = url.pathname.replace(/^\/api\/dg/, '')
  const method = c.req.method

  if (!isAllowed(method, path)) {
    return c.json({ error: `path not allow-listed: ${method} ${path}` }, 403)
  }

  const target = `${DISCOGS_API}${path}${url.search}`
  const body =
    method === 'PUT' || method === 'POST'
      ? await c.req.json().catch(() => ({}))
      : undefined

  const { res, rate } = await discogsFetch(
    c.env,
    method,
    target,
    body === undefined ? undefined : { json: body },
  )

  const text = await res.text()
  const headers: Record<string, string> = {
    'Content-Type': res.headers.get('Content-Type') ?? 'application/json',
  }
  // Surface the rate-limit budget so the client can pace itself.
  if (rate.limit !== null) headers['X-Discogs-Ratelimit'] = String(rate.limit)
  if (rate.used !== null) headers['X-Discogs-Ratelimit-Used'] = String(rate.used)
  if (rate.remaining !== null) {
    headers['X-Discogs-Ratelimit-Remaining'] = String(rate.remaining)
  }

  return new Response(text, { status: res.status, headers })
})
