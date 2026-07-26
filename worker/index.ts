import { Hono } from 'hono'
import type { Env } from './discogs'
import { hasToken } from './auth-header'
import { proxyRoutes } from './routes/proxy'
import { sellerRoutes } from './routes/sellers'
import { ingestRoutes } from './routes/ingest'
import { identityRoutes } from './routes/identity'

const app = new Hono<{ Bindings: Env }>()

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    tokenConfigured: hasToken(c.env.DISCOGS_TOKEN),
    ingestConfigured: Boolean(c.env.INGEST_TOKEN),
  }),
)

app.route('/api/me', identityRoutes)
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
