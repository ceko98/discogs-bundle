import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getHealth, getMe } from './lib/api'
import * as spotify from './lib/spotify'
import { SETUP } from './lib/copy'
import { SPOTIFY_SESSION_KEY } from './lib/hooks'
import { Button, ErrorBoundary, SkipLink, StatusPill, type PillState } from './ui'
import ActivityStrip from './components/ActivityStrip'
import Desk from './routes/Desk'
import Slips from './routes/Slips'
import Dig from './routes/Dig'
import Shelf from './routes/Shelf'
import Wants from './routes/Wants'
import Shops from './routes/Shops'

/** A page that is not here, said plainly. */
function NotFound() {
  return (
    <div className="mx-auto max-w-prose py-12 text-center">
      <h1 className="font-display text-display tracking-wide uppercase">Not here</h1>
      <p className="text-chalk-muted mt-2 text-sm">
        That address does not match anything in Crate.
      </p>
      <Link to="/" className="text-sticker mt-4 inline-block underline decoration-dotted">
        Back to the desk
      </Link>
    </div>
  )
}

// SPOTIFY_SESSION_KEY lives in lib/hooks so the bar and the routes cannot drift
// on to two different keys and disagree about whether you are connected.

function SpotifyCallback() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Read during render, not in the effect: a refusal is already knowable from
  // the URL, and setting state in an effect to say so is a render we can skip.
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  const denied = params.get('error')

  const [exchangeError, setExchangeError] = useState<string | null>(null)
  const error = denied ? `Spotify returned: ${denied}` : exchangeError

  useEffect(() => {
    if (denied) return
    if (!code) {
      navigate('/', { replace: true })
      return
    }

    spotify
      .completeLogin(code)
      .then(() => {
        // Without this the connection bar keeps saying "Connect Spotify" until
        // the page is reloaded by hand.
        void queryClient.invalidateQueries({ queryKey: SPOTIFY_SESSION_KEY })
        navigate('/', { replace: true })
      })
      .catch((e: Error) => setExchangeError(e.message))
  }, [code, denied, navigate, queryClient])

  return (
    <div className="p-8 text-sm">
      {error ? (
        <div role="alert">
          <p className="font-display text-stamp-text text-lg tracking-wide uppercase">
            Spotify login failed
          </p>
          <p className="text-chalk-muted mt-2 font-mono text-xs">{error}</p>
        </div>
      ) : (
        <p className="text-chalk-muted">Completing Spotify login…</p>
      )}
    </div>
  )
}

function ConnectionBar() {
  const queryClient = useQueryClient()

  const me = useQuery({ queryKey: ['me'], queryFn: getMe })
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth })
  const spotifyConfigured = useQuery({
    queryKey: ['spotify-config'],
    queryFn: spotify.isConfigured,
  })
  // A query rather than useState(isLoggedIn()): the old version read the token
  // once at mount and never again, so logging in or out left the bar stale.
  const session = useQuery({
    queryKey: SPOTIFY_SESSION_KEY,
    queryFn: () => spotify.isLoggedIn(),
    staleTime: 0,
  })

  const discogsUser = me.data?.discogs?.username ?? null

  // Pending is an explicit state everywhere below. Treating `undefined` as
  // "not configured" is what made every page load open by claiming nothing was
  // set up, a second before saying the opposite.
  const spotifyState: PillState =
    spotifyConfigured.isPending || session.isPending ? 'pending' : session.data ? 'ok' : 'attention'

  const discogsState: PillState = me.isPending ? 'pending' : discogsUser ? 'ok' : 'attention'

  return (
    <div className="border-ink-600 bg-ink-800 flex flex-wrap items-center gap-3 border-b px-4 py-2">
      <span className="font-display text-chalk text-base font-semibold tracking-widest uppercase">
        Crate
      </span>

      {spotifyState === 'ok' ? (
        <StatusPill state="ok">
          Spotify connected
          <button
            className="hover:text-chalk ml-2 underline decoration-dotted underline-offset-2"
            onClick={() => {
              spotify.clearToken()
              void queryClient.invalidateQueries({ queryKey: SPOTIFY_SESSION_KEY })
            }}
          >
            Disconnect
          </button>
        </StatusPill>
      ) : spotifyState === 'pending' ? (
        <StatusPill state="pending" />
      ) : spotifyConfigured.data ? (
        <Button variant="primary" size="sm" onClick={() => void spotify.beginLogin()}>
          Connect Spotify
        </Button>
      ) : (
        <StatusPill state="attention">{SETUP.noSpotifyClient}</StatusPill>
      )}

      {discogsState === 'pending' ? (
        <StatusPill state="pending" />
      ) : discogsUser ? (
        <StatusPill state="ok">Discogs: {discogsUser}</StatusPill>
      ) : health.data?.tokenConfigured ? (
        <StatusPill state="attention">{SETUP.discogsTokenRejected}</StatusPill>
      ) : (
        <StatusPill state="attention">{SETUP.noDiscogsToken}</StatusPill>
      )}
    </div>
  )
}

