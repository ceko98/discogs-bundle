/**
 * Matching a Spotify album to the right Discogs CD pressing.
 *
 * This is inherently fuzzy — reissues, remasters, box sets and regional
 * pressings all share a title. So the job here is to *rank*, never to decide:
 * you always pick the pressing in the UI. Barcode is the one signal strong
 * enough to trust on its own.
 */

export interface SpotifyAlbumLike {
  name: string
  artists: Array<{ name: string }>
  release_date?: string
  external_ids?: { upc?: string }
}

export interface DiscogsReleaseLike {
  id: number
  title: string
  year?: number | string
  country?: string
  barcode?: string[]
  format?: string[]
  community?: { have?: number; want?: number }
}

const NOISE = 'deluxe|remaster(?:ed)?|expanded|edition|version|anniversary|reissue|bonus|explicit|mono|stereo'

/** Strip the noise labels Spotify carries but physical pressings rarely match on. */
export function normalizeTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(new RegExp(`\\((?:[^)]*\\b(?:${NOISE})\\b[^)]*)\\)`, 'g'), ' ')
    .replace(new RegExp(`\\[(?:[^\\]]*\\b(?:${NOISE})\\b[^\\]]*)\\]`, 'g'), ' ')
    .replace(new RegExp(`\\s-\\s.*\\b(?:${NOISE})\\b.*$`, 'g'), ' ')
    .replace(/\b(?:feat|ft)\.?\s+[^,()]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Discogs disambiguates same-named artists with a trailing "(2)". */
export function normalizeArtist(raw: string): string {
  return normalizeTitle(raw.replace(/\s*\(\d+\)\s*$/, ''))
}

/** Discogs search titles are "Artist - Title"; split on the first " - " only. */
export function splitDiscogsTitle(title: string): { artist: string; album: string } {
  const idx = title.indexOf(' - ')
  if (idx === -1) return { artist: '', album: title }
  return { artist: title.slice(0, idx), album: title.slice(idx + 3) }
}

/** Dice coefficient over character bigrams — cheap and tolerant of small diffs. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0

  const bigrams = (s: string): Map<string, number> => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2)
      m.set(g, (m.get(g) ?? 0) + 1)
    }
    return m
  }

  const aB = bigrams(a)
  const bB = bigrams(b)
  let overlap = 0
  let aTotal = 0
  for (const [, count] of aB) aTotal += count
  let bTotal = 0
  for (const [g, count] of bB) {
    bTotal += count
    overlap += Math.min(count, aB.get(g) ?? 0)
  }
  return (2 * overlap) / (aTotal + bTotal)
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '')
}

/** UPC-A (12 digits) and EAN-13 differ only by a leading zero. */
export function barcodeMatches(
  upc: string | undefined,
  barcodes: string[] = [],
): boolean {
  if (!upc) return false
  const target = digitsOnly(upc).replace(/^0+/, '')
  if (!target) return false
  return barcodes.some((b) => digitsOnly(b).replace(/^0+/, '') === target)
}

export interface ScoredRelease {
  release: DiscogsReleaseLike
  score: number
  reasons: string[]
}

/**
 * 0..1 confidence that this Discogs release is the album you asked for.
 * A barcode hit short-circuits to certainty; everything else accumulates.
 */
export function scoreCandidate(
  album: SpotifyAlbumLike,
  release: DiscogsReleaseLike,
): ScoredRelease {
  const reasons: string[] = []

  if (barcodeMatches(album.external_ids?.upc, release.barcode)) {
    return { release, score: 1, reasons: ['barcode match'] }
  }

  const { artist: rawArtist, album: rawAlbum } = splitDiscogsTitle(release.title)
  const titleScore = similarity(normalizeTitle(album.name), normalizeTitle(rawAlbum))
  const artistScore = Math.max(
    0,
    ...album.artists.map((a) =>
      similarity(normalizeArtist(a.name), normalizeArtist(rawArtist)),
    ),
  )

  // Title and artist carry the weight; everything else only breaks ties.
  let score = titleScore * 0.55 + artistScore * 0.35
  if (titleScore > 0.85) reasons.push('title match')
  if (artistScore > 0.85) reasons.push('artist match')

  const spotifyYear = Number(album.release_date?.slice(0, 4))
  const releaseYear = Number(release.year)
  if (spotifyYear && releaseYear) {
    const delta = Math.abs(spotifyYear - releaseYear)
    if (delta === 0) {
      score += 0.07
      reasons.push('same year')
    } else if (delta <= 2) {
      score += 0.03
    }
  }

  const have = release.community?.have ?? 0
  if (have > 0) {
    // Popular pressings are likelier to be the one you mean, but this must
    // never outweigh a title or artist mismatch — cap it hard.
    score += Math.min(0.03, have / 100000)
  }

  return { release, score: Math.min(1, score), reasons }
}

export function rankCandidates(
  album: SpotifyAlbumLike,
  releases: DiscogsReleaseLike[],
): ScoredRelease[] {
  return releases.map((r) => scoreCandidate(album, r)).sort((a, b) => b.score - a.score)
}

export interface SearchStrategy {
  label: string
  params: Record<string, string>
}

/**
 * Search strategies in descending precision. The caller tries them in order and
 * stops at the first that returns usable results.
 */
export function buildSearchStrategies(album: SpotifyAlbumLike): SearchStrategy[] {
  const artist = album.artists[0]?.name ?? ''
  const strategies: SearchStrategy[] = []

  const upc = album.external_ids?.upc
  if (upc) {
    strategies.push({
      label: 'barcode',
      params: { barcode: digitsOnly(upc), type: 'release', format: 'CD' },
    })
  }

  strategies.push({
    label: 'artist + title',
    params: {
      artist,
      release_title: album.name,
      type: 'release',
      format: 'CD',
      per_page: '50',
    },
  })

  const loose = normalizeTitle(album.name)
  if (loose && loose !== album.name.toLowerCase()) {
    strategies.push({
      label: 'artist + simplified title',
      params: {
        artist,
        release_title: loose,
        type: 'release',
        format: 'CD',
        per_page: '50',
      },
    })
  }

  return strategies
}
