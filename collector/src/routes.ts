import { Hono } from 'hono'
import {
  ChromeMissingError,
  currentMode,
  ensureLogin,
  hasSessionCookie,
} from './browser'
import { ChallengedError, NeedsLoginError, collectRelease } from './collect'
import { BROWSER_MODE, MAX_PAGES, PAGE_DELAY_MS, PROFILE_DIR } from './config'

/**
 * The collector's API, as a mountable app.
 *
 * It runs inside the `crate` process at /collector rather than as a second
 * server on a second port: one process to start, one thing to stop, and the page
 * stays same-origin so no CORS is involved. Nothing here is reachable from off
 * the machine, because the process only ever binds loopback.
 *
 * One browser, one job at a time: a second concurrent collect would double the
 * request rate against Discogs for no gain, so it is refused rather than queued
 * silently.
 */

let inFlight: { releaseId: number } | null = null

export const collectorRoutes = new Hono()

collectorRoutes.get('/health', async (c) =>
  c.json({
    ok: true,
    loggedIn: await hasSessionCookie(),
    busy: inFlight !== null,
    profileDir: PROFILE_DIR,
    maxPages: MAX_PAGES,
    pageDelayMs: PAGE_DELAY_MS,
    /** Configured mode, and the mode the live browser is actually in. */
    mode: BROWSER_MODE,
    browserMode: currentMode(),
  }),
)

collectorRoutes.post('/login', async (c) => {
  try {
    const loggedIn = await ensureLogin()
    return c.json(
      {
        loggedIn,
        ...(loggedIn ? {} : { error: 'timed out waiting for the Discogs login' }),
      },
      loggedIn ? 200 : 408,
    )
  } catch (error: unknown) {
    if (error instanceof ChromeMissingError) {
      return c.json({ loggedIn: false, error: error.message, chromeMissing: true }, 503)
    }
    throw error
  }
})

collectorRoutes.post('/collect', async (c) => {
  if (inFlight) {
    return c.json(
      { error: `already collecting release ${inFlight.releaseId} — one at a time` },
      429,
    )
  }

  const body = await c.req.json<{ releaseId?: unknown }>().catch(() => ({}))
  const releaseId = Number((body as { releaseId?: unknown }).releaseId)
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return c.json({ error: 'releaseId must be a positive integer' }, 400)
  }

  inFlight = { releaseId }
  try {
    const result = await collectRelease(releaseId)
    console.log(
      `[collect] release ${releaseId}: ${result.listings} listings from ` +
        `${result.sellers} seller(s) across ${result.pagesFetched} page(s)`,
    )
    return c.json(result)
  } catch (error: unknown) {
    if (error instanceof NeedsLoginError) {
      return c.json({ error: error.message, needsLogin: true }, 409)
    }
    if (error instanceof ChallengedError) {
      return c.json({ error: error.message, blocked: true }, 409)
    }
    if (error instanceof ChromeMissingError) {
      return c.json({ error: error.message, chromeMissing: true }, 503)
    }
    const message = error instanceof Error ? error.message : 'collect failed'
    console.error(`[collect] release ${releaseId} failed: ${message}`)
    return c.json({ error: message }, 500)
  } finally {
    inFlight = null
  }
})
