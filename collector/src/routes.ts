import { Hono } from 'hono'
import {
  ChromeMissingError,
  ProfileBusyError,
  currentMode,
  ensureLogin,
  hasSessionCookie,
} from './browser'
import { ChallengedError, NeedsLoginError, collectRelease } from './collect'
import { BROWSER_MODE, MAX_PAGES, PAGE_DELAY_MS, PROFILE_DIR } from './config'
import { EmbedTimeoutError, renderEmbed } from './embed'
import { InvalidEmbedRequestError, isEmbedTarget, isValidId } from './embed-target'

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

/**
 * The one job, described well enough to say what is blocking you. A collect and a
 * page render both drive the same single browser, so they share the guard.
 */
type Job = { kind: 'collect'; releaseId: number } | { kind: 'embed'; what: string }

let inFlight: Job | null = null

function describe(job: Job): string {
  return job.kind === 'collect' ? `collecting release ${job.releaseId}` : `rendering ${job.what}`
}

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
    return c.json({ error: `already ${describe(inFlight)} — one at a time` }, 429)
  }

  const body = await c.req.json<{ releaseId?: unknown }>().catch(() => ({}))
  const releaseId = Number((body as { releaseId?: unknown }).releaseId)
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return c.json({ error: 'releaseId must be a positive integer' }, 400)
  }

  inFlight = { kind: 'collect', releaseId }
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

/**
 * One Discogs page, rendered and served from our own origin so the app can frame it.
 *
 * Discogs sends `X-Frame-Options: SAMEORIGIN`, so the browser refuses to put
 * www.discogs.com in an iframe no matter what we ask. Serving a rendered copy from
 * here is what makes the frame legal — and is why embed-html.ts strips every script
 * before the copy leaves this process.
 *
 * The failure flags deliberately match /collect's vocabulary, so the client has one
 * convention to learn instead of two.
 */
collectorRoutes.get('/embed', async (c) => {
  const target = c.req.query('target')
  const id = Number(c.req.query('id'))

  if (!isEmbedTarget(target)) {
    return c.json({ error: 'target must be release, marketplace or versions' }, 400)
  }
  if (!isValidId(id)) {
    return c.json({ error: 'id must be a positive integer' }, 400)
  }

  if (inFlight) {
    return c.json({ error: `already ${describe(inFlight)} — one at a time` }, 429)
  }

  inFlight = { kind: 'embed', what: `${target} ${id}` }
  try {
    const rendered = await renderEmbed(target, id)
    return c.body(rendered.html, 200, {
      'Content-Type': 'text/html; charset=utf-8',
      // Framing by the app itself is the entire point, and nothing broader.
      'X-Frame-Options': 'SAMEORIGIN',
      'X-Crate-Embed-Url': rendered.url,
      'X-Crate-Embed-Cached': String(rendered.cached),
    })
  } catch (error: unknown) {
    if (error instanceof InvalidEmbedRequestError) {
      return c.json({ error: error.message }, 400)
    }
    if (error instanceof NeedsLoginError) {
      return c.json({ error: error.message, needsLogin: true }, 409)
    }
    if (error instanceof ChallengedError) {
      return c.json({ error: error.message, blocked: true }, 409)
    }
    if (error instanceof EmbedTimeoutError) {
      return c.json({ error: error.message, timedOut: true }, 504)
    }
    if (error instanceof ProfileBusyError) {
      return c.json({ error: error.message, profileBusy: true }, 409)
    }
    if (error instanceof ChromeMissingError) {
      return c.json({ error: error.message, chromeMissing: true }, 503)
    }
    const message = error instanceof Error ? error.message : 'render failed'
    console.error(`[embed] ${target} ${id} failed: ${message}`)
    return c.json({ error: message }, 500)
  } finally {
    inFlight = null
  }
})
