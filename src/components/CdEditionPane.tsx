import { useState } from 'react'
import { type EmbedTarget } from '../lib/api'
import { useRelease } from '../lib/hooks'
import { Button, Field, Select } from '../ui'
import CdEditionDetail from './CdEditionDetail'
import CdEditionPage from './CdEditionPage'

/**
 * The right-hand half of the match panel: one CD edition, two ways.
 *
 * `detail` is the API view and the default, because it is fast and cannot be refused.
 * `page` is the real Discogs page, rendered by the collector and framed — richer, but
 * it costs a browser navigation. Which one you prefer is remembered for the session
 * rather than per release: clicking through five candidates should not mean choosing
 * the page view five times.
 */

const TARGET_LABELS: ReadonlyArray<{ value: EmbedTarget; label: string }> = [
  { value: 'release', label: 'Release page' },
  { value: 'marketplace', label: 'Copies for sale' },
  { value: 'versions', label: 'All CD versions' },
]

type ViewMode = 'detail' | 'page'

/**
 * Session-scoped, and deliberately module-level. A `useState` initial value would
 * reset every time the pane remounts for a new candidate, which is exactly the
 * annoyance this avoids.
 */
let preferredMode: ViewMode = 'detail'
let preferredTarget: EmbedTarget = 'release'

interface CdEditionPaneProps {
  releaseId: number
}

export default function CdEditionPane({ releaseId }: CdEditionPaneProps) {
  const [mode, setMode] = useState<ViewMode>(preferredMode)
  const [target, setTarget] = useState<EmbedTarget>(preferredTarget)

  // Already in the cache once the detail view has run, so this costs nothing. It is
  // only needed because the versions page is keyed by master, not by release.
  const release = useRelease(releaseId)
  const masterId = release.data?.master_id ?? null

  function chooseMode(next: ViewMode): void {
    preferredMode = next
    setMode(next)
  }

  function chooseTarget(next: EmbedTarget): void {
    preferredTarget = next
    setTarget(next)
  }

  // The versions page needs a master; a one-off pressing has none, and falling back
  // to the release page is more use than an empty frame.
  const noMaster = target === 'versions' && masterId === null
  const effectiveTarget: EmbedTarget = noMaster ? 'release' : target
  const embedId = effectiveTarget === 'versions' && masterId !== null ? masterId : releaseId

  return (
    <section className="flex min-h-0 flex-col" aria-label="CD edition">
      <div className="border-ink-600 flex flex-wrap items-end justify-between gap-2 border-b p-2">
        <div className="flex gap-1" role="group" aria-label="How to show this edition">
          <Button
            size="sm"
            variant={mode === 'detail' ? 'primary' : 'quiet'}
            aria-pressed={mode === 'detail'}
            onClick={() => chooseMode('detail')}
          >
            Detail
          </Button>
          <Button
            size="sm"
            variant={mode === 'page' ? 'primary' : 'quiet'}
            aria-pressed={mode === 'page'}
            onClick={() => chooseMode('page')}
          >
            Discogs page
          </Button>
        </div>

        {mode === 'page' && (
          <Field label="Page" hideLabel>
            {(id) => (
              <Select
                id={id}
                value={target}
                onChange={(e) => chooseTarget(toTarget(e.target.value))}
                className="text-xs"
              >
                {TARGET_LABELS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {mode === 'detail' ? (
          <CdEditionDetail releaseId={releaseId} />
        ) : (
          <CdEditionPage
            // Remount on a different page so the probe re-runs from a clean state
            // rather than showing the previous page's failure.
            key={`${effectiveTarget}-${embedId}`}
            target={effectiveTarget}
            id={embedId}
            title={titleFor(effectiveTarget)}
            fallbackHref={fallbackHref(effectiveTarget, embedId)}
          />
        )}
      </div>

      {mode === 'page' && noMaster && (
        <p className="text-chalk-faint text-micro border-ink-600 border-t p-2">
          Discogs lists no master for this pressing, so there are no other versions to compare —
          showing the release page instead.
        </p>
      )}
    </section>
  )
}

function toTarget(value: string): EmbedTarget {
  if (value === 'marketplace' || value === 'versions') return value
  return 'release'
}

function titleFor(target: EmbedTarget): string {
  if (target === 'marketplace') return 'Discogs copies for sale'
  if (target === 'versions') return 'Discogs CD versions of this album'
  return 'Discogs release page'
}

function fallbackHref(target: EmbedTarget, id: number): string {
  if (target === 'marketplace') return `https://www.discogs.com/sell/release/${id}`
  if (target === 'versions') return `https://www.discogs.com/master/${id}`
  return `https://www.discogs.com/release/${id}`
}
