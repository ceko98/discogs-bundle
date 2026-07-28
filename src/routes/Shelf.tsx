import { useMemo, useState } from 'react'
import { idSet, useCollection, useDiscogsUser, useWantlist } from '../lib/hooks'
import type { WantlistEntry } from '../lib/api'
import { formatFormats } from '../lib/format'
import { SETUP } from '../lib/copy'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  LinkOut,
  QueryError,
  SectionHeader,
  Table,
  Td,
  TextInput,
  Th,
  THead,
  Toolbar,
  Tr,
  type SortDirection,
} from '../ui'

/**
 * What you already own on Discogs.
 *
 * Reference data rather than a step in the workflow, which is why it sits after
 * a divider in the nav. Its real job is feeding the "likely owned" marks on Dig;
 * browsing it is secondary but legitimate.
 */

type SortKey = 'artist' | 'title' | 'year' | 'label'

function artistOf(entry: WantlistEntry): string {
  return entry.basic_information.artists?.[0]?.name ?? ''
}

function labelOf(entry: WantlistEntry): string {
  const label = entry.basic_information.labels?.[0]
  return [label?.name, label?.catno].filter(Boolean).join(' ')
}

function valueFor(entry: WantlistEntry, key: SortKey): string | number {
  switch (key) {
    case 'artist':
      return artistOf(entry).toLowerCase()
    case 'year':
      return entry.basic_information.year ?? 0
    case 'label':
      return labelOf(entry).toLowerCase()
    case 'title':
    default:
      return entry.basic_information.title.toLowerCase()
  }
}

export default function Shelf() {
  const username = useDiscogsUser()
  const collection = useCollection()
  const wantlist = useWantlist()

  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: 'artist',
    direction: 'asc',
  })

  const wanted = useMemo(() => idSet(wantlist.data), [wantlist.data])

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const matched = (collection.data ?? []).filter((entry) => {
      if (!needle) return true
      const info = entry.basic_information
      const haystack = [info.title, artistOf(entry), labelOf(entry), String(info.year ?? '')]
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })

    return [...matched].sort((a, b) => {
      const left = valueFor(a, sort.key)
      const right = valueFor(b, sort.key)
      const order = left < right ? -1 : left > right ? 1 : 0
      return sort.direction === 'asc' ? order : -order
    })
  }, [collection.data, filter, sort])

  function sortBy(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' },
    )
  }

  const sortFor = (key: SortKey) => ({
    active: sort.key === key,
    direction: sort.direction,
    onSort: () => sortBy(key),
  })

  // The heading stays even in a gated state, so every route has an h1.
  if (!username) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Shelf" />
        <EmptyState title="No Discogs token" body={SETUP.noDiscogsToken} />
      </div>
    )
  }

  if (collection.isError) {
    return (
      <div className="space-y-4">
        <SectionHeader title="Shelf" />
        <QueryError
          error={collection.error}
          what="your collection"
          onRetry={() => void collection.refetch()}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Shelf"
        count={
          collection.isPending
            ? undefined
            : `${rows.length} of ${collection.data?.length ?? 0} owned`
        }
      />

      <Toolbar
        left={
          <Field label="Filter" hideLabel>
            {(id) => (
              <TextInput
                id={id}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by artist, title, label or cat#"
                className="w-72"
              />
            )}
          </Field>
        }
        right={
          <Button
            onClick={() => void collection.refetch()}
            loading={collection.isFetching}
            disabled={collection.isFetching}
          >
            {collection.isFetching ? 'Refreshing…' : 'Refresh collection'}
          </Button>
        }
      />

      {rows.length === 0 && !collection.isPending ? (
        <EmptyState
          title={collection.data?.length ? 'Nothing matches that filter' : 'Nothing on your shelf'}
          body={
            collection.data?.length
              ? 'Try a shorter search, or clear the filter.'
              : 'Records you mark as owned on Discogs appear here, and Crate uses them to flag albums you already have while digging.'
          }
        />
      ) : (
        <Table caption="Records you own on Discogs" minWidth={820}>
          <THead>
            {/* Sortable headers, so the standalone sort dropdown is unnecessary. */}
            <Th sort={sortFor('artist')}>Artist</Th>
            <Th sort={sortFor('title')}>Release</Th>
            <Th sort={sortFor('year')} align="right">
              Year
            </Th>
            <Th>Format</Th>
            <Th sort={sortFor('label')}>Label / cat#</Th>
            <Th />
          </THead>
          <tbody>
            {rows.map((entry) => {
              const info = entry.basic_information
              return (
                <Tr key={entry.id}>
                  <Td>{artistOf(entry) || '—'}</Td>
                  <Td className="text-chalk">
                    <LinkOut
                      href={`https://www.discogs.com/release/${entry.id}`}
                      label={`${info.title} on Discogs`}
                    >
                      {info.title}
                    </LinkOut>
                    {wanted.has(entry.id) && (
                      <span className="ml-2">
                        <Badge tone="warn">also wanted</Badge>
                      </span>
                    )}
                  </Td>
                  <Td className="text-right">{info.year ?? '—'}</Td>
                  <Td>{formatFormats(info.formats)}</Td>
                  <Td>{labelOf(entry) || '—'}</Td>
                  <Td>
                    <LinkOut
                      href={`https://www.discogs.com/sell/release/${entry.id}`}
                      label={`the marketplace for ${info.title}`}
                    >
                      marketplace ↗
                    </LinkOut>
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      )}
    </div>
  )
}
