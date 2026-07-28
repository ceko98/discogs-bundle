import { Fragment, useState } from 'react'
import { useDiscogsUser, useWantlist } from '../lib/hooks'
import { formatAge } from '../lib/age'
import { formatFormats, landed, money, pluralize } from '../lib/format'
import { CAVEATS, SETUP } from '../lib/copy'
import {
  Badge,
  Button,
  ConfirmButton,
  EmptyState,
  LinkOut,
  Num,
  ProgressRow,
  QueryError,
  SectionHeader,
  Table,
  Td,
  TdNum,
  Th,
  THead,
  Toolbar,
  Tr,
  useAnnounce,
} from '../ui'
import {
  useCollector,
  useMarketStats,
  useOffers,
  useRemoveWant,
  useRowSelection,
} from '../features/wants/hooks'

/**
 * Your wantlist, and the two ways to find out what a record costs.
 *
 * Aggregates (copies for sale, lowest price) come from the official API one
 * release at a time, so they are cached server-side rather than re-fetched every
 * visit. Per-seller offers do not exist in the API at all, so a local browser
 * collects them on your click.
 */

/** Offers for one expanded release, as mini slips rather than a nested table. */
function OfferStack({ releaseId }: { releaseId: number }) {
  const offers = useOffers(releaseId)
  const listings = offers.data?.listings ?? []

  if (offers.isPending) return <p className="text-chalk-faint py-2 text-xs">Reading the cache…</p>
  if (offers.isError) {
    return <QueryError error={offers.error} what="the collected offers" />
  }
  if (listings.length === 0) {
    return (
      <p className="text-chalk-faint py-2 text-xs">
        Nothing collected for this release yet — use <strong>Collect offers</strong>.
      </p>
    )
  }

  return (
    <div className="space-y-2 py-2">
      <p className="text-chalk-faint text-xs">
        {pluralize(listings.length, 'offer')} · collected {formatAge(offers.data?.syncedAt)} ·{' '}
        {CAVEATS.snapshot}
      </p>

      {/* A stack, not a table: this used to be a 720px-wide table nested inside
          an 820px-wide horizontal scroller. */}
      <ul className="grid gap-2 sm:grid-cols-2">
        {listings.slice(0, 8).map((listing) => (
          <li
            key={listing.listing_id}
            className="border-ink-600 bg-ink-900 flex items-baseline gap-2 rounded-sm border px-2 py-1.5 text-xs"
          >
            <LinkOut
              href={`https://www.discogs.com/seller/${encodeURIComponent(listing.seller)}/profile`}
              label={`${listing.seller} on Discogs`}
              className="min-w-0 flex-1 truncate"
            >
              {listing.seller}
            </LinkOut>
            <span className="text-chalk-faint text-micro shrink-0">{listing.condition ?? '—'}</span>
            <Num className="text-chalk shrink-0 font-medium">
              {landed(listing.price_value, listing.shipping_value, listing.price_currency)}
            </Num>
            {listing.uri && (
              <LinkOut href={listing.uri} label="the live listing" className="shrink-0">
                ↗
              </LinkOut>
            )}
          </li>
        ))}
      </ul>

      {listings.length > 8 && (
        <p className="text-chalk-faint text-micro">Showing the 8 cheapest of {listings.length}.</p>
      )}
    </div>
  )
}

