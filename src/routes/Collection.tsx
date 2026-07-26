import { useMemo, useState } from 'react'
import type { WantlistEntry } from '../lib/api'
import { idSet, useCollection, useDiscogsUser, useWantlist } from '../lib/hooks'

/**
 * What you already own on Discogs.
 *
 * Same shared query the Spotify library uses for its "owned" badge, so opening
 * this tab costs no extra rate-limited pages.
 */

type SortKey = 'title' | 'year' | 'label'

function artist(entry: WantlistEntry): string {
  return (entry.basic_information.artists ?? []).map((a) => a.name).join(', ')
}

function label(entry: WantlistEntry): string {
  const first = entry.basic_information.labels?.[0]
  return [first?.name, first?.catno].filter(Boolean).join(' ')
}

function haystack(entry: WantlistEntry): string {
  const info = entry.basic_information
  return [info.title, artist(entry), label(entry), String(info.year ?? '')]
    .join(' ')
    .toLowerCase()
}

function compare(a: WantlistEntry, b: WantlistEntry, key: SortKey): number {
  if (key === 'year') {
    return (a.basic_information.year ?? 0) - (b.basic_information.year ?? 0)
  }
  const left = key === 'label' ? label(a) : a.basic_information.title
  const right = key === 'label' ? label(b) : b.basic_information.title
  return left.localeCompare(right)
}

export default function Collection() {
  const username = useDiscogsUser()
  const collection = useCollection()
  const wantlist = useWantlist()

  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<SortKey>('title')

  const wanted = useMemo(() => idSet(wantlist.data), [wantlist.data])

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const entries = collection.data ?? []
    const matched =
      needle === '' ? entries : entries.filter((e) => haystack(e).includes(needle))
    // Sort a copy — the query cache is shared with the Spotify library tab.
    return [...matched].sort((a, b) => compare(a, b, sort))
  }, [collection.data, filter, sort])

  if (!username) {
    return <p className="text-sm text-neutral-400">Set DISCOGS_TOKEN in .dev.vars.</p>
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-neutral-500">
          {collection.isFetching
            ? 'Loading collection…'
            : `${rows.length} of ${(collection.data ?? []).length} owned`}
        </span>

        <button
          onClick={() => void collection.refetch()}
          disabled={collection.isFetching}
          title="re-fetch the collection from Discogs"
          className="rounded bg-neutral-800 px-3 py-1.5 text-xs hover:bg-neutral-700 disabled:opacity-40"
        >
          {collection.isFetching ? 'Refreshing…' : 'Refresh collection'}
        </button>

        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="filter by artist, title, label, cat#"
          className="w-72 rounded bg-neutral-900 px-2 py-1.5 text-xs ring-1 ring-neutral-800 outline-none focus:ring-neutral-600"
        />

        <label className="text-xs text-neutral-500">
          sort
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="ml-2 rounded bg-neutral-900 px-2 py-1 text-xs ring-1 ring-neutral-800"
          >
            <option value="title">title</option>
            <option value="year">year</option>
            <option value="label">label</option>
          </select>
        </label>

        {collection.error && (
          <span className="text-xs text-red-400">{collection.error.message}</span>
        )}
      </div>

      <div className="table-scroll">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead className="text-neutral-500">
            <tr>
              <th className="py-1 pr-3">Artist</th>
              <th className="py-1 pr-3">Release</th>
              <th className="py-1 pr-3">Year</th>
              <th className="py-1 pr-3">Format</th>
              <th className="py-1 pr-3">Label / cat#</th>
              <th className="py-1 pr-3"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => {
              const info = entry.basic_information
              return (
                <tr key={entry.id} className="border-t border-neutral-800">
                  <td className="py-1.5 pr-3 text-neutral-400">{artist(entry) || '—'}</td>
                  <td className="py-1.5 pr-3">
                    <a
                      href={`https://www.discogs.com/release/${entry.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-dotted hover:text-white"
                    >
                      {info.title}
                    </a>
                    {wanted.has(entry.id) && (
                      <span className="ml-2 rounded bg-blue-900/40 px-1.5 py-0.5 text-blue-300">
                        also wanted
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-400">{info.year ?? '—'}</td>
                  <td className="py-1.5 pr-3 text-neutral-400">
                    {(info.formats ?? []).map((f) => f.name).join(', ') || '—'}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-400">{label(entry) || '—'}</td>
                  <td className="py-1.5 pr-3">
                    <a
                      href={`https://www.discogs.com/sell/release/${entry.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded bg-neutral-800 px-2 py-1 hover:bg-neutral-700"
                    >
                      marketplace ↗
                    </a>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
