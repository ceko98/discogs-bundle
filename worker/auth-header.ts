/**
 * Discogs personal access token authentication.
 *
 * Replaces OAuth 1.0a signing entirely: a personal token authenticates as its
 * owner with a plain Authorization header, no per-request signature, no app
 * registration, no callback URL. Verified 2026-07-26 that this covers every
 * endpoint the app uses, including wantlist writes.
 */

export function discogsAuthHeader(token: string): string {
  return `Discogs token=${token}`
}

export function hasToken(token: string | undefined): boolean {
  return Boolean(token && token.trim().length > 0)
}
