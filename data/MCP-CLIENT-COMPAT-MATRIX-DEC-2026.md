# State of Production MCP Servers: 500-Server Live Audit and Client Compatibility Matrix (December 2026)

Generated: 2026-12-24T09:12:51.798Z
Dataset: `scoreboard-500.json` and `SCAN-MATRIX-500.csv` (500 distinct canonical hosts, zero duplicate hosts)
Scanner: `mcp-store-gate` read-only public endpoint and schema audit (concurrency 8, 10s timeout per host)

## Executive Summary

Across **500 distinct live public remote MCP servers** audited on December 24, 2026:

- **Failing (hard errors):** **279 / 500 (55.8%)** across **6,420** total error findings
- **Warning-only (0 errors):** **2 / 500 (0.4%)** across **332** total warning findings
- **Passing (0 errors, 0 warnings):** **219 / 500 (43.8%)**

More than half of live production MCP endpoints fail automated OAuth 2.1, JSON Schema, or ToolAnnotation checks enforced by major MCP clients and registries.

## Client Compatibility Matrix (500 Live Servers)

| MCP Client / Ecosystem | Failing Servers | Fail Rate | Passing Servers | Pass Rate |
| :--- | ---: | ---: | ---: | ---: |
| Claude Connectors | 235 / 500 | 47.0% | 265 / 500 | 53.0% |
| ChatGPT Apps | 270 / 500 | 54.0% | 230 / 500 | 46.0% |
| Cursor | 246 / 500 | 49.2% | 254 / 500 | 50.8% |
| Cline | 167 / 500 | 33.4% | 333 / 500 | 66.6% |
| Official MCP Registry | 247 / 500 | 49.4% | 253 / 500 | 50.6% |

### Exact Rule Mapping Used Per Client Gate

| MCP Client / Ecosystem | Gated `mcp-store-gate` Rule IDs |
| :--- | :--- |
| Claude Connectors | `OAUTH-001`, `OAUTH-002`, `OAUTH-003`, `OAUTH-004`, `OAUTH-005`, `OAUTH-006`, `OAUTH-007`, `TOOL-ANN-001`, `TOOL-ANN-002`, `TOOL-ANN-003`, `TOOL-TITLE-001`, `TOOL-PROMPT-001` |
| ChatGPT Apps | `TOOL-SCHEMA-001`, `TOOL-SCHEMA-002`, `TOOL-MEGA-002`, `TOOL-ANN-001`, `TOOL-ANN-002`, `TOOL-ANN-003`, `OAUTH-001`, `OAUTH-002`, `OAUTH-003`, `OAUTH-004`, `OAUTH-005`, `OAUTH-006`, `OAUTH-007` |
| Cursor | `OAUTH-002`, `OAUTH-003`, `OAUTH-007`, `TOOL-SCHEMA-001`, `TOOL-SCHEMA-002`, `LIVE-001`, `LIVE-002` |
| Cline | `TOOL-SCHEMA-001`, `TOOL-SCHEMA-002`, `TOOL-PROMPT-001`, `TOOL-MEGA-002`, `TOOL-TITLE-001` |
| Official MCP Registry | `REG-001`, `REG-002`, `OAUTH-002`, `OAUTH-003`, `OAUTH-007`, `TOOL-SCHEMA-001` |

## Top Observed Failure Rules Across 500 Servers

| Rule ID | Failing Servers | % of 500 |
| :--- | ---: | ---: |
| `TOOL-SCHEMA-001` | 141 | 28.2% |
| `OAUTH-002` | 90 | 18.0% |
| `TOOL-ANN-003` | 71 | 14.2% |
| `TOOL-ANN-002` | 64 | 12.8% |
| `TOOL-TITLE-001` | 64 | 12.8% |
| `TOOL-MEGA-002` | 40 | 8.0% |
| `OAUTH-003` | 33 | 6.6% |
| `OAUTH-007` | 32 | 6.4% |
| `REG-002` | 25 | 5.0% |
| `REG-003` | 20 | 4.0% |
| `TOOL-SCHEMA-002` | 19 | 3.8% |
| `REG-005` | 17 | 3.4% |

