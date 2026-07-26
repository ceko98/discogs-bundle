# Crate — Spotify × Discogs

Personal tool: browse your Spotify saved albums, find the right CD pressing on Discogs,
push it to your wantlist, then spot sellers holding **several** of your wants so one
shipping fee covers multiple records.

Runs entirely on your machine. Nothing is deployed, nothing is pushed.

## Why there is a backend at all

Discogs authentication is a **personal access token** (`Authorization: Discogs
token=...`) — no app registration, no callback URL, no per-request signing. Verified
2026-07-26: Discogs also returns `access-control-allow-origin: *`, so the browser could
call `api.discogs.com` directly, writes included.

There is still a small Cloudflare Worker (Hono) in front of it, for two reasons that have
nothing to do with signing:

- The token is configured once in `.dev.vars` and never has to reach page JavaScript.
- The worker enforces a path allowlist (`worker/routes/proxy.ts`), so even something else
  running on your machine can only hit the exact endpoints the app itself uses.

Spotify needs no proxy at all — it supports PKCE and CORS, so it is called straight from
the page with a public client id.

## The marketplace limitation, stated plainly

Discogs **removed** the "all listings for release X" API endpoint years ago and will not
restore it. Registering a Discogs app does not unlock it — it is not a permission tier.
The public API gives only aggregates per release (`num_for_sale`, `lowest_price`).

Verified 2026-07-25: `www.discogs.com` sits behind a Cloudflare **managed challenge**
(`curl https://www.discogs.com/robots.txt` → `403`, `cf-mitigated: challenge`), so
server-side scraping is impossible, and `x-frame-options: SAMEORIGIN` plus same-origin
policy rules out reading it in an iframe.

So offers come from two places, both writing into the same local cache:

1. **Seller inventories, via the official API.** `GET /users/{username}/inventory` *is*
   official. Track sellers worth watching, cache their inventories, intersect against your
   wantlist.
2. **The offer collector** (`npm run collector`) — a small local process driving a real,
   visible Chromium with its own profile. A real browser clears the challenge that plain
   server fetches cannot, so per-release offers *are* reachable: on demand, one release per
   click. It posts to the same validated, upsert-only `POST /api/listings/ingest`.

## Setup

### 1. Install

```bash
npm install
npm run db:init      # creates the local D1 SQLite database
```

### 2. The local hostname and its certificate

The app is served from `https://spotify-discogs:5173`. Two requirements:

```bash
# 1. the name must resolve to loopback
grep spotify-discogs /etc/hosts || echo '127.0.0.1 spotify-discogs' | sudo tee -a /etc/hosts

# 2. a certificate for it — self-signed, no CA, no password
npm run certs          # writes certs/spotify-discogs{,-key}.pem, gitignored
```

The browser will show a one-time "Your connection is not private" warning for a
self-signed certificate: **Advanced → Proceed to spotify-discogs**. It sticks per browser
profile. Prefer no warning at all? `brew install mkcert && mkcert -install` once (installs
a local CA, asks for your password), then `npm run certs:trusted` instead.

Why https at all: OAuth redirect URIs must be `https` for any named host; only the literal
`127.0.0.1` may use plain `http`. There is no http fallback — `npm run dev` fails with a
clear message if the certificate is missing, rather than silently serving an origin your
dashboards do not know.

### 3. Get a Discogs personal access token and register Spotify

**Discogs** — <https://www.discogs.com/settings/developers> → **Generate new token**.
That's the whole registration; there is no app, no callback URL to set.

**Spotify** — <https://developer.spotify.com/dashboard> → Create app. Redirect URI,
exactly:

```
https://spotify-discogs:5173/callback
```

> Spotify still goes through Vite, which proxies `/api` to the worker. If you change the
> app's origin, update `APP_ORIGIN` in `wrangler.toml` (it gates the worker's Origin check)
> and the Spotify dashboard entry to match.

### 4. Configure

```bash
cp .dev.vars.example .dev.vars     # worker secrets
cp .env.example .env.local         # spotify client id
```

Fill `DISCOGS_TOKEN` in `.dev.vars` with the token from step 3, and
`VITE_SPOTIFY_CLIENT_ID` in `.env.local`. `INGEST_TOKEN` just needs any long random
string — generate one with:

```bash
node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"
```

Both files are gitignored.

### 5. Run

```bash
npm run dev
```

- App: <https://spotify-discogs:5173> (open exactly this origin — not `127.0.0.1`, or
  Spotify will reject the redirect URI)
