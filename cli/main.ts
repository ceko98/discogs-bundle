#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { spawn } from 'node:child_process'
import { existsSync, rmSync, statSync } from 'node:fs'
import { closeContext, ensureLogin } from '../collector/src/browser'
import { configureIngest } from '../collector/src/config'
import { dataDir, dbPath, openCrateDatabase, profileDir } from '../server/db'
import { startServer, type ServeOptions } from '../server/serve'
import {
  deleteCredential,
  ensureIngestToken,
  readCredential,
  verifyDiscogsToken,
  writeCredential,
  type Credentials,
} from './credentials'
import { ask, askSecret, isInteractive } from './prompt'

/**
 * `crate` — the whole app, one command.
 *
 * The first run asks for the two things only you can provide, keeps them in the
 * login Keychain, and opens the browser. Every run after that just starts.
 */

const DEFAULT_PORT = 5173
const DISCOGS_TOKEN_URL = 'https://www.discogs.com/settings/developers'
const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard'
const CHROME_APP = '/Applications/Google Chrome.app'

interface Options {
  command: 'run' | 'config' | 'reset' | 'doctor' | 'collector-login' | 'help'
  port?: number
  open: boolean
  purgeData: boolean
  tls?: { host: string; cert: string; key: string }
}

/** Flags that consume the next argument, so it is not read as a command. */
const VALUE_FLAGS = new Set(['--port', '--host', '--cert', '--key'])

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { command: 'run', open: true, purgeData: false }
  const positional: string[] = []
  const values = new Map<string, string>()
  const present = new Set<string>()

  // One pass, because "--port 45999" has to consume 45999 before anything can
  // mistake it for a command.
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) continue

    if (!arg.startsWith('-')) {
      positional.push(arg)
      continue
    }

    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('-')) {
        throw new Error(`${arg} needs a value`)
      }
      values.set(arg, value)
      i++
      continue
    }

    if (!['--help', '-h', '--no-open', '--data'].includes(arg)) {
      throw new Error(`unknown flag: ${arg}`)
    }
    present.add(arg)
  }

  if (positional[0] === 'config') options.command = 'config'
  else if (positional[0] === 'reset') options.command = 'reset'
  else if (positional[0] === 'doctor') options.command = 'doctor'
  else if (positional[0] === 'collector' && positional[1] === 'login') {
    options.command = 'collector-login'
  } else if (positional[0] === 'help') options.command = 'help'
  else if (positional[0] !== undefined && positional[0] !== 'start') {
    throw new Error(`unknown command: ${positional.join(' ')}`)
  }

  if (present.has('--help') || present.has('-h')) options.command = 'help'
  if (present.has('--no-open')) options.open = false
  if (present.has('--data')) options.purgeData = true

  const rawPort = values.get('--port')
  if (rawPort !== undefined) {
    const port = Number(rawPort)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('--port needs a number between 1 and 65535')
    }
    options.port = port
  }

  const host = values.get('--host')
  const cert = values.get('--cert')
  const key = values.get('--key')
  if (host !== undefined || cert !== undefined || key !== undefined) {
    if (host === undefined || cert === undefined || key === undefined) {
      throw new Error('--host, --cert and --key must be given together')
    }
    options.tls = { host, cert, key }
  }

  return options
}

const HELP = `crate — browse your Spotify albums, find the pressing on Discogs, buy in bulk

  crate                    start the app and open it in your browser
  crate config             re-enter your Discogs token and Spotify client id
  crate reset              forget the stored credentials (--data also clears the cache)
  crate collector login    log the offer collector into Discogs, once
  crate doctor             show where everything lives and whether it works

Options
  --port <n>               port to serve on (default 5173, then the next free one)
  --no-open                do not open a browser
  --host <name> --cert <file> --key <file>
                           serve https from a named host instead of 127.0.0.1.
                           Spotify login does not work in that mode.
`

async function promptForDiscogsToken(): Promise<string> {
  console.log('\nDiscogs needs a personal access token — no app, no callback URL.')
  console.log(`Generate one at ${DISCOGS_TOKEN_URL} → Generate new token\n`)

  for (;;) {
    const token = await askSecret('Discogs personal access token: ')
    if (!token) {
      console.log('  nothing entered — paste the token, or press ctrl-c to stop')
      continue
    }

    const check = await verifyDiscogsToken(token)
    if (check.ok) {
      console.log(`  ✓ Discogs recognises you as ${check.username}`)
      return token
    }
    console.log(`  ✗ ${check.reason} — try again`)
  }
}

async function promptForSpotifyClientId(port: number): Promise<string> {
  console.log('\nSpotify needs an app of your own — free, and a minute of clicking.')
  console.log(`  1. open ${SPOTIFY_DASHBOARD_URL} → Create app`)
  console.log(`  2. set the redirect URI to exactly:  http://127.0.0.1:${port}/callback`)
  console.log('  3. copy the Client ID — there is no secret to copy, this app uses PKCE')
  console.log('\nLeave it blank to skip Spotify for now; the Discogs side works without it.\n')

  return ask('Spotify client id: ')
}

/** Everything the server needs, asking only for what is missing. */
async function ensureCredentials(port: number, force = false): Promise<Credentials> {
  const existingDiscogs = force ? null : readCredential('discogs-token')
  const existingSpotify = force ? null : readCredential('spotify-client-id')

  if (!existingDiscogs && !isInteractive()) {
    throw new Error(
      'no Discogs token stored and no terminal to ask on — run `crate config` in a ' +
        'terminal, or set DISCOGS_TOKEN in the environment',
    )
  }

  let discogsToken = existingDiscogs
  if (!discogsToken) {
    discogsToken = await promptForDiscogsToken()
    writeCredential('discogs-token', discogsToken)
  }

  let spotifyClientId = existingSpotify
  if (spotifyClientId === null && isInteractive()) {
    const entered = await promptForSpotifyClientId(port)
    if (entered) {
      writeCredential('spotify-client-id', entered)
      spotifyClientId = entered
    }
  }

  return {
    discogsToken,
    spotifyClientId: spotifyClientId ?? '',
    ingestToken: ensureIngestToken(),
  }
}