## Named Live Examples by Client Gate

### Claude Connectors (235 / 500 failing, 47.0%)
- **Vercel** (`https://mcp.vercel.com`): HTTP 401, 1 error(s) [`OAUTH-002`], scanned 2026-12-24T07:56:08.113Z. Evidence: [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.vercel.com/') and expected resource ('https://mcp.vercel.com')
- **Upstash (Context7)** (`https://mcp.context7.com/mcp`): HTTP 200, 4 error(s) [`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`], scanned 2026-12-24T07:56:05.690Z. Evidence: [TOOL-PROMPT-001] Prompt-steering / policy violation (mandatory invocation steering) detected: "MUST call this" | [TOOL-SCHEMA-001] Object schema at 'https://mcp.context7.com/mcp#tools/list#/tools/0/inputSchema' must explicitly set 'additionalProperties: false' (+2 more errors)
- **Browserbase** (`https://mcp.browserbase.com/mcp`): HTTP 200, 12 error(s) [`TOOL-TITLE-001`, `TOOL-ANN-003`], scanned 2026-12-24T07:56:01.786Z. Evidence: [TOOL-TITLE-001] Tool 'start' is missing required top-level human-readable 'title' | [TOOL-ANN-003] Tool 'start' is missing explicit 'annotations' object (readOnlyHint, destructiveHint, openWorldHint) (+10 more errors)
- **Render** (`https://mcp.render.com/mcp`): HTTP 401, 2 error(s) [`OAUTH-007`, `OAUTH-003`], scanned 2026-12-24T07:56:01.778Z. Evidence: [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (DCR) | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata

### ChatGPT Apps (270 / 500 failing, 54.0%)
- **Vercel** (`https://mcp.vercel.com`): HTTP 401, 1 error(s) [`OAUTH-002`], scanned 2026-12-24T07:56:08.113Z. Evidence: [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.vercel.com/') and expected resource ('https://mcp.vercel.com')
- **Upstash (Context7)** (`https://mcp.context7.com/mcp`): HTTP 200, 4 error(s) [`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`], scanned 2026-12-24T07:56:05.690Z. Evidence: [TOOL-PROMPT-001] Prompt-steering / policy violation (mandatory invocation steering) detected: "MUST call this" | [TOOL-SCHEMA-001] Object schema at 'https://mcp.context7.com/mcp#tools/list#/tools/0/inputSchema' must explicitly set 'additionalProperties: false' (+2 more errors)
- **Browserbase** (`https://mcp.browserbase.com/mcp`): HTTP 200, 12 error(s) [`TOOL-TITLE-001`, `TOOL-ANN-003`], scanned 2026-12-24T07:56:01.786Z. Evidence: [TOOL-TITLE-001] Tool 'start' is missing required top-level human-readable 'title' | [TOOL-ANN-003] Tool 'start' is missing explicit 'annotations' object (readOnlyHint, destructiveHint, openWorldHint) (+10 more errors)
- **Render** (`https://mcp.render.com/mcp`): HTTP 401, 2 error(s) [`OAUTH-007`, `OAUTH-003`], scanned 2026-12-24T07:56:01.778Z. Evidence: [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (DCR) | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata

### Cursor (246 / 500 failing, 49.2%)
- **Vercel** (`https://mcp.vercel.com`): HTTP 401, 1 error(s) [`OAUTH-002`], scanned 2026-12-24T07:56:08.113Z. Evidence: [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.vercel.com/') and expected resource ('https://mcp.vercel.com')
- **Upstash (Context7)** (`https://mcp.context7.com/mcp`): HTTP 200, 4 error(s) [`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`], scanned 2026-12-24T07:56:05.690Z. Evidence: [TOOL-PROMPT-001] Prompt-steering / policy violation (mandatory invocation steering) detected: "MUST call this" | [TOOL-SCHEMA-001] Object schema at 'https://mcp.context7.com/mcp#tools/list#/tools/0/inputSchema' must explicitly set 'additionalProperties: false' (+2 more errors)
- **Render** (`https://mcp.render.com/mcp`): HTTP 401, 2 error(s) [`OAUTH-007`, `OAUTH-003`], scanned 2026-12-24T07:56:01.778Z. Evidence: [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (DCR) | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata

### Cline (167 / 500 failing, 33.4%)
- **Upstash (Context7)** (`https://mcp.context7.com/mcp`): HTTP 200, 4 error(s) [`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`], scanned 2026-12-24T07:56:05.690Z. Evidence: [TOOL-PROMPT-001] Prompt-steering / policy violation (mandatory invocation steering) detected: "MUST call this" | [TOOL-SCHEMA-001] Object schema at 'https://mcp.context7.com/mcp#tools/list#/tools/0/inputSchema' must explicitly set 'additionalProperties: false' (+2 more errors)
- **Browserbase** (`https://mcp.browserbase.com/mcp`): HTTP 200, 12 error(s) [`TOOL-TITLE-001`, `TOOL-ANN-003`], scanned 2026-12-24T07:56:01.786Z. Evidence: [TOOL-TITLE-001] Tool 'start' is missing required top-level human-readable 'title' | [TOOL-ANN-003] Tool 'start' is missing explicit 'annotations' object (readOnlyHint, destructiveHint, openWorldHint) (+10 more errors)
- **Firecrawl** (`https://mcp.firecrawl.dev/v2/mcp`): HTTP 200, 9 error(s) [`TOOL-SCHEMA-001`, `TOOL-MEGA-002`], scanned 2026-12-24T07:56:04.209Z. Evidence: [TOOL-SCHEMA-001] Object schema at 'https://mcp.firecrawl.dev/v2/mcp#tools/list#/tools/0/inputSchema.properties.parseOptions.properties.rules' must explicitly set 'additionalProperties: false' | [TOOL-MEGA-002] Tool 'firecrawl_scrape' exposes 27 top-level parameters (> 15); split into focused tools (+7 more errors)

### Official MCP Registry (247 / 500 failing, 49.4%)
- **Vercel** (`https://mcp.vercel.com`): HTTP 401, 1 error(s) [`OAUTH-002`], scanned 2026-12-24T07:56:08.113Z. Evidence: [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.vercel.com/') and expected resource ('https://mcp.vercel.com')
- **Upstash (Context7)** (`https://mcp.context7.com/mcp`): HTTP 200, 4 error(s) [`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`], scanned 2026-12-24T07:56:05.690Z. Evidence: [TOOL-PROMPT-001] Prompt-steering / policy violation (mandatory invocation steering) detected: "MUST call this" | [TOOL-SCHEMA-001] Object schema at 'https://mcp.context7.com/mcp#tools/list#/tools/0/inputSchema' must explicitly set 'additionalProperties: false' (+2 more errors)
- **Render** (`https://mcp.render.com/mcp`): HTTP 401, 2 error(s) [`OAUTH-007`, `OAUTH-003`], scanned 2026-12-24T07:56:01.778Z. Evidence: [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (DCR) | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata

## Transport, Well-Known Metadata, and Payment Rail Adoption

### Detected Transport Breakdown (500 Servers)
| Transport Class | Servers | % of 500 |
| :--- | ---: | ---: |
| `auth-gated-401` | 313 | 62.6% |
| `streamable-http` | 184 | 36.8% |
| `dead-404` | 3 | 0.6% |

### Well-Known Endpoint HTTP 200 Responses
| Well-Known Path | HTTP 200 Count | % of 500 |
| :--- | ---: | ---: |
| `/.well-known/oauth-protected-resource` | 340 | 68.0% |
| `/.well-known/oauth-protected-resource/mcp` | 274 | 54.8% |
| `/.well-known/mcp.json` | 85 | 17.0% |
| `/.well-known/agent-card.json` | 54 | 10.8% |
| `/.well-known/x402` | 25 | 5.0% |

### Detected Payment Rail Breakdown (500 Servers)
| Payment Rail | Servers | % of 500 |
| :--- | ---: | ---: |
| `none` | 492 | 98.4% |
| `x402-v2` | 4 | 0.8% |
| `mpp` | 2 | 0.4% |
| `x402-v1` | 2 | 0.4% |

Named servers with active machine-payment rail signals:
- **PayPal** (`https://mcp.paypal.com/mcp`): rail `mpp`, HTTP 401, `/.well-known/x402` HTTP 404
- **AWS Knowledge** (`https://knowledge-mcp.global.api.aws`): rail `x402-v1`, HTTP 200, `/.well-known/x402` HTTP 200
- **AgentAPIGate - 300+ Real-Time Web Data APIs** (`https://mcp.agentapigate.ai/mcp`): rail `x402-v2`, HTTP 200, `/.well-known/x402` HTTP 200
- **AIﾉアカリ☆ One-Minute Akari** (`https://ai-akari.ai/mcp`): rail `x402-v2`, HTTP 200, `/.well-known/x402` HTTP 200
- **1club admin** (`https://mcp.1club.ai`): rail `mpp`, HTTP 401, `/.well-known/x402` HTTP 404
- **ABLION** (`https://api.ablion.ai/mcp`): rail `x402-v2`, HTTP 401, `/.well-known/x402` HTTP 200
- **ChatImg AI Image & Character Studio** (`https://chatimg.ai/api/mcp`): rail `x402-v2`, HTTP 401, `/.well-known/x402` HTTP 200
- **Confs.ai** (`https://confs.ai/mcp`): rail `x402-v1`, HTTP 200, `/.well-known/x402` HTTP 200

## Reproducible 5-Second Verification Commands

Any reader can verify these live findings directly from the terminal:

```bash
# 1. Verify Vercel OAUTH-002 trailing-slash PRM resource mismatch
curl -sS https://mcp.vercel.com/.well-known/oauth-protected-resource | jq '{resource, authorization_servers}'
npx github:epistemedeus/mcp-store-gate live https://mcp.vercel.com

# 2. Verify Upstash Context7 TOOL-PROMPT-001 + TOOL-SCHEMA-001 + TOOL-ANN-002
npx github:epistemedeus/mcp-store-gate live https://mcp.context7.com/mcp

# 3. Verify Browserbase TOOL-TITLE-001 + TOOL-ANN-003
npx github:epistemedeus/mcp-store-gate live https://mcp.browserbase.com/mcp

# 4. Verify Render OAUTH-007 + OAUTH-003
npx github:epistemedeus/mcp-store-gate live https://mcp.render.com/mcp
```

## Top 5 Open-Source PR Targets (from `TOP-100-PR-TARGETS.json`)

| Rank | Server | Public GitHub Repo | Stars | Failing Rules | Est. Diff |
| ---: | :--- | :--- | ---: | :--- | :--- |
| 1 | Novu | [novuhq/novu](https://github.com/novuhq/novu) | 40,539 | `OAUTH-002` | 2-8 lines |
| 2 | Langfuse | [langfuse/langfuse](https://github.com/langfuse/langfuse) | 39,003 | `TOOL-TITLE-001`, `TOOL-ANN-003`, `TOOL-SCHEMA-001` | 10-25 lines |
| 3 | Cal.com | [calcom/cal.diy](https://github.com/calcom/cal.diy) | 51,068 | `OAUTH-003` | 5-15 lines |
| 4 | Composio | [ComposioHQ/composio](https://github.com/ComposioHQ/composio) | 31,738 | `TOOL-TITLE-001`, `TOOL-ANN-003`, `TOOL-SCHEMA-001` | 10-25 lines |
| 5 | Upstash (Context7) | [upstash/context7](https://github.com/upstash/context7) | 66,894 | `TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002` | 5-12 lines |

## Check Your Own MCP Server or Book a Same-Day Fix

- **Run the open-source CLI:** `npx github:epistemedeus/mcp-store-gate live https://your-mcp-endpoint/mcp`
- **Live Public Scoreboard API:** https://storegate-live-api-production.up.railway.app/api/scoreboard
- **SameDayDesk $490 USD MCP Store-Gate Fix Pack (Stripe USD card):** https://buy.stripe.com/7sY00keoqbLN899282eZ20F
- **All SameDayDesk Offers:** https://samedaydesk.com/#offers
