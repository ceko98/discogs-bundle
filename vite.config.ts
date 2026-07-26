import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Served from http://127.0.0.1:5173. Spotify allows plain http only for the
 * 127.0.0.1 literal (not "localhost", not a named host), so using the literal
 * removes the need for a local certificate entirely.
 *
 * The redirect URI the app sends is derived from window.location.origin, so
 * whichever origin you open is the one Spotify must have registered.
 */
const HOST = '127.0.0.1'

export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  server: {
    host: HOST,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
      // The collector lives inside the same process as the API, mounted at
      // /collector, so the path passes through unchanged. Proxying keeps the page
      // same-origin, so no CORS is involved.
      '/collector': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'collector/test/**/*.test.ts'],
  },
}))
