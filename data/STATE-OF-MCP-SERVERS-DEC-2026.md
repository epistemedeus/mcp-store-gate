# State of Live SaaS MCP Servers (December 2026)

**Primary-Source Audit of 100 Live Public Remote MCP Servers**
Scanned UTC window: 2026-12-24T07:56:01Z to 2026-12-24T08:33:18.619Z
Verifier: `mcp-store-gate v0.1.0` (read-only public endpoint, OAuth 2.1 PRM/AS metadata, and JSON-RPC `tools/list` checks; polite 5-way concurrency; zero auth bypass).

## Executive Summary

Across **100 unique, live, public SaaS and developer remote MCP servers** audited on December 24, 2026:

- **55% failed (`55 / 100` servers)** with at least one Store-Gate error (`415` total error findings and `12` warning findings).
- **45% passed (`45 / 100` servers)** with zero errors and zero warnings.
- **0% were warning-only (`0 / 100` servers)**: every server that triggered a warning also triggered at least one hard error.
- **OAuth 2.1 metadata drift is the #1 blocker**: `OAUTH-002` (PRM `resource` path/trailing-slash mismatch or trailing-slash AS `issuer`) hit **26 of 100 live servers (26%)**, including Vercel, Resend, Paddle, Netlify, Tavily, dbt Labs, MongoDB, Box, Slack, and Google Developer Knowledge.
- **Open tool schemas and missing tool annotations account for the highest raw finding volume**: `TOOL-SCHEMA-001` (`178` findings across `14` servers) and `TOOL-ANN-003` (`85` findings across `8` servers) dominated `tools/list` failures, led by Twilio (`127` errors across `47` tools), Clerk (`54` errors across `51` tools), and LiveKit Docs (`37` errors across `9` tools).
- **Three major developer servers failed prompt-steering policy (`TOOL-PROMPT-001`)**: Upstash Context7 (`"MUST call this"`), Microsoft Learn, and Google Developer Knowledge.

## Pass / Fail Breakdown by Cohort

| Cohort | Total Servers | Passed | Failed (Errors) | Pass Rate | Fail Rate |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Funded B2B SaaS Buyers (Plan 39 baseline) | 20 | 7 | 13 | 35.0% | 65.0% |
| Official Registry Top-10 (Plan 39 baseline) | 10 | 7 | 3 | 70.0% | 30.0% |
| Tier-1 SaaS & Dev Vendors (Plan 40 expansion) | 58 | 26 | 32 | 44.8% | 55.2% |
| Official MCP Registry SaaS/Dev (Plan 40 expansion) | 12 | 5 | 7 | 41.7% | 58.3% |
| **Total (All 100 Live Servers)** | **100** | **45** | **55** | **45.0%** | **55.0%** |

## Most Common Real-World Failure Modes

Ranked by unique live servers affected across the 100-server dataset:

| Rank | Rule ID | Servers Affected | Error Findings | Warning Findings | Failure Class | Real-World Examples |
| ---: | :--- | ---: | ---: | ---: | :--- | :--- |
| 1 | `OAUTH-002` | 26 (26%) | 35 | 0 | PRM `resource` path/trailing-slash mismatch or trailing-slash AS `issuer` | Vercel, Resend, Paddle, Netlify, Tavily, dbt Labs, MongoDB, Slack, Miro |
| 2 | `TOOL-SCHEMA-001` | 14 (14%) | 178 | 0 | Missing `additionalProperties: false` on object `inputSchema` | Twilio, Clerk, Firecrawl, Langfuse, AWS Knowledge, Hugging Face, Qdrant |
| 3 | `OAUTH-003` | 14 (14%) | 14 | 0 | Missing `scopes_supported` in PRM and AS metadata | Webflow, Render, Monday.com, Contentful, Box, HubSpot, Square, Cal.com |
| 4 | `OAUTH-007` | 11 (11%) | 11 | 0 | Missing RFC 7591 `registration_endpoint` (DCR) in AS metadata | GitHub, Slack, HubSpot, Asana, Render, Box, MongoDB, ElevenLabs, DocuSign |
| 5 | `TOOL-ANN-003` | 8 (8%) | 85 | 0 | Missing explicit `annotations` booleans (`readOnlyHint`, `destructiveHint`, `openWorldHint`) | Twilio, LiveKit Docs, Browserbase, Langfuse, Cloudflare Docs, Astro Docs |
| 6 | `TOOL-TITLE-001` | 8 (8%) | 35 | 0 | Missing required top-level human-readable `title` | Browserbase, AWS Knowledge, Qdrant, Langfuse, Cloudflare Docs, Composio |
| 7 | `TOOL-ANN-002` | 8 (8%) | 14 | 0 | `readOnlyHint: true` contradicted by mutating verb in name/description | Pinecone, Auth0, Upstash Context7, Clerk, Twilio, LiveKit Docs, Mintlify |
| 8 | `TOOL-MEGA-002` | 4 (4%) | 22 | 0 | Oversized tool parameter list (>15 top-level params) or bloated schema | Twilio, Clerk, Firecrawl (`firecrawl_scrape`, 27 params), Hugging Face |
| 9 | `TOOL-PROMPT-001` | 3 (3%) | 3 | 0 | Prompt-steering / mandatory invocation language in tool description | Upstash Context7 (`"MUST call this"`), Microsoft Learn, Google Dev Knowledge |
| 10 | `TOOL-ANN-004` | 4 (4%) | 0 | 10 | Annotation advisory warnings on existing failing servers | Twilio, Clerk, Apify, HubSpot by Sprites |
| 11 | `TOOL-SCHEMA-002` | 1 (1%) | 12 | 0 | Underspecified object/array schema properties | Apify (`12` findings) |
| 12 | `TOOL-MEGA-001` | 1 (1%) | 4 | 0 | Excessive tool surface / payload size | Twilio (`4` findings) |
| 13 | `REG-002` / `REG-004` | 2 (2%) | 2 | 0 | Server-card / registry metadata mismatch | Apify (`REG-002`), CircleCI (`REG-004`) |

