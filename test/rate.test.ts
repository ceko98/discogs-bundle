import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { acquire, observeRate, resetRate, isBudgetTight } from '../src/lib/rate'

/**
 * The behaviour that matters: never exceed the allowance inside a rolling
 * minute, and never fabricate headroom the way the old limiter did when it set
 * `remaining = 10` after a two-second nap.
 */
describe('rate bucket', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetRate()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('lets through up to the limit minus a safety margin without waiting', async () => {
    // Default limit 60, safety 2 => 58 slots available immediately.
    for (let i = 0; i < 58; i++) {
      await acquire()
    }
    // Nothing above needed a timer, so none is pending.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes the next caller wait once the window is full', async () => {
    for (let i = 0; i < 58; i++) await acquire()

    let waited = 0
    const pending = acquire({
      onWait: (ms) => {
        waited = ms
      },
    })

    // The 59th caller is parked rather than issued.
    await vi.advanceTimersByTimeAsync(0)
    expect(waited).toBeGreaterThan(0)

    // Once the oldest request ages out of the minute, it proceeds.
    await vi.advanceTimersByTimeAsync(60_000)
    await expect(pending).resolves.toBeUndefined()
  })

  it('respects a smaller limit reported by Discogs', async () => {
    observeRate(10, 10) // limit 10, so 8 usable slots
    for (let i = 0; i < 8; i++) await acquire()

    let waited = false
    const pending = acquire({
      onWait: () => {
        waited = true
      },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(waited).toBe(true)

    await vi.advanceTimersByTimeAsync(60_000)
    await expect(pending).resolves.toBeUndefined()
  })

  it('stops waiting when the operation is cancelled', async () => {
    for (let i = 0; i < 58; i++) await acquire()

    const controller = new AbortController()
    const pending = acquire({ signal: controller.signal })

    await vi.advanceTimersByTimeAsync(0)
    controller.abort()

    // A minute-long wait must not outlive the run that asked for the slot.
    await expect(pending).rejects.toThrowError(/abort/i)
  })

  it('refuses a slot outright to an already-cancelled caller', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(acquire({ signal: controller.signal })).rejects.toThrow()
  })

  it('only calls the budget tight once Discogs has said so', () => {
    expect(isBudgetTight({ limit: 60, remaining: null, issuedInWindow: 0, lastSeenAt: null })).toBe(
      false,
    )
    expect(isBudgetTight({ limit: 60, remaining: 25, issuedInWindow: 0, lastSeenAt: 1 })).toBe(
      false,
    )
    expect(isBudgetTight({ limit: 60, remaining: 4, issuedInWindow: 0, lastSeenAt: 1 })).toBe(true)
  })
})
