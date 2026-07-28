import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addToWantlist, searchReleases, type SearchResult } from '../lib/api'
import { formatCount } from '../lib/format'
import { SETUP } from '../lib/copy'
import { Badge, Button, LinkOut, Num, useEscape, useReturnFocus } from '../ui'
import { buildSearchStrategies, rankCandidates, type ScoredRelease } from '../lib/match'
import type { SpotifyAlbum } from '../lib/spotify'

/**
 * Side panel for one selected Spotify album: find its CD pressings on Discogs and
 * push the right one to your wantlist.
 *
 * Candidates are cards rather than table rows — the panel is narrow, and the
 * decision is per-pressing (score, country, label, cat#), not a column scan.
 */

interface MatchPanelProps {
  album: SpotifyAlbum
  discogsUser: string | null
  wanted: Set<number>
  owned: Set<number>
  onClose: () => void
}

function scoreColor(score: number): string {
  if (score > 0.9) return 'text-ok'
  if (score > 0.7) return 'text-sticker'
  return 'text-chalk-faint'
}

export default function MatchPanel({
  album,
  discogsUser,
  wanted,
  owned,
  onClose,
}: MatchPanelProps) {
  const queryClient = useQueryClient()
  const [results, setResults] = useState<ScoredRelease[] | null>(null)
  const [strategyUsed, setStrategyUsed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<Set<number>>(new Set())

  const heading = useRef<HTMLHeadingElement>(null)

  // Opening the panel moves focus into it; closing puts focus back on the row
  // that opened it, which previously ended up on a removed node.
  useReturnFocus(true)
  useEscape(true, onClose)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  // Selecting a different album makes the previous results meaningless. The
  // parent keys this component by album id, so switching albums remounts it and
  // every piece of state above resets on its own — no effect needed.

  async function findEditions(): Promise<void> {
    setBusy(true)
    setError(null)
    setResults(null)
    try {
      // Strategies run in descending precision; stop at the first that hits.
      for (const strategy of buildSearchStrategies(album)) {
        const found: SearchResult[] = await searchReleases(strategy.params)
        if (found.length > 0) {
          setStrategyUsed(strategy.label)
          setResults(rankCandidates(album, found))
          return
        }
      }
      setStrategyUsed(null)
      setResults([])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function add(releaseId: number): Promise<void> {
    if (!discogsUser) return
    try {
      await addToWantlist(discogsUser, releaseId, `via Spotify: ${album.name}`)
      setAdded((prev) => new Set(prev).add(releaseId))
      await queryClient.invalidateQueries({ queryKey: ['wantlist', discogsUser] })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <section className="border-ink-600 bg-ink-800 shadow-panel flex max-h-[calc(100vh-14rem)] flex-col rounded-sm border">
      <header className="border-ink-600 flex items-start gap-3 border-b p-3">
        {album.images?.[0]?.url && (
          <img src={album.images[0].url} alt="" className="size-14 rounded-sm object-cover" />
        )}
        <div className="min-w-0 flex-1">
          {/* Focused on mount so opening the panel takes the keyboard with it. */}
          <h2 ref={heading} tabIndex={-1} className="truncate text-sm font-semibold">
            {album.name}
          </h2>
          <p className="text-chalk-muted truncate text-xs">
            {album.artists.map((a) => a.name).join(', ')}
          </p>
          <p className="text-chalk-faint text-micro mt-0.5">
            {album.release_date?.slice(0, 4)}
            {album.total_tracks ? ` · ${album.total_tracks} tracks` : ''}
            {album.external_ids?.upc ? ` · UPC ${album.external_ids.upc}` : ' · no UPC'}
          </p>
        </div>
        <Button variant="quiet" size="sm" onClick={onClose} aria-label="Close this panel">
          ✕
        </Button>
      </header>

      <div className="border-ink-600 space-y-2 border-b p-3">
        <Button
          variant="primary"
          onClick={() => void findEditions()}
          disabled={busy || !discogsUser}
          loading={busy}
          className="w-full"
        >
          {busy ? 'Searching Discogs…' : 'Find editions on Discogs'}
        </Button>
        {!discogsUser && <p className="text-micro text-sticker">{SETUP.noDiscogsToken}</p>}
        {strategyUsed && <p className="text-chalk-faint text-micro">matched via {strategyUsed}</p>}
        {error && (
          <p role="alert" className="text-micro text-stamp-text">
            {error}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {results === null && (
          <p className="text-chalk-muted text-xs">
            No search run yet. A barcode match wins outright; otherwise candidates are scored and
            you pick the pressing.
          </p>
        )}

        {results?.length === 0 && (
          <p className="text-chalk-muted text-xs">
            No releases found. The pressing may be listed under a different artist spelling — worth
            a manual search on Discogs.
          </p>
        )}

        <ul className="space-y-2">
          {(results ?? []).map(({ release, score, reasons }) => {
            const r = release as SearchResult
            const isWanted = wanted.has(release.id) || added.has(release.id)
            const isOwned = owned.has(release.id)
            const want = r.community?.want
            const have = r.community?.have

            return (
              <li
                key={release.id}
                className="border-ink-600 hover:border-ink-500 rounded-sm border p-2"
              >
                <div className="flex gap-2">
                  {/* Sleeve variants are a visual difference, and this thumbnail
                      was already being fetched and thrown away. */}
                  {r.thumb ? (
                    <img
                      src={r.thumb}
                      alt=""
                      className="size-10 shrink-0 rounded-sm object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="bg-ink-700 size-10 shrink-0 rounded-sm" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <LinkOut
                        href={`https://www.discogs.com/release/${release.id}`}
                        label={`${release.title} on Discogs`}
                        className="min-w-0 flex-1 truncate text-xs"
                      >
                        {release.title}
                      </LinkOut>
                      <Num className={`text-xs font-medium ${scoreColor(score)}`}>
                        {Math.round(score * 100)}%
                      </Num>
                    </div>

                    <p className="text-chalk-faint text-micro mt-1">
                      {[
                        release.year ?? '',
                        release.country ?? '',
                        (release.format ?? []).join(', '),
                        [(r.label ?? [])[0], r.catno].filter(Boolean).join(' '),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>

                    {/* Rarity and demand: the most collector-relevant numbers
                        Discogs publishes, previously used only for scoring. */}
                    {(want !== undefined || have !== undefined) && (
                      <p className="text-chalk-faint text-micro mt-0.5">
                        {want !== undefined ? `${formatCount(want)} want` : ''}
                        {want !== undefined && have !== undefined ? ' · ' : ''}
                        {have !== undefined ? `${formatCount(have)} own` : ''}
                      </p>
                    )}
                  </div>
                </div>

                {/* The reasons the score exists, promoted out of a comma-joined
                    line rendered in the least readable colour the app owned. */}
                {reasons.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {reasons.map((reason) => (
                      <Badge key={reason} tone={reason === 'barcode match' ? 'ok' : 'neutral'}>
                        {reason}
                      </Badge>
                    ))}
                  </div>
                )}

                <div className="mt-2">
                  {isOwned ? (
                    <Badge tone="neutral">owned</Badge>
                  ) : isWanted ? (
                    <Badge tone="ok">on wantlist</Badge>
                  ) : (
                    <Button size="sm" onClick={() => void add(release.id)} disabled={!discogsUser}>
                      Add to wantlist
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
