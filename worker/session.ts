/**
 * Session handling: the Discogs OAuth token never reaches the browser in
 * readable form. It is AES-GCM encrypted with a key derived from SESSION_KEY
 * and stored in an httpOnly cookie, so page JavaScript cannot read it.
 */

export interface Session {
  token: string
  secret: string
  username: string
}

export const SESSION_COOKIE = 'crate_session'
/** Holds the request-token secret for the ~30s of the OAuth handshake. */
export const HANDSHAKE_COOKIE = 'crate_handshake'

async function deriveKey(sessionKey: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(sessionKey),
  )
  return crypto.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}

function toBase64Url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function seal(value: unknown, sessionKey: string): Promise<string> {
  const key = await deriveKey(sessionKey)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(value))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext),
  )
  const combined = new Uint8Array(iv.length + ciphertext.length)
  combined.set(iv, 0)
  combined.set(ciphertext, iv.length)
  return toBase64Url(combined)
}

export async function unseal<T>(sealed: string, sessionKey: string): Promise<T | null> {
  try {
    const key = await deriveKey(sessionKey)
    const combined = fromBase64Url(sealed)
    const iv = combined.slice(0, 12)
    const ciphertext = combined.slice(12)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext,
    )
    return JSON.parse(new TextDecoder().decode(plaintext)) as T
  } catch {
    // Tampered, truncated, or sealed with a different SESSION_KEY.
    return null
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return rest.join('=')
  }
  return null
}

/**
 * `Secure` is only set on https. Browsers treat 127.0.0.1 as a secure context,
 * but a Secure cookie sent over plain http is refused outright — omitting it is
 * what makes local dev work.
 */
export function buildCookie(
  name: string,
  value: string,
  opts: { maxAge: number; secure: boolean },
): string {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${opts.maxAge}`,
  ]
  if (opts.secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === 'https:'
}