/**
 * Ordered by the workflow: find records, want them, find the shops. Shelf is
 * reference data rather than a step, so it sits after a divider.
 */
const tabs = [
  { to: '/', label: 'Desk', end: true },
  { to: '/dig', label: 'Dig' },
  { to: '/wants', label: 'Wants' },
  { to: '/shops', label: 'Shops' },
]

const referenceTabs = [{ to: '/shelf', label: 'Shelf' }]

const tabClass = ({ isActive }: { isActive: boolean }): string =>
  `rounded-sm px-3 py-1.5 ${
    isActive
      ? 'bg-ink-700 text-chalk font-medium'
      : 'text-chalk-muted hover:bg-ink-700 hover:text-chalk'
  }`

export default function App() {
  const location = useLocation()

  return (
    <div className="min-h-screen">
      <SkipLink targetId="content" />

      {/* The shell must never be the thing that takes the app down. */}
      <ErrorBoundary fallback={() => null}>
        <ConnectionBar />
      </ErrorBoundary>

      {/* Above the nav on purpose: a run stays visible across tab changes. */}
      <ErrorBoundary fallback={() => null}>
        <ActivityStrip />
      </ErrorBoundary>

      <nav
        aria-label="Sections"
        className="border-ink-600 flex items-center gap-1 border-b px-4 py-2 text-sm"
      >
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end ?? false} className={tabClass}>
            {t.label}
          </NavLink>
        ))}

        <span aria-hidden="true" className="bg-ink-600 mx-2 h-4 w-px" />

        {referenceTabs.map((t) => (
          <NavLink key={t.to} to={t.to} className={tabClass}>
            {t.label}
          </NavLink>
        ))}
      </nav>

      <main id="content" className="p-4">
        {/* Keyed on the path so a crashed screen recovers by navigating away,
            and so one broken route does not take the nav with it. */}
        <ErrorBoundary key={location.pathname}>
          <Routes>
            <Route path="/" element={<Desk />} />
            <Route path="/slips" element={<Slips />} />
            <Route path="/dig" element={<Dig />} />
            <Route path="/wants" element={<Wants />} />
            <Route path="/shops" element={<Shops />} />
            <Route path="/shelf" element={<Shelf />} />
            <Route path="/callback" element={<SpotifyCallback />} />

            {/* The old paths, kept working for anyone with a bookmark. */}
            <Route path="/library" element={<Navigate to="/dig" replace />} />
            <Route path="/wantlist" element={<Navigate to="/wants" replace />} />
            <Route path="/sellers" element={<Navigate to="/shops" replace />} />
            <Route path="/collection" element={<Navigate to="/shelf" replace />} />
            <Route path="/bulk" element={<Navigate to="/slips" replace />} />

            {/* A real 404. Silently redirecting hid typos and broke the back button. */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  )
}
