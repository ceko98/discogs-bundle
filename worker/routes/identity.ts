import { Hono } from 'hono'
import { discogsJson, type Env } from '../discogs'

/**
 * GET /api/me — who the configured token belongs to.
 *
 * There is no session any more, so this replaces "am I logged in" with "is a
 * token configured, and does Discogs recognize it". Cached at module scope so
 * the SPA's poll of this endpoint does not cost a Discogs call every time.
 */

interface Identity {
  username: string
}

const TTL_MS = 5 * 60 * 1000
let cached: { username: string; at: number } | null = null

export const identityRoutes = new Hono<{ Bindings: Env }>()

identityRoutes.get('/', async (c) => {
  if (!c.env.DISCOGS_TOKEN) return c.json({ discogs: null })

  if (cached && Date.now() - cached.at < TTL_MS) {
    return c.json({ discogs: { username: cached.username } })
  }

  try {
    const { data } = await discogsJson<Identity>(c.env, 'GET', '/oauth/identity')
    cached = { username: data.username, at: Date.now() }
    return c.json({ discogs: { username: data.username } })
  } catch {
    // A bad token looks the same as no token to the UI — both mean "not you".
    return c.json({ discogs: null })
  }
})
