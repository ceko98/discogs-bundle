import { useMarketplaceStats, useRelease } from '../lib/hooks'
import { formatCount, formatFormats, money } from '../lib/format'
import { Badge, LinkOut, Num, QueryError, Skeleton, Table, Td, TdNum, Th, THead, Tr } from '../ui'

/**
 * One CD edition, read from the API rather than screen-scraped.
 *
 * This is the default view because it is the one that always works: two
 * already-allow-listed JSON endpoints, no browser, no Cloudflare, no markup to go
 * stale. The rendered Discogs page next door is richer, but it costs seconds and can
 * be refused — so it is the thing you opt into, not the thing you wait for.
 */

interface CdEditionDetailProps {
  releaseId: number
}

export default function CdEditionDetail({ releaseId }: CdEditionDetailProps) {
  const release = useRelease(releaseId)
  const stats = useMarketplaceStats(releaseId)

  if (release.isPending) {
    return (
      <div className="space-y-3 p-3">
        <div className="flex gap-3">
          <Skeleton className="size-32 shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (release.isError) {
    return (
      <div className="p-3">
        <QueryError
          error={release.error}
          what="this edition"
          onRetry={() => void release.refetch()}
        />
      </div>
    )
  }

  const data = release.data
  if (!data) return null

  const cover = data.images?.[0]?.uri ?? data.images?.[0]?.uri150
  const label = data.labels?.[0]
  const tracks = data.tracklist ?? []
  const lowest = stats.data?.lowest_price

  return (
    <div className="space-y-4 p-3">
      <div className="flex flex-wrap gap-3">
        {cover ? (
          <img
            src={cover}
            alt={`Sleeve of ${data.title}`}
            className="size-32 shrink-0 rounded-sm object-cover"
          />
        ) : (
          <div className="bg-ink-700 size-32 shrink-0 rounded-sm" />
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="font-display text-lg font-semibold tracking-wide">{data.title}</h3>
          <p className="text-chalk-muted text-xs">{formatFormats(data.formats)}</p>
          <p className="text-chalk-faint text-micro">
            {[data.released ?? data.year ?? '', data.country ?? ''].filter(Boolean).join(' · ')}
          </p>
          {label && (
            <p className="text-chalk-faint text-micro">
              {[label.name, label.catno].filter(Boolean).join(' — ')}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {data.community?.have !== undefined && (
              <Badge tone="neutral">{formatCount(data.community.have)} own</Badge>
            )}
            {data.community?.want !== undefined && (
              <Badge tone="ok">{formatCount(data.community.want)} want</Badge>
            )}
            <LinkOut
              href={`https://www.discogs.com/release/${data.id}`}
              label={`${data.title} on Discogs`}
              className="text-micro"
            >
              open on Discogs ↗
            </LinkOut>
          </div>
        </div>
      </div>

      {/* Prices move, so a failed stats fetch must not print a confident "—" —
          a pending or errored query simply says nothing here. */}
      {stats.isSuccess && (
        <div className="border-ink-600 flex flex-wrap gap-4 rounded-sm border p-2 text-xs">
          <span className="text-chalk-muted">
            cheapest <Num className="text-chalk">{money(lowest?.value, lowest?.currency)}</Num>
          </span>
          <span className="text-chalk-muted">
            for sale <Num className="text-chalk">{formatCount(stats.data.num_for_sale)}</Num>
          </span>
          {stats.data.blocked_from_sale && <Badge tone="warn">blocked from sale</Badge>}
        </div>
      )}

      {tracks.length > 0 && (
        <Table caption={`Tracklist of ${data.title}`}>
          <THead>
            <Th>#</Th>
            <Th>Track</Th>
            <Th align="right">Length</Th>
          </THead>
          <tbody>
            {tracks.map((track, index) => (
              <Tr key={`${track.position ?? ''}-${index}`}>
                <Td>{track.position ?? ''}</Td>
                <Td>{track.title ?? ''}</Td>
                <TdNum>{track.duration ?? ''}</TdNum>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      {data.notes && (
        <div>
          <p className="text-micro text-chalk-faint tracking-wide uppercase">Notes</p>
          <p className="text-chalk-muted mt-1 max-w-prose text-xs whitespace-pre-line">
            {data.notes}
          </p>
        </div>
      )}
    </div>
  )
}
