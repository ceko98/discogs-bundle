/**
 * Turning cached marketplace rows into words.
 *
 * Money is the whole point of this app, so it is formatted in exactly one place.
 * Two rules hold everywhere: a missing number prints as an em dash rather than
 * a zero, and two currencies are never added together.
 */

/** A price cell. Null means "not known", which is not the same as free. */
export function money(
  value: number | null | undefined,
  currency: string | null | undefined,
): string {
  if (value === null || value === undefined) return '—'
  return `${value.toFixed(2)} ${currency ?? ''}`.trim()
}

/**
 * What one item actually costs to get to your door: its price plus its own
 * shipping quote. A null price makes the whole figure unknowable.
 */
export function landed(
  priceValue: number | null | undefined,
  shippingValue: number | null | undefined,
  currency: string | null | undefined,
): string {
  if (priceValue === null || priceValue === undefined) return '—'
  return money(priceValue + (shippingValue ?? 0), currency)
}

interface FormatLike {
  name: string
  descriptions?: string[]
}

/**
 * The format, as a collector reads it.
 *
 * Discogs splits this into a name ("Vinyl") and the qualifiers a buyer actually
 * chooses on ("Album", "Reissue", "180g", "Gatefold"). Rendering only the name
 * makes every row in the app read "Vinyl" or "CD" and nothing more, which is
 * why the descriptions are joined back on here.
 */
export function formatFormats(formats: readonly FormatLike[] | undefined): string {
  if (!formats || formats.length === 0) return '—'

  return formats
    .map((format) => {
      const qualifiers = (format.descriptions ?? []).filter(
        // "Vinyl · Vinyl, Album" reads like a bug, so drop a qualifier that
        // merely repeats the name.
        (description) => description.toLowerCase() !== format.name.toLowerCase(),
      )
      return [format.name, ...qualifiers].filter(Boolean).join(', ')
    })
    .filter(Boolean)
    .join(' · ')
}

/** "1 offer" / "2 offers", without a lone "(s)" in the middle of a sentence. */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

/** A whole number with thousands separators, for counts like 4,182 items. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return new Intl.NumberFormat('en-GB').format(value)
}
