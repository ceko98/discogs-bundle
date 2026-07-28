import { useSyncExternalStore } from 'react'

/**
 * What is running right now, and how far along it is.
 *
 * Deliberately a store outside React rather than component state or query meta:
 * a seller sync started on the Shops tab has to stay visible after navigating
 * away, and mutating a query's `meta` does not re-render anything.
 *
 * `total: null` is load-bearing. Most of these operations genuinely do not know
 * their size until the first page comes back, and a bar frozen at 0% pretending
 * to be determinate is worse than an honest indeterminate sweep.
 */

export type TaskKind =
  | 'wantlist'
  | 'collection'
  | 'spotify-library'
  | 'market-stats'
  | 'seller-sync'
  | 'collect'
  | 'bulk-collect'

export type TaskState = 'running' | 'stalled'

export interface Task {
  /** Stable per operation, e.g. 'seller-sync:example_shop'. */
  id: string
  kind: TaskKind
  label: string
  loaded: number
  total: number | null
  startedAt: number
  state: TaskState
  /** "page 3 of 12", or why a determinate bar has stopped moving. */
  detail?: string
  /** Present only when the operation can actually be stopped. */
  cancel?: () => void
}

export interface TaskInit {
  id: string
  kind: TaskKind
  label: string
  total?: number | null
  cancel?: () => void
}

/** Report progress from inside a long operation. */
export type Report = (loaded: number, total?: number | null, detail?: string) => void

const tasks = new Map<string, Task>()
const listeners = new Set<() => void>()

// useSyncExternalStore compares snapshots by reference, so the array is rebuilt
// only when something actually changed. Returning a fresh array every call
// would re-render on every tick of anything.
let snapshot: Task[] = []

function publish(): void {
  snapshot = [...tasks.values()]
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTasks(): Task[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  )
}

export function useTask(id: string): Task | undefined {
  return useTasks().find((task) => task.id === id)
}

export function startTask(init: TaskInit): void {
  tasks.set(init.id, {
    id: init.id,
    kind: init.kind,
    label: init.label,
    loaded: 0,
    total: init.total ?? null,
    startedAt: Date.now(),
    state: 'running',
    ...(init.cancel ? { cancel: init.cancel } : {}),
  })
  publish()
}

export function updateTask(id: string, patch: Partial<Omit<Task, 'id'>>): void {
  const existing = tasks.get(id)
  if (!existing) return
  tasks.set(id, { ...existing, ...patch })
  publish()
}

export function finishTask(id: string): void {
  if (tasks.delete(id)) publish()
}

/**
 * Run `fn`, publishing its progress for as long as it takes.
 *
 * The `report` handed in matches the `onProgress?: (loaded, total) => void`
 * signature the API layer already had and nobody was passing, so wiring this up
 * needed no change to those functions.
 */
export async function withProgress<T>(
  init: TaskInit,
  fn: (report: Report) => Promise<T>,
): Promise<T> {
  startTask(init)

  const report: Report = (loaded, total, detail) => {
    updateTask(init.id, {
      loaded,
      state: 'running',
      ...(total !== undefined ? { total } : {}),
      ...(detail !== undefined ? { detail } : {}),
    })
  }

  try {
    return await fn(report)
  } finally {
    // Always cleared, including on cancel: a task nobody is working on must not
    // sit in the strip claiming to be running.
    finishTask(init.id)
  }
}

/**
 * Say why a bar has stopped moving.
 *
 * Called when the rate limiter makes a walk wait. Without it the operation looks
 * hung, and the user's next move is to reload and start over.
 */
export function markStalled(id: string, reason: string): void {
  updateTask(id, { state: 'stalled', detail: reason })
}
