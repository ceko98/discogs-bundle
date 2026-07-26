import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { closeContext, currentMode, ensureLogin, hasSessionCookie } from './browser'
import { ChallengedError, NeedsLoginError, collectRelease } from './collect'
import {
  BROWSER_MODE,
  COLLECTOR_PORT,
  MAX_PAGES,
  PAGE_DELAY_MS,
  PROFILE_DIR,
} from './config'

/**
 * Local collector API, loopback only.
 *
 * One browser, one job at a time: a second concurrent collect would double the
 * request rate against Discogs for no gain, so it is refused rather than queued
 * silently.
 */

let inFlight: { releaseId: number } | null = null

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(text),
  })
  res.end(text)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  if (chunks.length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

async function handleCollect(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (inFlight) {
    send(res, 429, {
      error: `already collecting release ${inFlight.releaseId} — one at a time`,
    })
    return
  }

  const body = await readJson(req)
  const releaseId = Number(body['releaseId'])
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    send(res, 400, { error: 'releaseId must be a positive integer' })
    return
  }

  inFlight = { releaseId }
  try {
    const result = await collectRelease(releaseId)
    console.log(
      `[collect] release ${releaseId}: ${result.listings} listings from ` +
        `${result.sellers} seller(s) across ${result.pagesFetched} page(s)`,
    )
    send(res, 200, result)
  } catch (error: unknown) {
    if (error instanceof NeedsLoginError) {
      send(res, 409, { error: error.message, needsLogin: true })
      return
    }
    if (error instanceof ChallengedError) {
      send(res, 409, { error: error.message, blocked: true })
      return
    }
    const message = error instanceof Error ? error.message : 'collect failed'
    console.error(`[collect] release ${releaseId} failed: ${message}`)
    send(res, 500, { error: message })
  } finally {
    inFlight = null
  }
}

const server = createServer((req, res) => {
  const method = req.method ?? 'GET'
  const path = (req.url ?? '/').split('?')[0]

  void (async () => {
    try {
      if (method === 'GET' && path === '/health') {
        send(res, 200, {
          ok: true,
          loggedIn: await hasSessionCookie(),
          busy: inFlight !== null,
          profileDir: PROFILE_DIR,
          maxPages: MAX_PAGES,
          pageDelayMs: PAGE_DELAY_MS,
          /** Configured mode, and the mode the live browser is actually in. */
          mode: BROWSER_MODE,
          browserMode: currentMode(),
        })
        return
      }

      if (method === 'POST' && path === '/login') {
        const loggedIn = await ensureLogin()
        send(res, loggedIn ? 200 : 408, {
          loggedIn,
          ...(loggedIn ? {} : { error: 'timed out waiting for the Discogs login' }),
        })
        return
      }

      if (method === 'POST' && path === '/collect') {
        await handleCollect(req, res)
        return
      }

      send(res, 404, { error: `no route for ${method} ${path}` })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'unexpected error'
      console.error(`[collector] ${message}`)
      if (!res.headersSent) send(res, 500, { error: message })
    }
  })()
})

server.listen(COLLECTOR_PORT, '127.0.0.1', () => {
  console.log(`collector listening on http://127.0.0.1:${COLLECTOR_PORT}`)
  console.log(`chromium profile: ${PROFILE_DIR}`)
  console.log(
    {
      hidden:
        'browser: hidden (real browser, window parked off-screen; it becomes visible only for a login or a challenge)',
      visible: 'browser: visible — you will see the window',
      headless:
        'browser: headless — Discogs blocks this with a Cloudflare challenge; expect fallbacks',
    }[BROWSER_MODE],
  )
  console.log('override with CRATE_BROWSER=hidden|visible|headless')
  console.log('first run: POST /login (or the button in the app) and log in to Discogs')
})

async function shutdown(): Promise<void> {
  server.close()
  await closeContext()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
