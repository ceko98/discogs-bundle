/**
 * Strings that appear in more than one place.
 *
 * This exists for one specific failure: four screens used to tell the user to
 * "Set DISCOGS_TOKEN in .dev.vars", which was not merely stale but wrong — the
 * token lives in the login Keychain and is set by `crate config`. Instructions
 * that are given more than once are kept here so they can only be wrong once.
 *
 * House style: sentence case, verb-first buttons, no lowercase-only labels.
 */

/**
 * Plain text, no markdown: these render straight into the DOM, so a backtick
 * would simply appear on screen. Where a command needs to look like a command,
 * the caller wraps it in a <code> element.
 */
export const SETUP = {
  /** Shown wherever a Discogs token is required and absent. */
  noDiscogsToken: 'No Discogs token — run crate config',
  /** A token exists but Discogs rejected it. Different problem, different fix. */
  discogsTokenRejected: 'Discogs rejected the stored token — run crate config',
  /** Discogs is fine, but this screen additionally needs the Spotify side. */
  noSpotifyClient: 'Spotify not set up — run crate config',
  spotifyExpired: 'Spotify session expired — connect again',
  /** The app's own API is not answering, which is a different fault entirely. */
  appUnreachable: 'The app stopped answering — check the terminal running crate',
  /** The collector is a separate browser login, easy to miss. */
  collectorNeedsLogin: 'The collector is not logged in to Discogs yet',
  collectorMissingChrome: 'The offer collector needs Google Chrome — run crate doctor to check',
} as const

export const ACTIONS = {
  connectSpotify: 'Connect Spotify',
  disconnectSpotify: 'Disconnect',
  refreshWantlist: 'Refresh wantlist',
  refreshCollection: 'Refresh collection',
  loadMarketStats: 'Load market stats',
  collectOffers: 'Collect offers',
  stopAfterCurrent: 'Stop after current',
  trackShop: 'Track shop',
  syncInventory: 'Sync inventory',
  remove: 'Remove',
  retry: 'Try again',
  addToWantlist: 'Add to wantlist',
  findEditions: 'Find editions on Discogs',
} as const

/**
 * Caveats that have to travel with a number rather than sit in a tooltip,
 * because acting on the number without them costs the user money.
 */
export const CAVEATS = {
  snapshot: 'A snapshot, so buy from the live link — records sell.',
  shippingEstimated:
    'Estimated. One shipping fee is taken as the highest single-item quote from this shop. Shops set their own combined-shipping rules, so the real charge appears at checkout.',
  cacheOnly: 'Only covers shops you have synced — the cache knows nothing else.',
} as const
