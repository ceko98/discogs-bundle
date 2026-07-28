import { type SearchResult } from '../lib/api'
import { formatCount } from '../lib/format'
import { Badge, Button, Num } from '../ui'
import { type ScoredRelease } from '../lib/match'

/**
 * The ranked CD pressings for one album, as a column of cards.
 *
 * Cards rather than table rows because the decision is per-pressing — score,
 * country, label, cat# — not a column scan. A card is now a button: picking one
 * loads that edition into the pane beside it, which is the point of this screen.
 * The wantlist action stays here, on the candidate it applies to.
 */

interface CandidateListProps {
  results: ScoredRelease[] | null
  wanted: Set<number>
  owned: Set<number>
  added: Set<number>
  canAdd: boolean
  selectedReleaseId: number | null
  onInspect: (releaseId: number) => void
  onAdd: (releaseId: number) => void
}

function scoreColor(score: number): string {
  if (score > 0.9) return 'text-ok'
  if (score > 0.7) return 'text-sticker'
  return 'text-chalk-faint'
}

export default function CandidateList({
  results,
  wanted,
  owned,
  added,
  canAdd,
  selectedReleaseId,
  onInspect,
  onAdd,
}: CandidateListProps) {
  if (results === null) {
    return (
      <p className="text-chalk-muted text-xs">
        No search run yet. A barcode match wins outright; otherwise candidates are scored and you
        pick the pressing.
      </p>
    )
  }

  if (results.length === 0) {
    return (
      <p className="text-chalk-muted text-xs">
        No releases found. The pressing may be listed under a different artist spelling — worth a
        manual search on Discogs.
      </p>
    )
  }

  return (
    <ul className="space-y-2">
      {results.map(({ release, score, reasons }) => {
        // The search result carries a thumbnail and a catalogue number the ranking
        // model has no use for, so read them off the wider wire shape.
        const extra: SearchResult = { ...release, id: release.id, title: release.title }
        const isWanted = wanted.has(release.id) || added.has(release.id)
        const isOwned = owned.has(release.id)
        const isSelected = release.id === selectedReleaseId
        const want = extra.community?.want
        const have = extra.community?.have

        return (
          <li key={release.id}>
            <div
              className={`rounded-sm border transition-colors ${
                isSelected ? 'border-sticker bg-ink-700' : 'border-ink-600 hover:border-ink-500'
              }`}
            >
              {/* The whole card opens the edition; the wantlist button sits outside
                  it so one control never nests inside another. */}
              <button
                type="button"
                onClick={() => onInspect(release.id)}
                aria-pressed={isSelected}
                className="w-full p-2 text-left"
              >
                <div className="flex gap-2">
                  {extra.thumb ? (
                    <img
                      src={extra.thumb}
                      alt=""
                      className="size-10 shrink-0 rounded-sm object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="bg-ink-700 size-10 shrink-0 rounded-sm" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs">{release.title}</span>
                      <Num className={`text-xs font-medium ${scoreColor(score)}`}>
                        {Math.round(score * 100)}%
                      </Num>
                    </div>

                    <p className="text-chalk-faint text-micro mt-1">
                      {[
                        release.year ?? '',
                        release.country ?? '',
                        (release.format ?? []).join(', '),
                        [(extra.label ?? [])[0], extra.catno].filter(Boolean).join(' '),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>

                    {(want !== undefined || have !== undefined) && (
                      <p className="text-chalk-faint text-micro mt-0.5">
                        {want !== undefined ? `${formatCount(want)} want` : ''}
                        {want !== undefined && have !== undefined ? ' · ' : ''}
                        {have !== undefined ? `${formatCount(have)} own` : ''}
                      </p>
                    )}
                  </div>
                </div>

                {reasons.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {reasons.map((reason) => (
                      <Badge key={reason} tone={reason === 'barcode match' ? 'ok' : 'neutral'}>
                        {reason}
                      </Badge>
                    ))}
                  </div>
                )}
              </button>

              <div className="px-2 pb-2">
                {isOwned ? (
                  <Badge tone="neutral">owned</Badge>
                ) : isWanted ? (
                  <Badge tone="ok">on wantlist</Badge>
                ) : (
                  <Button size="sm" onClick={() => onAdd(release.id)} disabled={!canAdd}>
                    Add to wantlist
                  </Button>
                )}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
