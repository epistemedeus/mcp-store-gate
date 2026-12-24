# State of 1,000 Production Remote MCP Servers (December 2026)

Date: 2026-12-24 UTC
Dataset: 1,000 unique-host live public remote HTTPS MCP servers
Scanner: `mcp-store-gate` v0.1.0 (read-only live probes, zero auth bypass, zero spend)
Live Scoreboard API: https://storegate-live-api-production.up.railway.app/api/scoreboard

## Executive Summary

Across **1,000 unique-host live public remote MCP servers** probed on 2026-12-24 UTC, **493 servers (49.3%) fail at least one hard Store-Gate error rule**, generating **11,132 error findings**. Another **5 servers (0.5%)** return warning-only findings (629 total warnings across all servers), and **502 servers (50.2%)** pass with 0 errors and 0 warnings.

Nearly half of all public production remote MCP servers fail automated OAuth discovery, strict JSON Schema validation, or tool annotation checks required by major AI clients.

## Cohort Progression (30 -> 100 -> 250 -> 500 -> 1,000 Unique Servers)

| Cohort | Unique Servers | Failing (Errors) | Fail Rate | Warning-Only | Passing | Total Error Findings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Plan 39 Baseline | 30 | 16 | 53.3% | 0 | 14 | 54 |
| Plan 40 Wave 1 | 100 | 55 | 55.0% | 0 | 45 | 415 |
| Plan 40 Wave 2 | 250 | 134 | 53.6% | 1 | 115 | 2,507 |
| Plan 40 Wave 3 | 500 | 279 | 55.8% | 2 | 219 | 6,420 |
| **Plan 40 Wave 5** | **1,000** | **493** | **49.3%** | **5** | **502** | **11,132** |

As the index expanded from 500 to 1,000 unique hosts by adding 500 more live Official MCP Registry remote servers, the share of auth-gated 401 endpoints increased from 62.6% (313/500) to 72.2% (722/1,000). Because auth-gated endpoints expose OAuth discovery metadata before tool schemas, the overall error rate shifted by -6.5 percentage points from 55.8% to 49.3%, while total confirmed error findings grew from 6,420 to 11,132.

## Top Failure Rules Across 1,000 Servers

| Rank | Rule ID | Failing Servers | Share of 1,000 | Defect Pattern |
| ---: | --- | ---: | ---: | --- |
| 1 | `TOOL-SCHEMA-001` | 226 | 22.6% | Object schema missing `additionalProperties: false` or strict nested types |
| 2 | `OAUTH-002` | 168 | 16.8% | RFC 9728 Protected Resource Metadata (`resource` or `issuer`) trailing-slash or origin mismatch |
| 3 | `TOOL-ANN-003` | 110 | 11.0% | Missing required tool safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) |
| 4 | `TOOL-ANN-002` | 105 | 10.5% | Contradictory `readOnlyHint=true` on a mutating or write-named tool |
| 5 | `TOOL-TITLE-001` | 92 | 9.2% | Tool missing human-readable `title` field |
| 6 | `OAUTH-003` | 69 | 6.9% | Missing `scopes_supported` in both PRM and Authorization Server metadata |
| 7 | `OAUTH-007` | 69 | 6.9% | Missing RFC 7591 `registration_endpoint` for dynamic client registration |
| 8 | `TOOL-MEGA-002` | 66 | 6.6% | Oversized individual tool schema payload exceeding client token budget |
| 9 | `REG-002` | 41 | 4.1% | Server card or registry metadata field violation |
| 10 | `REG-003` | 37 | 3.7% | Registry transport or endpoint declaration mismatch |
| 11 | `TOOL-SCHEMA-002` | 33 | 3.3% | Invalid or unresolvable JSON Schema construct |
| 12 | `REG-005` | 30 | 3.0% | Missing or invalid server metadata manifest fields |
| 13 | `TOOL-MEGA-001` | 25 | 2.5% | Excessive total tool count inflating model context |
| 14 | `OAUTH-001` | 12 | 1.2% | Missing or malformed `WWW-Authenticate` / PRM discovery header on HTTP 401 |
| 15 | `TOOL-PROMPT-001` | 10 | 1.0% | Imperative prompt-steering wording inside tool descriptions |

## Client Compatibility Fail Rates (1,000 Servers)

