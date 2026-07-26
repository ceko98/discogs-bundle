import { describe, it, expect } from 'vitest'
import { discogsAuthHeader, hasToken } from '../worker/auth-header'
import { isAllowed } from '../worker/routes/proxy'

describe('discogsAuthHeader', () => {
  it('wraps the token in the Discogs auth scheme', () => {
    expect(discogsAuthHeader('abc123')).toBe('Discogs token=abc123')
  })
})

describe('hasToken', () => {
  it('rejects undefined, empty, and blank tokens', () => {
    expect(hasToken(undefined)).toBe(false)
    expect(hasToken('')).toBe(false)
    expect(hasToken('   ')).toBe(false)
  })

  it('accepts a real token', () => {
    expect(hasToken('abc123')).toBe(true)
  })
})

describe('isAllowed (proxy allowlist)', () => {
  it('allows reading identity, wantlist, collection, inventory', () => {
    expect(isAllowed('GET', '/oauth/identity')).toBe(true)
    expect(isAllowed('GET', '/users/foo/wants')).toBe(true)
    expect(isAllowed('GET', '/users/foo/collection/folders')).toBe(true)
    expect(isAllowed('GET', '/users/foo/collection/folders/1/releases')).toBe(true)
    expect(isAllowed('GET', '/users/foo/inventory')).toBe(true)
  })

  it('allows adding and removing wantlist entries', () => {
    expect(isAllowed('PUT', '/users/foo/wants/123')).toBe(true)
    expect(isAllowed('DELETE', '/users/foo/wants/123')).toBe(true)
  })

  it('rejects destructive collection operations', () => {
    expect(isAllowed('DELETE', '/users/foo/collection/folders/1')).toBe(false)
    expect(isAllowed('POST', '/users/foo/collection/folders/1/releases')).toBe(false)
  })

  it('rejects unlisted paths entirely', () => {
    expect(isAllowed('GET', '/users/foo/orders')).toBe(false)
    expect(isAllowed('DELETE', '/users/foo')).toBe(false)
    expect(isAllowed('GET', '/users/foo/wants/123/extra')).toBe(false)
  })
})