- Worker API: <http://127.0.0.1:8787> (also reachable at `/api` through the app origin)

Click **Connect Spotify** in the top bar. Discogs needs no click — the top bar shows your
Discogs username as soon as `DISCOGS_TOKEN` is valid; the token itself never reaches page
JavaScript, it stays in the worker.

### 6. The offer collector (optional, needed for per-release offers)

```bash
npx playwright install chromium   # once
npm run collector:login           # once — a Chromium opens; log in to Discogs yourself
npm run collector                 # leave running alongside `npm run dev`
CRATE_BROWSER=visible npm run collector   # same, but watch the browser work
```

- Listens on <http://127.0.0.1:8788>; the app reaches it through Vite's `/collector` proxy.
- Profile lives in `~/.crate/chrome-profile` (override with `CRATE_PROFILE_DIR`), so the
  login is remembered. Nothing here types your password.
- It reads `INGEST_TOKEN` from `.dev.vars` — the same token the worker checks.
- The Wantlist tab shows whether it is running and logged in, and offers a login button.

## Using it

| Tab | What it does |
|---|---|
| **Spotify library** | All saved albums. Click one → *Find CD editions on Discogs* → ranked pressings → **+ wantlist**. A barcode match wins outright; otherwise candidates are scored and you pick. |
| **Collection** | Everything you own on Discogs, filterable by artist / title / label / cat#, sortable, with an *also wanted* badge. Shares one cached fetch with the library tab. |
| **Wantlist** | Your Discogs wantlist, refreshable on demand. Optional copies-for-sale / lowest-price per release, **collect offers** per row → the real per-seller offers, expandable inline, cheapest landed cost first. Tick rows (or the header box) and **collect offers for N selected** to queue a batch, with progress, a stop control, and per-release failures listed. |
| **Sellers** | Track a seller, sync their inventory into the local cache (chunked, rate-limit aware). |
| **Bulk buy** | Sellers holding 2+ of your wants, with a basket subtotal. Every row links to the live listing — the cache is a snapshot and items sell. |

### Browser modes

`CRATE_BROWSER` picks how the collector's Chromium runs:

| Mode | Behaviour |
|---|---|
| `hidden` (default) | Real browser, window parked at `-4000,-4000`. Nothing appears on screen, and Discogs sees an ordinary browser. |
| `visible` | Normal on-screen window. Used automatically for login and challenges; set it explicitly to watch the collector work. |
| `headless` | No browser UI at all. **Blocked** — see below. |

Verified 2026-07-26: true headless gets Cloudflare's `Just a moment…` interstitial and never
reaches the listings — with the bundled Chromium *and* with the real Chrome channel, even
given 45s to settle. Off-screen `hidden` returned the full 124 listings for the same
release. That is why `hidden`, not `headless`, is the default.

When a page comes back challenged or login-walled, the collector retries it once in a
`visible` window — a challenge is solvable by you and by nobody else — and stays visible for
the rest of that run. `CRATE_NO_FALLBACK=1` disables that and fails instead.

### How the collector behaves, deliberately

- **On demand only.** Per release, or a batch you tick yourself; no background crawl.
- **One job at a time.** A second concurrent collect is refused, not queued. A bulk run is a
  sequential queue over that same endpoint, with a stop control — never a burst.
- **Paced.** 2.5s between page loads (`CRATE_PAGE_DELAY_MS`), max 10 pages per release
  (`CRATE_MAX_PAGES`). A release with more pages reports `truncated: true`.
- **Honest about failure.** If Discogs shows a login wall or a Cloudflare challenge, you get
  `needsLogin` / `blocked` and a message — never a silent zero-offer result. Solve the
  challenge in the visible window and retry.

## Verify it works

```bash
npm test          # auth header + proxy allowlist, match scoring,
                  # marketplace parsing against a saved page
npm run typecheck
npm run build
```

Once `DISCOGS_TOKEN` is set:

```bash
curl -s 127.0.0.1:8787/api/health   # -> {"ok":true,"tokenConfigured":true,...}
curl -s 127.0.0.1:8787/api/me       # -> {"discogs":{"username":"<you>"}}

# the allowlist and Origin guard both hold
curl -s -X DELETE 127.0.0.1:8787/api/dg/users/<you>/collection/folders/1          # -> 403
curl -s 127.0.0.1:8787/api/dg/users/<you>/wants -H 'Origin: https://evil.example' # -> 403
```

Collector path, against the live site (opens a browser, hits Discogs once per page):

