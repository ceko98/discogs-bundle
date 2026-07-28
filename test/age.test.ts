import { describe, it, expect } from 'vitest'
import {
  ageMs,
  formatAge,
  absoluteDate,
  exactTimestamp,
  freshness,
  FRESHNESS,
} from '../src/lib/age'

/**
 * `now` is injected everywhere so these assertions do not drift with the clock.
 * The boundaries matter more than the middles: every tier change is checked on
 * both sides.
 */
const NOW = Date.parse('2026-07-28T12:00:00.000Z')

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** An ISO timestamp exactly `ms` before NOW. */
function ago(ms: number): string {
  return new Date(NOW - ms).toISOString()
}

describe('ageMs', () => {
  it('returns null when there is no timestamp', () => {
    expect(ageMs(null, NOW)).toBeNull()
    expect(ageMs(undefined, NOW)).toBeNull()
    expect(ageMs('', NOW)).toBeNull()
  })

  it('returns null for an unparseable timestamp', () => {
    expect(ageMs('not a date', NOW)).toBeNull()
  })

  it('measures elapsed milliseconds', () => {
    expect(ageMs(ago(5 * MINUTE), NOW)).toBe(5 * MINUTE)
  })

  it('clamps a future timestamp to zero rather than reporting negative age', () => {
    const future = new Date(NOW + HOUR).toISOString()
    expect(ageMs(future, NOW)).toBe(0)
  })
})

describe('formatAge', () => {
  it('says never when there is no timestamp', () => {
    expect(formatAge(null, { now: NOW })).toBe('never')
    expect(formatAge('', { now: NOW })).toBe('never')
  })

  it('says unknown for an unparseable timestamp', () => {
    expect(formatAge('nonsense', { now: NOW })).toBe('unknown')
    expect(formatAge('nonsense', { now: NOW, compact: true })).toBe('?')
  })

  it('says just now below one minute', () => {
    expect(formatAge(ago(0), { now: NOW })).toBe('just now')
    expect(formatAge(ago(MINUTE - 1), { now: NOW })).toBe('just now')
  })

  it('switches to minutes at exactly one minute', () => {
    expect(formatAge(ago(MINUTE), { now: NOW })).toBe('1m ago')
    expect(formatAge(ago(59 * MINUTE), { now: NOW })).toBe('59m ago')
  })

  it('switches to hours at exactly one hour', () => {
    expect(formatAge(ago(HOUR), { now: NOW })).toBe('1h ago')
    expect(formatAge(ago(23 * HOUR + 59 * MINUTE), { now: NOW })).toBe('23h ago')
  })

  it('switches to days at exactly one day', () => {
    expect(formatAge(ago(DAY), { now: NOW })).toBe('1d ago')
    expect(formatAge(ago(6 * DAY), { now: NOW })).toBe('6d ago')
  })

  it('switches to an absolute date at exactly seven days', () => {
    // Seven days before 28 Jul 2026 is 21 Jul 2026.
    expect(formatAge(ago(7 * DAY), { now: NOW })).toBe('on 21 Jul')
    expect(formatAge(ago(60 * DAY), { now: NOW })).toBe('on 29 May')
  })

  it('drops the ago suffix in compact form', () => {
    expect(formatAge(ago(0), { now: NOW, compact: true })).toBe('now')
    expect(formatAge(ago(7 * MINUTE), { now: NOW, compact: true })).toBe('7m')
    expect(formatAge(ago(3 * HOUR), { now: NOW, compact: true })).toBe('3h')
    expect(formatAge(ago(4 * DAY), { now: NOW, compact: true })).toBe('4d')
    expect(formatAge(ago(7 * DAY), { now: NOW, compact: true })).toBe('21 Jul')
  })
})

describe('absoluteDate', () => {
  it('formats day and short month', () => {
    expect(absoluteDate('2026-07-12T09:30:00.000Z')).toBe('12 Jul')
  })

  it('handles missing and unparseable input', () => {
    expect(absoluteDate(null)).toBe('never')
    expect(absoluteDate('nope')).toBe('unknown')
  })
})

describe('exactTimestamp', () => {
  it('returns undefined when there is nothing to show', () => {
    expect(exactTimestamp(null)).toBeUndefined()
    expect(exactTimestamp('nope')).toBeUndefined()
  })

  it('returns a full date and time for a title attribute', () => {
    expect(exactTimestamp('2026-07-12T09:30:00.000Z')).toContain('2026')
  })
})

describe('freshness', () => {
  it('reports never when there is no timestamp', () => {
    expect(freshness(null, 'slip', NOW)).toBe('never')
  })

  it('treats a slip as aging after a day and stale after a week', () => {
    expect(freshness(ago(HOUR), 'slip', NOW)).toBe('fresh')
    expect(freshness(ago(DAY - 1), 'slip', NOW)).toBe('fresh')
    expect(freshness(ago(DAY), 'slip', NOW)).toBe('aging')
    expect(freshness(ago(7 * DAY - 1), 'slip', NOW)).toBe('aging')
    expect(freshness(ago(7 * DAY), 'slip', NOW)).toBe('stale')
  })

  it('gives a seller sync a longer leash than a slip', () => {
    // The same age that makes a slip stale is merely aging for an inventory.
    expect(freshness(ago(8 * DAY), 'slip', NOW)).toBe('stale')
    expect(freshness(ago(8 * DAY), 'sellerSync', NOW)).toBe('aging')
    expect(freshness(ago(31 * DAY), 'sellerSync', NOW)).toBe('stale')
  })

  it('never reports market stats as merely aging, since aging equals stale', () => {
    expect(FRESHNESS.stats.aging).toBe(FRESHNESS.stats.stale)
    expect(freshness(ago(6 * DAY), 'stats', NOW)).toBe('fresh')
    expect(freshness(ago(7 * DAY), 'stats', NOW)).toBe('stale')
  })
})
