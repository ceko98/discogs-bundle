import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { collectorHealth, collectorLogin, getHealth, getMe } from '../lib/api'
import { Badge, Button, Skeleton } from '../ui'

/**
 * The three things that have to be true before Crate can do its job, in one
 * place and in order.
 *
 * They used to be scattered amber pills on four different screens, and the third
 * — logging the collector's browser into Discogs — was reachable only from the
 * Wantlist tab, even though "collect offers" does nothing at all without it.
 */

export interface SetupState {
  discogsReady: boolean
  spotifyReady: boolean
  collectorReady: boolean
  pending: boolean
  /** True when there is nothing left to do, so the ledger can be hidden. */
  complete: boolean
}

export function useSetupState(spotifyConnected: boolean): SetupState {
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth })
  const me = useQuery({ queryKey: ['me'], queryFn: getMe })
  const collector = useQuery({
    queryKey: ['collector-health'],
    queryFn: collectorHealth,
    retry: false,
    refetchInterval: 20_000,
  })

  const discogsReady = Boolean(me.data?.discogs?.username)
  const collectorReady = Boolean(collector.data?.ok && collector.data.loggedIn)
  const pending = health.isPending || me.isPending

  return {
    discogsReady,
    spotifyReady: spotifyConnected,
    collectorReady,
    pending,
    complete: discogsReady && spotifyConnected && collectorReady,
  }
}

interface StepProps {
  index: number
  title: string
  done: boolean
  children: ReactNode
  action?: ReactNode
}

function Step({ index, title, done, children, action }: StepProps) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`font-display mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm text-sm font-semibold ${
          done ? 'bg-ok text-ink-900' : 'bg-ink-700 text-chalk-muted'
        }`}
      >
        {done ? '✓' : index}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {title} {done ? <Badge tone="ok">done</Badge> : null}
        </p>
        <div className="text-chalk-muted mt-0.5 text-xs">{children}</div>
        {action && !done ? <div className="mt-2">{action}</div> : null}
      </div>
    </li>
  )
}

export default function SetupLedger({ state }: { state: SetupState }) {
  const queryClient = useQueryClient()

  const login = useMutation({
    mutationFn: collectorLogin,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['collector-health'] }),
  })

  if (state.pending) {
    return (
      <div className="border-ink-600 bg-ink-800 space-y-2 rounded-sm border p-4">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
    )
  }

  if (state.complete) return null

  return (
    <section
      aria-labelledby="setup-heading"
      className="border-ink-600 bg-ink-800 rounded-sm border p-4"
    >
      <h2
        id="setup-heading"
        className="font-display text-display-sm font-semibold tracking-wide uppercase"
      >
        Before this works
      </h2>

      <ol className="mt-3 space-y-3">
        <Step index={1} title="A Discogs token" done={state.discogsReady}>
          Run <code className="font-mono">crate config</code> in your terminal and paste a personal
          access token. Everything on the Discogs side needs it.
        </Step>

        <Step index={2} title="Your Spotify app" done={state.spotifyReady}>
          Also <code className="font-mono">crate config</code>, then Connect Spotify above. Skip it
          and Wants, Shops and this desk still work — you just add records by hand.
        </Step>

        <Step
          index={3}
          title="Log the collector into Discogs"
          done={state.collectorReady}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => login.mutate()}
              loading={login.isPending}
              disabled={login.isPending}
            >
              {login.isPending ? 'Waiting for the login…' : 'Open the collector browser'}
            </Button>
          }
        >
          A Chrome window opens and you log in yourself — nothing here types your password. Without
          it, collecting offers returns nothing, which is what makes shipping totals possible.
          {login.isError ? (
            <span className="text-stamp-text mt-1 block">{(login.error as Error).message}</span>
          ) : null}
        </Step>
      </ol>
    </section>
  )
}
