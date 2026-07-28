import { Hono } from 'hono'
import type { Env } from './discogs'
import { hasToken } from './auth-header'
import { proxyRoutes } from './routes/proxy'
import { sellerRoutes } from './routes/sellers'
import { ingestRoutes } from './routes/ingest'
import { identityRoutes } from './routes/identity'
import { statsRoutes } from './routes/stats'

const app = new Hono<{ Bindings: Env }>()

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    tokenConfigured: hasToken(c.env.DISCOGS_TOKEN),
    ingestConfigured: Boolean(c.env.INGEST_TOKEN),
    spotifyConfigured: Boolean(c.env.SPOTIFY_CLIENT_ID),
  }),
)

/**
 * Runtime configuration for the page.
 *
 * The Spotify client id used to be baked into the bundle by Vite, which cannot
 * work for an app installed from a package: the build happens on the publisher's
 * machine, while the id belongs to whoever is running it. It is a public
 * identifier — PKCE apps have no client secret — so serving it is safe.
 */
app.get('/api/config', (c) =>
  c.json({
    spotifyClientId: c.env.SPOTIFY_CLIENT_ID,
    allowedOrigins: c.env.ALLOWED_ORIGINS,
  }),
)

app.route('/api/me', identityRoutes)
app.route('/api/dg', proxyRoutes)
app.route('/api/sellers', sellerRoutes)
app.route('/api/listings', ingestRoutes)
app.route('/api/stats', statsRoutes)

app.onError((err, c) => {
  console.error('worker error:', err)
  return c.json({ error: err.message }, 500)
})

app.notFound((c) => c.json({ error: `no route for ${c.req.method} ${c.req.path}` }, 404))

export default app
