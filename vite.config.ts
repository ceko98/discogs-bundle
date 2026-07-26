import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Served from https://spotify-discogs:5173 (that name maps to 127.0.0.1 in
 * /etc/hosts). Spotify allows plain http only for the 127.0.0.1 literal, so a
 * named host has to be https — hence the local certificate.
 *
 * The redirect URI the app sends is derived from window.location.origin, so
 * whichever origin you open is the one Spotify must have registered.
 *
 * The certificate is required — there is no http fallback, because a silent
 * downgrade would only move the OAuth failure somewhere less obvious.
 */
const HOST = 'spotify-discogs'
const CERT = 'certs/spotify-discogs.pem'
const KEY = 'certs/spotify-discogs-key.pem'

/**
 * Only the dev server needs the certificate — `vitest` and `vite build` do not,
 * so they must not be held hostage to it.
 */
function readCerts(isDevServer: boolean): { cert: Buffer; key: Buffer } | undefined {
  if (!isDevServer) return undefined
  if (!existsSync(CERT) || !existsSync(KEY)) {
    throw new Error(
      `missing ${CERT} / ${KEY} — run \`npm run certs\` (needs mkcert; see the README)`,
    )
  }
  return { cert: readFileSync(CERT), key: readFileSync(KEY) }
}

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  server: {
    host: HOST,
    allowedHosts: [HOST],
    https: readCerts(command === 'serve' && !process.env['VITEST']),
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
      // The offer collector is a separate local process (it drives a real
      // browser, which a Worker cannot). Proxying keeps the page same-origin so
      // no CORS is involved.
      '/collector': {
        target: 'http://127.0.0.1:8788',
        changeOrigin: false,
        rewrite: (path) => path.replace(/^\/collector/, ''),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'collector/test/**/*.test.ts'],
  },
}))
