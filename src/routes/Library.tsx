import { useMemo, useState } from 'react'
import {
  idSet,
  useCollection,
  useDiscogsUser,
  useSpotifyLibrary,
  useWantlist,
} from '../lib/hooks'
import { isLoggedIn, type SpotifyAlbum } from '../lib/spotify'
import MatchPanel from '../components/MatchPanel'

/**
 * Spotify library as a scrollable list, with everything you can do to the
 * selected album in a side panel.
 *
 * A list beats the old cover grid here: the useful discriminators are artist,
 * year, and whether a UPC exists (a barcode makes the Discogs match exact), and
 * those read far faster in rows than under thumbnails.
 */
export default function Library() {
  const spotifyReady = isLoggedIn()
  const discogsUser = useDiscogsUser()

  const library = useSpotifyLibrary(spotifyReady)
  const wantlist = useWantlist()
  const collection = useCollection()

  const [filter, setFilter] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const wanted = useMemo(() => idSet(wantlist.data), [wantlist.data])
  const owned = useMemo(() => idSet(collection.data), [collection.data])

  const albums = useMemo(() => {
    const all = library.data ?? []
    const q = filter.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.artists.some((ar) => ar.name.toLowerCase().includes(q)),
    )
  }, [library.data, filter])

  // Keep the panel open when a filter change hides the selected row.
  const selected: SpotifyAlbum | null =
    (library.data ?? []).find((a) => a.id === selectedId) ?? null

  if (!spotifyReady) {
    return (
      <p className="text-sm text-neutral-400">
        Connect Spotify above to load your saved albums.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by album or artist…"
          className="w-64 rounded border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm outline-none focus:border-neutral-500"
        />
        <span className="text-xs text-neutral-500">
          {library.isFetching
            ? 'Loading library…'
            : `${albums.length} of ${library.data?.length ?? 0} albums`}
        </span>
        {!discogsUser && (
          <span className="text-xs text-amber-400">
            Set DISCOGS_TOKEN in .dev.vars for wantlist adds and owned/wanted marks.
          </span>
        )}
        {(wantlist.isFetching || collection.isFetching) && (
          <span className="text-xs text-neutral-500">Loading Discogs data…</span>
        )}
      </div>

      {library.error && (
        <p className="text-sm text-red-400">{(library.error as Error).message}</p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <ul className="max-h-[calc(100vh-9rem)] divide-y divide-neutral-800 overflow-y-auto rounded border border-neutral-800">
          {albums.map((album) => {
            const isSelected = album.id === selectedId
            return (
              <li key={album.id}>
                <button
                  onClick={() => setSelectedId(album.id)}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                    isSelected
                      ? 'bg-neutral-800/80'
                      : 'hover:bg-neutral-900 focus-visible:bg-neutral-900'
                  }`}
                >
                  {album.images?.at(-1)?.url ? (
                    <img
                      src={album.images.at(-1)?.url}
                      alt=""
                      className="size-10 shrink-0 rounded object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="size-10 shrink-0 rounded bg-neutral-800" />
                  )}

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{album.name}</span>
                    <span className="block truncate text-xs text-neutral-400">
                      {album.artists.map((a) => a.name).join(', ')}
                    </span>
                  </span>

                  <span className="shrink-0 text-right text-[11px] text-neutral-500">
                    <span className="block">{album.release_date?.slice(0, 4)}</span>
                    {album.external_ids?.upc && (
                      <span className="block text-neutral-600" title="has a barcode">
                        UPC
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}

          {albums.length === 0 && !library.isFetching && (
            <li className="px-3 py-6 text-center text-xs text-neutral-500">
              {library.data?.length ? 'Nothing matches that filter.' : 'No saved albums.'}
            </li>
          )}
        </ul>

        <div className="lg:sticky lg:top-4 lg:self-start">
          {selected ? (
            <MatchPanel
              album={selected}
              discogsUser={discogsUser}
              wanted={wanted}
              owned={owned}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <p className="rounded border border-dashed border-neutral-800 p-4 text-xs text-neutral-500">
              Pick an album on the left to find its CD pressings on Discogs.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
