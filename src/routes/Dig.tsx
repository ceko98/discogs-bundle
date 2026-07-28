import { useMemo, useState } from 'react'
import {
  idSet,
  useCollection,
  useDiscogsUser,
  useSpotifyLibrary,
  useSpotifySession,
  useWantlist,
} from '../lib/hooks'
import { type SpotifyAlbum } from '../lib/spotify'
import { normalizeArtist, normalizeTitle } from '../lib/match'
import type { WantlistEntry } from '../lib/api'
import { SETUP } from '../lib/copy'
import {
  Badge,
  EmptyState,
  Field,
  QueryError,
  SectionHeader,
  Select,
  Skeleton,
  Stamp,
  TextInput,
  Toolbar,
} from '../ui'
import MatchPanel from '../components/MatchPanel'

/**
 * Digging: your saved Spotify albums, and finding the pressing to buy.
 *
 * Two changes carry this screen. It opens on what you saved most recently, which
 * is how anyone actually enters a library of a few hundred albums. And a row can
 * tell you that you already own the record, which previously required clicking
 * each album one at a time to find out.
 */

type SortKey = 'recent' | 'artist' | 'title'

/**
 * How tall the two panes are, in one place.
 *
 * The subtraction covers the connection bar, the activity strip, the nav and this
 * screen's own toolbar. It is `lg:` only: below that breakpoint the grid collapses to
 * a single column, and two stacked fixed-height scrollers inside a scrolling page is
 * a trap rather than a layout.
 */
const PANE_HEIGHT = 'lg:h-[calc(100vh-11rem)]'

/**
 * A normalized "artist|title" key for every release you own or want.
 *
 * A Spotify album id is not a Discogs release id, so an exact join is impossible
 * without having matched the album at least once. Normalizing both sides is
 * approximate on purpose, which is why the badge it feeds says "likely".
 */
function buildMatchIndex(entries: readonly WantlistEntry[] | undefined): Set<string> {
  const index = new Set<string>()
  for (const entry of entries ?? []) {
    const info = entry.basic_information
    const artist = info.artists?.[0]?.name
    if (!artist || !info.title) continue
    index.add(`${normalizeArtist(artist)}|${normalizeTitle(info.title)}`)
  }
  return index
}

function albumKey(album: SpotifyAlbum): string {
  return `${normalizeArtist(album.artists[0]?.name ?? '')}|${normalizeTitle(album.name)}`
}

