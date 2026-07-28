import { Link } from 'react-router-dom'
import { useSlips, useSpotifySession, useWantlist } from '../lib/hooks'
import { formatAge } from '../lib/age'
import { formatCount, money } from '../lib/format'
import { Button, EmptyState, Num, QueryError, SectionHeader, Skeleton } from '../ui'
import Slip, { SlipExample } from '../components/Slip'
import SetupLedger, { useSetupState } from '../components/SetupLedger'

/**
 * The order desk: the app's thesis, first thing.
 *
 * Bulk buy used to be the fifth tab, behind a button, and it was the only screen
 * that argued why Crate exists. It leads now.
 *
 * The hard part is that this data sits at the end of a three-deep chain — who am
 * I, then every page of the wantlist, then the intersect — so the page has to be
 * a state machine that renders its frame at once and fills in, never a dashboard
 * that simply "loads".
 */

/** Top slips shown here; the rest live on /slips. */
const SHOWN = 4

export default function Desk() {
  const setup = useSetupState(useSpotifySession())
  const wantlist = useWantlist()
  const releaseIds = (wantlist.data ?? []).map((entry) => entry.id)
  const slips = useSlips(releaseIds)

  const baskets = slips.data?.sellers ?? []
  const shown = baskets.slice(0, SHOWN)
  const more = Math.max(0, baskets.length - shown.length)
  const cache = slips.data?.cacheStats ?? null

  const totalSaving = baskets.reduce((sum, basket) => sum + (basket.savings ?? 0), 0)
  const wantsInBaskets = baskets.reduce((sum, basket) => sum + basket.wantCount, 0)
  const currency = baskets.find((basket) => basket.currency)?.currency ?? null

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <SetupLedger state={setup} />

      {/* No Discogs token: nothing real can be shown, so show the idea instead. */}
      {!setup.discogsReady && !setup.pending && (
        <section className="space-y-3">
          <SectionHeader title="What this is for" />
          <p className="text-chalk-muted max-w-prose text-sm">
            Crate finds the shops that hold several of the records you want, so one shipping fee
            covers the lot. Here is what that looks like once your token is in place.
          </p>
          <SlipExample />
        </section>
      )}

      {setup.discogsReady && (
        <>
          <SectionHeader
            title="The desk"
            count={
              baskets.length > 0
                ? `${wantsInBaskets} wants across ${baskets.length} shops`
                : undefined
            }
          />

          {wantlist.isError ? (
            <QueryError
              error={wantlist.error}
              what="your wantlist"
              onRetry={() => void wantlist.refetch()}
            />
          ) : slips.isError ? (
            <QueryError
              error={slips.error}
              what="the shops holding your wants"
              onRetry={() => void slips.refetch()}
            />
          ) : wantlist.isPending || (slips.isPending && releaseIds.length > 0) ? (
            <div className="space-y-3">
              <Skeleton className="h-6 w-72" />
              <Skeleton className="max-w-slip h-64 w-full" />
            </div>
          ) : releaseIds.length === 0 ? (
            <EmptyState
              title="Nothing on your wantlist yet"
              body="Crate works from your Discogs wantlist. Add a few records — from your Spotify library on Dig, or straight on Discogs — and this desk fills itself in."
              action={
                <Link to="/dig">
                  <Button variant="primary">Go to Dig</Button>
                </Link>
              }
            />
          ) : cache && cache.listings === 0 ? (
            <EmptyState
              title="The market cache is empty"
              body="Crate only knows what it has been told. There are two ways to fill it: track a shop and sync its inventory, or collect the offers for a release you want."
              action={
                <>
                  <Link to="/shops">
                    <Button variant="primary">Track a shop</Button>
                  </Link>
                  <Link to="/wants">
                    <Button variant="secondary">Collect offers</Button>
                  </Link>
                </>
              }
            />
          ) : baskets.length === 0 ? (
            <EmptyState
              title="No shop holds two of your wants yet"
              body={
                <>
                  Your cache covers <Num>{formatCount(cache?.sellers ?? 0)}</Num> shops and{' '}
                  <Num>{formatCount(cache?.listings ?? 0)}</Num> listings, the oldest synced{' '}
                  {formatAge(cache?.oldestSyncedAt)}. Syncing more shops is what turns single finds
                  into one box.
                </>
              }
              action={
                <Link to="/shops">
                  <Button variant="primary">Sync another shop</Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-4">
              <p className="text-chalk-muted text-sm">
                {totalSaving > 0 ? (
                  <>
                    Buying these as single orders would cost about{' '}
                    <Num className="text-sticker">{money(totalSaving, currency)}</Num> more in
                    postage.
                  </>
                ) : (
                  <>Shops holding more than one of your wants, best first.</>
                )}
              </p>

              <div className="flex flex-wrap gap-4">
                {shown.map((basket) => (
                  <Slip key={basket.seller} basket={basket} />
                ))}
              </div>

              <p className="text-chalk-faint text-xs">
                {more > 0 ? (
                  <>
                    <Link to="/slips" className="text-chalk underline decoration-dotted">
                      {more} more {more === 1 ? 'shop' : 'shops'} hold two or more
                    </Link>
                    {' · '}
                  </>
                ) : null}
                Cache last synced {formatAge(cache?.newestSyncedAt)}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
