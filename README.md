# mcp-store-gate

Zero-dependency CLI and GitHub Action to pass **Claude Connectors**, **ChatGPT Apps**, and **Official MCP Registry** review on the first try, and catch **HTTP 200 silent semantic failures** before they ship.

- **Result:** Instant pass/fail JSON, text, or GitHub PR annotation report with exact rule IDs and fix hints.
- **What arrives:** Live OAuth 2.1 PRM/AS/DCR audit, tool schema and annotation checks, ChatGPT 5-positive/3-negative test scaffold, and HTTP-200 entity/unit/field semantic checks.
- **Price:** Free MIT open source CLI & GitHub Action. Need a done-for-you **$49 USD** audit report or **$490 USD** Fix-to-Pass Conformance Pack? Request at [samedaydesk.com/first-use-report](https://samedaydesk.com/first-use-report).
- **Next action:** Run one command against your live MCP server below.

## 1-Line Quickstart

```bash
# Audit any live public remote MCP endpoint (read-only)
npx --yes github:epistemedeus/mcp-store-gate live https://your-server.com/mcp

# Audit a local bundle (server.json, oauth.json, tools.json, evals.json, semantic.json)
npx --yes github:epistemedeus/mcp-store-gate check ./fixtures/clean

# Generate ChatGPT Apps 5-positive / 3-negative evaluation scaffold
npx --yes github:epistemedeus/mcp-store-gate scaffold ./tools.json --server "My App" --out ./evals.json

# Test HTTP 200 silent semantic failures (wrong entity, unit drift, renamed field, stale 402 quote)
npx --yes github:epistemedeus/mcp-store-gate semantic ./fixtures/negative/semantic-bad.json
```

## GitHub Action (CI Gate)

Add `.github/workflows/mcp-store-gate.yml`:

```yaml
name: MCP Store Gate
on: [pull_request, push]

jobs:
  store-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: epistemedeus/mcp-store-gate@v0.1.0
        with:
          target: ./mcp-bundle
          format: text
```

For a live staging endpoint, pass `mode: live` and `target: https://your-staging.com/mcp`.

## Live Scan: 16 of 30 Production SaaS MCP Servers Failed (2026-12-24 UTC)

Read-only public scan run with `mcp-store-gate v0.1.0` across 20 funded B2B SaaS MCP servers and 10 active Official MCP Registry entries (`data/SCAN-MATRIX-30.json` and `data/SCAN-MATRIX-30.csv`). **16 errors, 0 warnings, 14 passes:**

| Server | Endpoint | Errors | Example Failing Rules |
| --- | --- | ---: | --- |
| Browserbase | `https://mcp.browserbase.com/mcp` | 12 | `TOOL-TITLE-001`, `TOOL-ANN-003` |
| Qdrant | `https://search.qdrant.tech/mcp` | 10 | Tool schema & annotation findings |
| Firecrawl | `https://mcp.firecrawl.dev/v2/mcp` | 9 | `TOOL-SCHEMA-001`, `TOOL-MEGA-002` |
| Upstash (Context7) | `https://mcp.context7.com/mcp` | 4 | `TOOL-PROMPT-001`, `TOOL-SCHEMA-001`, `TOOL-ANN-002` |
| Box | `https://mcp.box.com/mcp` | 3 | `OAUTH-002`, `OAUTH-003`, `OAUTH-007` |
| Render | `https://mcp.render.com/mcp` | 2 | `OAUTH-007`, `OAUTH-003` |
| Tavily | `https://mcp.tavily.com/mcp` | 2 | `OAUTH-002` |
| Vercel | `https://mcp.vercel.com` | 1 | `OAUTH-002` (PRM trailing slash mismatch) |
| Atlassian | `https://mcp.atlassian.com/v1/mcp` | 1 | `OAUTH-003` (missing `scopes_supported`) |
| Monday.com | `https://mcp.monday.com/mcp` | 1 | `OAUTH-003` (missing `scopes_supported`) |
| Auth0 (Okta) | `https://auth0.com/docs/mcp` | 1 | `TOOL-ANN-002` |
| Webflow, Pinecone, dbt Labs, Contentful, Resend | See `data/SCAN-MATRIX-30.csv` | 1 each | See CSV/JSON |

Reproduce any single row yourself in seconds:

```bash
npx --yes github:epistemedeus/mcp-store-gate live https://mcp.vercel.com
```

## Rule Families

- **`REG-001..006` (Official MCP Registry):** `server.json` validity, 4 KB metadata cap, HTTPS remote endpoints, immutable version fields.
- **`OAUTH-002..007` (OAuth 2.1 PRM / AS / DCR):** Raw trailing-slash, path, `%2F`, whitespace, and explicit default-port (`:443`/`:80`) mismatch checks, PKCE `S256`, empty or invisible Unicode zero-width `scopes_supported`, missing required write scopes, missing RFC 7591 `registration_endpoint`.
- **`TOOL-*` (Claude Connectors & ChatGPT Apps):** Missing or conflicting `title`, `readOnlyHint`/`destructiveHint`/`openWorldHint` contradictions (including arbitrary SQL/code execution marked `readOnlyHint: true`), prompt-steering text, mega-tool size and >15 parameter checks, missing `additionalProperties: false`.
- **`EVAL-001..002` (ChatGPT Apps Review):** Validates required 5 positive + 3 negative/graceful-failure test cases and generates a starter scaffold.
- **`SEM-001..004` (HTTP 200 Silent Semantic Failures):** Wrong company CIK/entity swap (e.g. Microsoft `0000789019` vs Apple `0000320193`, plus camelCase/snake_case `entityName` contradiction), renamed fields, unit drift (e.g. USD vs `amount_cents`), stale HTTP 402 price quotes.

## Local Development

```bash
npm test   # 18/18 unit and adversarial regression tests pass (Node >= 20, 0 dependencies)
```

## Need It Fixed Fast?

- **$49 USD Audit Report:** Complete human-reviewed Store-Gate + silent semantic failure audit with exact line-by-line patches.
- **$490 USD Fix-to-Pass Conformance Pack:** End-to-end remediation across OAuth 2.1 PRM/DCR, tool annotations, schemas, and reproducible review test cases.
- Start here: [samedaydesk.com/first-use-report](https://samedaydesk.com/first-use-report)

MIT License.

## Live Web API, Remote MCP & Status Badge

- **Live API & 100-Server Scoreboard:** https://storegate-live-api-production.up.railway.app
- **Remote Streamable-HTTP MCP:** `https://storegate-live-api-production.up.railway.app/mcp`
- **State of Live SaaS MCP Servers (Dec 2026, 55/100 failed):** [data/STATE-OF-MCP-SERVERS-DEC-2026.md](data/STATE-OF-MCP-SERVERS-DEC-2026.md)
- **Live SVG README Badge:**

```markdown
![MCP Store-Gate](https://storegate-live-api-production.up.railway.app/badge?url=https%3A%2F%2Fyour-server.com%2Fmcp)
```
