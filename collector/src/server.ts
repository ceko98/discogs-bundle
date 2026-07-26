import { serve } from '@hono/node-server'
import { closeContext } from './browser'
import { collectorRoutes } from './routes'
import { BROWSER_MODE, COLLECTOR_PORT, PROFILE_DIR } from './config'

/**
 * Standalone collector, for development only.
 *
 * The shipped app mounts `collectorRoutes` inside the `crate` process instead
 * (see server/serve.ts) — one process, one port. This entry point exists so the
 * collector can be run and watched on its own; it needs `INGEST_TOKEN` in the
 * environment to reach the app's ingest endpoint.
 */

const server = serve(
  { fetch: collectorRoutes.fetch, port: COLLECTOR_PORT, hostname: '127.0.0.1' },
  (info) => {
    console.log(`collector listening on http://127.0.0.1:${info.port}`)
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
  },
)

async function shutdown(): Promise<void> {
  server.close()
  await closeContext()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
