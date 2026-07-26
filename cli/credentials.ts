import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

/**
 * Credentials, in the login Keychain.
 *
 * Asked for once and then forgotten about: there is no config file to copy, no
 * dotenv to edit, and nothing secret inside the installed package. macOS already
 * has the right place for this, so the app uses it through `/usr/bin/security`
 * rather than a native module — that keeps the dependency count at zero and
 * survives any future bundling.
 *
 * Writes go through `security -i`, which reads its command from stdin, because
 * the alternative puts the secret in argv where `ps` can read it.
 */

const SECURITY = '/usr/bin/security'
const SERVICE = process.env['CRATE_KEYCHAIN_SERVICE'] ?? 'crate'

export type CredentialName = 'discogs-token' | 'spotify-client-id' | 'ingest-token'

export interface Credentials {
  discogsToken: string
  spotifyClientId: string
  ingestToken: string
}

/** Environment overrides, so development and CI never have to touch the Keychain. */
const ENV_OVERRIDE: Record<CredentialName, string> = {
  'discogs-token': 'DISCOGS_TOKEN',
  'spotify-client-id': 'VITE_SPOTIFY_CLIENT_ID',
  'ingest-token': 'INGEST_TOKEN',
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** The stored value, or null when it was never set. */
export function readCredential(name: CredentialName): string | null {
  const override = process.env[ENV_OVERRIDE[name]]
  if (override) return override

  const result = spawnSync(
    SECURITY,
    ['find-generic-password', '-s', SERVICE, '-a', name, '-w'],
    { encoding: 'utf8' },
  )
  // A missing item is the normal first-run state, not a failure.
  if (result.status !== 0) return null

  const value = result.stdout.trim()
  return value.length > 0 ? value : null
}

export function writeCredential(name: CredentialName, value: string): void {
  const command = [
    'add-generic-password',
    '-s',
    quote(SERVICE),
    '-a',
    quote(name),
    '-U',
    '-w',
    quote(value),
    '-D',
    quote('application password'),
    '-j',
    quote('Crate — Spotify x Discogs'),
  ].join(' ')

  const result = spawnSync(SECURITY, ['-i'], { input: `${command}\n`, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(
      `could not save ${name} to the Keychain: ${result.stderr.trim() || 'unknown error'}`,
    )
  }
}

/** Returns true when something was actually removed. */
export function deleteCredential(name: CredentialName): boolean {
  const result = spawnSync(
    SECURITY,
    ['delete-generic-password', '-s', SERVICE, '-a', name],
    { encoding: 'utf8' },
  )
  return result.status === 0
}

/**
 * The bearer the collector uses to post into the local cache. Generated rather
 * than asked for — it is an internal detail of one machine, and nobody should
 * have to invent a random string to run an app.
 */
export function ensureIngestToken(): string {
  const existing = readCredential('ingest-token')
  if (existing) return existing

  const token = `${randomUUID()}${randomUUID()}`.replace(/-/g, '')
  writeCredential('ingest-token', token)
  return token
}

export function readCredentials(): Partial<Credentials> {
  const discogsToken = readCredential('discogs-token')
  const spotifyClientId = readCredential('spotify-client-id')
  return {
    ...(discogsToken ? { discogsToken } : {}),
    ...(spotifyClientId ? { spotifyClientId } : {}),
  }
}

/**
 * Ask Discogs who a token belongs to. Called at setup time so a mistyped token
 * is caught while the user is still looking at the prompt, instead of turning
 * into a silently empty library later.
 */
export async function verifyDiscogsToken(
  token: string,
  userAgent = 'CratePersonal/0.1 +local',
): Promise<{ ok: true; username: string } | { ok: false; reason: string }> {
  try {
    const res = await fetch('https://api.discogs.com/oauth/identity', {
      headers: {
        Authorization: `Discogs token=${token}`,
        'User-Agent': userAgent,
      },
    })
    if (res.status === 401) return { ok: false, reason: 'Discogs rejected that token' }
    if (!res.ok) return { ok: false, reason: `Discogs responded ${res.status}` }

    const data = (await res.json()) as { username?: string }
    if (!data.username) return { ok: false, reason: 'Discogs returned no username' }
    return { ok: true, username: data.username }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'network error'
    return { ok: false, reason: `could not reach Discogs (${message})` }
  }
}
