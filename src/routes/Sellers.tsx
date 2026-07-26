import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getSellers,
  syncSeller,
  trackSeller,
  untrackSeller,
  type SyncResult,
} from '../lib/api'

/**
 * Tracked sellers and their cached inventories.
 *
 * Because Discogs will not tell us who is selling a given release, we invert
 * the question: pick sellers worth watching, cache what they hold, and let the
 * Bulk buy tab intersect that against the wantlist.
 *
 * Syncing is chunked — the worker returns a cursor and the client drives the
 * next chunk, keeping each invocation under the subrequest cap.
 */
export default function Sellers() {
  const queryClient = useQueryClient()
  const { data, isFetching } = useQuery({ queryKey: ['sellers'], queryFn: getSellers })

  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sellers'] })

  async function add() {
    const name = username.trim()
    if (!name) return
    setError(null)
    try {
      await trackSeller(name)
      setUsername('')
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function sync(name: string) {
    setBusy(name)
    setError(null)
    setProgress(null)
    try {
      const total = await syncSeller(name, (r: SyncResult) =>
        setProgress(`page ${r.lastPage}/${r.totalPages} · ${r.written} written`),
      )
      setProgress(`done — ${total} listings cached`)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function remove(name: string) {
    setError(null)
    try {
      await untrackSeller(name)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const sellers = data?.sellers ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
          }}
          placeholder="Discogs seller username"
          className="w-64 rounded border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm outline-none focus:border-neutral-500"
        />
        <button
          onClick={() => void add()}
          className="rounded bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-600"
        >
          Track seller
        </button>
        <span className="text-xs text-neutral-500">
          {isFetching ? 'Loading…' : `${sellers.length} known`}
        </span>
      </div>

      <p className="max-w-2xl text-xs text-neutral-500">
        Seed this from sellers you have bought from before, or shops in your country
        with low shipping. A 5,000-item inventory takes roughly a minute to sync at
        Discogs' 60 requests/minute limit.
      </p>

      {progress && <p className="text-xs text-neutral-400">{progress}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="table-scroll">
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead className="text-neutral-500">
            <tr>
              <th className="py-1 pr-3">Seller</th>
              <th className="py-1 pr-3">Tracked</th>
              <th className="py-1 pr-3">Cached listings</th>
              <th className="py-1 pr-3">Last synced</th>
              <th className="py-1 pr-3"></th>
            </tr>
          </thead>
          <tbody>
            {sellers.map((s) => (
              <tr key={s.username} className="border-t border-neutral-800">
                <td className="py-1.5 pr-3">
                  <a
                    href={`https://www.discogs.com/seller/${encodeURIComponent(s.username)}/profile`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-dotted hover:text-white"
                  >
                    {s.username}
                  </a>
                </td>
                <td className="py-1.5 pr-3 text-neutral-400">
                  {s.tracked ? 'yes' : 'seen via extension'}
                </td>
                <td className="py-1.5 pr-3 text-neutral-400">{s.cached_listings}</td>
                <td className="py-1.5 pr-3 text-neutral-400">
                  {s.last_synced_at
                    ? s.last_synced_at.replace('T', ' ').slice(0, 16)
                    : '—'}
                </td>
                <td className="py-1.5 pr-3">
                  <button
                    onClick={() => void sync(s.username)}
                    disabled={busy !== null}
                    className="mr-2 rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700 disabled:opacity-40"
                  >
                    {busy === s.username ? 'syncing…' : 'sync inventory'}
                  </button>
                  <button
                    onClick={() => void remove(s.username)}
                    disabled={busy !== null}
                    className="rounded px-2 py-1 text-neutral-500 hover:bg-neutral-800 hover:text-red-400 disabled:opacity-40"
                  >
                    remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
