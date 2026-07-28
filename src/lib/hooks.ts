import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import {
  getCollection,
  getMarketplaceStats,
  getMasterVersions,
  getMe,
  getRelease,
  getWantlist,
  intersectWantlist,
  type IntersectResult,
  type MarketplaceStats,
  type MasterVersion,
  type ReleaseDetail,
  type WantlistEntry,
} from './api'
import { getSavedAlbums, isLoggedIn, type SpotifyAlbum } from './spotify'
import { withProgress } from './progress'

/**
 * Shared queries. Several routes need the same wantlist and collection, and a
 * full fetch costs many rate-limited pages — so they must resolve to one cached
 * copy, not one per route.
 */

export function useDiscogsUser(): string | null {
  const { data } = useQuery({ queryKey: ['me'], queryFn: getMe })
  return data?.discogs?.username ?? null
}

/**
 * Each of these walks many rate-limited pages, so each reports progress and
 * takes the signal TanStack Query already provides — which is what makes them
 * cancellable, since the query is aborted on unmount and by cancelQueries.
 */
export function useWantlist(): UseQueryResult<WantlistEntry[]> {
  const username = useDiscogsUser()
  return useQuery({
    queryKey: ['wantlist', username],
    queryFn: ({ signal }) =>
      withProgress({ id: 'wantlist', kind: 'wantlist', label: 'Loading wantlist' }, (report) =>
        getWantlist(username as string, (loaded, total) => report(loaded, total), signal),
      ),
    enabled: Boolean(username),
  })
}

export function useCollection(): UseQueryResult<WantlistEntry[]> {
  const username = useDiscogsUser()
  return useQuery({
    queryKey: ['collection', username],
    queryFn: ({ signal }) =>
      withProgress(
        { id: 'collection', kind: 'collection', label: 'Loading collection' },
        (report) =>
          getCollection(username as string, (loaded, total) => report(loaded, total), signal),
      ),
    enabled: Boolean(username),
  })
}

/**
 * Whether a Spotify token is in hand, as a query rather than a bare read.
 *
 * `isLoggedIn()` reads localStorage during render, so a component calling it
 * directly never learns that you just connected — it keeps showing "connect"
 * until something else happens to re-render it.
 */
export const SPOTIFY_SESSION_KEY = ['spotify-session'] as const

export function useSpotifySession(): boolean {
  const { data } = useQuery({
    queryKey: SPOTIFY_SESSION_KEY,
    queryFn: () => isLoggedIn(),
    staleTime: 0,
  })
  // Fall back to the direct read for the very first paint, so the library
  // starts loading immediately rather than one tick later.
  return data ?? isLoggedIn()
}

export function useSpotifyLibrary(enabled: boolean): UseQueryResult<SpotifyAlbum[]> {
  return useQuery({
    queryKey: ['spotify-library'],
    queryFn: ({ signal }) =>
      withProgress(
        { id: 'spotify-library', kind: 'spotify-library', label: 'Loading Spotify library' },
        (report) => getSavedAlbums((loaded, total) => report(loaded, total), signal),
      ),
    enabled: enabled && isLoggedIn(),
  })
}

/**
 * Which shops hold several of your wants, and what a box from each would cost.
 *
 * Keyed on a hash of the sorted release ids rather than the array itself, so a
 * wantlist that refetched to an identical set does not refetch this too.
 * `placeholderData` keeps the previous baskets on screen during a refresh — the
 * alternative is the desk blanking every time the wantlist reloads.
 */
export function useSlips(releaseIds: number[]): UseQueryResult<IntersectResult> {
  const key = [...releaseIds].sort((a, b) => a - b).join(',')

  return useQuery({
    queryKey: ['slips', key],
    queryFn: ({ signal }) => intersectWantlist(releaseIds, signal),
    enabled: releaseIds.length > 0,
    placeholderData: keepPreviousData,
  })
}

/**
 * One edition, in detail.
 *
 * `staleTime: Infinity` because a pressing's tracklist and catalogue number are
 * settled history — nothing about them changes while you look at it. It also makes
 * flipping back to a candidate you already opened instant.
 */
export function useRelease(releaseId: number | null): UseQueryResult<ReleaseDetail> {
  return useQuery({
    queryKey: ['release', releaseId],
    queryFn: ({ signal }) => getRelease(Number(releaseId), signal),
    enabled: releaseId !== null,
    staleTime: Infinity,
  })
}

/** What a copy costs today, which unlike the release itself does move. */
export function useMarketplaceStats(releaseId: number | null): UseQueryResult<MarketplaceStats> {
  return useQuery({
    queryKey: ['marketplace-stats', releaseId],
    queryFn: ({ signal }) => getMarketplaceStats(Number(releaseId), signal),
    enabled: releaseId !== null,
  })
}

/** Sibling CD pressings, for deciding whether this is the edition you want. */
export function useMasterVersions(masterId: number | null): UseQueryResult<MasterVersion[]> {
  return useQuery({
    queryKey: ['master-versions', masterId],
    queryFn: ({ signal }) => getMasterVersions(Number(masterId), signal),
    enabled: masterId !== null,
    staleTime: Infinity,
  })
}

/** Release ids on the wantlist / in the collection, for O(1) badge lookups. */
export function idSet(entries: WantlistEntry[] | undefined): Set<number> {
  return new Set((entries ?? []).map((e) => e.id))
}