## Notable Passing Servers (45 / 100)

Passing servers demonstrate that clean OAuth 2.1 PRM/AS metadata and strict tool schemas are practical in production today. Verified clean passes (`0` errors, `0` warnings) include: Stripe, Sentry, Supabase, Linear, Figma, Notion, Cloudflare (core), Datadog, Honeycomb, PostHog, PayPal, Canva, Neon, Exa, PagerDuty, Grafana Labs, ClickHouse, Intercom, Zendesk, Wix, Zapier, WorkOS, Ramp, Plaid, LaunchDarkly, Amplitude, Mixpanel, Sanity, Mux, PlanetScale, Convex, Algolia, Bright Data, Buildkite, GitLab, Heroku, Prisma, Upstash, Railway, Shortcut, Knock, AssemblyAI, Browserless, MotherDuck, and SquaredUp.

## Verify in 5 Seconds: Public Reproducible Commands

Every finding in `SCAN-MATRIX-100.json` is reproducible with read-only public requests. No credentials or API keys required.

### 1. Vercel (`OAUTH-002` trailing-slash PRM `resource` mismatch)
```bash
curl -s https://mcp.vercel.com/.well-known/oauth-protected-resource | jq '{resource, authorization_servers}'
# Live result (2026-12-24T07:56:08Z): resource is "https://mcp.vercel.com/" vs endpoint "https://mcp.vercel.com"
npx github:epistemedeus/mcp-store-gate live https://mcp.vercel.com
```

### 2. Resend & Paddle (`OAUTH-002` PRM `resource` missing `/mcp` path)
```bash
curl -s https://mcp.resend.com/.well-known/oauth-protected-resource | jq '{resource}'
curl -s https://mcp.paddle.com/.well-known/oauth-protected-resource | jq '{resource}'
# Both advertise root origin without /mcp while serving MCP at /mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.resend.com/mcp
```

### 3. GitHub & Render (`OAUTH-007` missing RFC 7591 `registration_endpoint`)
```bash
npx github:epistemedeus/mcp-store-gate live https://api.githubcopilot.com/mcp/
npx github:epistemedeus/mcp-store-gate live https://mcp.render.com/mcp
```

### 4. Upstash Context7 (`TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`)
```bash
npx github:epistemedeus/mcp-store-gate live https://mcp.context7.com/mcp
```

### 5. Browserbase, Firecrawl, Cloudflare Docs, Twilio (`TOOL-TITLE-001`, `TOOL-ANN-003`, `TOOL-SCHEMA-001`, `TOOL-MEGA-002`)
```bash
npx github:epistemedeus/mcp-store-gate live https://mcp.browserbase.com/mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.firecrawl.dev/v2/mcp
npx github:epistemedeus/mcp-store-gate live https://docs.mcp.cloudflare.com/mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.twilio.com/mcp
```

## Dataset Artifacts

- Full 100-server JSON dataset: `SCAN-MATRIX-100.json`
- Full 100-server CSV table: `SCAN-MATRIX-100.csv`
- StoreGate Live API drop-in scoreboard: `scoreboard-100.json`
- Ranked Top 25 open-source PR targets (all repos HTTP 200 verified): `TOP-25-PR-TARGETS.json`
- Raw CLI JSON logs for all 100 live scans: `raw/*.json`

## Fix Your MCP Server Before Store Review

1. **Run the free open-source CLI locally or in CI**:
   ```bash
   npx github:epistemedeus/mcp-store-gate live https://your-mcp-server.example/mcp
   ```
2. **Check live status and track fixes on StoreGate Live API**:
   Powered directly by the `scoreboard-100.json` dataset format for instant pre-submission checks.
3. **Need a fast turnaround before Claude Connectors, ChatGPT Apps, or Official MCP Registry submission?**
   - **$49 USD Diagnostic Pack (SameDayDesk)**: Full Store-Gate audit report, exact PRM/AS and `tools/list` diffs, and prioritized pass checklist.
   - **$490 USD Hands-On Rescue Pack (SameDayDesk)**: End-to-end PR patch for OAuth 2.1 PRM/AS compliance, strict JSON schemas, tool annotations, and CI gate wiring so your MCP server passes on the first review.
