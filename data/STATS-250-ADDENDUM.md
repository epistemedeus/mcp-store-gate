# State of Live MCP Servers: 250-Server Statistical Addendum (December 2026)

Generated: 2026-12-24T08:55:33.328Z
Scanner: `/workspace/plan39-20261224/01-mcp-storegate/bin/mcp-store-gate.mjs` (read-only live probes, concurrency 5, 8s timeout, zero auth bypass)
Dataset: `SCAN-MATRIX-250.json` / `SCAN-MATRIX-250.csv` / `scoreboard-250.json`

## 1. Headline 250-Server Results vs 100-Server Baseline

Scaling the live public remote MCP audit from 100 to 250 unique servers confirms that the majority failure rate holds steady at 2.5x scale.

| Metric | 100-Server Baseline | 250-Server Dataset | Delta |
| --- | ---: | ---: | ---: |
| Total unique live servers | 100 | 250 | +150 |
| Failing (hard errors) | 55 (55.0%) | 134 (53.6%) | -1.4 pp |
| Warning-only (0 errors) | 0 (0.0%) | 1 (0.4%) | +0.4 pp |
| Passing (0 errors, 0 warnings) | 45 (45.0%) | 115 (46%) | +1.0 pp |
| Total error findings | 415 | 2507 | +2092 |
| Total warning findings | 12 | 86 | +74 |

## 2. Cohort Breakdown

| Cohort | Servers | Failing | Warning-Only | Passing | Fail Rate | Error Findings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `plan39-baseline-30` (20 buyer targets + 10 registry) | 30 | 16 | 0 | 14 | 53.3% | 51 |
| `plan40-w1-70` (58 vendor docs + 12 registry) | 70 | 39 | 0 | 31 | 55.7% | 364 |
| `plan40-w2-150` (Official MCP Registry expansion) | 150 | 79 | 1 | 70 | 52.7% | 2092 |
| **Total** | **250** | **134** | **1** | **115** | **53.6%** | **2507** |

## 3. Top Failure Rule IDs Across 250 Servers

| Rule ID | Servers Affected | Share of 250 | Error Findings |
| --- | ---: | ---: | ---: |
| `OAUTH-002` | 62 | 24.8% | 86 |
| `TOOL-SCHEMA-001` | 45 | 18.0% | 1156 |
| `TOOL-ANN-002` | 31 | 12.4% | 69 |
| `OAUTH-003` | 26 | 10.4% | 27 |
| `TOOL-ANN-003` | 25 | 10.0% | 436 |
| `OAUTH-007` | 24 | 9.6% | 24 |
| `TOOL-TITLE-001` | 19 | 7.6% | 256 |
| `TOOL-MEGA-002` | 17 | 6.8% | 136 |
| `REG-002` | 10 | 4.0% | 10 |
| `TOOL-SCHEMA-002` | 10 | 4.0% | 272 |
| `TOOL-PROMPT-001` | 6 | 2.4% | 6 |
| `REG-003` | 5 | 2.0% | 6 |
| `REG-005` | 4 | 1.6% | 4 |
| `OAUTH-001` | 3 | 1.2% | 3 |
| `TOOL-MEGA-001` | 3 | 1.2% | 14 |
| `REG-004` | 2 | 0.8% | 2 |

Key takeaways:
- `OAUTH-002` remains the #1 failure mode by server count (62 / 250 servers, 24.8%), driven by trailing-slash and path mismatches between RFC 9728 Protected Resource Metadata (`resource`) or Authorization Server `issuer` values and the canonical MCP endpoint URL.
- `TOOL-SCHEMA-001` is the #1 failure mode by finding volume (1,156 error findings across 45 servers, 18.0%), caused by object schemas missing explicit `additionalProperties: false`.
- `TOOL-ANN-002` (31 servers), `OAUTH-003` (26 servers), `TOOL-ANN-003` (25 servers), and `OAUTH-007` (24 servers) each block 9.6% to 12.4% of live servers.
- `TOOL-PROMPT-001` (mandatory invocation steering in tool descriptions) doubled from 3 servers in the 100-server set to 6 servers in the 250-server set.
- Registry server-card defects (`REG-002` 10 servers, `REG-003` 5 servers, `REG-005` 4 servers, `REG-004` 2 servers) emerged sharply across the 150-server registry expansion.

