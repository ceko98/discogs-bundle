import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Collector configuration.
 *
 * The collector is a separate local process because a Cloudflare Worker cannot
 * drive a browser, and a browser is the only thing that gets past Discogs'
 * managed challenge on www.discogs.com.
 */

export const COLLECTOR_PORT = Number(process.env['COLLECTOR_PORT'] ?? '8788')
export const WORKER_ORIGIN = process.env['WORKER_ORIGIN'] ?? 'http://127.0.0.1:8787'

/** Chromium profile holding your Discogs login. Created on first run. */
export const PROFILE_DIR =
  process.env['CRATE_PROFILE_DIR'] ?? join(homedir(), '.crate', 'chrome-profile')

/**
 * How the browser runs.
 *
 * - `hidden`  — real browser, window parked far off-screen. The default: you see
 *               no popup, and Discogs sees an ordinary browser.
 * - `visible` — normal on-screen window. Needed to log in or to solve a challenge
 *               yourself; also useful to watch what the collector is doing.
 * - `headless`— no browser UI at all. Verified 2026-07-26: Discogs answers this
 *               with a Cloudflare challenge ("Just a moment…") and never serves
 *               listings, with either the bundled Chromium or the real Chrome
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
 * The worker's ingest bearer token lives in .dev.vars, which wrangler already
 * owns. Reading it here keeps one source of truth instead of a second copy.
 */
export function readIngestToken(devVarsPath = join(process.cwd(), '.dev.vars')): string {
  let raw: string
  try {
    raw = readFileSync(devVarsPath, 'utf8')
  } catch {
    throw new Error(
      `cannot read ${devVarsPath} — run the collector from the project root, ` +
        'and copy .dev.vars.example to .dev.vars first',
    )
  }

  const line = raw
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('INGEST_TOKEN='))

  const token = line?.slice('INGEST_TOKEN='.length).trim().replace(/^["']|["']$/g, '')
  if (!token || token.startsWith('replace_me')) {
    throw new Error('INGEST_TOKEN is missing or still the placeholder in .dev.vars')
  }
  return token
}

export function sellPageUrl(releaseId: number, page: number): string {
  return (
    `${DISCOGS_ORIGIN}/sell/release/${releaseId}` +
    `?ev=rb&limit=${PER_PAGE}&page=${page}&sort=price%2Casc`
  )
}
