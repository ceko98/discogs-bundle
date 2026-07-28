import { useEffect, useState } from 'react'
import { useTasks } from '../lib/progress'
import { isBudgetTight, useRateState } from '../lib/rate'
import { Num, ProgressRow, useThrottledAnnounce } from '../ui'

/**
 * Everything currently running, in the shell rather than on a route.
 *
 * A seller sync takes about a minute and the user is free to walk to another tab
 * while it happens; when progress lived inside the route, navigating away made a
 * running operation look like one that never started.
 */
/** Seconds since a task began, as "14s" or "1m 03s". */
function elapsedLabel(startedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
}

export default function ActivityStrip() {
  const tasks = useTasks()
  const rate = useRateState()
  const announce = useThrottledAnnounce()

  const running = tasks.length > 0

  // A ticking number is the difference between "working" and "hung". It matters
  // most for the offer collector, which holds one request open for the whole
  // scrape and cannot report anything until it finishes.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  useEffect(() => {
    const first = tasks[0]
    if (!first) return
    // Throttled inside the hook: announcing every page of a forty-page walk is
    // noise a screen-reader user cannot talk over.
    const of = first.total === null ? '' : ` of ${first.total}`
    announce(`${first.label}: ${first.loaded}${of}`)
  }, [tasks, announce])

  // The budget is only worth screen space when it explains something.
  const showBudget = rate.remaining !== null && (running || isBudgetTight(rate))

  if (!running && !showBudget) return null

  return (
    <div className="border-ink-600 bg-ink-800 border-b px-4 py-2">
      <div className="space-y-2">
        {tasks.map((task) => (
          <ProgressRow
            key={task.id}
            label={task.label}
            loaded={task.loaded}
            total={task.total}
            detail={[elapsedLabel(task.startedAt, now), task.detail].filter(Boolean).join(' · ')}
            {...(task.cancel ? { onCancel: task.cancel } : {})}
          />
        ))}
      </div>

      {showBudget && (
        <p className="text-micro text-chalk-faint mt-1">
          Discogs budget <Num>{rate.remaining}</Num>/<Num>{rate.limit}</Num> this minute
          {isBudgetTight(rate) ? ' · pacing requests' : ''}
        </p>
      )}
    </div>
  )
}
