import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addToWantlist, searchReleases, type SearchResult } from '../lib/api'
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
  if (score > 0.9) return 'text-green-400'
  if (score > 0.7) return 'text-amber-400'
  return 'text-neutral-500'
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

  // Selecting a different album makes the previous results meaningless.
  useEffect(() => {
    setResults(null)
    setStrategyUsed(null)
    setError(null)
  }, [album.id])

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
    <section className="flex max-h-[calc(100vh-9rem)] flex-col rounded border border-neutral-700 bg-neutral-900/70">
      <header className="flex items-start gap-3 border-b border-neutral-800 p-3">
        {album.images?.[0]?.url && (
          <img
            src={album.images[0].url}
            alt=""
            className="size-14 rounded object-cover"
          />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{album.name}</h2>
          <p className="truncate text-xs text-neutral-400">
            {album.artists.map((a) => a.name).join(', ')}
          </p>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            {album.release_date?.slice(0, 4)}
            {album.total_tracks ? ` · ${album.total_tracks} tracks` : ''}
            {album.external_ids?.upc ? ` · UPC ${album.external_ids.upc}` : ' · no UPC'}
          </p>
        </div>
        <button
          onClick={onClose}
          title="close panel"
          className="rounded px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-800"
        >
          ✕
        </button>
      </header>

      <div className="space-y-2 border-b border-neutral-800 p-3">
        <button
          onClick={() => void findEditions()}
          disabled={busy || !discogsUser}
          className="w-full rounded bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-40"
        >
          {busy ? 'Searching Discogs…' : 'Find CD editions on Discogs'}
        </button>
        {!discogsUser && (
          <p className="text-[11px] text-amber-400">Set DISCOGS_TOKEN in .dev.vars to search and add.</p>
        )}
        {strategyUsed && (
          <p className="text-[11px] text-neutral-500">matched via {strategyUsed}</p>
        )}
        {error && <p className="text-[11px] text-red-400">{error}</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {results === null && (
          <p className="text-xs text-neutral-500">
            No search run yet. A barcode match wins outright; otherwise candidates are
            scored and you pick the pressing.
          </p>
        )}

        {results?.length === 0 && (
          <p className="text-xs text-neutral-400">
            No CD releases found. The pressing may be listed under a different artist
            spelling — worth a manual search on Discogs.
          </p>
        )}

        <ul className="space-y-2">
          {(results ?? []).map(({ release, score, reasons }) => {
            const r = release as SearchResult
            const isWanted = wanted.has(release.id) || added.has(release.id)
            const isOwned = owned.has(release.id)

            return (
              <li
                key={release.id}
                className="rounded border border-neutral-800 p-2 hover:border-neutral-700"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-xs font-medium ${scoreColor(score)}`}>
                    {Math.round(score * 100)}%
                  </span>
                  <span className="text-[10px] text-neutral-600">
                    {reasons.join(', ')}
                  </span>
                </div>

                <a
                  href={`https://www.discogs.com/release/${release.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 block text-xs underline decoration-dotted hover:text-white"
                >
                  {release.title}
                </a>

                <p className="mt-1 text-[11px] text-neutral-500">
                  {[
                    release.year ?? '—',
                    release.country,
                    (release.format ?? []).join(', '),
                    [(r.label ?? [])[0], r.catno].filter(Boolean).join(' '),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>

                <div className="mt-2">
                  {isOwned ? (
                    <span className="text-[11px] text-neutral-500">owned</span>
                  ) : isWanted ? (
                    <span className="text-[11px] text-green-400">on wantlist</span>
                  ) : (
                    <button
                      onClick={() => void add(release.id)}
                      disabled={!discogsUser}
                      className="rounded bg-neutral-800 px-2 py-1 text-[11px] hover:bg-neutral-700 disabled:opacity-40"
                    >
                      + wantlist
                    </button>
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
