import { profileDir } from '../../server/db'

/**
 * Collector configuration.
 *
 * The collector drives a real browser, which is the only thing that gets past
 * Discogs' managed challenge on www.discogs.com. It normally runs inside the
 * `crate` process (mounted at /collector), and can still be started on its own
 * for development.
 */

/** Only used by the standalone dev entry point (collector/src/server.ts). */
export const COLLECTOR_PORT = Number(process.env['COLLECTOR_PORT'] ?? '8788')

/** Chromium profile holding your Discogs login. Created on first run. */
export const PROFILE_DIR = profileDir()

/**
 * Which Chrome to drive.
 *
 * `chrome` uses the Google Chrome already installed on the machine, so an
 * installed copy of this app never ships or downloads a 150 MB browser. Set
 * `CRATE_CHROME_CHANNEL=chromium` to use a Playwright-managed Chromium instead
 * (`npx playwright install chromium` first).
 */
const rawChannel = process.env['CRATE_CHROME_CHANNEL'] ?? 'chrome'
export const CHROME_CHANNEL: string | undefined =
  rawChannel === 'chromium' ? undefined : rawChannel

/**
 * How the browser runs.
 *
 * - `hidden`  — real browser, window parked far off-screen. The default: you see
 *               no popup, and Discogs sees an ordinary browser.
 * - `visible` — normal on-screen window. Needed to log in or to solve a challenge
 *               yourself; also useful to watch what the collector is doing.
 * - `headless`— no browser UI at all. Verified 2026-07-26: Discogs answers this
 *               with a Cloudflare challenge ("Just a moment…") and never serves
 *               listings, with either a managed Chromium or the real Chrome
 *               channel, so it is not the default. Kept because it is the right
 *               mode if that ever changes.
 */
export type BrowserMode = 'hidden' | 'visible' | 'headless'

function readMode(): BrowserMode {
  const raw = process.env['CRATE_BROWSER']
  if (raw === 'visible' || raw === 'headless' || raw === 'hidden') return raw
  return 'hidden'
}

export const BROWSER_MODE: BrowserMode = readMode()

/** Retry a blocked page once in a visible window, where a human can intervene. */
export const FALLBACK_VISIBLE = process.env['CRATE_NO_FALLBACK'] !== '1'

/** Far enough off-screen that no desktop or display arrangement shows it. */
export const OFFSCREEN_POSITION = '-4000,-4000'

/** One release at a time, and never a deep crawl. */
export const MAX_PAGES = Number(process.env['CRATE_MAX_PAGES'] ?? '10')
/** Politeness delay between page loads, milliseconds. */
export const PAGE_DELAY_MS = Number(process.env['CRATE_PAGE_DELAY_MS'] ?? '2500')
/** Listings requested per marketplace page. */
export const PER_PAGE = 250

export const DISCOGS_ORIGIN = 'https://www.discogs.com'

/**
 * Where collected listings are posted, and with what bearer.
 *
 * The collector never writes to the database directly — it posts to the app's
 * validated, upsert-only ingest endpoint, so a bad scrape can add junk at worst
 * and never delete anything. The CLI injects this once the server knows which
 * port it got; the environment variables exist for running standalone.
 */
export interface IngestTarget {
  origin: string
  token: string
}

let injected: IngestTarget | null = null

export function configureIngest(target: IngestTarget): void {
  injected = target
}

export function ingestTarget(): IngestTarget {
  if (injected) return injected

  const origin = process.env['CRATE_APP_ORIGIN'] ?? 'http://127.0.0.1:5173'
  const token = process.env['INGEST_TOKEN'] ?? ''
  if (!token) {
    throw new Error(
      'no ingest token — run the collector through `crate`, or set INGEST_TOKEN ' +
        'to the value the app uses when running it standalone',
    )
  }
  return { origin, token }
}

export function sellPageUrl(releaseId: number, page: number): string {
  return (
    `${DISCOGS_ORIGIN}/sell/release/${releaseId}` +
    `?ev=rb&limit=${PER_PAGE}&page=${page}&sort=price%2Casc`
  )
}
