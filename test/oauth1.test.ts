import { describe, it, expect } from 'vitest'
import {
  percentEncode,
  normalizeParams,
  signatureBaseString,
  signingKey,
  hmacSha1Base64,
  buildAuthHeader,
  parseFormEncoded,
} from '../worker/oauth1'

function base64ToHex(b64: string): string {
  const bin = atob(b64)
  let hex = ''
  for (let i = 0; i < bin.length; i++) {
    hex += bin.charCodeAt(i).toString(16).padStart(2, '0')
  }
  return hex
}

describe('percentEncode (RFC 5849 §3.6)', () => {
  it('escapes the characters encodeURIComponent leaves alone', () => {
    expect(percentEncode("!'()*")).toBe('%21%27%28%29%2A')
  })

  it('leaves unreserved characters literal, including tilde', () => {
    expect(percentEncode('aA0-._~')).toBe('aA0-._~')
  })

  it('escapes spaces as %20, not +', () => {
    expect(percentEncode('r b')).toBe('r%20b')
  })
})

describe('normalizeParams', () => {
  it('sorts by encoded key, then by encoded value', () => {
    const result = normalizeParams([
      ['b', '2'],
      ['a', 'z'],
      ['a', 'a'],
    ])
    expect(result).toBe('a=a&a=z&b=2')
  })
})

describe('signatureBaseString', () => {
  // RFC 5849 §3.4.1.1, the worked example: query params from the URL, body
  // params from the form-encoded entity body, both folded in with the oauth_*
  // params. Note the spec example carries no oauth_version.
  it('reproduces the RFC 5849 worked example verbatim', () => {
    const url = 'http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b'
    const bodyParams = [...new URLSearchParams('c2&a3=2+q')].map(
      ([k, v]) => [k, v] as const,
    )
    const oauthParams: Array<readonly [string, string]> = [
      ['oauth_consumer_key', '9djdj82h48djs9d2'],
      ['oauth_token', 'kkk9d7dh3k39sjv7'],
      ['oauth_signature_method', 'HMAC-SHA1'],
      ['oauth_timestamp', '137131201'],
      ['oauth_nonce', '7d8f3e4a0e7a'],
    ]

    const base = signatureBaseString('POST', url, [...oauthParams, ...bodyParams])

    expect(base).toBe(
      'POST&http%3A%2F%2Fexample.com%2Frequest&' +
        'a2%3Dr%2520b%26a3%3D2%2520q%26a3%3Da%26b5%3D%253D%25253D%26c%2540%3D%26c2%3D%26' +
        'oauth_consumer_key%3D9djdj82h48djs9d2%26oauth_nonce%3D7d8f3e4a0e7a%26' +
        'oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D137131201%26' +
        'oauth_token%3Dkkk9d7dh3k39sjv7',
    )
  })

  it('drops a default port from the base URI but keeps a non-default one', () => {
    const withDefault = signatureBaseString('GET', 'https://api.discogs.com:443/x', [])
    expect(withDefault).toContain(percentEncode('https://api.discogs.com/x'))

    const withCustom = signatureBaseString('GET', 'http://127.0.0.1:8787/x', [])
    expect(withCustom).toContain(percentEncode('http://127.0.0.1:8787/x'))
  })
})

describe('signingKey (RFC 5849 §3.4.2)', () => {
  it('joins encoded secrets with & and tolerates a missing token secret', () => {
    expect(signingKey('cs', 'ts')).toBe('cs&ts')
    expect(signingKey('cs')).toBe('cs&')
    expect(signingKey('a b', 'c+d')).toBe('a%20b&c%2Bd')
  })
})

describe('hmacSha1Base64', () => {
  // RFC 2202 test case 2 — proves the WebCrypto wiring produces a real HMAC-SHA1.
  it('matches the RFC 2202 vector', async () => {
    const sig = await hmacSha1Base64('Jefe', 'what do ya want for nothing?')
    expect(base64ToHex(sig)).toBe('effcdf6ae5eb2fa2d27416d5f184df9c259a7c79')
  })
})

describe('buildAuthHeader', () => {
  const creds = {
    consumerKey: 'ck',
    consumerSecret: 'cs',
    token: 'tok',
    tokenSecret: 'toksec',
  }

  it('emits a deterministic, sorted OAuth header including a signature', async () => {
    const args = {
      method: 'GET',
      url: 'https://api.discogs.com/oauth/identity',
      creds,
      now: () => 1_700_000_000_000,
      nonceFn: () => 'fixednonce',
    }
    const header = await buildAuthHeader(args)

    expect(header.startsWith('OAuth ')).toBe(true)
    expect(header).toContain('oauth_consumer_key="ck"')
    expect(header).toContain('oauth_token="tok"')
    expect(header).toContain('oauth_timestamp="1700000000"')
    expect(header).toContain('oauth_nonce="fixednonce"')
    expect(header).toContain('oauth_signature_method="HMAC-SHA1"')
    expect(header).toMatch(/oauth_signature="[^"]+"/)

    // Same inputs must produce the same signature.
    expect(await buildAuthHeader(args)).toBe(header)
  })

  it('omits oauth_token entirely on the request-token leg', async () => {
    const header = await buildAuthHeader({
      method: 'GET',
      url: 'https://api.discogs.com/oauth/request_token',
      creds: { consumerKey: 'ck', consumerSecret: 'cs' },
      extraOAuthParams: {
        oauth_callback: 'http://127.0.0.1:8787/api/discogs/callback',
      },
      now: () => 1_700_000_000_000,
      nonceFn: () => 'fixednonce',
    })
    expect(header).not.toContain('oauth_token=')
    expect(header).toContain(
      'oauth_callback="http%3A%2F%2F127.0.0.1%3A8787%2Fapi%2Fdiscogs%2Fcallback"',
    )
  })
})

describe('parseFormEncoded', () => {
  it('parses a Discogs oauth token response', () => {
    expect(
      parseFormEncoded(
        'oauth_token=abc&oauth_token_secret=def&oauth_callback_confirmed=true',
      ),
    ).toEqual({
      oauth_token: 'abc',
      oauth_token_secret: 'def',
      oauth_callback_confirmed: 'true',
    })
  })
})
