# The State of Paid-Agent APIs and x402 Bazaar Market Index (December 2026)

**Audit Timestamp (UTC):** `2026-12-24T09:24:58.010Z`
**Methodology:** Unpaid, read-only HTTP probes (concurrency 8, 10s timeout, zero spend, zero wallet signing, zero settlement) across 100 distinct-host paid endpoints sampled from PayAI Bazaar, Coinbase CDP Bazaar, and 402.shop.

## 1. Live Public Catalog Snapshots

Three public paid-agent discovery catalogs were queried read-only on December 24, 2026:

| Catalog | Endpoint Queried | HTTP Status | Reported Scale | Key Live Signal |
| :--- | :--- | :---: | :--- | :--- |
| **PayAI Bazaar** | `GET https://facilitator.payai.network/discovery/stats` | `200` | 24,717 merchants, 2,619 hosts, 24,507 resources (24,746 pagination total on `/discovery/resources`) | 6,364 settlements (24h), 79,925 (7d), 541,107 (30d); 79.22% 24h uptime; 525 ms avg response |
| **Coinbase CDP Bazaar** | `GET https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=100` | `200` | 54,246 resources (`x402Version: 2`) | `/discovery/search?limit=100` returns HTTP `400` (`limit` max is 20); `?limit=20` returns HTTP `200` |
| **402.shop Marketplace** | `GET https://402.shop/api/marketplace/products?limit=50` | `200` | 1 listed product (`hasMore: false`) | Purchase route returns HTTP `402` with `WWW-Authenticate: Payment` (MPP rail) |
| **StoreGate Live API** | `GET https://storegate-live-api-production.up.railway.app/api/scoreboard` | `200` | 500 live SaaS MCP servers | Public MCP Store-Gate benchmark live on Railway |

## 2. 100-Host Live Unpaid Probe Headline Results

We probed **100 unique endpoints across 100 distinct hostnames** (55 from CDP Bazaar, 44 from PayAI Bazaar, 1 from 402.shop):

| Metric | Count (out of 100) | Share |
| :--- | :---: | :---: |
| **Alive HTTP 402 (`alive-402`)** | 91 | 91.0% |
| **Dead HTTP 404 (`dead-404`)** | 7 | 7.0% |
| **Alive Non-402 (HTTP 400 validation error)** | 2 | 2.0% |
| **x402 v2 Only** | 81 | 81.0% |
| **Dual x402 v1 + v2** | 8 | 8.0% |
| **x402 v1 Only** | 1 | 1.0% |
| **No x402Version Field (9 non-402 + 402.shop MPP)** | 10 | 10.0% |
| **MPP Dual-Rail (`WWW-Authenticate: Payment`)** | 15 | 15.0% |
| **Stripe / Card Checkout Fallback (`buy_url`)** | 2 | 2.0% |
| **Zero Card / Stripe Fallback** | 98 | 98.0% |

### Named Liveness Examples
- **Dead HTTP 404 listings still active in catalogs (7 endpoints):** `api.exa.ai/search`, `glim.sh/api/v1/twitter/search`, `proxy.aproxpay.com/v1/session`, `api-onchain.optimai.network/external/v1/x402/search`, `api-router.optimai.network/x402/v1/chat/completions`, `win.oneshotagent.com/v1/tools/search`, and `work-1-fonxmvwtvoqdpcgs.prod-runtime.all-hands.dev/paid/ai`.
- **Alive Non-402 HTTP 400 endpoints (2 endpoints):** `x402-sec-edgar.xiaolin-tools.workers.dev/v1/sec/insider-trades` and `x402-agent-trust.xiaolin-tools.workers.dev/v1/trust/agent-card` reject empty probes with HTTP 400 prior to issuing a 402 payment challenge.

## 3. x402 Version and Bazaar Discovery Metadata Gap

| Bazaar Metadata Coverage | Count (out of 100) | Share |
| :--- | :---: | :---: |
| **v2 `extensions.bazaar` Only** | 80 | 80.0% |
| **Both `extensions.bazaar` + v1 `outputSchema.input`** | 9 | 9.0% |
| **v1 `outputSchema.input` Only** | 1 | 1.0% |
| **None (9 non-402 + 402.shop)** | 10 | 10.0% |

Only **9% of live endpoints** emit both x402 v2 `extensions.bazaar` and x402 v1 `outputSchema.input`. Eighty percent emit v2 `extensions.bazaar` alone, leaving older PayAI Bazaar v1 indexers without structured input schemas. Conversely, `x402.minara.ai/x402/strategy-studio/codegen-prompt` emits v1 `outputSchema.input` without v2 `extensions.bazaar`.

## 4. Stale Catalog Prices (Live Quote vs Catalog Price)

Comparing live HTTP 402 atomic prices strictly against catalog atomic prices **within the exact same currency bucket** revealed **4 stale catalog listings** (4.0% of all 100 endpoints, all on Base USDC `eip155:8453`):

