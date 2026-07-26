import { describe, it, expect } from 'vitest'
import {
  normalizeTitle,
  normalizeArtist,
  splitDiscogsTitle,
  similarity,
  barcodeMatches,
  scoreCandidate,
  rankCandidates,
  buildSearchStrategies,
  type SpotifyAlbumLike,
  type DiscogsReleaseLike,
} from '../src/lib/match'

const album: SpotifyAlbumLike = {
  name: 'Example Album (Deluxe Edition)',
  artists: [{ name: 'Example Artist' }],
  release_date: '1997-03-04',
  external_ids: { upc: '0123456789012' },
}

describe('normalizeTitle', () => {
  it('strips parenthetical edition noise', () => {
    expect(normalizeTitle('Example Album (Deluxe Edition)')).toBe('example album')
    expect(normalizeTitle('Example Album [Expanded Edition]')).toBe('example album')
  })

  it('strips trailing dash-remaster suffixes', () => {
    expect(normalizeTitle('Example Album - 2011 Remastered')).toBe('example album')
  })

  it('strips featured-artist clauses', () => {
    expect(normalizeTitle('Some Song feat. Someone Else')).toBe('some song')
  })

  it('keeps a plain title untouched apart from casing', () => {
    expect(normalizeTitle('Example Album')).toBe('example album')
  })

  it('does not strip parentheses carrying real title content', () => {
    expect(normalizeTitle('Album (Live In Tokyo)')).toBe('album live in tokyo')
  })
})

describe('normalizeArtist', () => {
  it('drops the Discogs numeric disambiguator', () => {
    expect(normalizeArtist('Nirvana (2)')).toBe('nirvana')
  })
})

describe('splitDiscogsTitle', () => {
  it('splits on the first " - " only', () => {
    expect(splitDiscogsTitle('Example Artist - Album - Special')).toEqual({
      artist: 'Example Artist',
      album: 'Album - Special',
    })
  })

  it('treats a dashless title as album-only', () => {
    expect(splitDiscogsTitle('Untitled')).toEqual({ artist: '', album: 'Untitled' })
  })
})

describe('similarity', () => {
  it('is 1 for identical strings and 0 for disjoint ones', () => {
    expect(similarity('abc', 'abc')).toBe(1)
    expect(similarity('abcd', 'wxyz')).toBe(0)
  })

  it('scores near-misses high', () => {
    expect(similarity('example album', 'example albums')).toBeGreaterThan(0.9)
  })
})

describe('barcodeMatches', () => {
  it('matches across UPC-A / EAN-13 leading-zero differences', () => {
    expect(barcodeMatches('0123456789012', ['123456789012'])).toBe(true)
    expect(barcodeMatches('123456789012', ['0123456789012'])).toBe(true)
  })

  it('ignores formatting characters', () => {
    expect(barcodeMatches('0 12345-67890 12', ['0123456789012'])).toBe(true)
  })

  it('rejects a different barcode, and a missing one', () => {
    expect(barcodeMatches('0123456789012', ['9999999999999'])).toBe(false)
    expect(barcodeMatches(undefined, ['0123456789012'])).toBe(false)
  })
})

describe('scoreCandidate', () => {
  it('short-circuits to certainty on a barcode hit', () => {
    const release: DiscogsReleaseLike = {
      id: 249504,
      title: 'Totally Different - Nothing Alike',
      barcode: ['0123456789012'],
    }
    const scored = scoreCandidate(album, release)
    expect(scored.score).toBe(1)
    expect(scored.reasons).toContain('barcode match')
  })

  it('scores a clean title+artist+year match highly', () => {
    const scored = scoreCandidate(album, {
      id: 1,
      title: 'Example Artist - Example Album',
      year: 1997,
    })
    expect(scored.score).toBeGreaterThan(0.9)
    expect(scored.reasons).toEqual(
      expect.arrayContaining(['title match', 'artist match', 'same year']),
    )
  })

  it('scores an unrelated release low', () => {
    const scored = scoreCandidate(album, {
      id: 2,
      title: 'Another Band - Completely Other Record',
      year: 2015,
    })
    expect(scored.score).toBeLessThan(0.4)
  })

  it('never lets community popularity outweigh a bad title', () => {
    const popular = scoreCandidate(album, {
      id: 3,
      title: 'Another Band - Completely Other Record',
      community: { have: 5_000_000 },
    })
    expect(popular.score).toBeLessThan(0.4)
  })
})

describe('rankCandidates', () => {
  it('puts the barcode match first even when listed last', () => {
    const ranked = rankCandidates(album, [
      { id: 1, title: 'Example Artist - Example Album', year: 2015 },
      { id: 2, title: 'Wrong Artist - Wrong Album' },
      { id: 3, title: 'Obscure Pressing', barcode: ['0123456789012'] },
    ])
    expect(ranked[0]?.release.id).toBe(3)
    expect(ranked[ranked.length - 1]?.release.id).toBe(2)
  })
})

describe('buildSearchStrategies', () => {
  it('tries barcode first when a UPC is present', () => {
    const strategies = buildSearchStrategies(album)
    expect(strategies[0]?.label).toBe('barcode')
    expect(strategies[0]?.params['barcode']).toBe('0123456789012')
    expect(strategies.map((s) => s.label)).toContain('artist + simplified title')
  })

  it('falls back to artist+title when the UPC is missing', () => {
    const strategies = buildSearchStrategies({
      name: 'Example Album',
      artists: [{ name: 'Example Artist' }],
    })
    expect(strategies[0]?.label).toBe('artist + title')
    expect(strategies.every((s) => s.params['format'] === 'CD')).toBe(true)
  })
})
