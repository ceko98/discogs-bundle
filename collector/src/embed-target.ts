import { DISCOGS_ORIGIN, sellPageUrl } from './config'

/**
 * Which Discogs pages may be rendered and served back to the app.
 *
 * This is the same kind of boundary as the API allowlist in worker/routes/proxy.ts,
 * and it exists for the same reason: the endpoint behind it will fetch whatever URL
 * it is handed using a browser that carries your logged-in Discogs session. Without
 * a closed set of shapes it is an open proxy with your cookies attached. Three page
 * kinds are useful for choosing a pressing, so three is all there is.
 *
 * Pure on purpose — no browser, no network — so the guard is unit-testable.
 */

export type EmbedTarget = 'release' | 'marketplace' | 'versions'

const TARGETS: readonly EmbedTarget[] = ['release', 'marketplace', 'versions']

/** First marketplace page only; the embed is for looking, not for crawling. */
const FIRST_PAGE = 1

export function isEmbedTarget(value: unknown): value is EmbedTarget {
  return typeof value === 'string' && TARGETS.some((target) => target === value)
}

/**
 * A Discogs id straight off a query string is untrusted input that ends up inside
 * a URL, so nothing but a positive integer gets through. `Number('12 OR 1=1')` is
 * NaN and `Number('')` is 0, and both fail this.
 */
export function isValidId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export class InvalidEmbedRequestError extends Error {
  readonly invalidRequest = true
  constructor(message: string) {
    super(message)
    this.name = 'InvalidEmbedRequestError'
  }
}

/**
 * The page URL for a target.
 *
 * `versions` takes a master id rather than a release id — the table of every
 * pressing lives on the master page, which is the whole point of that view.
 */
export function embedUrl(target: EmbedTarget, id: number): string {
  if (!isEmbedTarget(target)) {
    throw new InvalidEmbedRequestError(`unknown embed target: ${String(target)}`)
  }
  if (!isValidId(id)) {
    throw new InvalidEmbedRequestError(`id must be a positive integer, got ${String(id)}`)
  }

  if (target === 'marketplace') return sellPageUrl(id, FIRST_PAGE)
  if (target === 'versions') return `${DISCOGS_ORIGIN}/master/${id}`
  return `${DISCOGS_ORIGIN}/release/${id}`
}

/**
 * Something to wait for before calling the page rendered.
 *
 * Best-effort and deliberately loose: the caller treats a timeout here as "good
 * enough, take what rendered" rather than as a failure, so a selector that goes
 * stale costs a few seconds and never breaks the view.
 */
export function waitSelectorFor(target: EmbedTarget): string | null {
  if (target === 'marketplace') return 'table#pjax_container, table.table_block, .marketplace-item'
  if (target === 'versions') return 'table'
  return 'h1'
}
