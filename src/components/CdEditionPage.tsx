import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { collectorLogin, embedPageUrl, type EmbedTarget } from '../lib/api'
import { Button, LinkOut, Skeleton, useAnnounce } from '../ui'

/**
 * The real Discogs page, inside the app.
 *
 * Discogs answers with `X-Frame-Options: SAMEORIGIN`, so this cannot point at
 * www.discogs.com — /collector/embed renders the page in the collector's Chrome and
 * serves a script-free copy from our own origin, which is what makes the frame legal.
 *
 * Every way it can fail is something the user can act on, so each one gets a sentence
 * and a button rather than a stack trace. The escape hatch to the real page stays on
 * screen, because the honest answer to "this did not work" is "here is the link".
 */

interface CdEditionPageProps {
  target: EmbedTarget
  /** Release id, except for `versions`, which takes the master id. */
  id: number
  /** Named in the iframe's accessible title and in the fallback link. */
  title: string
  /** Where to send someone when the embed cannot be shown. */
  fallbackHref: string
}

interface EmbedFailure {
  message: string
  needsLogin?: boolean
  blocked?: boolean
  timedOut?: boolean
  profileBusy?: boolean
  chromeMissing?: boolean
}

/** Matches the server's own render cache, so neither side re-fetches behind the other. */
const EMBED_STALE_MS = 10 * 60 * 1000

class EmbedError extends Error {
  readonly failure: EmbedFailure
  constructor(failure: EmbedFailure) {
    super(failure.message)
    this.failure = failure
    this.name = 'EmbedError'
  }
}

function readFlag(body: object, key: string): boolean {
  return key in body && Boolean(Reflect.get(body, key))
}

function readMessage(body: object, fallback: string): string {
  const value = 'error' in body ? Reflect.get(body, 'error') : null
  return typeof value === 'string' && value !== '' ? value : fallback
}

/**
 * Ask for the page before framing it.
 *
 * An iframe reports nothing useful when the response is a 409 or a 503 — `onLoad`
 * fires for an error body just as happily as for a page. Probing first is what turns
 * "a blank frame" into "Discogs wants a login, and here is the button". The render is
 * cached server-side, so the frame below reuses this work rather than paying for a
 * second browser navigation.
 */
async function probeEmbed(src: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(src)
  } catch (error: unknown) {
    // A network-level failure means the collector is not answering at all.
    const detail = error instanceof Error ? error.message : 'no response'
    throw new EmbedError({ message: `the offer collector is not answering (${detail})` })
  }

  if (res.ok) return src

  const body: unknown = await res.json().catch(() => null)
  const parsed = typeof body === 'object' && body !== null ? body : {}
  throw new EmbedError({
    message: readMessage(parsed, res.statusText),
    needsLogin: readFlag(parsed, 'needsLogin'),
    blocked: readFlag(parsed, 'blocked'),
    timedOut: readFlag(parsed, 'timedOut'),
    profileBusy: readFlag(parsed, 'profileBusy'),
    chromeMissing: readFlag(parsed, 'chromeMissing'),
  })
}

export default function CdEditionPage({ target, id, title, fallbackHref }: CdEditionPageProps) {
  const [loggingIn, setLoggingIn] = useState(false)
  const announce = useAnnounce()
  const src = embedPageUrl(target, id)

  const probe = useQuery({
    queryKey: ['embed', target, id],
    queryFn: () => probeEmbed(src),
    // Rendering costs a real browser navigation, so a failure is reported rather
    // than quietly retried three times behind a spinner.
    retry: false,
    staleTime: EMBED_STALE_MS,
  })

  const failure = probe.error instanceof EmbedError ? probe.error.failure : null

  useEffect(() => {
    if (probe.isSuccess) announce(`${title} loaded`)
  }, [probe.isSuccess, title, announce])

  async function logIn(): Promise<void> {
    setLoggingIn(true)
    try {
      await collectorLogin()
      await probe.refetch()
    } finally {
      setLoggingIn(false)
    }
  }

  if (probe.isPending || probe.isFetching) {
    return (
      <div className="space-y-3 p-3">
        <Skeleton className="h-64 w-full" />
        <p className="text-chalk-faint text-xs">
          A real browser is loading this page from Discogs — that takes a few seconds the first
          time.
        </p>
      </div>
    )
  }

  if (probe.isError) {
    return (
      <div role="alert" className="space-y-3 p-3">
        <p className="text-stamp-text text-sm">{describeFailure(failure)}</p>
        <p className="text-micro text-chalk-faint font-mono break-words">
          {failure?.message ?? String(probe.error)}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {failure?.needsLogin ? (
            <Button size="sm" onClick={() => void logIn()} loading={loggingIn}>
              Log in to Discogs
            </Button>
          ) : (
            <Button size="sm" onClick={() => void probe.refetch()}>
              Try again
            </Button>
          )}
          <LinkOut href={fallbackHref} label={`${title} on Discogs`} className="text-xs">
            open it on Discogs instead ↗
          </LinkOut>
        </div>
      </div>
    )
  }

  return (
    <iframe
      src={src}
      title={title}
      // No `allow-same-origin`: the copy is served from our own origin, so without
      // that omission the framed document could read our DOM and localStorage. It
      // lands in an opaque origin instead. `allow-scripts` is absent for the same
      // reason, and costs nothing because the server already stripped every script.
      // The popup tokens are what let a rewritten link actually open a tab.
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      className="h-full w-full border-0 bg-white"
    />
  )
}

function describeFailure(failure: EmbedFailure | null): string {
  if (failure?.needsLogin) return 'Discogs wants a login before it will show this page.'
  if (failure?.blocked) return 'Cloudflare put a challenge in front of this page.'
  if (failure?.timedOut) return 'Discogs took too long to render that page.'
  if (failure?.profileBusy) return 'The collector browser is already open in another Crate.'
  if (failure?.chromeMissing) return 'Chrome is not available, so the page cannot be rendered.'
  return 'That page could not be loaded.'
}
