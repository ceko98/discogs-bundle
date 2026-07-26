/**
 * Marketplace page parser.
 *
 * Every assumption about Discogs' markup lives in this file and nowhere else, so
 * when the site changes, one fixture (`npm run collector:dump`) plus this file is
 * the whole repair. Pure string in, listings out — no browser, no network.
 */

export interface ScrapedListing {
  listing_id: number
  seller: string
  release_id: number
  title: string | null
  price_value: number | null
  price_currency: string | null
  shipping_value: number | null
  condition: string | null
  sleeve_condition: string | null
  ships_from: string | null
  uri: string | null
}

export interface ParsedSellPage {
  listings: ScrapedListing[]
  /** Total pages for this release, as advertised by the pagination widget. */
  pageCount: number
  /** Total items for sale, as advertised by the pagination widget. */
  itemCount: number | null
}

const ROW_SPLIT = /<tr class="shortcut_navigable/
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decode(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(
      /&([a-z]+);/gi,
      (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole,
    )
}

function clean(text: string | undefined): string | null {
  if (text === undefined) return null
  const value = decode(text).replace(/\s+/g, ' ').trim()
  return value === '' ? null : value
}

function pick(row: string, pattern: RegExp, group = 1): string | undefined {
  return pattern.exec(row)?.[group]
}

/**
 * Discogs writes prices as "£1,234.50". Strip everything that is not part of the
 * number, and treat a comma before three digits as a thousands separator — the
 * machine-readable `data-pricevalue` is always plain, so this only affects shipping.
 */
function toAmount(text: string | undefined): number | null {
  if (!text) return null
  const digits = text.replace(/[^\d.,]/g, '').replace(/,(?=\d{3}(\D|$))/g, '')
  const value = Number(digits.replace(/,/g, '.'))
  return Number.isFinite(value) && digits !== '' ? value : null
}

function parseRow(row: string, fallbackReleaseId: number): ScrapedListing | null {
  const listingId = Number(pick(row, /\/sell\/item\/(\d+)/))
  const seller = clean(pick(row, /\/seller\/([^/"]+)\/profile/))
  if (!Number.isFinite(listingId) || listingId <= 0 || !seller) return null

  const priceCurrency = clean(
    pick(row, /<span class="price"[^>]*data-currency="([^"]+)"/),
  )
  const priceValue = toAmount(pick(row, /data-pricevalue="([^"]+)"/))
  const shippingValue = toAmount(pick(row, /class="item_shipping">\s*\+([^<]+)/))

  // The media condition is the first <span> inside the condition paragraph after
  // the mobile "Media:" label; its tooltip text follows in a nested span, so stop
  // at the first tag.
  const conditionBlock = pick(row, /class="item_condition">([\s\S]*?)<\/p>/) ?? ''
  const condition = clean(
    pick(
      conditionBlock,
      /condition-label-mobile">Media:<\/span>[\s\S]*?<span>\s*([^<]+)/,
    ),
  )

  const releaseId =
    Number(pick(row, /data-release-id="(\d+)"/)) ||
    Number(pick(row, /\/release\/(\d+)-/)) ||
    fallbackReleaseId

  return {
    listing_id: listingId,
    seller,
    release_id: releaseId,
    title: clean(pick(row, /class="item_description_title"[^>]*>([^<]+)</)),
    price_value: priceValue,
    price_currency: priceCurrency,
    shipping_value: shippingValue,
    condition,
    sleeve_condition: clean(pick(row, /class="item_sleeve_condition">([^<]+)</)),
    ships_from: clean(pick(row, /Ships From:<\/span>\s*([^<]+)/)),
    uri: `https://www.discogs.com/sell/item/${listingId}`,
  }
}

/** "1 – 125 of 125" → 125 shown, 125 total, so one page. */
function parsePagination(html: string): { pageCount: number; itemCount: number | null } {
  const total =
    /class="pagination_total">\s*([\d,]+)\s*[–-]\s*([\d,]+)\s+of\s+([\d,]+)/.exec(html)
  if (!total) return { pageCount: 1, itemCount: null }

  const num = (raw: string | undefined): number => Number((raw ?? '').replace(/,/g, ''))
  const from = num(total[1])
  const to = num(total[2])
  const items = num(total[3])
  const perPage = Math.max(1, to - from + 1)

  return { pageCount: Math.max(1, Math.ceil(items / perPage)), itemCount: items }
}

export function parseSellPage(html: string, releaseId: number): ParsedSellPage {
  const rows = html.split(ROW_SPLIT).slice(1)
  const byId = new Map<number, ScrapedListing>()

  for (const row of rows) {
    const listing = parseRow(row, releaseId)
    // Discogs renders mobile and desktop copies of some cells; keying by listing
    // id makes a duplicated row harmless.
    if (listing) byId.set(listing.listing_id, listing)
  }

  return { listings: [...byId.values()], ...parsePagination(html) }
}
