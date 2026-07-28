import { useSyncExternalStore } from 'react'

/**
 * Staying under Discogs' 60 requests a minute.
 *
 * The previous limiter slept two seconds when it saw three requests left, then
 * set `remaining = 10` out of optimism — a made-up budget that let it fire ten
 * more requests before checking again, which is precisely how you earn a 429 at
 * the edge of the window.
 *
 * This one keeps the timestamps of the requests it has actually issued and never
 * lets more than `limit - SAFETY` of them fall inside a rolling minute. It
 * corrects itself from the response headers as they arrive, but it is safe
 * before it has ever seen one.
 */

const WINDOW_MS = 60_000

/** Two in hand, because the server-side routes spend from the same allowance. */
const SAFETY = 2

const DEFAULT_LIMIT = 60

export interface RateState {
  limit: number
  /** What Discogs last said was left, or null before any response. */
  remaining: number | null
  /** How many requests this page has issued inside the current window. */
  issuedInWindow: number
  lastSeenAt: number | null
}

let limit = DEFAULT_LIMIT
let remaining: number | null = null
let lastSeenAt: number | null = null

/** Timestamps of issued requests, oldest first, pruned to the window. */
let issued: number[] = []

const listeners = new Set<() => void>()
let snapshot: RateState = {
  limit: DEFAULT_LIMIT,
  remaining: null,
  issuedInWindow: 0,
  lastSeenAt: null,
}

function prune(now: number): void {
  const cutoff = now - WINDOW_MS
  if (issued.length > 0 && issued[0]! <= cutoff) {
    issued = issued.filter((at) => at > cutoff)
  }
}

function publish(): void {
  snapshot = { limit, remaining, issuedInWindow: issued.length, lastSeenAt }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRateState(): RateState {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  )
}

/** Feed back what Discogs reported, so the bucket tracks reality. */
export function observeRate(nextLimit: number | null, nextRemaining: number | null): void {
  if (nextLimit !== null && Number.isFinite(nextLimit) && nextLimit > 0) limit = nextLimit
  if (nextRemaining !== null && Number.isFinite(nextRemaining)) remaining = nextRemaining
  lastSeenAt = Date.now()
  publish()
}

export interface AcquireOptions {
  signal?: AbortSignal
  /** Called when the caller is about to be made to wait, with how long for. */
  onWait?: (waitMs: number) => void
}

/**
 * Wait until issuing one more request keeps us inside the window, then take a
 * slot. Returns immediately when there is room.
 */
export async function acquire(options: AcquireOptions = {}): Promise<void> {
  const { signal, onWait } = options
  const capacity = Math.max(1, limit - SAFETY)

  for (;;) {
    signal?.throwIfAborted()

    const now = Date.now()
    prune(now)

    if (issued.length < capacity) {
      issued.push(now)
      publish()
      return
    }

    // Full: wait until the oldest request ages out of the window.
    const oldest = issued[0] ?? now
    const waitMs = Math.max(50, oldest + WINDOW_MS - now)
    onWait?.(waitMs)
    await sleep(waitMs, signal)
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    // Waiting a minute for a slot must not outlive a cancelled operation.
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Whether the budget is worth showing the user.
 *
 * A number nobody can act on is chrome; this one earns its place only when it
 * explains something, so the UI asks before rendering it.
 */
export function isBudgetTight(state: RateState): boolean {
  return state.remaining !== null && state.remaining < 20
}

/** Test seam: forget everything observed and issued. */
export function resetRate(): void {
  limit = DEFAULT_LIMIT
  remaining = null
  lastSeenAt = null
  issued = []
  publish()
}
