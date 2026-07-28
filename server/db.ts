import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { CACHE_SCHEMA_VERSION, SCHEMA_SQL } from '../worker/db/schema'
import { openDatabase, type OpenDatabase } from './d1-sqlite'

/**
 * Where an installed copy keeps its state, and how the cache database is opened.
 *
 * An app someone installed with Homebrew has no project directory to write into,
 * so nothing here is relative to the current working directory. Secrets are not
 * in this file at all — they live in the login Keychain (cli/credentials.ts).
 */

/** Cache database directory. Safe to delete: it is rebuilt from Discogs on demand. */
export function dataDir(): string {
  return process.env['CRATE_DATA_DIR'] ?? join(homedir(), 'Library', 'Application Support', 'crate')
}

export function dbPath(): string {
  return join(dataDir(), 'crate.db')
}

/**
 * The collector's Chromium profile. Outside the data directory on purpose: it
 * holds a real Discogs login, and clearing the cache should not log you out.
 */
export function profileDir(): string {
  return process.env['CRATE_PROFILE_DIR'] ?? join(homedir(), '.crate', 'chrome-profile')
}

/**
 * Open the cache, creating the directory and the schema if needed. Nobody has to
 * remember a setup step, and nobody has to run a migration either: a file left
 * by an older schema is rebuilt from scratch, because everything in it can be
 * fetched again.
 */
export function openCrateDatabase(path = dbPath()): OpenDatabase {
  mkdirSync(dirname(path), { recursive: true })
  return openDatabase(path, SCHEMA_SQL, CACHE_SCHEMA_VERSION)
}
