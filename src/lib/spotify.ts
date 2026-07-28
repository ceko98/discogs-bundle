/**
 * Spotify Authorization Code with PKCE — entirely client-side.
 *
 * Unlike Discogs, Spotify supports CORS and PKCE, so no proxy is needed and
 * there is no client secret to leak.
 *
 * The client id arrives at runtime from `GET /api/config` rather than being
 * baked in at build time: an installed copy of this app was built on somebody
 * else's machine, while the id belongs to whoever is running it.
 *
 * Note Spotify rejects `localhost` and any alias of it as a redirect host —
 * loopback URIs must use the explicit literal `http://127.0.0.1:PORT`.
 */

const AUTHORIZE = 'https://accounts.spotify.com/authorize'
const TOKEN = 'https://accounts.spotify.com/api/token'
const API = 'https://api.spotify.com/v1'
const SCOPES = 'user-library-read'

const VERIFIER_KEY = 'spotify_verifier'
const TOKEN_KEY = 'spotify_token'

export const redirectUri = `${window.location.origin}/callback`

interface AppConfig {
  spotifyClientId: string
}

/** Fetched once per page load, not per call. */
let configPromise: Promise<AppConfig> | null = null

function fetchConfig(): Promise<AppConfig> {
  return fetch('/api/config')
    .then((res) => (res.ok ? (res.json() as Promise<AppConfig>) : { spotifyClientId: '' }))
    .catch(() => ({ spotifyClientId: '' }))
}

export function clientId(): Promise<string> {
  // Under `npm run dev` there may be no API to ask, so .env.local still works.
  const fromEnv = (import.meta.env['VITE_SPOTIFY_CLIENT_ID'] ?? '') as string
  if (fromEnv) return Promise.resolve(fromEnv)

  configPromise ??= fetchConfig()
  return configPromise.then((c) => c.spotifyClientId)
}

export const isConfigured = async (): Promise<boolean> => (await clientId()).length > 0

export interface StoredToken {
  access_token: string
  refresh_token?: string
  /** Epoch milliseconds. */
  expires_at: number
}

function readToken(): StoredToken | null {
  const raw = localStorage.getItem(TOKEN_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as StoredToken
  } catch {
    return null
  }
}

function writeToken(token: StoredToken): void {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token))
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

function randomString(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  let s = ''
  for (const b of new Uint8Array(digest)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function beginLogin(): Promise<void> {
  const id = await clientId()
  if (!id) throw new Error('Spotify is not configured — run `crate config`')

  const verifier = randomString(64)
  sessionStorage.setItem(VERIFIER_KEY, verifier)

  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  })
  window.location.href = `${AUTHORIZE}?${params}`
}

/** Called on the /callback route. Returns true when a token was obtained. */
export async function completeLogin(code: string): Promise<boolean> {
  const verifier = sessionStorage.getItem(VERIFIER_KEY)
  if (!verifier) return false

  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: await clientId(),
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  })

  if (!res.ok) throw new Error(`Spotify token exchange failed: ${await res.text()}`)

  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  writeToken({
    access_token: data.access_token,
    ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
    expires_at: Date.now() + data.expires_in * 1000,
  })
  sessionStorage.removeItem(VERIFIER_KEY)
  return true
}

async function refresh(token: StoredToken): Promise<StoredToken | null> {
  if (!token.refresh_token) return null

  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: await clientId(),
      grant_type: 'refresh_token',
      refresh_token: token.refresh_token,
    }),
  })
  if (!res.ok) return null

  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  const next: StoredToken = {
    access_token: data.access_token,
    // Spotify rotates refresh tokens; keep the old one if none comes back.
    refresh_token: data.refresh_token ?? token.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  }
  writeToken(next)
  return next
}

/** Valid access token, refreshing when it is close to expiry. */
export async function getAccessToken(): Promise<string | null> {
  const token = readToken()
  if (!token) return null
  if (token.expires_at - Date.now() > 60_000) return token.access_token

  const refreshed = await refresh(token)
  if (!refreshed) {
    clearToken()
    return null
  }
  return refreshed.access_token
}

export const isLoggedIn = (): boolean => readToken() !== null

// ---------------------------------------------------------------- library

export interface SpotifyAlbum {
  id: string
  name: string
  /**
   * When you saved it. Spotify sends this on the page wrapper and it used to be
   * dropped on the floor — but "what did I just add" is the actual way anyone
   * enters a library of a few hundred albums. ISO-8601 UTC.
   */
  addedAt?: string
  release_date?: string
  total_tracks?: number
  images?: Array<{ url: string; width?: number; height?: number }>
  artists: Array<{ name: string }>
  external_ids?: { upc?: string }
  external_urls?: { spotify?: string }
}

interface SavedAlbumsPage {
  items: Array<{ added_at: string; album: SpotifyAlbum }>
  total: number
  next: string | null
}

/**
 * Every saved album, 50 per page. `GET /me/albums` survived the Feb 2026 API
 * changes; only the *write* endpoints moved to /me/library.
 */
export async function getSavedAlbums(
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<SpotifyAlbum[]> {
  const token = await getAccessToken()
  if (!token) throw new Error('not logged in to Spotify')

  const albums: SpotifyAlbum[] = []
  let url: string | null = `${API}/me/albums?limit=50`

  while (url) {
    // A 2,000-album library is 40 sequential pages; stop at the next boundary
    // rather than walking the rest of them after the caller has gone away.
    signal?.throwIfAborted()
    const res: Response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    })
    if (!res.ok) {
      throw new Error(`Spotify /me/albums failed (${res.status}): ${await res.text()}`)
    }
    const page = (await res.json()) as SavedAlbumsPage
    // added_at lives on the wrapper, not the album, so it has to be folded in
    // here or it is lost.
    albums.push(...page.items.map((i) => ({ ...i.album, addedAt: i.added_at })))
    onProgress?.(albums.length, page.total)
    url = page.next
  }

  return albums
}
