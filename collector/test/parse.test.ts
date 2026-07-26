import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { parseSellPage } from '../src/parse'

/**
 * The fixture is a trimmed real capture of a public marketplace page. Regenerate
 * it with `npm run collector:dump -- <releaseId>` whenever Discogs changes markup.
 */
const fixture = readFileSync(
  join(process.cwd(), 'collector/test/fixtures/sell-release.html'),
  'utf8',
)

const RELEASE_ID = 249504

describe('parseSellPage — real capture', () => {
  test('extracts every listing row once', () => {
    const { listings } = parseSellPage(fixture, RELEASE_ID)

    expect(listings.length).toBe(4)
    expect(new Set(listings.map((l) => l.listing_id)).size).toBe(listings.length)
    expect(listings.every((l) => l.release_id === RELEASE_ID)).toBe(true)
  })

  test('extracts all fields of the first listing', () => {
    const { listings } = parseSellPage(fixture, RELEASE_ID)

    expect(listings[0]).toEqual({
      listing_id: 4265397546,
      seller: 'FunkyTownFamily',
      release_id: RELEASE_ID,
      title: 'Rick Astley - Never Gonna Give You Up (7", Single)',
      price_value: 0.35,
      price_currency: 'GBP',
      shipping_value: 18.5,
      condition: 'Very Good (VG)',
      sleeve_condition: 'Generic',
      ships_from: 'United Kingdom',
      uri: 'https://www.discogs.com/sell/item/4265397546',
    })
  })

  test('reads the pagination widget', () => {
    const parsed = parseSellPage(fixture, RELEASE_ID)

    expect(parsed.itemCount).toBe(125)
    expect(parsed.pageCount).toBe(1)
  })
})

// ------------------------------------------------------------------ synthetic

function row(inner: string): string {
  return `<tr class="shortcut_navigable " data-release-id="${RELEASE_ID}">${inner}</tr>`
}

const fullRow = row(`
  <td class="item_description">
    <a href="/sell/item/1001" class="item_description_title">Album A (CD)</a>
    <p class="item_condition">
      <span class="mplabel condition-label-mobile">Media:</span>
      <span> Near Mint (NM or M-) <span class="tooltip">blah</span></span>
      <span class="item_sleeve_condition">Mint (M)</span>
    </p>
  </td>
  <td class="seller_info">
    <a href="/seller/example_seller/profile">example_seller</a>
    <li><span class="mplabel">Ships From:</span>Germany</li>
  </td>
  <td class="item_price">
    <span class="price" data-currency="EUR" data-pricevalue="1234.50">&euro;1,234.50</span>
    <span class="item_shipping">+&euro;1,234.50 <button>shipping</button></span>
  </td>
`)

describe('parseSellPage — edge cases', () => {
  test('parses thousands separators in shipping', () => {
    const { listings } = parseSellPage(fullRow, RELEASE_ID)

    expect(listings[0]?.price_value).toBe(1234.5)
    expect(listings[0]?.shipping_value).toBe(1234.5)
    expect(listings[0]?.condition).toBe('Near Mint (NM or M-)')
    expect(listings[0]?.sleeve_condition).toBe('Mint (M)')
    expect(listings[0]?.ships_from).toBe('Germany')
  })

  test('skips rows with no seller rather than emitting junk', () => {
    const orphan = row('<a href="/sell/item/2002">no seller here</a>')

    expect(parseSellPage(orphan, RELEASE_ID).listings).toEqual([])
  })

  test('skips rows with no listing id', () => {
    const orphan = row('<a href="/seller/example_seller/profile">example_seller</a>')

    expect(parseSellPage(orphan, RELEASE_ID).listings).toEqual([])
  })

  test('collapses a duplicated row to one listing', () => {
    const { listings } = parseSellPage(fullRow + fullRow, RELEASE_ID)

    expect(listings.length).toBe(1)
  })

  test('missing optional fields become null, not empty strings', () => {
    const sparse = row(`
      <a href="/sell/item/3003">x</a>
      <a href="/seller/example_seller/profile">example_seller</a>
    `)

    expect(parseSellPage(sparse, RELEASE_ID).listings[0]).toMatchObject({
      listing_id: 3003,
      seller: 'example_seller',
      title: null,
      price_value: null,
      price_currency: null,
      shipping_value: null,
      condition: null,
      sleeve_condition: null,
      ships_from: null,
    })
  })

  test('multi-page pagination reports the page count', () => {
    const html = '<strong class="pagination_total">251 – 500 of 501</strong>'

    expect(parseSellPage(html, RELEASE_ID)).toMatchObject({
      itemCount: 501,
      pageCount: 3,
    })
  })

  test('no pagination widget means a single page', () => {
    expect(parseSellPage('<html></html>', RELEASE_ID)).toEqual({
      listings: [],
      pageCount: 1,
      itemCount: null,
    })
  })
})
