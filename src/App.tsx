import { useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getHealth, getMe, logout } from './lib/api'
import * as spotify from './lib/spotify'
import Library from './routes/Library'
import Collection from './routes/Collection'
import Wantlist from './routes/Wantlist'
import BulkBuy from './routes/BulkBuy'
import Sellers from './routes/Sellers'

function SpotifyCallback() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const denied = params.get('error')

    if (denied) {
      setError(`Spotify returned: ${denied}`)
      return
    }
    if (!code) {
      navigate('/', { replace: true })
      return
    }

    spotify
      .completeLogin(code)
      .then(() => navigate('/', { replace: true }))
      .catch((e: Error) => setError(e.message))
  }, [navigate])

  return (
    <div className="p-8 text-sm">
      {error ? (
        <div className="text-red-400">
          <p className="font-medium">Spotify login failed</p>
          <p className="mt-2 font-mono text-xs">{error}</p>
        </div>
      ) : (
        'Completing Spotify login…'
      )}
    </div>
  )
}

function ConnectionBar() {
  const queryClient = useQueryClient()
  const { data: me } = useQuery({ queryKey: ['me'], queryFn: getMe })
  const { data: health } = useQuery({ queryKey: ['health'], queryFn: getHealth })
  const [spotifyReady, setSpotifyReady] = useState(spotify.isLoggedIn())

  const discogsUser = me?.discogs?.username ?? null

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs">
      <span className="font-semibold tracking-tight text-neutral-300">Crate</span>

      {spotifyReady ? (
        <span className="rounded bg-green-900/40 px-2 py-1 text-green-300">
          Spotify connected
          <button
            className="ml-2 underline decoration-dotted hover:text-green-100"
            onClick={() => {
              spotify.clearToken()
              setSpotifyReady(false)
            }}
          >
            disconnect
          </button>
        </span>
      ) : spotify.isConfigured() ? (
        <button
          className="rounded bg-green-700 px-2 py-1 font-medium text-white hover:bg-green-600"
          onClick={() => void spotify.beginLogin()}
        >
          Connect Spotify
        </button>
      ) : (
        <span className="rounded bg-amber-900/40 px-2 py-1 text-amber-300">
          Set VITE_SPOTIFY_CLIENT_ID in .env.local
        </span>
      )}

      {discogsUser ? (
        <span className="rounded bg-blue-900/40 px-2 py-1 text-blue-300">
          Discogs: {discogsUser}
          <button
            className="ml-2 underline decoration-dotted hover:text-blue-100"
            onClick={async () => {
              await logout()
              await queryClient.invalidateQueries({ queryKey: ['me'] })
            }}
          >
            log out
          </button>
        </span>
      ) : health?.discogsConfigured ? (
        <a
          className="rounded bg-blue-700 px-2 py-1 font-medium text-white hover:bg-blue-600"
          href="/api/discogs/login"
        >
          Connect Discogs
        </a>
      ) : (
        <span className="rounded bg-amber-900/40 px-2 py-1 text-amber-300">
          Set DISCOGS_CONSUMER_KEY / SECRET in .dev.vars
        </span>
      )}
    </div>
  )
}

const tabs = [
  { to: '/library', label: 'Spotify library' },
  { to: '/collection', label: 'Collection' },
  { to: '/wantlist', label: 'Wantlist' },
  { to: '/bulk', label: 'Bulk buy' },
  { to: '/sellers', label: 'Sellers' },
]

export default function App() {
  return (
    <div className="min-h-screen">
      <ConnectionBar />

      <nav className="flex gap-1 border-b border-neutral-800 px-4 py-2 text-sm">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              `rounded px-3 py-1.5 ${
                isActive
                  ? 'bg-neutral-800 text-white'
                  : 'text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200'
              }`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>

      <main className="p-4">
        <Routes>
          <Route path="/" element={<Navigate to="/library" replace />} />
          <Route path="/callback" element={<SpotifyCallback />} />
          <Route path="/library" element={<Library />} />
          <Route path="/collection" element={<Collection />} />
          <Route path="/wantlist" element={<Wantlist />} />
          <Route path="/bulk" element={<BulkBuy />} />
          <Route path="/sellers" element={<Sellers />} />
          <Route path="*" element={<Navigate to="/library" replace />} />
        </Routes>
      </main>
    </div>
  )
}
