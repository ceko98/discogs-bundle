import { serve, type ServerType } from '@hono/node-server'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import workerApp from '../worker/index'
import type { Env } from '../worker/discogs'
import { collectorRoutes } from '../collector/src/routes'
import { openCrateDatabase } from './db'
import type { OpenDatabase } from './d1-sqlite'

/**
 * The whole app as one local process.
 *
 * There used to be three: a Vite dev server on a custom HTTPS host, `wrangler
 * dev` for the worker, and the collector. None of that is something you can hand
 * to someone — so the built SPA, the API and the collector are served together
 * from one port, with the cache in a plain SQLite file.
 *
 * Loopback only. Nothing here is reachable from another machine.
 */

const DEFAULT_PORT = 5173
/** How many ports past the default to try before giving up. */
const PORT_SEARCH_RANGE = 20

export interface ServeOptions {
  discogsToken: string
  ingestToken: string
  spotifyClientId: string
  port?: number
  /**
   * Serve https from a named host instead of the 127.0.0.1 literal. Spotify
   * login does not work in this mode — see the README — but everything else does.
   */
  tls?: { host: string; cert: string; key: string }
  userAgent?: string
}

export interface RunningServer {
  origin: string
  port: number
  close(): Promise<void>
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

/**
 * The built SPA, resolved relative to this module rather than the working
 * directory — an installed copy is started from wherever the user happens to be.
 * Both layouts land in the same place: server/serve.ts → ../dist, and the bundled
 * dist-cli/crate.js → ../dist.
 */
function distDir(): string {
  return resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist')
}

/** Static file for a URL path, or null when the SPA router should handle it. */
function staticFile(root: string, urlPath: string): string | null {
  // normalize() collapses any ../ before it can escape the dist directory.
  const candidate = join(root, normalize(urlPath))
  if (!candidate.startsWith(root)) return null
  if (!existsSync(candidate) || !statSync(candidate).isFile()) return null
  return candidate
}

/** The env is supplied per request by `app.fetch(request, env)`, not baked in here. */
function buildApp(root: string): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>()

  app.route('/collector', collectorRoutes)
  app.route('/', workerApp)

  // Anything the API did not claim is the single-page app: real files when they
  // exist, index.html otherwise, so deep links like /callback survive a reload.
  app.get('*', (c) => {
    const path = new URL(c.req.url).pathname
    if (path.startsWith('/api') || path.startsWith('/collector')) {
      return c.json({ error: `no route for GET ${path}` }, 404)
    }

    const file = staticFile(root, path) ?? staticFile(root, '/index.html')
    if (!file) {
      return c.text(
        'the app has not been built — run `npm run build`, or reinstall the package',
        500,
      )
    }
    return c.body(readFileSync(file), 200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      // index.html must never be cached, or a rebuilt app keeps loading old assets.
      'Cache-Control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
    })
  })

  return app
}

/**
 * Origins the Discogs proxy will accept.
 *
 * The token is a single machine-wide secret, so this is what stops another page
 * in your browser from riding the proxy. `crate.localhost` is included because
 * browsers resolve *.localhost to loopback by themselves (RFC 6761) — a nicer
 * bookmark, though Spotify will not accept it as a redirect URI.
 */
export function allowedOrigins(port: number, tlsHost?: string): string[] {
  if (tlsHost) return [`https://${tlsHost}:${port}`]
  return [
    `http://127.0.0.1:${port}`,
    `http://[::1]:${port}`,
    `http://crate.localhost:${port}`,
  ]
}

function listen(
  app: Hono<{ Bindings: Env }>,
  env: Env,
  port: number,
  tls: ServeOptions['tls'],
): Promise<ServerType> {
  return new Promise((ok, fail) => {
    const server = serve(
      {
        fetch: (request: Request) => app.fetch(request, env),
        port,
        hostname: tls ? tls.host : '127.0.0.1',
        ...(tls
          ? {
              createServer: createHttpsServer,
              serverOptions: {
                cert: readFileSync(tls.cert),
                key: readFileSync(tls.key),
              },
            }
          : {}),
      },
      () => ok(server),
    )
    server.on('error', fail)
  })
}

function isAddressInUse(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'EADDRINUSE'
}

/**
 * Start the app. Prefers 5173 — the port the Spotify redirect URI in the README
 * names — and walks upward when something else already holds it, rather than
 * refusing to start.
 */
export async function startServer(options: ServeOptions): Promise<RunningServer> {
  const opened: OpenDatabase = openCrateDatabase()
  const first = options.port ?? DEFAULT_PORT
  const last = options.port === undefined ? first + PORT_SEARCH_RANGE : first

  for (let port = first; port <= last; port++) {
    const env: Env = {
      DB: opened.db,
      DISCOGS_TOKEN: options.discogsToken,
      INGEST_TOKEN: options.ingestToken,
      SPOTIFY_CLIENT_ID: options.spotifyClientId,
      DISCOGS_USER_AGENT: options.userAgent ?? 'CratePersonal/0.1 +local',
      ALLOWED_ORIGINS: allowedOrigins(port, options.tls?.host),
    }

    try {
      const server = await listen(buildApp(distDir()), env, port, options.tls)
      const origin = options.tls
        ? `https://${options.tls.host}:${port}`
        : `http://127.0.0.1:${port}`

      return {
        origin,
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => {
              opened.close()
              done()
            })
          }),
      }
    } catch (error: unknown) {
      if (!isAddressInUse(error)) {
        opened.close()
        throw error
      }
    }
  }

  opened.close()
  throw new Error(
    `no free port between ${first} and ${last} — stop whatever is using them, ` +
      'or pass --port',
  )
}