```bash
npm run collector                                        # in another terminal
curl -s -X POST 127.0.0.1:8788/collect \
  -H 'content-type: application/json' -d '{"releaseId":249504}'
# -> {"releaseId":249504,"pagesFetched":1,"itemCount":125,"listings":125,"sellers":80,...}

curl -s 127.0.0.1:8787/api/listings/release/249504        # cheapest landed cost first
```

When Discogs changes its markup, re-capture the fixture and fix `collector/src/parse.ts`:

```bash
npm run collector:dump -- 249504   # overwrites collector/test/fixtures/sell-release.html
npm test
```

Backend smoke test with no Discogs account needed — proves the whole bulk-buy path:

```bash
TOKEN=$(grep '^INGEST_TOKEN=' .dev.vars | cut -d= -f2)

curl -s -X POST http://127.0.0.1:8787/api/listings/ingest \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"listings":[
    {"listing_id":1001,"seller":"example_seller","release_id":249504,"title":"Album A","price_value":12.5,"price_currency":"EUR"},
    {"listing_id":1002,"seller":"example_seller","release_id":331122,"title":"Album B","price_value":9.0,"price_currency":"EUR"}]}'

curl -s -X POST http://127.0.0.1:8787/api/sellers/intersect \
  -H 'Content-Type: application/json' -d '{"releaseIds":[249504,331122]}'
# -> example_seller, 2 wants, subtotal 21.5 EUR
```

Reset the local cache at any time:

```bash
npm run db:query "DELETE FROM listings; DELETE FROM sellers;"
```

## Layout

```
worker/            Cloudflare Worker (Hono) — the only thing holding the token
  auth-header.ts   Discogs personal-token auth header, token presence check
  discogs.ts       Env bindings + authenticated fetch + rate-limit headers
  routes/identity.ts GET /api/me — who the configured token belongs to
  routes/proxy.ts  Allow-listed, Origin-checked passthrough to api.discogs.com
  routes/sellers.ts  Inventory sync (chunked) + wantlist intersection
  routes/ingest.ts   POST /api/listings/ingest (write) + GET /api/listings/release/:id
  db/schema.sql    sellers, listings, release_stats
collector/         Local process driving a real Chromium (the only scraper)
  src/parse.ts     ALL markup assumptions live here — fixture-tested
  src/browser.ts   Persistent headed profile, challenge/login detection
  src/collect.ts   One release: paged walk, page cap, delay, then ingest
  src/server.ts    :8788 — GET /health, POST /login, POST /collect
  test/            vitest — parser against a saved marketplace page
src/               React SPA (Vite + Tailwind + TanStack Query)
  lib/spotify.ts   PKCE flow + /me/albums pagination
  lib/api.ts       Client gateway to worker and collector, rate-limit aware
  lib/match.ts     Spotify album → Discogs pressing scoring
  components/      OffersTable — collected offers for one release
  routes/          Library, Collection, Wantlist, BulkBuy, Sellers
test/              vitest — auth header, proxy allowlist, and match
```

### Data cached in D1 (non-personal only)

Your wantlist and Spotify library stay client-side. D1 holds only marketplace caches:

| Table | Example row |
|---|---|
| `sellers` | `('example_seller', NULL, 'DE', 1, '2026-07-25T03:00:00.000Z', 4210)` |
| `listings` | `(1001,'example_seller',249504,'Album A',12.5,'EUR',4.0,'VG+','NM','Germany',NULL,'api','2026-07-25T03:00:00.000Z')` |
| `release_stats` | `(249504, 37, 8.99, 'EUR', '2026-07-25T03:00:00.000Z')` |

All timestamps are ISO-8601 UTC.

## Known limits

- **Bulk buy only sees what you have collected.** Either sync a seller's inventory or
  collect offers for a release; the cache knows nothing else.
- **The collector scrapes.** It is a real browser under your own login, one release per
  click, paced — but it is still HTML parsing, so markup changes break it loudly (re-dump
  the fixture) and heavy use would be rude.
- **Cached listings go stale** — items sell. Sync age is always shown; buy against the
  live link.
- **60 requests/minute** on Discogs, per IP. Full syncs are sequential by design; bursts
  only earn 429s.
- **Matching is fuzzy** where no barcode exists. You always choose the pressing.

## Not done yet

- A whole-wantlist sweep. Collection is per release, by choice.
- Deployment. `wrangler.toml` carries a placeholder `database_id` deliberately — running
  `wrangler deploy` today fails rather than silently creating cloud state.
