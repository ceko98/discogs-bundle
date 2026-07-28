import { describe, it, expect } from 'vitest'
import { makeFramable } from '../collector/src/embed-html'

/**
 * The rewrite that makes somebody else's page safe to serve from our own origin.
 *
 * Two of these are security assertions rather than formatting ones: a surviving
 * <script> would be a script we chose to run, and a surviving CSP meta tag would
 * re-impose the very header this whole feature exists to work around.
 */

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'">
  <meta http-equiv="X-Frame-Options" content="SAMEORIGIN">
  <meta name="description" content="keep me">
  <base href="https://cdn.example.com/">
  <link rel="preconnect" href="https://challenges.cloudflare.com">
  <link rel="modulepreload" href="/service/search-component/react.js">
  <link rel="preload" as="script" href="/service/search-component/client.js">
  <link rel="preload" as="font" href="/static/font.woff2">
  <link rel="stylesheet" href="/static/app.css">
  <script src="/static/app.js"></script>
  <script>window.__DATA__ = 1</script>
</head>
<body>
  <h1>Example Album</h1>
  <a href="/release/123" target="_self" rel="nofollow">Another pressing</a>
  <a name="anchor-without-href">not a link</a>
  <noscript>enable javascript</noscript>
</body>
</html>`

describe('makeFramable', () => {
  const out = makeFramable(PAGE)

  it('injects a base pointing at Discogs so relative assets still resolve', () => {
    expect(out).toContain('<base href="https://www.discogs.com/">')
  })

  it('injects exactly one base, replacing whatever the page shipped', () => {
    expect(out.match(/<base\b/gi)?.length).toBe(1)
    expect(out).not.toContain('cdn.example.com')
  })

  it('puts the base inside head, before the stylesheet it has to govern', () => {
    expect(out.indexOf('<base')).toBeLessThan(out.indexOf('app.css'))
  })

  it('strips external scripts', () => {
    expect(out).not.toContain('app.js')
  })

  it('strips inline scripts', () => {
    expect(out).not.toContain('__DATA__')
    expect(out).not.toMatch(/<script\b/i)
  })

  it('strips noscript, which is meaningless once the scripts are gone', () => {
    expect(out).not.toMatch(/<noscript\b/i)
  })

  it('strips the Content-Security-Policy meta tag', () => {
    expect(out).not.toContain('Content-Security-Policy')
  })

  it('strips the X-Frame-Options meta tag', () => {
    expect(out).not.toContain('X-Frame-Options')
  })

  it('keeps meta tags that are not policy headers', () => {
    expect(out).toContain('keep me')
    expect(out).toContain('charset')
  })

  it('drops the Cloudflare challenge preconnect', () => {
    expect(out).not.toContain('challenges.cloudflare.com')
  })

  /**
   * Stripping <script> is not enough: the browser honours a modulepreload on its
   * own, and those fetches are cross-origin from our copy, so they fail CORS and
   * fill the console with errors that read like our bug.
   */
  it('drops modulepreload links, which fetch scripts without a script tag', () => {
    expect(out).not.toContain('search-component/react.js')
  })

  it('drops a preload whose target is a script', () => {
    expect(out).not.toContain('search-component/client.js')
  })

  it('keeps a preload that is not a script, so fonts still load', () => {
    expect(out).toContain('font.woff2')
  })

  it('keeps the stylesheets, so the page still looks like Discogs', () => {
    expect(out).toContain('app.css')
  })

  it('retargets links so a click opens a tab instead of navigating the frame', () => {
    expect(out).toContain('<a href="/release/123" target="_blank" rel="noreferrer">')
  })

  it('replaces an existing target rather than emitting two', () => {
    expect(out).not.toContain('target="_self"')
    expect(out).not.toContain('rel="nofollow"')
  })

  it('leaves an anchor with no href alone', () => {
    expect(out).toContain('<a name="anchor-without-href">')
  })

  it('caps the width so a desktop layout does not scroll sideways in a pane', () => {
    expect(out).toContain('crate-fit')
  })

  it('keeps the actual content', () => {
    expect(out).toContain('Example Album')
  })
})

describe('makeFramable on malformed input', () => {
  it('does not throw on a document with no head', () => {
    const out = makeFramable('<html><body><p>hi</p></body></html>')
    expect(out).toContain('<base href="https://www.discogs.com/">')
    expect(out).toContain('hi')
  })

  it('does not throw on a bare fragment', () => {
    const out = makeFramable('just an error message')
    expect(out).toContain('just an error message')
    expect(out).toContain('<base')
  })

  it('does not throw on an empty string', () => {
    expect(() => makeFramable('')).not.toThrow()
  })

  it('strips an unclosed script tag rather than leaving it live', () => {
    const out = makeFramable('<html><head><script>alert(1)</script></head><body>x</body></html>')
    expect(out).not.toContain('alert(1)')
  })
})
