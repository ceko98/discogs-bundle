# Crate — Spotify × Discogs

You have a Spotify library full of albums you like. You want some of them on CD, and you do
not want to pay shipping five times over.

Crate browses your saved Spotify albums, finds the right pressing on Discogs, pushes it to
your wantlist, and then shows you which **sellers hold several of your wants at once** — so
one shipping fee covers several records.

It runs on your own machine. Nothing is deployed, nothing is uploaded, and no account of
yours is shared with anybody. macOS only, for now.

```
brew tap ceko98/tap
brew install crate
crate
```

The first run asks for two things and remembers them in your login Keychain. Every run after
that just opens the app.

---

## Install

**With Homebrew** (it installs Node for you):

```bash
brew tap ceko98/tap
brew install crate
```

**Without Homebrew** — any Node 22.13 or newer:

```bash
npm install -g crate-spotify-discogs
```

## First run

```bash
crate
```

It asks for:

1. **A Discogs personal access token.** Get one at
   <https://www.discogs.com/settings/developers> → **Generate new token**. That is the whole
   registration — no app, no callback URL. Crate checks the token against Discogs before
   saving it, so a mistyped one is caught while you are still looking at the prompt.
2. **A Spotify client id.** <https://developer.spotify.com/dashboard> → **Create app**. Set
   the redirect URI to exactly:

   ```
   http://127.0.0.1:5173/callback
   ```

   Then copy the **Client ID**. There is no client secret to copy — Crate uses PKCE, so it
   does not need one. You can leave this blank; the Discogs half works without Spotify.

Both go into your login Keychain, under the service name `crate`. There is no config file to
edit and nothing secret inside the installed package. Change them later with `crate config`;
forget them with `crate reset`.

The app then opens at <http://127.0.0.1:5173>, and you click **Connect Spotify** once.

> **Why that exact URL?** Since 27 November 2025 Spotify accepts a redirect URI only over
> https, or over plain http when it is a **loopback IP literal**. `localhost` and every alias
> of it are rejected — which also rules out a name you add to `/etc/hosts`. `127.0.0.1` is the
> one address that needs no certificate and no hosts entry, and browsers treat it as a secure
> context, so the crypto the login depends on still works. If port 5173 is busy, Crate prints
> the port it used instead; add that one in the Spotify dashboard too.

## Using it

| Tab | What it does |
|---|---|
| **Spotify library** | All your saved albums. Click one → *Find CD editions on Discogs* → ranked pressings → **+ wantlist**. A barcode match wins outright; otherwise candidates are scored and you pick. |
| **Collection** | Everything you own on Discogs, filterable by artist / title / label / cat#, sortable, with an *also wanted* badge. |
| **Wantlist** | Your Discogs wantlist, refreshable on demand. Copies-for-sale and lowest price per release, **collect offers** per row → the real per-seller offers, cheapest landed cost first. Tick several rows to queue a batch, with progress and a stop control. |
| **Sellers** | Track a seller and sync their inventory into the local cache (chunked, rate-limit aware). |
| **Bulk buy** | Sellers holding 2+ of your wants, with a basket subtotal. Every row links to the live listing — the cache is a snapshot, and records sell. |

## The offer collector

Discogs **removed** the "all listings for release X" API years ago and will not restore it;
registering an app does not unlock it — it is not a permission tier. The public API gives only
aggregates per release (`num_for_sale`, `lowest_price`). And `www.discogs.com` sits behind a
Cloudflare managed challenge (verified 2026-07-25: `curl https://www.discogs.com/robots.txt`
→ `403`, `cf-mitigated: challenge`), so a plain server-side fetch cannot read a marketplace
page at all.

So per-release offers come from a real browser. Crate drives **the Google Chrome you already
have installed**, under your own Discogs login, one release per click.

```bash
crate collector login    # once — a Chrome window opens and you log in yourself
```

Nothing types your password. The session lives in `~/.crate/chrome-profile` and is reused, so
**collect offers** in the Wantlist tab works from then on.

How it behaves, deliberately:

- **On demand only.** One release, or a batch you ticked yourself. Never a background crawl.
- **One job at a time.** A second concurrent collect is refused, not quietly queued.
- **Paced.** 2.5s between page loads, at most 10 pages per release; beyond that the result
  says `truncated`.
- **Honest about failure.** A login wall or a Cloudflare challenge comes back as `needsLogin`
  or `blocked` with a message — never a silent zero-offer result. The window becomes visible
  so you can solve the challenge yourself, then retry.

`CRATE_BROWSER` picks how it runs: `hidden` (the default — a real browser whose window is
parked off-screen), `visible` (watch it work), or `headless`. Verified 2026-07-26: true
headless gets Cloudflare's *Just a moment…* interstitial and never reaches the listings, with
a bundled Chromium *and* with real Chrome, even given 45s to settle. Off-screen `hidden`
returned all 124 listings for the same release. That is why `hidden` is the default.

## Commands

| Command | What it does |
|---|---|
| `crate` | start the app and open it in your browser |
| `crate config` | re-enter the Discogs token and Spotify client id |
| `crate reset` | forget the stored credentials (`--data` also clears the cache) |
| `crate collector login` | log the collector's browser into Discogs, once |
| `crate doctor` | print every path, whether Chrome is installed, whether the token still works, and how many rows are cached |

