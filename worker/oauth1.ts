/**
 * OAuth 1.0a (RFC 5849) request signing with HMAC-SHA1, implemented on WebCrypto
 * so it runs in the Workers runtime — no npm oauth library works there.
 *
 * This is the module that breaks OAuth 1.0a implementations, so it is pure,
 * dependency-free and unit-tested against the RFC's own vectors.
 */

export interface OAuthCreds {
  consumerKey: string
  consumerSecret: string
  token?: string
  tokenSecret?: string
}

export type ParamPairs = Iterable<readonly [string, string]>

/**
 * RFC 5849 §3.6. encodeURIComponent leaves !'()* alone but the spec requires
 * them escaped; ~ must stay literal (it already does).
 */
export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
}

/** RFC 5849 §3.4.1.3.2 — encode, then sort by key, then by value. */
export function normalizeParams(params: ParamPairs): string {
  return [...params]
    .map(([k, v]) => [percentEncode(k), percentEncode(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? compare(a[1], b[1]) : compare(a[0], b[0])))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * RFC 5849 §3.4.1. Query parameters present in `url` are merged into the
 * signature params automatically, as the spec requires.
 */
export function signatureBaseString(
  method: string,
  url: string,
  params: ParamPairs,
): string {
  const u = new URL(url)
  const isDefaultPort =
    (u.protocol === 'http:' && u.port === '80') ||
    (u.protocol === 'https:' && u.port === '443')
  const host = isDefaultPort ? u.hostname : u.host
  const baseUri = `${u.protocol.toLowerCase()}//${host.toLowerCase()}${u.pathname}`

  const all: Array<readonly [string, string]> = [
    ...[...u.searchParams.entries()].map(([k, v]) => [k, v] as const),
    ...params,
  ]

  return [
    method.toUpperCase(),
    percentEncode(baseUri),
    percentEncode(normalizeParams(all)),
  ].join('&')
}

export async function hmacSha1Base64(key: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message))
  return base64(new Uint8Array(sig))
}

function base64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

/** RFC 5849 §3.4.2 — signing key is always encodedSecret & encodedTokenSecret. */
export function signingKey(consumerSecret: string, tokenSecret = ''): string {
  return `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`
}

function defaultNonce(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

/**
 * Builds the full `Authorization: OAuth ...` header value.
 * `extraOAuthParams` carries flow-specific fields (oauth_callback, oauth_verifier).
 * `bodyParams` must be supplied for form-encoded POST bodies, which the spec
 * folds into the signature.
 */
export async function buildAuthHeader(opts: {
  method: string
  url: string
  creds: OAuthCreds
  extraOAuthParams?: Record<string, string>
  bodyParams?: ParamPairs
  /** Injectable so tests are deterministic. */
  now?: () => number
  nonceFn?: () => string
}): Promise<string> {
  const timestamp = Math.floor((opts.now?.() ?? Date.now()) / 1000).toString()

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: opts.creds.consumerKey,
    oauth_nonce: (opts.nonceFn ?? defaultNonce)(),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: timestamp,
    oauth_version: '1.0',
    ...(opts.creds.token ? { oauth_token: opts.creds.token } : {}),
    ...(opts.extraOAuthParams ?? {}),
  }

  const signatureParams: Array<readonly [string, string]> = [
    ...Object.entries(oauthParams).map(([k, v]) => [k, v] as const),
    ...(opts.bodyParams ?? []),
  ]

  const base = signatureBaseString(opts.method, opts.url, signatureParams)
  const key = signingKey(opts.creds.consumerSecret, opts.creds.tokenSecret)
  const signature = await hmacSha1Base64(key, base)

  // Only oauth_* params belong in the header — never body or query params.
  const headerParams = { ...oauthParams, oauth_signature: signature }
  const parts = Object.entries(headerParams)
    .sort(([a], [b]) => compare(a, b))
    .map(([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`)

  return `OAuth ${parts.join(', ')}`
}

/** Parses an `a=1&b=2` OAuth response body. */
export function parseFormEncoded(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(body).entries()) out[k] = v
  return out
}
