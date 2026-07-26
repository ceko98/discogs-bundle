import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { getCollection, getMe, getWantlist, type WantlistEntry } from './api'
import { getSavedAlbums, isLoggedIn, type SpotifyAlbum } from './spotify'

/**
 * Shared queries. Several routes need the same wantlist and collection, and a
 * full fetch costs many rate-limited pages — so they must resolve to one cached
 * copy, not one per route.
 */

export function useDiscogsUser(): string | null {
  const { data } = useQuery({ queryKey: ['me'], queryFn: getMe })
  return data?.discogs?.username ?? null
}

export function useWantlist(): UseQueryResult<WantlistEntry[]> {
  const username = useDiscogsUser()
  return useQuery({
    queryKey: ['wantlist', username],
    queryFn: () => getWantlist(username as string),
    enabled: Boolean(username),
  })
}

export function useCollection(): UseQueryResult<WantlistEntry[]> {
  const username = useDiscogsUser()
  return useQuery({
    queryKey: ['collection', username],
    queryFn: () => getCollection(username as string),
    enabled: Boolean(username),
  })
}

export function useSpotifyLibrary(enabled: boolean): UseQueryResult<SpotifyAlbum[]> {
  return useQuery({
    queryKey: ['spotify-library'],
    queryFn: () => getSavedAlbums(),
    enabled: enabled && isLoggedIn(),
  })
}

/** Release ids on the wantlist / in the collection, for O(1) badge lookups. */
export function idSet(entries: WantlistEntry[] | undefined): Set<number> {
  return new Set((entries ?? []).map((e) => e.id))
}
