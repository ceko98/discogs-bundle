import { Hono } from 'hono'
import { buildAuthHeader, parseFormEncoded } from '../oauth1'
import { DISCOGS_API, DISCOGS_AUTHORIZE, discogsJson, type Env } from '../discogs'
import {
  HANDSHAKE_COOKIE,
  SESSION_COOKIE,
  buildCookie,
  clearCookie,
  isSecureRequest,
  readCookie,
  seal,
  unseal,
  type Session,
} from '../session'

interface Handshake {
  token: string
  secret: string
}

export const authRoutes = new Hono<{ Bindings: Env }>()

/**
 * Leg 1: fetch a request token, remember its secret in a short-lived sealed
 * cookie (no KV needed — the handshake stays stateless), then send the user to
 * Discogs to authorize.
 */
authRoutes.get('/login', async (c) => {
  const env = c.env
  if (!env.DISCOGS_CONSUMER_KEY || !env.DISCOGS_CONSUMER_SECRET) {
    return c.json(
      { error: 'Discogs credentials missing. Copy .dev.vars.example to .dev.vars.' },
      500,
    )
  }

  const url = `${DISCOGS_API}/oauth/request_token`
  const authorization = await buildAuthHeader({
    method: 'GET',
    url,
    creds: {
      consumerKey: env.DISCOGS_CONSUMER_KEY,
      consumerSecret: env.DISCOGS_CONSUMER_SECRET,
    },
    extraOAuthParams: { oauth_callback: env.DISCOGS_CALLBACK_URL },
  })

  const res = await fetch(url, {
    headers: { Authorization: authorization, 'User-Agent': env.DISCOGS_USER_AGENT },
  })
  const body = await res.text()
  if (!res.ok) {
    return c.json({ error: 'request_token failed', status: res.status, body }, 502)
  }

  const parsed = parseFormEncoded(body)
  const token = parsed['oauth_token']
  const secret = parsed['oauth_token_secret']
  if (!token || !secret) {
    return c.json({ error: 'request_token response missing fields', body }, 502)
  }

  const handshake: Handshake = { token, secret }
  const sealed = await seal(handshake, env.SESSION_KEY)
  c.header(
    'Set-Cookie',
    buildCookie(HANDSHAKE_COOKIE, sealed, {
      maxAge: 600,
      secure: isSecureRequest(c.req.raw),
    }),
  )
  return c.redirect(`${DISCOGS_AUTHORIZE}?oauth_token=${encodeURIComponent(token)}`)
})

/**
 * Leg 3: swap the verifier for a permanent access token, look up the username,
 * seal both into the session cookie, and bounce back to the SPA.
 */
authRoutes.get('/callback', async (c) => {
  const env = c.env
  const oauthToken = c.req.query('oauth_token')
  const verifier = c.req.query('oauth_verifier')
  if (!oauthToken || !verifier) {
    return c.json({ error: 'callback missing oauth_token or oauth_verifier' }, 400)
  }

  const raw = readCookie(c.req.raw, HANDSHAKE_COOKIE)
  const handshake = raw ? await unseal<Handshake>(raw, env.SESSION_KEY) : null
  if (!handshake || handshake.token !== oauthToken) {
    return c.json({ error: 'handshake cookie missing or mismatched — retry login' }, 400)
  }

  const url = `${DISCOGS_API}/oauth/access_token`
  const authorization = await buildAuthHeader({
    method: 'POST',
    url,
    creds: {
      consumerKey: env.DISCOGS_CONSUMER_KEY,
      consumerSecret: env.DISCOGS_CONSUMER_SECRET,
      token: handshake.token,
      tokenSecret: handshake.secret,
    },
    extraOAuthParams: { oauth_verifier: verifier },
  })

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authorization, 'User-Agent': env.DISCOGS_USER_AGENT },
  })
  const body = await res.text()
  if (!res.ok) {
    return c.json({ error: 'access_token failed', status: res.status, body }, 502)
  }

  const parsed = parseFormEncoded(body)
  const token = parsed['oauth_token']
  const secret = parsed['oauth_token_secret']
  if (!token || !secret) {
    return c.json({ error: 'access_token response missing fields', body }, 502)
  }

  const { data: identity } = await discogsJson<{ username: string }>(
    env,
    { token, secret, username: '' },
    'GET',
    '/oauth/identity',
  )

  const session: Session = { token, secret, username: identity.username }
  const sealed = await seal(session, env.SESSION_KEY)
  const secure = isSecureRequest(c.req.raw)

  c.header(
    'Set-Cookie',
    buildCookie(SESSION_COOKIE, sealed, { maxAge: 60 * 60 * 24 * 365, secure }),
    { append: true },
  )
  c.header('Set-Cookie', clearCookie(HANDSHAKE_COOKIE), { append: true })
  return c.redirect(env.APP_ORIGIN)
})

authRoutes.post('/logout', (c) => {
  c.header('Set-Cookie', clearCookie(SESSION_COOKIE))
  return c.json({ ok: true })
})
