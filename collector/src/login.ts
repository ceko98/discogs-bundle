import { closeContext, ensureLogin } from './browser'
import { PROFILE_DIR } from './config'

/**
 * One-time setup: log the collector's Chromium profile into Discogs.
 *
 * Nothing here types a password — a real browser window opens and you log in
 * yourself. The session then lives in the profile directory and is reused.
 *
 *   npm run collector:login
 */

console.log(`opening Discogs in the collector profile: ${PROFILE_DIR}`)
const loggedIn = await ensureLogin()

console.log(
  loggedIn
    ? 'logged in — the collector can now read marketplace pages'
    : 'timed out waiting for a login; run this again when ready',
)

await closeContext()
process.exit(loggedIn ? 0 : 1)
