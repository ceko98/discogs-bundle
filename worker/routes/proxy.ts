import { Hono } from 'hono'
import { DISCOGS_API, discogsFetch, type Env } from '../discogs'
import type { Session } from '../session'

/**
 * Allow-listed passthrough to the Discogs API.
 *
 * An open proxy signed with your permanent token would let any page running on
 * your machine act as you — including deleting your collection. Only these
 * exact method/path shapes are forwarded.
 */
const ALLOWED: ReadonlyArray<{ method: RegExp; path: RegExp }> = [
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

function isAllowed(method: string, path: string): boolean {
  return ALLOWED.some((r) => r.method.test(method) && r.path.test(path))
}

export const proxyRoutes = new Hono<{
  Bindings: Env
  Variables: { session: Session | null }
}>()

proxyRoutes.all('/*', async (c) => {
  const session = c.get('session')
  if (!session) return c.json({ error: 'not authenticated with Discogs' }, 401)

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
    session,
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
