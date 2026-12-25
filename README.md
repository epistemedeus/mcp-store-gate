# mcp-store-gate
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-epistemedeus-mcp-store-gate-017ebecb/badge.svg)](https://www.tensorblock.co/mcp/servers/github-epistemedeus-mcp-store-gate-017ebecb)


Zero-dependency Node.js 22 CLI, library, and GitHub Action that checks an MCP server against the Claude Connectors, ChatGPT Apps, Official MCP Registry, Cursor, and Cline submission gates, and catches HTTP-200 silent semantic failures, before review.

## Quick Start

```bash
npx mcp-store-gate live https://your-server.example.com/mcp
```

## Live 1,000-Server Finding

**493 / 1,000 (49.3%) public MCP servers fail store-gate checks, with 11,132 total findings.** Explore the [live JSON scoreboard API](https://storegate-live-api-production.up.railway.app/api/scoreboard), all [493 failing vendor audit reports](https://storegate-live-api-production.up.railway.app/audit), and [37 remediation guides](https://storegate-live-api-production.up.railway.app/guides).

Show your own result with the live SVG badge:

```markdown
[![StoreGate](https://storegate-live-api-production.up.railway.app/badge?url=https%3A%2F%2Fyour-server.example.com%2Fmcp)](https://storegate-live-api-production.up.railway.app)
```

[![StoreGate](https://storegate-live-api-production.up.railway.app/badge?url=https%3A%2F%2Fyour-server.example.com%2Fmcp)](https://storegate-live-api-production.up.railway.app)

## What It Checks

- **Store and Registry gates**: Official MCP Registry `server.json` (4KB cap, SemVer, HTTPS transport), OAuth 2.1 RFC 9728 PRM and RFC 8414/DCR metadata (canonical `resource`, `scopes_supported`, PKCE `S256`), tool `title` placement, `readOnlyHint`/`destructiveHint`/`openWorldHint` consistency, prompt-steering lint, mega-tool limits, recursive `additionalProperties: false`, and 5-positive/3-negative ChatGPT App evaluation scaffolds.
- **HTTP-200 silent semantic failure gates**: entity CIK/name mismatch (`0000789019` MSFT vs `0000320193` AAPL), renamed response fields, unit drift, and stale 402 quotes.
- **Paste-ready remediation patches (`patch`)**: exact JSON snippets and unified diffs for OAuth PRM/AS, strict JSON Schemas, MCP tool annotations, and neutral tool descriptions.
- **5-client compatibility matrix (`matrix`)**: predicts `PASS`, `WARN`, or `FAIL` across Claude Connectors, ChatGPT Apps, Official MCP Registry, Cursor, and Cline.
- **SARIF 2.1.0 for GitHub Code Scanning (`--format sarif`, `--sarif-file`)**: every finding lands in the repository Security tab with a rule catalog, guide links, and `security-severity` scores.
- **Official MCP Registry publishing (`init-oidc`)**: generates a ready-to-commit `server.json` (2025-12-11 schema) and a GitHub Actions workflow that publishes with `mcp-publisher login github-oidc`.

## Commands

| Command | What it does | Example |
| --- | --- | --- |
| `live` | Read-only probe of a remote MCP server (well-known metadata, initialize, tools/list) | `npx mcp-store-gate live https://your-server.example.com/mcp` |
| `check` | Validate a local bundle directory or JSON manifest | `npx mcp-store-gate check ./mcp-bundle` |
| `matrix` | Predict PASS, WARN, or FAIL across 5 MCP clients | `npx mcp-store-gate matrix https://your-server.example.com/mcp` |
| `patch` | Generate paste-ready remediation patches (markdown, json, diff) | `npx mcp-store-gate patch https://your-server.example.com/mcp --format diff` |
| `init-oidc` | Generate `server.json` and the GitHub OIDC publish workflow | `npx mcp-store-gate init-oidc --namespace io.github.<owner>/<slug> --mcp-url https://your-server.example.com/mcp` |
| `semantic` | Check HTTP-200 semantic response assertions | `npx mcp-store-gate semantic semantic.json` |
| `scaffold` | Generate a 5-positive / 3-negative ChatGPT App evaluation scaffold | `npx mcp-store-gate scaffold tools.json --server my-mcp` |

`check`, `live`, and `semantic` accept `--format text|json|sarif` and `--sarif-file <file>`. Exit codes: `0` pass, `1` gate failure, `2` usage or input error.

Common flags: `--fail-on-warn` / `--strict`, `--out <file>`, `--timeout <ms>`, `--no-mcp`, `--required-scope <scope>`, `--github-annotations`, `--version`, `--help`.

## GitHub Actions + SARIF Code Scanning

```yaml
name: MCP Store Gate

on:
  push:
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  store-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - id: gate
        uses: epistemedeus/mcp-store-gate@v1
        with:
          path: ./mcp-bundle
          sarif-file: storegate.sarif

      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: ${{ steps.gate.outputs.sarif-file }}
          category: mcp-store-gate
```

The SARIF log and the `sarif-file` output are written even when the gate fails, so `if: always()` uploads findings for failing runs. Each SARIF rule carries a `helpUri` pointing to the StoreGate guides at https://storegate-live-api-production.up.railway.app/guides and a `security-severity` score that GitHub maps to Critical, High, Medium, or Low.

Action inputs: `path`, `url`, `semantic-spec`, `strict`, `format`, `fail-on-warn`, `sarif-file`. Outputs: `passed`, `errors`, `warnings`, `report-path`, `sarif-file`.

## Publish to the Official MCP Registry with GitHub OIDC

```bash
npx mcp-store-gate init-oidc --namespace io.github.<owner>/<slug> --mcp-url https://your-server.example.com/mcp
```

This writes two ready-to-commit files:

- `server.json`: Official MCP Registry manifest on the `2025-12-11` schema, with `name`, `title`, `description`, `version`, `repository`, and a `streamable-http` remote.
- `.github/workflows/publish-mcp-registry.yml`: runs on `release: published` and `workflow_dispatch` with `id-token: write`, validates `server.json` with mcp-store-gate, installs `mcp-publisher`, runs `mcp-publisher login github-oidc`, and runs `mcp-publisher publish`.

Commit both files and publish a GitHub release to list the server in the Official MCP Registry.

## Library

```js
import {
  VERSION,
  checkBundlePath,
  probeLiveServer,
  generateRemediationPatches,
  evaluateClientMatrix,
  formatSarif,
  generateOidcScaffold,
} from "mcp-store-gate";

import { formatRemediationPatches } from "mcp-store-gate/patch";
import { SARIF_RULE_CATALOG } from "mcp-store-gate/sarif";
import { buildServerJson } from "mcp-store-gate/init-oidc";
```

## Pricing

**USD**

- **$49 USD First-Use Audit Report**: [samedaydesk.com/first-use-report](https://samedaydesk.com/first-use-report)
- **$490 USD Fix-to-Pass Pack (Stripe)**: [buy.stripe.com/7sY00keoqbLN899282eZ20F](https://buy.stripe.com/7sY00keoqbLN899282eZ20F)

**USDC**

- **0.05 USDC automated x402 Deep-Patch API**: [storegate-live-api-production.up.railway.app/api/deep-patch](https://storegate-live-api-production.up.railway.app/api/deep-patch), paid on Base mainnet in Base USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` to treasury `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`.

The CLI and GitHub Action are free under the MIT license.

## Development

```bash
git clone https://github.com/epistemedeus/mcp-store-gate.git
cd mcp-store-gate
npm test
```

## License

MIT