| MCP Client / Directory | Failing Servers | Passing Servers | Fail Rate | Pass Rate |
| --- | ---: | ---: | ---: | ---: |
| ChatGPT Apps | 474 | 526 | 47.4% | 52.6% |
| Cursor | 443 | 557 | 44.3% | 55.7% |
| Official MCP Registry | 440 | 560 | 44.0% | 56.0% |
| Claude Connectors | 414 | 586 | 41.4% | 58.6% |
| Cline | 270 | 730 | 27.0% | 73.0% |

## Transport, Well-Known Metadata, and Payment Rail Adoption

### Detected Transport
- `auth-gated-401`: **722 / 1,000 (72.2%)**
- `streamable-http`: **275 / 1,000 (27.5%)**
- `dead-404`: **3 / 1,000 (0.3%)**

### Well-Known Discovery Endpoints Returning HTTP 200
- `/.well-known/oauth-protected-resource`: **761 / 1,000 (76.1%)**
- `/.well-known/oauth-protected-resource/mcp`: **626 / 1,000 (62.6%)**
- `/.well-known/mcp.json`: **169 / 1,000 (16.9%)**
- `/.well-known/agent-card.json`: **108 / 1,000 (10.8%)**
- `/.well-known/x402`: **59 / 1,000 (5.9%)**

### Payment Rail Adoption
- `none`: **990 / 1,000 (99.0%)**
- `x402-v2`: **6 / 1,000 (0.6%)** (`mcp.agentapigate.ai`, `ai-akari.ai`, `api.ablion.ai`, `chatimg.ai`, `mcp.agentapihub.ai`, `api.bittuitive.ai`)
- `x402-v1`: **2 / 1,000 (0.2%)** (`knowledge-mcp.global.api.aws`, `confs.ai`)
- `mpp`: **2 / 1,000 (0.2%)** (`mcp.paypal.com`, `mcp.1club.ai`)

## Live Drift Monitor (`diff-daily-mcp.mjs`) and Watchlist Status

The zero-dependency drift monitor `diff-daily-mcp.mjs` compares any two scoreboard snapshots by canonical host and tracks newly broken, newly fixed, newly listed, and removed servers, plus an explicit watchlist for open upstream issues and PRs.

```bash
node diff-daily-mcp.mjs scoreboard-500.json scoreboard-1000.json --out DRIFT-500-TO-1000.json
```

Re-probed live on 2026-12-24 UTC (500 -> 1,000 diff: `newly_listed: 500`, `newly_broken: 0`, `newly_fixed: 0`, `removed: 0`):

| Watchlist Target | Canonical Host | Live Probe UTC | Status | Failing Rule IDs | Fixed? |
| --- | --- | --- | --- | --- | --- |
| Vercel | `mcp.vercel.com` | `2026-12-24T09:31:12.516Z` | error (1) | `OAUTH-002` | false |
| Resend | `mcp.resend.com` | `2026-12-24T09:31:11.656Z` | error (1) | `OAUTH-002` | false |
| Context7 (Upstash) | `mcp.context7.com` | `2026-12-24T09:31:09.920Z` | error (4) | `TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002` | false |
| Netlify | `netlify-mcp.netlify.app` | `2026-12-24T09:31:13.792Z` | error (2) | `OAUTH-002` | false |
| Hugging Face | `huggingface.co` | `2026-12-24T09:31:15.061Z` | error (3) | `TOOL-SCHEMA-001`, `TOOL-MEGA-002` | false |

## Verify Any Server in 5 Seconds

Check Vercel's live RFC 9728 trailing-slash mismatch directly with `curl`:

```bash
curl -sS https://mcp.vercel.com/.well-known/oauth-protected-resource | jq '{resource, authorization_servers}'
```

Run the full open-source Store-Gate audit on any public remote MCP endpoint:

```bash
npx github:epistemedeus/mcp-store-gate live https://mcp.vercel.com
npx github:epistemedeus/mcp-store-gate live https://mcp.context7.com/mcp
```

## Next Steps and Offers

- **Free Open-Source CLI**: `npx github:epistemedeus/mcp-store-gate live <your-mcp-url>`
- **Live Scoreboard API**: https://storegate-live-api-production.up.railway.app/api/scoreboard
- **Paid Agent API Rail (Base USDC)**: network `eip155:8453` (`base`), USDC contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, treasury `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`
- **SameDayDesk Store-Gate Rescue Pack (USD Card via Stripe)**: $490 USD Fix Pack at https://buy.stripe.com/7sY00keoqbLN899282eZ20F or full menu at https://samedaydesk.com/#offers
