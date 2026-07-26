/**
 * Selection + bulk collect controls for the wantlist.
 *
 * Presentational on purpose: the queue itself lives in the route, because that is
 * where the collector calls and their pacing belong.
 */

export interface BulkProgress {
  total: number
  done: number
  currentTitle: string
  collected: number
  failures: Array<{ title: string; message: string }>
  finished: boolean
}

interface BulkCollectBarProps {
  selectedCount: number
  running: boolean
  canCollect: boolean
  progress: BulkProgress | null
  onClearSelection: () => void
  onCollect: () => void
  onStop: () => void
}

export default function BulkCollectBar({
  selectedCount,
  running,
  canCollect,
  progress,
  onClearSelection,
  onCollect,
  onStop,
}: BulkCollectBarProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 rounded border border-neutral-800 bg-neutral-900/40 px-3 py-2">
        <span className="text-xs text-neutral-400">
          {selectedCount} selected
          {selectedCount > 0 && (
            <button
              onClick={onClearSelection}
              className="ml-2 underline decoration-dotted hover:text-white"
            >
              clear
            </button>
          )}
        </span>

        <button
          onClick={onCollect}
          disabled={!canCollect || selectedCount === 0 || running}
          className="rounded bg-blue-800 px-3 py-1.5 text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          {running
            ? `Collecting ${progress?.done ?? 0}/${progress?.total ?? 0}…`
            : `Collect offers for ${selectedCount || 'selected'}`}
        </button>

        {running && (
          <button
            onClick={onStop}
            className="rounded bg-neutral-800 px-3 py-1.5 text-xs hover:bg-neutral-700"
          >
            Stop after current
          </button>
        )}

        {progress && (
          <span className="text-xs text-neutral-500">
            {running
              ? progress.currentTitle || 'starting…'
              : `done: ${progress.done}/${progress.total} · ${progress.collected} offers cached` +
                (progress.failures.length ? ` · ${progress.failures.length} failed` : '')}
          </span>
        )}

        <span className="text-xs text-neutral-600">
          One release at a time, paced — a bulk run is a queue, not a burst.
        </span>
      </div>

      {progress?.failures.length ? (
        <ul className="space-y-0.5 text-xs text-red-400">
          {progress.failures.map((f) => (
            <li key={f.title}>
              {f.title}: {f.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
