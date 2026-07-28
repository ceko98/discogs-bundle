import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addToWantlist, searchReleases, type SearchResult } from '../lib/api'
import { SETUP } from '../lib/copy'
import { Button, useEscape, useReturnFocus } from '../ui'
import { buildSearchStrategies, rankCandidates, type ScoredRelease } from '../lib/match'
import type { SpotifyAlbum } from '../lib/spotify'
import CandidateList from './CandidateList'
import CdEditionPane from './CdEditionPane'

/**
 * One selected Spotify album: find its CD pressings on Discogs, then look at one.
 *
 * This used to end at a link. The candidates are still a narrow column — the decision
 * is per-pressing, not a column scan — but picking one now opens the edition beside
 * them instead of sending you out to a browser tab and back.
 */

interface MatchPanelProps {
  album: SpotifyAlbum
  discogsUser: string | null
  wanted: Set<number>
  owned: Set<number>
  onClose: () => void
  /** The height budget, owned by the route so the rail and the panel agree. */
  heightClass?: string
}

/** Wide enough for a scored candidate card, narrow enough to leave the pane room. */
const CANDIDATE_COLUMN = 'xl:grid-cols-[19rem_minmax(0,1fr)]'

export default function MatchPanel({
  album,
  discogsUser,
  wanted,
  owned,
  onClose,
  heightClass = '',
}: MatchPanelProps) {
  const queryClient = useQueryClient()
  const [results, setResults] = useState<ScoredRelease[] | null>(null)
  const [strategyUsed, setStrategyUsed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<Set<number>>(new Set())
  const [selectedReleaseId, setSelectedReleaseId] = useState<number | null>(null)

  const heading = useRef<HTMLHeadingElement>(null)

  // Opening the panel moves focus into it; closing puts focus back on the row
  // that opened it, which previously ended up on a removed node.
  useReturnFocus(true)

  /**
   * Escape backs out one step at a time. Closing the whole panel while someone reads
   * a CD page would throw away both the edition and the search behind it, so the
   * edition goes first and the panel closes only once nothing is open inside it.
   */
  const escape = useCallback(() => {
    if (selectedReleaseId !== null) {
      setSelectedReleaseId(null)
      return
    }
    onClose()
  }, [selectedReleaseId, onClose])
  useEscape(true, escape)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  // Selecting a different album makes the previous results meaningless. The parent
  // keys this component by album id, so switching albums remounts it and every piece
  // of state above resets on its own — no effect needed.

  async function findEditions(): Promise<void> {
    setBusy(true)
    setError(null)
    setResults(null)
    setSelectedReleaseId(null)
    try {
      // Strategies run in descending precision; stop at the first that hits.
      for (const strategy of buildSearchStrategies(album)) {
        const found: SearchResult[] = await searchReleases(strategy.params)
        if (found.length > 0) {
          const ranked = rankCandidates(album, found)
          setStrategyUsed(strategy.label)
          setResults(ranked)
          // A barcode match is the one result certain enough to open unasked.
          const best = ranked[0]
          if (best && best.reasons.includes('barcode match')) {
            setSelectedReleaseId(best.release.id)
          }
          return
        }
      }
      setStrategyUsed(null)
      setResults([])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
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
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section
      className={`border-ink-600 bg-ink-800 shadow-panel flex flex-col rounded-sm border ${heightClass}`}
    >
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

      <div className={`grid min-h-0 flex-1 grid-cols-1 ${CANDIDATE_COLUMN}`}>
        <div className="border-ink-600 flex min-h-0 flex-col xl:border-r">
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
            {strategyUsed && (
              <p className="text-chalk-faint text-micro">matched via {strategyUsed}</p>
            )}
            {error && (
              <p role="alert" className="text-micro text-stamp-text">
                {error}
              </p>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <CandidateList
              results={results}
              wanted={wanted}
              owned={owned}
              added={added}
              canAdd={Boolean(discogsUser)}
              selectedReleaseId={selectedReleaseId}
              onInspect={setSelectedReleaseId}
              onAdd={(releaseId) => void add(releaseId)}
            />
          </div>
        </div>

        {selectedReleaseId !== null ? (
          <CdEditionPane
            // A different candidate is a different edition, so start its pane clean
            // rather than briefly showing the last one's data.
            key={selectedReleaseId}
            releaseId={selectedReleaseId}
          />
        ) : (
          <p className="text-chalk-faint p-4 text-xs">
            {results === null
              ? 'Run the search, then pick a pressing to read it here.'
              : 'Pick a pressing to see its tracklist, its format and what a copy costs — or open the Discogs page itself.'}
          </p>
        )}
      </div>
    </section>
  )
}