Flags: `--port <n>`, `--no-open`, and `--host <name> --cert <file> --key <file>` to serve
https from a named host instead. That last mode exists for when you want a real hostname;
Spotify login does **not** work there, because Spotify rejects localhost aliases.

## Where your data lives

| What | Where | Notes |
|---|---|---|
| Discogs token, Spotify client id | login Keychain, service `crate` | never written to disk in plain text, never inside the package |
| Marketplace cache | `~/Library/Application Support/crate/crate.db` | SQLite. Safe to delete — `crate reset --data` does it for you |
| Collector's browser profile | `~/.crate/chrome-profile` | holds your Discogs login |

The cache holds **non-personal marketplace data only**. Your wantlist and Spotify library stay
client-side and are never written to the database:

| Table | Example row |
|---|---|
| `sellers` | `('example_seller', NULL, 'DE', 1, '2026-07-25T03:00:00.000Z', 4210)` |
| `listings` | `(1001,'example_seller',249504,'Album A',12.5,'EUR',4.0,'VG+','NM','Germany',NULL,'api','2026-07-25T03:00:00.000Z')` |
| `release_stats` | `(249504, 37, 8.99, 'EUR', '2026-07-25T03:00:00.000Z')` |

All timestamps are ISO-8601 UTC.

## Why there is a local server at all

Discogs authentication is a personal access token (`Authorization: Discogs token=...`), and
Discogs returns `access-control-allow-origin: *` — so in principle the page could call
`api.discogs.com` directly, writes included. Crate still puts a small local API in front of
it, for two reasons that have nothing to do with signing:

- Your token never reaches page JavaScript. It is read from the Keychain once and stays in
  the process.
- That API enforces a path allowlist, so even something else running on your machine can only
  reach the exact endpoints the app itself uses — and an `Origin` check refuses every page but
  Crate's own.

Spotify needs no proxy at all: it supports PKCE and CORS, so it is called straight from the
page with a public client id.

## Known limits

- **Bulk buy only sees what you have collected.** Either sync a seller's inventory, or collect
  offers for a release; the cache knows nothing else.
- **The collector scrapes.** A real browser under your own login, one release per click,
  paced — but still HTML parsing, so a Discogs markup change breaks it loudly.
- **Cached listings go stale.** Records sell. Sync age is always shown; buy against the live
  link.
- **60 requests/minute** on Discogs, per IP. Full syncs are sequential by design; bursts only
  earn 429s.
- **Matching is fuzzy** where no barcode exists. You always choose the pressing.
- **macOS only.** The credential store is the macOS Keychain, and the collector expects a
  Mac-installed Chrome.

---

## Build from source

```bash
npm install
npm run build           # typecheck, build the SPA, bundle the CLI
node dist-cli/crate.js  # same thing as `crate`
```

Development, with hot reload — Vite on 5173, and the API as a second `crate` process on 8787
that Vite proxies to:

```bash
npm run dev
```

Checks:

```bash
npm test                # SQLite adapter, origin allowlist, server boot,
                        # proxy allowlist, match scoring, marketplace parsing
npm run typecheck
```

Against a running `crate`, once a token is configured:

```bash
curl -s 127.0.0.1:5173/api/health   # -> {"ok":true,"tokenConfigured":true,...}
curl -s 127.0.0.1:5173/api/me       # -> {"discogs":{"username":"<you>"}}

# the allowlist and the Origin guard both hold
curl -s -X DELETE 127.0.0.1:5173/api/dg/users/<you>/collection/folders/1          # -> 403
curl -s 127.0.0.1:5173/api/dg/users/<you>/wants -H 'Origin: https://evil.example' # -> 403
```

When Discogs changes its markup, re-capture the fixture and fix `collector/src/parse.ts`:

```bash
npm run collector:dump -- 249504   # overwrites collector/test/fixtures/sell-release.html
npm test
```

### Layout

```
cli/               the `crate` command
  credentials.ts   the login Keychain, via /usr/bin/security
  main.ts          run / config / reset / collector login / doctor
server/            the local host process
  serve.ts         one port: built SPA + /api + /collector
  d1-sqlite.ts     a D1-shaped adapter over node:sqlite
  db.ts            where state lives; opens and migrates the cache
worker/            the API (Hono) — the only thing holding the token
  routes/proxy.ts    allow-listed, Origin-checked passthrough to api.discogs.com
  routes/sellers.ts  inventory sync (chunked) + wantlist intersection
  routes/ingest.ts   POST /api/listings/ingest + GET /api/listings/release/:id
  db/schema.ts       sellers, listings, release_stats
collector/         the real-browser scraper
  src/parse.ts     ALL markup assumptions live here — fixture-tested
  src/browser.ts   persistent Chrome profile, challenge/login detection
  src/routes.ts    /collector — health, login, collect
src/               the React SPA (Vite + Tailwind + TanStack Query)
Formula/crate.rb   the Homebrew formula (copy it into your tap)
```

### Publishing a new version

```bash
npm version patch
npm publish             # prepack runs the build
# then update Formula/crate.rb in your tap — that file explains how
```

## Not done yet

- A whole-wantlist sweep. Collecting offers is per release, by choice.
- Linux and Windows: the credential store and the Chrome path are macOS-specific.