## 4. Notable New Catches in the 150-Server Expansion

- **A2UI Atomic Catalog** (`https://a2uicatalog.ai/mcp`, HTTP 200, 121 errors, scanned 2026-12-24T08:51:56.841Z): fails `TOOL-TITLE-001`, `TOOL-SCHEMA-001`, `TOOL-PROMPT-001`, `TOOL-ANN-002`, `OAUTH-007`, `OAUTH-003`. Evidence: [TOOL-TITLE-001] Tool 'list_catalogs' places 'title' only in annotations.title ('list_catalogs'); top-level 'title' is required by Dec 2026 MCP spec & store review
- **AiVikings.ai** (`https://mcp.aivikings.ai/mcp`, HTTP 200, 84 errors, scanned 2026-12-24T08:52:10.954Z): fails `TOOL-TITLE-001`, `TOOL-SCHEMA-001`, `TOOL-MEGA-002`, `TOOL-PROMPT-001`, `TOOL-ANN-002`. Evidence: [TOOL-TITLE-001] Tool 'get_domain_audit_log' is missing required top-level human-readable 'title'
- **Ask Your Audience** (`https://mcp.askyouraudience.ai/mcp`, HTTP 401, 4 errors, scanned 2026-12-24T08:52:19.376Z): fails `TOOL-ANN-002`, `TOOL-PROMPT-001`, `OAUTH-002`. Evidence: [TOOL-ANN-002] Tool 'search_audiences' sets readOnlyHint=true but its name or description indicates a mutating/write operation
- **AdManage MCP** (`https://mcp.admanage.ai/mcp`, HTTP 401, PRM `https://mcp.admanage.ai/.well-known/oauth-protected-resource`, 3 error(s), scanned 2026-12-24T08:51:58.950Z): fails `OAUTH-002`. Evidence: [OAUTH-002] Path mismatch between PRM resource ('https://mcp.admanage.ai/') and expected resource ('https://mcp.admanage.ai/mcp')
- **ai.adramp/google-ads** (`https://mcp.adramp.ai/sse`, HTTP 401, PRM `https://mcp.adramp.ai/.well-known/oauth-protected-resource`, 1 error(s), scanned 2026-12-24T08:51:59.475Z): fails `OAUTH-002`. Evidence: [OAUTH-002] Path mismatch between PRM resource ('https://mcp.adramp.ai/') and expected resource ('https://mcp.adramp.ai/sse')
- **ai.adramp/google-ads** (`https://mcp.adramp.ai`, HTTP 401, PRM `https://mcp.adramp.ai/.well-known/oauth-protected-resource`, 1 error(s), scanned 2026-12-24T08:51:59.820Z): fails `OAUTH-002`. Evidence: [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.adramp.ai/') and expected resource ('https://mcp.adramp.ai')
- **A1 Lane** (`https://a1lane.ai/mcp/v1`, HTTP 401, 23 errors, scanned 2026-12-24T08:51:56.580Z): fails `REG-002`, `REG-004`, `TOOL-SCHEMA-002`, `TOOL-ANN-002`. Evidence: [REG-002] server.json exceeds Official MCP Registry 4096-byte UTF-8 cap (21781 bytes > 4096 bytes)
- **AgentMash** (`https://agentmash.ai/mcp`, HTTP 200, 15 errors, scanned 2026-12-24T08:52:02.407Z): fails `REG-002`, `TOOL-SCHEMA-001`, `TOOL-ANN-002`. Evidence: [REG-002] server.json exceeds Official MCP Registry 4096-byte UTF-8 cap (8300 bytes > 4096 bytes)
- **0si.ai Disclosures** (`https://app.0si.ai/api/mcp`, HTTP 401, 0 errors, 1 warning, scanned 2026-12-24T08:52:58.652Z): warning-only `REG-007`. Evidence: [REG-007] server.json should include '$schema' pointing to the Official MCP Registry schema

## 5. Five-Second Reproducible Verification Commands

Verify any finding directly from a terminal with zero authentication:

```bash
# 1. Reproduce OAUTH-002 trailing-slash PRM mismatch on Vercel MCP (HTTP 401 + PRM resource)
curl -sS -D - -o /dev/null -X POST https://mcp.vercel.com -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"verify","version":"1.0"}}}'
curl -sS https://mcp.vercel.com/.well-known/oauth-protected-resource

# 2. Reproduce full live Store-Gate check on any server in the 250-server dataset
npx github:epistemedeus/mcp-store-gate live https://mcp.browserbase.com/mcp
npx github:epistemedeus/mcp-store-gate live https://a2uicatalog.ai/mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.context7.com/mcp
```

## 6. Top 50 Open-Source PR Target Summary

`TOP-50-PR-TARGETS.json` ranks **50 failing servers** from `SCAN-MATRIX-250.json` across **50 unique, live-verified HTTP 200 public GitHub repositories** (19 newly added from the Wave 2 150-server expansion, plus 31 carried from the Wave 1 baseline). Every target maps to a minimal 5-30 line declarative PR fixing live OAuth metadata, tool schema, annotation, title, or prompt-steering errors.

| Rank | Server | Public GitHub Repo (HTTP 200) | Errors | Failing Rule IDs | Est. Lines | Score |
| ---: | --- | --- | ---: | --- | --- | ---: |
| 1 | Browserbase | `https://github.com/browserbase/mcp-server-browserbase` | 12 | `TOOL-TITLE-001`, `TOOL-ANN-003` | 15-25 | 98 |
| 2 | Upstash (Context7) | `https://github.com/upstash/context7` | 4 | `TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002` | 8-15 | 97 |
| 3 | Cloudflare Docs | `https://github.com/cloudflare/mcp-server-cloudflare` | 8 | `TOOL-TITLE-001`, `TOOL-ANN-003`, `TOOL-SCHEMA-001` | 12-20 | 96 |
| 4 | Astro Docs | `https://github.com/withastro/docs` | 1 | `TOOL-ANN-003` | 5-8 | 95 |
| 5 | A2UI Atomic Catalog | `https://github.com/a2uicatalog/a2ui` | 121 | `TOOL-TITLE-001`, `TOOL-SCHEMA-001`, `TOOL-PROMPT-001`, `TOOL-ANN-002`, `OAUTH-007`, `OAUTH-003` | 15-30 | 95 |
| 6 | Langfuse | `https://github.com/langfuse/langfuse` | 15 | `TOOL-TITLE-001`, `TOOL-ANN-003`, `TOOL-SCHEMA-001` | 18-28 | 94 |
| 7 | Firecrawl | `https://github.com/firecrawl/firecrawl-mcp-server` | 9 | `TOOL-SCHEMA-001`, `TOOL-MEGA-002` | 15-30 | 93 |
| 8 | Hugging Face | `https://github.com/evalstate/hf-mcp-server` | 3 | `TOOL-SCHEMA-001`, `TOOL-MEGA-002` | 10-20 | 92 |
| 9 | Pinecone | `https://github.com/pinecone-io/pinecone-mcp` | 1 | `TOOL-ANN-002` | 3-6 | 91 |
| 10 | Auth0 (Okta) | `https://github.com/auth0/auth0-mcp-server` | 1 | `TOOL-ANN-002` | 3-6 | 90 |
