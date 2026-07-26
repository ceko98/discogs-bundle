import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { closeContext, fetchSellPage } from './browser'

/**
 * Capture one real marketplace page as a test fixture.
 *
 * The parser is tested against saved HTML, never the live site — so when Discogs
 * changes its markup, re-running this is the whole repair procedure.
 *
 *   npm run collector:dump -- 249504 [outfile]
 */

const releaseId = Number(process.argv[2])
if (!Number.isFinite(releaseId) || releaseId <= 0) {
  console.error('usage: npm run collector:dump -- <releaseId> [outfile]')
  process.exit(1)
}

const outfile =
  process.argv[3] ?? join(process.cwd(), 'collector/test/fixtures/sell-release.html')

const result = await fetchSellPage(releaseId, 1)
mkdirSync(dirname(outfile), { recursive: true })
writeFileSync(outfile, result.html, 'utf8')

console.log(`status=${result.status} url=${result.url}`)
console.log(`wrote ${outfile} (${result.html.length} bytes)`)

await closeContext()
