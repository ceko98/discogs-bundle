import { Hono } from 'hono'
import type { Env } from './discogs'
import { SESSION_COOKIE, readCookie, unseal, type Session } from './session'
import { authRoutes } from './routes/auth'
import { proxyRoutes } from './routes/proxy'
import { sellerRoutes } from './routes/sellers'
import { ingestRoutes } from './routes/ingest'

type App = { Bindings: Env; Variables: { session: Session | null } }

const app = new Hono<App>()

/**
 * Decrypt the session cookie once per request. The token never leaves the
 * worker — routes read it from context, the browser only learns the username.
 */
app.use('*', async (c, next) => {
  const raw = readCookie(c.req.raw, SESSION_COOKIE)
  const session = raw ? await unseal<Session>(raw, c.env.SESSION_KEY) : null
  c.set('session', session)
  await next()
})

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    discogsConfigured: Boolean(
      c.env.DISCOGS_CONSUMER_KEY && c.env.DISCOGS_CONSUMER_SECRET,
    ),
    ingestConfigured: Boolean(c.env.INGEST_TOKEN),
  }),
)

app.get('/api/me', (c) => {
  const session = c.get('session')
  return c.json({ discogs: session ? { username: session.username } : null })
})

app.route('/api/discogs', authRoutes)
app.route('/api/dg', proxyRoutes)
app.route('/api/sellers', sellerRoutes)
app.route('/api/listings', ingestRoutes)

app.onError((err, c) => {
  console.error('worker error:', err)
  return c.json({ error: err.message }, 500)
})

app.notFound((c) =>
  c.json({ error: `no route for ${c.req.method} ${c.req.path}` }, 404),
)

export default app
