import { describe, it, expect } from 'vitest'
import {
  InvalidEmbedRequestError,
  embedUrl,
  isEmbedTarget,
  isValidId,
  waitSelectorFor,
  type EmbedTarget,
} from '../collector/src/embed-target'

/**
 * The open-proxy guard.
 *
 * The endpoint behind this fetches whatever URL it is given, using a browser that
 * carries a live Discogs session. So none of these assertions is cosmetic: each one is
 * the difference between "renders three Discogs pages" and "renders anything on the
 * internet with your cookies attached".
 */

const ALL_TARGETS: readonly EmbedTarget[] = ['release', 'marketplace', 'versions']

describe('embedUrl', () => {
  it('builds the release page URL', () => {
    expect(embedUrl('release', 12345)).toBe('https://www.discogs.com/release/12345')
  })

  it('builds the marketplace page URL, cheapest first', () => {
    const url = embedUrl('marketplace', 12345)
    expect(url).toContain('https://www.discogs.com/sell/release/12345')
    expect(url).toContain('sort=price%2Casc')
  })

  it('builds the master page URL for versions, because versions live on the master', () => {
    expect(embedUrl('versions', 999)).toBe('https://www.discogs.com/master/999')
  })

  it('never points anywhere but discogs.com', () => {
    for (const target of ALL_TARGETS) {
      expect(embedUrl(target, 1).startsWith('https://www.discogs.com/')).toBe(true)
    }
  })

  it.each([
    ['zero', 0],
    ['negative', -5],
    ['fractional', 12.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('rejects a %s id', (_label, id) => {
    expect(() => embedUrl('release', id)).toThrow(InvalidEmbedRequestError)
  })

  it('rejects an unknown target', () => {
    // Deliberately lying to the type system, because an untrusted query string can.
    const target = 'evil' as unknown as EmbedTarget
    expect(() => embedUrl(target, 1)).toThrow(InvalidEmbedRequestError)
  })
})

describe('isEmbedTarget', () => {
  it('accepts exactly the three known targets', () => {
    for (const target of ALL_TARGETS) {
      expect(isEmbedTarget(target)).toBe(true)
    }
  })

  it.each([['sell'], ['RELEASE'], [''], ['release '], ['../../etc/passwd']])(
    'rejects %o',
    (value) => {
      expect(isEmbedTarget(value)).toBe(false)
    },
  )

  it('rejects non-strings', () => {
    expect(isEmbedTarget(null)).toBe(false)
    expect(isEmbedTarget(undefined)).toBe(false)
    expect(isEmbedTarget(1)).toBe(false)
    expect(isEmbedTarget({})).toBe(false)
  })
})

describe('isValidId', () => {
  it('accepts a positive integer', () => {
    expect(isValidId(1)).toBe(true)
    expect(isValidId(9_999_999)).toBe(true)
  })

  it('rejects what Number() produces from junk input', () => {
    // Number('') is 0 and Number('12 OR 1=1') is NaN — both must fail.
    expect(isValidId(Number(''))).toBe(false)
    expect(isValidId(Number('12 OR 1=1'))).toBe(false)
    expect(isValidId(Number('abc'))).toBe(false)
  })

  it('rejects a numeric string, since the caller has to convert first', () => {
    expect(isValidId('12')).toBe(false)
  })
})

describe('waitSelectorFor', () => {
  it('waits for the listings table on the marketplace page', () => {
    expect(waitSelectorFor('marketplace')).toContain('marketplace-item')
  })

  it('gives every target something to wait for', () => {
    for (const target of ALL_TARGETS) {
      expect(waitSelectorFor(target)).toBeTruthy()
    }
  })
})
