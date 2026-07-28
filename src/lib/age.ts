/**
 * How old a cached thing is, said one way.
 *
 * Every number in this app is a snapshot of a marketplace that moves, so almost
 * every number needs an age next to it. This is the only place that decides how
 * an age is worded and when it stops being a note and becomes a warning.
 *
 * Timestamps in are ISO-8601 UTC strings, as stored by the cache — see the note
 * at the top of worker/db/schema.ts.
 *
 * Past a week the wording switches to an absolute date: "34d ago" is not
 * something anyone can act on, while "on 12 Jul" reads correctly as old.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * What a stale timestamp costs the reader. Thresholds live here, in one place,
 * so the words and the colour can never disagree about the same row.
 *
 * `slip` is the strictest because it is the only surface where an out-of-date
 * number turns into money actually spent.
 */
export const FRESHNESS = {
  slip: { aging: DAY, stale: 7 * DAY },
  offers: { aging: DAY, stale: 7 * DAY },
  stats: { aging: 7 * DAY, stale: 7 * DAY },
  sellerSync: { aging: 7 * DAY, stale: 30 * DAY },
} as const

export type FreshnessKind = keyof typeof FRESHNESS

export type Freshness = 'never' | 'fresh' | 'aging' | 'stale'

/** Milliseconds since `iso`, or null when there is no usable timestamp. */
export function ageMs(iso: string | null | undefined, now: number = Date.now()): number | null {
  if (!iso) return null
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return null
  // Clock skew or a bad row should not read as "in the future".
  return Math.max(0, now - then)
}

interface FormatAgeOptions {
  now?: number
  /** Table cells get "3h"; prose gets "3h ago". */
  compact?: boolean
}

export function formatAge(iso: string | null | undefined, options: FormatAgeOptions = {}): string {
  const { now = Date.now(), compact = false } = options

  if (!iso) return 'never'

  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return compact ? '?' : 'unknown'

  const ms = Math.max(0, now - then)
  const suffix = compact ? '' : ' ago'

  if (ms < MINUTE) return compact ? 'now' : 'just now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m${suffix}`
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h${suffix}`
  if (ms < 7 * DAY) return `${Math.floor(ms / DAY)}d${suffix}`

  const date = absoluteDate(iso)
  return compact ? date : `on ${date}`
}

/** "12 Jul" — a date the reader can compare against their own memory. */
export function absoluteDate(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return 'unknown'
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(then))
}

/** The full timestamp, for a title attribute where the exact moment matters. */
export function exactTimestamp(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return undefined
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(then))
}

export function freshness(
  iso: string | null | undefined,
  kind: FreshnessKind,
  now: number = Date.now(),
): Freshness {
  const ms = ageMs(iso, now)
  if (ms === null) return 'never'

  const { aging, stale } = FRESHNESS[kind]
  if (ms >= stale) return 'stale'
  if (ms >= aging) return 'aging'
  return 'fresh'
}
