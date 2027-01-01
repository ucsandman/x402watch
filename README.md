# x402watch

x402watch checks paid API listings from Coinbase Bazaar, PayAI and x402scan every six hours.
It sends unpaid requests and compares response time, availability and the quoted price.
A 402 response tells you the paywall answered. It does not verify delivery after payment.

**Coverage is partial.** A listing missing from the feed may be outside the crawler's
[current discovery window](https://github.com/ucsandman/x402watch/issues/1).
For a client that can make paid requests, see [x402-data-mcp](https://github.com/ucsandman/x402-data-mcp).

Live: https://x402watch.vercel.app · JSON: https://x402watch.vercel.app/api/feed

## Why

A listing is a seller's claim. Agents that pay per call need to know, before they sign a payment, that the endpoint is up, that the price in the 402 challenge matches the price in the directory, and roughly how long it takes. Nobody was checking. The first crawl found a listed endpoint charging ten times its declared price.

## How it works

1. `lib/crawl.ts` pulls every resource from the Bazaar and PayAI discovery APIs (same shape, offset paginated, no key) and up to 20,000 rows from x402scan (tRPC search), merged by URL. Sites in the `SITES` list are looked up on x402scan by name as well.
2. `lib/probe.ts` sends one unpaid request per endpoint with the listed method and example body. A healthy paid endpoint answers `402` with a `PAYMENT-REQUIRED` header; the live price is read from that header.
3. `lib/score.ts` keeps the last 30 probes per endpoint and scores 0 to 100: uptime (60), median latency (15), declared price matches live price (15), listing completeness (10).
4. `scripts/probe.ts` runs the above and writes `data/latest/` and `data/history/`, each split into 16 files so none nears GitHub's 100 MiB limit (`lib/parts.ts`). A GitHub Actions cron commits the result; Vercel redeploys on push.
5. The page reads `data/latest/` at build time. `/api/feed` serves the same rows as JSON.

## Run it

```bash
npm install
npm run probe:smoke   # 120 endpoints, a few seconds
npm run probe         # everything, a few minutes
npm run dev           # http://localhost:3000
```

No environment variables. No database.

## API

`GET /api/feed?q=weather&status=paywalled&limit=50&offset=0`

| Param | Values |
| --- | --- |
| `q` | substring match on URL or description |
| `status` | `paywalled` (answered 402), `down`, `error` (4xx other than 402), `free` (2xx, no paywall), `drift` (live price differs from declared) |
| `limit` | 1 to 1000, default 100 |
| `offset` | default 0 |

Rows carry `score`, `uptime`, `medianMs`, `livePrice`, `declaredAmount` (smallest units, USDC has 6 decimals), `priceDrift`, `payers30d`, `tape` (last 30 HTTP statuses). `vet402`, when present, has the last `day` that [vet402](https://vet402.com) paid the endpoint on the row's `network` and content came back, and a link to the `record`. It covers the 90 days before `vet402AsOf`. It is not scored, and a missing field is not a failure.

## Sellers

If x402scan lists your site and x402watch does not, open an issue with your domain and it can be added to `SITES` in `lib/crawl.ts`.

Fix the listing at the source (your Bazaar discovery extension, PayAI discovery listing or x402scan registration). The next probe picks it up. Probes are one unpaid request each and identify as `x402watch/1`.