export default function Wants() {
  const username = useDiscogsUser()
  const wantlist = useWantlist()
  const announce = useAnnounce()

  const entries = wantlist.data ?? []
  const releaseIds = entries.map((entry) => entry.id)

  const market = useMarketStats(releaseIds)
  const collector = useCollector()
  const selection = useRowSelection(releaseIds)
  const remove = useRemoveWant(username)

  const [expanded, setExpanded] = useState<number | null>(null)

  // The heading stays even in a gated state, so every route has an h1.
  if (!username) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Wants" />
        <EmptyState title="No Discogs token" body={SETUP.noDiscogsToken} />
      </div>
    )
  }

  // Never a zero for a query that failed: "0 wants" is a claim about the world.
  if (wantlist.isError) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Wants" />
        <QueryError
          error={wantlist.error}
          what="your wantlist"
          onRetry={() => void wantlist.refetch()}
        />
      </div>
    )
  }

  const priced = releaseIds.filter((id) => market.stats[id]).length
  const selectedEntries = entries.filter((entry) => selection.selected.has(entry.id))

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Wants"
        count={wantlist.isPending ? undefined : `${entries.length} records`}
      />

      <Toolbar
        left={
          <p className="text-chalk-muted text-xs">
            <Num>{priced}</Num> of <Num>{entries.length}</Num> priced
            {market.stale.length > 0 ? (
              <>
                {' · '}
                <Num>{market.stale.length}</Num> over a day old
              </>
            ) : null}
          </p>
        }
        right={
          <>
            <Button
              onClick={() => void wantlist.refetch()}
              loading={wantlist.isFetching}
              disabled={wantlist.isFetching}
            >
              {wantlist.isFetching ? 'Refreshing…' : 'Refresh wantlist'}
            </Button>
            {market.refreshing ? (
              <Button variant="quiet" onClick={market.cancel}>
                Stop pricing
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => void market.refresh()}
                disabled={entries.length === 0}
              >
                {priced === 0 ? 'Get prices' : 'Refresh prices'}
              </Button>
            )}
          </>
        }
      />

      {market.refreshing && (
        <ProgressRow
          label="Pricing your wants"
          loaded={priced}
          total={entries.length}
          detail="One request per record, paced to stay inside Discogs' limit"
          onCancel={market.cancel}
        />
      )}

      {/* Collector state, which is what makes shipping totals possible at all. */}
      <div className="border-ink-600 bg-ink-800 flex flex-wrap items-center gap-3 rounded-sm border px-3 py-2">
        {collector.up ? (
          <Badge tone={collector.needsLogin ? 'warn' : 'ok'}>
            Collector up{collector.needsLogin ? ' · not logged in' : ''}
            {collector.busy ? ' · busy' : ''}
          </Badge>
        ) : (
          <Badge tone="warn">{SETUP.collectorMissingChrome}</Badge>
        )}

        {collector.up && collector.needsLogin && (
          <Button
            size="sm"
            onClick={() => collector.login.mutate()}
            loading={collector.login.isPending}
          >
            {collector.login.isPending ? 'Waiting for the login…' : 'Log in to Discogs'}
          </Button>
        )}

        {collector.bound && <span className="text-chalk-faint text-micro">{collector.bound}</span>}
        {collector.coldStart && (
          <span className="text-chalk-faint text-micro">
            First collect also starts Chrome, so expect longer
          </span>
        )}
      </div>

      {selection.selected.size > 0 && (
        <div className="border-ink-600 bg-ink-800 flex flex-wrap items-center gap-3 rounded-sm border px-3 py-2">
          <span className="text-chalk-muted text-xs">
            <Num>{selection.selected.size}</Num> selected
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={!collector.up || collector.isBulkRunning}
            onClick={() =>
              void collector
                .collectMany(
                  selectedEntries.map((entry) => ({
                    id: entry.id,
                    title: entry.basic_information.title,
                  })),
                )
                .then(() => announce('Bulk collect finished'))
            }
          >
            {collector.isBulkRunning
              ? `Collecting ${collector.bulk?.done ?? 0}/${collector.bulk?.total ?? 0}…`
              : 'Collect offers for these'}
          </Button>
          {collector.isBulkRunning && (
            <Button variant="quiet" size="sm" onClick={collector.requestStop}>
              Stop after current
            </Button>
          )}
          <Button variant="quiet" size="sm" onClick={selection.clear}>
            Clear
          </Button>
          <span className="text-chalk-faint text-micro">
            One at a time, paced — a bulk run is a queue, not a burst.
          </span>
        </div>
      )}

      {collector.note && (
        <p role="status" className="text-ok text-xs">
          {collector.note}
        </p>
      )}
      {collector.error && (
        <p role="alert" className="text-stamp-text text-xs">
          {collector.error}
        </p>
      )}
      {collector.bulk?.failures.length ? (
        <ul className="text-stamp-text space-y-0.5 text-xs">
          {collector.bulk.failures.map((failure, index) => (
            <li key={`${failure.title}-${index}`}>
              {failure.title}: {failure.message}
            </li>
          ))}
        </ul>
      ) : null}
      {market.failures.length > 0 && (
        <p className="text-stamp-text text-xs">
          {market.failures.length} release{market.failures.length === 1 ? '' : 's'} could not be
          priced; the rest went through.
        </p>
      )}

      {entries.length === 0 && !wantlist.isPending ? (
        <EmptyState
          title="Your wantlist is empty"
          body="Add records on Discogs, or find them from your Spotify library on Dig. Everything else in Crate works from this list."
        />
      ) : (
        <Table caption="Your Discogs wantlist" minWidth={860}>
          <THead>
            <Th>
              <input
                type="checkbox"
                checked={selection.isAll}
                ref={(el) => {
                  if (el) el.indeterminate = selection.isIndeterminate
                }}
                onChange={selection.toggleAll}
                aria-label="Select all wants"
              />
            </Th>
            <Th>Release</Th>
            <Th>Year</Th>
            <Th>Format</Th>
            <Th>Label / cat#</Th>
            <Th align="right">For sale</Th>
            <Th align="right">Lowest</Th>
            <Th />
          </THead>
          <tbody>
            {entries.map((entry) => {
              const info = entry.basic_information
              const stat = market.stats[entry.id]
              const blocked = stat?.blocked_from_sale === 1
              const isOpen = expanded === entry.id

              return (
                <Fragment key={entry.id}>
                  <Tr selected={selection.selected.has(entry.id)}>
                    <Td>
                      <input
                        type="checkbox"
                        checked={selection.selected.has(entry.id)}
                        onChange={() => selection.toggle(entry.id)}
                        aria-label={`Select ${info.title}`}
                      />
                    </Td>
                    <Td className="text-chalk">
                      <LinkOut
                        href={`https://www.discogs.com/release/${entry.id}`}
                        label={`${info.title} on Discogs`}
                      >
                        {info.title}
                      </LinkOut>
                      {blocked && (
                        <span className="ml-2">
                          <Badge tone="danger">blocked</Badge>
                        </span>
                      )}
                    </Td>
                    <Td>{info.year ?? '—'}</Td>
                    <Td>{formatFormats(info.formats)}</Td>
                    <Td>
                      {[info.labels?.[0]?.name, info.labels?.[0]?.catno]
                        .filter(Boolean)
                        .join(' ') || '—'}
                    </Td>
                    <TdNum>
                      {/* Four distinct states, because "blocked" and "none for
                          sale" and "never looked" are different facts. */}
                      {blocked ? '—' : (stat?.num_for_sale ?? '—')}
                    </TdNum>
                    <TdNum>
                      {stat
                        ? stat.lowest_price === null
                          ? '?'
                          : money(stat.lowest_price, stat.currency)
                        : '—'}
                    </TdNum>
                    <Td className="whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={
                          !collector.up ||
                          blocked ||
                          collector.collecting !== null ||
                          collector.isBulkRunning
                        }
                        {...(blocked
                          ? { title: 'Discogs blocks marketplace sales for this release' }
                          : {})}
                        onClick={() => void collector.collect(entry.id, info.title)}
                      >
                        {collector.collecting === entry.id ? 'Collecting…' : 'Collect offers'}
                      </Button>
                      <Button
                        size="sm"
                        className="ml-2"
                        aria-expanded={isOpen}
                        onClick={() => setExpanded(isOpen ? null : entry.id)}
                      >
                        {isOpen ? 'Hide' : 'Offers'}
                      </Button>
                      <ConfirmButton
                        size="sm"
                        className="ml-2"
                        armedLabel="Remove for good?"
                        onConfirm={() => remove.mutate(entry.id)}
                      >
                        Remove
                      </ConfirmButton>
                    </Td>
                  </Tr>

                  {isOpen && (
                    <tr className="bg-ink-900">
                      <td colSpan={8} className="px-3">
                        <OfferStack releaseId={entry.id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </Table>
      )}
    </div>
  )
}