| Host | Endpoint | Catalog Price (Base USDC) | Live 402 Quote (Base USDC) | Drift |
| :--- | :--- | :---: | :---: | :--- |
| `stableupload.dev` | `https://stableupload.dev/api/upload` | 0.005 USDC (`5000`) | 2.000 USDC (`2000000`) | **400.0x higher live** |
| `x402.telnyx.com` | `https://x402.telnyx.com/v1/chat/completions/_t/deepseek-v4.1-flash` | 0.002 USDC (`2000`) | 0.013389 USDC (`13389`) | **6.69x higher live** |
| `api.zkrobotics.fr` | `https://api.zkrobotics.fr/x402/weather/forecast` | 0.002 USDC (`2000`) | 0.004 USDC (`4000`) | **2.0x higher live** |
| `agentgas.madebydevx.com` | `https://agentgas.madebydevx.com/v1/gas` | 0.099 USDC (`99000`) | 0.078 USDC (`78000`) | **21.2% lower live** |

Across the remaining endpoints, 86 matched their catalog atomic price exactly and 10 had no live x402 atomic price.

## 5. Network and Currency Distribution (Strictly Separate Buckets)

Multi-chain endpoints (40 of 100 live endpoints accept more than one network) are counted in each currency bucket they actively quote. No prices are summed or averaged across currencies or networks.

| Currency Bucket | Network / Asset Identifier | Alive 402 Endpoints | Min Price | Median Price | Max Price |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Base USDC** | `eip155:8453` / `base`, `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | 90 | 0.001 USDC | 0.005 USDC | 18.000 USDC |
| **Solana USDC** | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` / `solana`, `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | 32 | 0.001 USDC | 0.004703 USDC | 2.000 USDC |
| **Tempo OUSD** | `tempo` / OUSD | 0 | N/A | N/A | N/A |
| **USD (Stripe / Card Fallback)** | Off-protocol card checkout (`buy_url`) | 2 | Off-protocol | Off-protocol | Off-protocol |
| **Other Networks** | Polygon, Arbitrum, Avalanche, Optimism, BNB, Ethereum, Nano, XRPL, Lightning BTC, Algorand | 19 | Heterogeneous | Heterogeneous | Heterogeneous |

Highest live Base USDC quotes observed: `x402.clashofcoins.com` (18 USDC), `agent-kiosk.vercel.app` (5 USDC), `stableupload.dev` (2 USDC), `agi.apify.com` (1 USDC), and `api.arkm.com` (0.2 USDC).

## 6. The 98% Stripe / Card Fallback Gap

Only **2 of 100 endpoints (2.0%)** provide a fiat card fallback URL inside their HTTP 402 response:
1. `https://glyphcall.com/weather/forecast` includes Stripe Payment Link `https://buy.stripe.com/fZufZhdSGgq3bFU5MNbII06` alongside x402 v2, x402 v1, and MPP `WWW-Authenticate: Payment`.
2. `https://web.cyberwarex.com/fetch` includes card checkout link `https://safe.cyberwarex.com/subscribe?usd=3&ref=agent_referral&endpoint=web.cyberwarex.com%2Ffetch`.

The remaining **98 endpoints (98.0%)** turn away every developer, enterprise buyer, and agent runner that lacks a funded onchain wallet.

## 7. Reproducible 5-Second Verification Commands

Run these read-only commands locally to verify live HTTP 402 headers and catalog stats directly:

```bash
# 1. Verify PayAI Bazaar live stats
curl -sS https://facilitator.payai.network/discovery/stats | head -c 400

# 2. Verify Coinbase CDP Bazaar resource total (54,246)
curl -sS "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=1"

# 3. Verify live 400x stale price on stableupload.dev (live quote 2 USDC vs 0.005 USDC catalog)
curl -i -sS -X POST https://stableupload.dev/api/upload -H "Content-Type: application/json" -d '{}' | head -n 25

# 4. Verify dual x402 + MPP + Stripe fallback on glyphcall.com
curl -i -sS https://glyphcall.com/weather/forecast | head -n 30

# 5. Audit any remote MCP server with StoreGate CLI
npx github:epistemedeus/mcp-store-gate https://mcp.vercel.com
```

## 8. StoreGate Ecosystem and Rescue Pack

- **Live 500-Server SaaS MCP Scoreboard:** `https://storegate-live-api-production.up.railway.app/api/scoreboard`
- **Open-Source CLI:** `npx github:epistemedeus/mcp-store-gate`
- **x402 Base USDC Settlement Rail (strictly Base USDC):** PayTo `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee` on `eip155:8453` (`base` in v1), asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- **SameDayDesk Store-Gate Fix Pack (strictly USD via Stripe):** `https://buy.stripe.com/7sY00keoqbLN899282eZ20F` ($490 USD Fix Pack) and `https://samedaydesk.com/#offers`
