import { chromium, type BrowserContext, type Page } from 'playwright-core'
import {
  BROWSER_MODE,
  CHROME_CHANNEL,
  DISCOGS_ORIGIN,
  OFFSCREEN_POSITION,
  PROFILE_DIR,
  sellPageUrl,
  type BrowserMode,
} from './config'

/**
 * The one browser.
 *
 * Persistent on purpose: the profile carries your Discogs login, which is what
 * makes marketplace pages readable. Default mode is `hidden` — a genuine browser
 * whose window sits far off-screen. True headless is rejected by Cloudflare, and
 * an on-screen window is a popup in your face; off-screen is neither.
 *
 * It drives the Chrome already installed on the machine (`playwright-core`, no
 * bundled browser), so installing this app never means downloading 150 MB of
 * Chromium — and Discogs sees the same browser build as everyone else's.
 */

let context: BrowserContext | null = null
let contextMode: BrowserMode | null = null

export class ChromeMissingError extends Error {
  readonly chromeMissing = true
  constructor(cause: string) {
    super(
      'cannot start Chrome — install Google Chrome (https://www.google.com/chrome/), ' +
        'or set CRATE_CHROME_CHANNEL=chromium after `npx playwright install chromium`. ' +
        `(${cause})`,
    )
    this.name = 'ChromeMissingError'
  }
}

/**
 * The profile is open somewhere else — almost always a second `crate` already
 * running, since one profile cannot be driven twice.
 *
 * Worth its own error because the advice is the opposite of ChromeMissingError's:
 * Chrome is installed and working, and telling someone to install it sends them off
 * to fix a thing that is not broken.
 */
export class ProfileBusyError extends Error {
  readonly profileBusy = true
  constructor() {
    super(
      'the collector browser profile is already open — another `crate` is probably ' +
        'running, and one profile cannot be driven twice. Quit the other one and retry.',
    )
    this.name = 'ProfileBusyError'
  }
}

function isProfileBusy(message: string): boolean {
  return /already in use|Opening in existing browser session|SingletonLock/i.test(message)
}

function launchArgs(mode: BrowserMode): string[] {
  const args = ['--disable-blink-features=AutomationControlled']
  if (mode === 'hidden') {
    args.push(`--window-position=${OFFSCREEN_POSITION}`, '--window-size=1400,1000')
  }
  return args
}

export async function getContext(mode: BrowserMode = BROWSER_MODE): Promise<BrowserContext> {
  // A profile cannot be open twice, so switching mode means relaunching.
  if (context && contextMode !== mode) await closeContext()
  if (context) return context

  try {
    context = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: mode === 'headless',
      viewport: { width: 1400, height: 1000 },
      args: launchArgs(mode),
      ...(CHROME_CHANNEL ? { channel: CHROME_CHANNEL } : {}),
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'launch failed'
    // Two launch failures the user can actually fix, and they need opposite advice.
    if (isProfileBusy(message)) throw new ProfileBusyError()
    throw new ChromeMissingError(message)
  }

  contextMode = mode
  context.on('close', () => {
    context = null
    contextMode = null
  })
  return context
}

/** Mode of the live browser, or null when none is running. */
export function currentMode(): BrowserMode | null {
  return contextMode
}

export async function closeContext(): Promise<void> {
  const current = context
  context = null
  contextMode = null
  await current?.close()
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Cloudflare interstitials and login walls both render as "a page", so detect them. */
function classify(html: string, url: string): 'ok' | 'challenge' | 'login' {
  if (/\/users\/login|\/login\?/.test(url)) return 'login'
  if (/id="challenge-form"|Just a moment|cf-browser-verification/i.test(html)) {
    return 'challenge'
  }
  if (/Enable JavaScript and cookies to continue/i.test(html)) return 'challenge'
  return 'ok'
}

export interface PageFetch {
  html: string
  url: string
  status: 'ok' | 'challenge' | 'login'
}

async function withPage<T>(mode: BrowserMode, fn: (page: Page) => Promise<T>): Promise<T> {
  const ctx = await getContext(mode)
  const page = await ctx.newPage()
  try {
    return await fn(page)
  } finally {
    await page.close()
  }
}

/** How long a navigation may take before we give up on the page entirely. */
const NAVIGATION_TIMEOUT_MS = 60_000
/** How long to wait for the interesting part to appear once the document is in. */
const SELECTOR_TIMEOUT_MS = 15_000

/**
 * Load one Discogs page and return its rendered DOM.
 *
 * `waitFor` is a hint, not a requirement: the content is server-rendered, so this
 * only gives a slow render a chance before we decide that what is there is all there
 * is. A stale selector therefore costs a few seconds and never fails the fetch.
 */
export function fetchPage(
  url: string,
  waitFor: string | null,
  mode: BrowserMode = BROWSER_MODE,
): Promise<PageFetch> {
  return withPage(mode, async (page) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS })
    if (waitFor) {
      await page.waitForSelector(waitFor, { timeout: SELECTOR_TIMEOUT_MS }).catch(() => undefined)
    }
    const html = await page.content()
    return { html, url: page.url(), status: classify(html, page.url()) }
  })
}

/** Load one marketplace page for a release and return its rendered DOM. */
export function fetchSellPage(
  releaseId: number,
  pageNumber: number,
  mode: BrowserMode = BROWSER_MODE,
): Promise<PageFetch> {
  return fetchPage(
    sellPageUrl(releaseId, pageNumber),
    'table#pjax_container, table.table_block, .marketplace-item',
    mode,
  )
}

/**
 * Open the Discogs login page and wait until the session cookie exists. The
 * login itself is yours to perform — nothing here types a password.
 */
export async function ensureLogin(timeoutMs = 300_000): Promise<boolean> {
  // Always visible: you cannot type a password into a window you cannot see.
  const ctx = await getContext('visible')
  if (await hasSessionCookie()) return true

  const page = await ctx.newPage()
  await page.goto(`${DISCOGS_ORIGIN}/login`, { waitUntil: 'domcontentloaded' })

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await hasSessionCookie()) return true
    await sleep(2000)
  }
  return false
}

export async function hasSessionCookie(): Promise<boolean> {
  if (!context) return false
  const cookies = await context.cookies(DISCOGS_ORIGIN)
  return cookies.some((c) => c.name === 'sid' && Boolean(c.value))
}