export default function Dig() {
  const discogsUser = useDiscogsUser()
  const connected = useSpotifySession()
  const library = useSpotifyLibrary(connected)
  const wantlist = useWantlist()
  const collection = useCollection()

  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<SortKey>('recent')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const ownedIds = useMemo(() => idSet(collection.data), [collection.data])
  const wantedIds = useMemo(() => idSet(wantlist.data), [wantlist.data])
  const ownedKeys = useMemo(() => buildMatchIndex(collection.data), [collection.data])
  const wantedKeys = useMemo(() => buildMatchIndex(wantlist.data), [wantlist.data])

  const albums = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const matched = (library.data ?? []).filter((album) => {
      if (!needle) return true
      const haystack = `${album.name} ${album.artists.map((a) => a.name).join(' ')}`.toLowerCase()
      return haystack.includes(needle)
    })

    const sorted = [...matched]
    if (sort === 'artist') {
      sorted.sort((a, b) => (a.artists[0]?.name ?? '').localeCompare(b.artists[0]?.name ?? ''))
    } else if (sort === 'title') {
      sorted.sort((a, b) => a.name.localeCompare(b.name))
    } else {
      // Most recently saved first; albums without a stamp sink to the bottom.
      sorted.sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''))
    }
    return sorted
  }, [library.data, filter, sort])

  const selected = albums.find((album) => album.id === selectedId) ?? null

  // The heading stays even in a gated state, so every route has an h1.
  if (!connected) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Dig" />
        <EmptyState
          title="Connect Spotify to dig"
          body="Crate reads your saved albums to suggest what to look for on Discogs. Use Connect Spotify above."
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Dig"
        count={
          library.isPending
            ? 'loading your library…'
            : `${albums.length} of ${library.data?.length ?? 0} albums`
        }
      >
        {!discogsUser && <Badge tone="warn">{SETUP.noDiscogsToken}</Badge>}
      </SectionHeader>

      <Toolbar
        left={
          <>
            <Field label="Filter" hideLabel>
              {(id) => (
                <TextInput
                  id={id}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter by album or artist"
                  className="w-64"
                />
              )}
            </Field>
            <Field label="Order by">
              {(id) => (
                <Select id={id} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                  <option value="recent">Recently saved</option>
                  <option value="artist">Artist</option>
                  <option value="title">Album</option>
                </Select>
              )}
            </Field>
          </>
        }
      />

      {library.isError ? (
        <QueryError
          error={library.error}
          what="your Spotify library"
          onRetry={() => void library.refetch()}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {/* A rail, not a table: the list is now for picking an album quickly, and
              the details it used to carry are in the panel that fills the rest. */}
          <ul
            className={`border-ink-600 divide-ink-600 max-h-[calc(100vh-14rem)] divide-y overflow-y-auto rounded-sm border lg:max-h-none ${PANE_HEIGHT}`}
          >
            {albums.map((album) => {
              const key = albumKey(album)
              const likelyOwned = ownedKeys.has(key)
              const likelyWanted = wantedKeys.has(key)
              const isSelected = album.id === selectedId

              return (
                <li key={album.id}>
                  <button
                    onClick={() => setSelectedId(isSelected ? null : album.id)}
                    aria-pressed={isSelected}
                    aria-current={isSelected ? 'true' : undefined}
                    // The artist and year no longer fit beside the title at this
                    // width, and the panel says both — so they live here, where a
                    // hover or a screen reader still reaches them.
                    title={`${album.name} — ${album.artists.map((a) => a.name).join(', ')}${
                      album.release_date ? ` (${album.release_date.slice(0, 4)})` : ''
                    }`}
                    className={`flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors ${
                      isSelected ? 'bg-ink-700' : 'hover:bg-ink-700'
                    }`}
                  >
                    {album.images?.at(-1)?.url ? (
                      <img
                        src={album.images.at(-1)?.url}
                        alt=""
                        className="size-10 shrink-0 rounded-sm object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="bg-ink-700 size-10 shrink-0 rounded-sm" />
                    )}

                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-sm ${likelyOwned ? 'text-chalk-faint' : ''}`}
                      >
                        {album.name}
                      </span>
                      <span className="text-chalk-faint block truncate text-xs">
                        {album.artists.map((a) => a.name).join(', ')}
                      </span>
                    </span>

                    {/* A stamp, not a badge: two words of badge text cannot share
                        17rem with a title, and one glyph can. */}
                    {(likelyOwned || likelyWanted) && (
                      <span className="shrink-0">
                        <Stamp tone={likelyOwned ? 'neutral' : 'ok'}>
                          {likelyOwned ? 'own' : 'want'}
                        </Stamp>
                      </span>
                    )}
                  </button>
                </li>
              )
            })}

            {/* A long library walk used to leave this box completely empty,
                which reads as "there is nothing here" rather than "wait". */}
            {library.isPending && (
              <li className="space-y-2 p-3">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
                <p className="text-chalk-faint pt-1 text-xs">
                  Reading your saved albums, 50 at a time — a large library takes a moment.
                </p>
              </li>
            )}

            {albums.length === 0 && !library.isPending && (
              <li className="text-chalk-faint px-3 py-6 text-center text-xs">
                {library.data?.length ? 'Nothing matches that filter.' : 'No saved albums.'}
              </li>
            )}
          </ul>

          {/* Not sticky any more. The panel is a fixed-height pane that scrolls its
              own contents, and a sticky element wrapping a tall iframe inside a page
              that also scrolls is a scroll trap. */}
          <div className="min-w-0">
            {selected ? (
              <MatchPanel
                // Remounts on a different album, which is what clears the last
                // album's search results rather than an effect doing it by hand.
                key={selected.id}
                album={selected}
                discogsUser={discogsUser}
                wanted={wantedIds}
                owned={ownedIds}
                onClose={() => setSelectedId(null)}
                heightClass={PANE_HEIGHT}
              />
            ) : (
              <p className="border-ink-600 text-chalk-faint rounded-sm border border-dashed p-4 text-xs">
                Pick an album to find its pressings on Discogs. A barcode match wins outright;
                otherwise the candidates are scored and you choose.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
