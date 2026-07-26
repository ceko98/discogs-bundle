import { WORKER_ORIGIN, readIngestToken } from './config'
import type { ScrapedListing } from './parse'

/**
 * Write path into the app's local cache.
 *
 * The collector never touches the database itself — it posts to the worker's
 * existing validated, upsert-only ingest endpoint, so a bad scrape can add junk
 * at worst and never delete anything.
 */

/** The worker's payload schema caps a batch at 2000 listings. */
const BATCH = 500

export interface IngestSummary {
  written: number
  sellers: number
}

export async function ingestListings(
  listings: readonly ScrapedListing[],
): Promise<IngestSummary> {
  if (listings.length === 0) return { written: 0, sellers: 0 }

  const token = readIngestToken()
  let written = 0

  for (let i = 0; i < listings.length; i += BATCH) {
    const batch = listings.slice(i, i + BATCH)
    const res = await fetch(`${WORKER_ORIGIN}/api/listings/ingest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ source: 'scrape', listings: batch }),
    })

    if (!res.ok) {
      const text = await res.text()
      throw new Error(
        `ingest failed (${res.status}): ${text.slice(0, 400)} — is \`npm run dev\` running?`,
      )
    }
    written += batch.length
  }

  return {
    written,
    sellers: new Set(listings.map((l) => l.seller)).size,
  }
}