function openBrowser(url: string): void {
  // Detached, because closing the browser must not take the server with it.
  const child = spawn('/usr/bin/open', [url], { stdio: 'ignore', detached: true })
  child.on('error', () => console.log(`open ${url} yourself — could not launch a browser`))
  child.unref()
}

async function commandStart(options: Options): Promise<void> {
  const credentials = await ensureCredentials(options.port ?? DEFAULT_PORT)

  const serveOptions: ServeOptions = {
    ...credentials,
    ...(options.port === undefined ? {} : { port: options.port }),
    ...(options.tls ? { tls: options.tls } : {}),
  }
  const server = await startServer(serveOptions)

  // The collector runs in this same process and posts back through the API, so
  // it needs to know which port we actually got.
  configureIngest({ origin: server.origin, token: credentials.ingestToken })

  console.log(`\ncrate is running at ${server.origin}`)
  if (!options.tls && server.port !== DEFAULT_PORT) {
    // Whichever port we ended up on, Spotify has to know about it — but only
    // claim 5173 was busy when we actually went looking for another one.
    const why =
      options.port === undefined
        ? `port ${DEFAULT_PORT} was busy, so`
        : 'you chose a different port, so'
    console.log(
      `  note: ${why} Spotify's redirect URI has to match —\n` +
        `  add http://127.0.0.1:${server.port}/callback in the dashboard.`,
    )
  }
  if (options.tls) {
    console.log('  https mode: Spotify login is not available on a named host.')
  }
  if (!credentials.spotifyClientId) {
    console.log('  Spotify is not configured yet — run `crate config` to add it.')
  }
  console.log('  ctrl-c to stop\n')

  if (options.open) openBrowser(server.origin)

  const stop = async (): Promise<void> => {
    console.log('\nstopping…')
    await closeContext()
    await server.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}

async function commandConfig(options: Options): Promise<void> {
  if (!isInteractive()) throw new Error('`crate config` needs a terminal')
  await ensureCredentials(options.port ?? DEFAULT_PORT, true)
  console.log('\nsaved to your login Keychain. Run `crate` to start.')
}

function commandReset(options: Options): void {
  const removed = (['discogs-token', 'spotify-client-id', 'ingest-token'] as const).filter(
    (name) => deleteCredential(name),
  )
  console.log(
    removed.length > 0
      ? `forgot: ${removed.join(', ')}`
      : 'nothing was stored in the Keychain for this app',
  )

  if (!options.purgeData) {
    console.log('the cached marketplace data is untouched — add --data to clear it too')
    return
  }

  // The -wal and -shm siblings are part of the database, not leftovers.
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${dbPath()}${suffix}`
    if (existsSync(path)) rmSync(path)
  }
  console.log(`cleared the cache at ${dbPath()}`)
}

async function commandCollectorLogin(): Promise<void> {
  console.log(`opening Discogs in the collector's browser profile: ${profileDir()}`)
  console.log('log in yourself — nothing here types your password.\n')

  const loggedIn = await ensureLogin()
  console.log(
    loggedIn
      ? 'logged in — the collector can now read marketplace pages'
      : 'timed out waiting for the login; run this again when ready',
  )
  await closeContext()
  process.exit(loggedIn ? 0 : 1)
}

async function commandDoctor(): Promise<void> {
  const discogsToken = readCredential('discogs-token')
  const spotifyClientId = readCredential('spotify-client-id')
  const missing = (path: string): string => (existsSync(path) ? '' : ' (not created yet)')

  console.log('crate doctor\n')
  console.log(`  data directory   ${dataDir()}`)
  console.log(`  cache database   ${dbPath()}${missing(dbPath())}`)
  console.log(`  browser profile  ${profileDir()}${missing(profileDir())}`)
  console.log(`  discogs token    ${discogsToken ? 'stored' : 'MISSING — run `crate config`'}`)
  console.log(
    `  spotify client   ${spotifyClientId ? 'stored' : 'not set — run `crate config`'}`,
  )
  console.log(
    `  google chrome    ${
      existsSync(CHROME_APP) ? CHROME_APP : 'NOT FOUND — the offer collector needs it'
    }`,
  )

  if (discogsToken) {
    const check = await verifyDiscogsToken(discogsToken)
    console.log(
      `  discogs identity ${check.ok ? `✓ ${check.username}` : `✗ ${check.reason}`}`,
    )
  }

  const opened = openCrateDatabase()
  try {
    const counts: string[] = []
    for (const table of ['sellers', 'listings'] as const) {
      const row = await opened.db
        .prepare(`SELECT COUNT(*) AS n FROM ${table}`)
        .first<{ n: number }>()
      counts.push(`${table}: ${row?.n ?? 0}`)
    }
    console.log(`  cached rows      ${counts.join(', ')}`)
  } finally {
    opened.close()
  }

  console.log(`  cache size       ${(statSync(dbPath()).size / 1024).toFixed(0)} KiB`)
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))

  switch (options.command) {
    case 'help':
      console.log(HELP)
      return
    case 'config':
      await commandConfig(options)
      return
    case 'reset':
      commandReset(options)
      return
    case 'collector-login':
      await commandCollectorLogin()
      return
    case 'doctor':
      await commandDoctor()
      return
    case 'run':
      await commandStart(options)
      return
  }
}

main().catch((error: unknown) => {
  console.error(`\ncrate: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
