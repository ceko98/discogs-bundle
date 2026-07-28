import { DISCOGS_ORIGIN } from './config'

/**
 * Turn a rendered Discogs page into something we can legally frame and safely serve.
 *
 * Discogs answers with `X-Frame-Options: SAMEORIGIN`, so the browser will not put
 * www.discogs.com in our iframe at all. The way around it is to serve the page from
 * our own origin — which then means we are hosting somebody else's document, and
 * every rule below exists because of that.
 *
 * Like parse.ts, this is pure string in, string out. Every assumption about Discogs'
 * markup lives here, so when the site changes this file plus a fixture is the whole
 * repair, and the tests need no browser.
 */

/**
 * Discogs' own layout assumes a full desktop window. Inside a pane it would scroll
 * sideways, so cap the width and let the content reflow.
 */
const FIT_STYLE =
  '<style id="crate-fit">' +
  'html,body{max-width:100%!important;overflow-x:hidden!important}' +
  'img,video,table{max-width:100%!important;height:auto}' +
  '</style>'

const BASE_TAG = `<base href="${DISCOGS_ORIGIN}/">`

/**
 * Strip every script.
 *
 * Two reasons, and the second is the important one. Discogs' JavaScript resolves its
 * own requests relative to the document, so once the page is served from our origin
 * its XHRs would hit *us* and fail anyway. And a script in a document we host is a
 * script we are choosing to run — dropping them all is what makes serving this HTML
 * defensible. What is left is a rich static document, which is exactly what reading
 * an edition needs. The iframe's sandbox is the second, independent layer.
 */
function stripScripts(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi, '')
}

/**
 * Drop framing and policy headers expressed as markup.
 *
 * Serving a copy that re-imposes the very headers we are working around would be a
 * slow way to reproduce the original problem.
 */
function stripPolicyMeta(html: string): string {
  return html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?([^"'\s>]+)[^>]*>/gi, (whole, name) => {
    const header = String(name).toLowerCase()
    const dropped =
      header === 'content-security-policy' ||
      header === 'content-security-policy-report-only' ||
      header === 'x-frame-options'
    return dropped ? '' : whole
  })
}

/** Cloudflare's beacon and challenge preconnects have nothing to do on a static copy. */
function stripCloudflare(html: string): string {
  return html
    .replace(/<link\b[^>]*challenges\.cloudflare\.com[^>]*>/gi, '')
    .replace(/<link\b[^>]*rel\s*=\s*["']?preconnect["']?[^>]*cloudflare[^>]*>/gi, '')
}

/**
 * Drop the links that exist only to fetch scripts ahead of time.
 *
 * Stripping <script> is not enough on its own: Discogs also ships
 * `<link rel="modulepreload">` for its search bundle, and the browser honours those
 * independently. With no <script> left to execute them the fetches achieve nothing,
 * and because they are cross-origin from our copy they fail CORS and fill the console
 * with errors that look like our bug. Verified against a real release page.
 */
function stripScriptPreloads(html: string): string {
  return html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (/rel\s*=\s*["']?modulepreload/i.test(tag)) return ''
    if (/rel\s*=\s*["']?(pre(load|fetch))/i.test(tag) && /as\s*=\s*["']?script/i.test(tag))
      return ''
    return tag
  })
}

/**
 * Make every link leave the frame.
 *
 * A click inside the iframe would otherwise navigate it to a page we never rendered
 * — which, being a real cross-origin Discogs URL, is blocked by the same
 * X-Frame-Options that started all this, and shows the user a blank pane. Opening a
 * real tab is both what works and what someone clicking a Discogs link expects.
 */
function retargetLinks(html: string): string {
  return html.replace(/<a\b([^>]*?)>/gi, (whole, attrs: string) => {
    if (!/\bhref\s*=/i.test(attrs)) return whole
    const withoutTarget = attrs.replace(/\s(target|rel)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    return `<a${withoutTarget} target="_blank" rel="noreferrer">`
  })
}

/** Remove any <base> Discogs shipped, so ours is the only one. */
function stripExistingBase(html: string): string {
  return html.replace(/<base\b[^>]*>/gi, '')
}

/**
 * Put the base tag first inside <head> so relative CSS, fonts and images still
 * resolve against Discogs rather than against us.
 *
 * Placement matters: a <base> only governs the references that follow it. A page
 * with no <head> at all (an error body, a truncated response) still has to come back
 * as something renderable rather than throw.
 */
function injectHead(html: string): string {
  const injection = BASE_TAG + FIT_STYLE

  const headOpen = /<head\b[^>]*>/i.exec(html)
  if (headOpen?.index !== undefined) {
    const at = headOpen.index + headOpen[0].length
    return html.slice(0, at) + injection + html.slice(at)
  }

  const htmlOpen = /<html\b[^>]*>/i.exec(html)
  if (htmlOpen?.index !== undefined) {
    const at = htmlOpen.index + htmlOpen[0].length
    return `${html.slice(0, at)}<head>${injection}</head>${html.slice(at)}`
  }

  return `<head>${injection}</head>${html}`
}

export function makeFramable(html: string): string {
  const cleaned = retargetLinks(
    stripScriptPreloads(stripCloudflare(stripPolicyMeta(stripScripts(stripExistingBase(html))))),
  )
  return injectHead(cleaned)
}
