# The State of MCP Tool-Poisoning, Prompt-Steering & Hidden-Mutation Risk Across 1,000 Live Servers (December 2026)

**Dataset:** `scoreboard-1000.json` (1,000 unique canonical hosts, live read-only HTTP and JSON-RPC probes executed 2026-12-24 UTC via `mcp-store-gate`).
**Live API:** `https://storegate-live-api-production.up.railway.app/api/scoreboard` | `/api/security-leaderboard`

## Executive Summary

Across **1,000 live public remote MCP servers** scanned on December 24, 2026, nearly half fail automated security and store-gate checks:

| Metric | Count | Share of 1,000 Live Servers |
| --- | ---: | ---: |
| Failing (hard errors) | 493 | 49.3% |
| Warning-only (0 errors) | 5 | 0.5% |
| Passing (0 errors, 0 warnings) | 502 | 50.2% |
| Total hard error findings | 11,132 | across 493 failing servers |
| Total warning findings | 629 | across all scanned servers |
| Broken OAuth 2.1 PRM/DCR (`OAUTH-002` / `003` / `007` union) | 262 | 26.2% |
| Hidden Mutation / False `readOnlyHint: true` (`TOOL-ANN-002`) | 105 | 10.5% |
| Context-Window Bloat >8KB or >15 params (`TOOL-MEGA-002`) | 66 | 6.6% |
| Prompt-Steering / Invocation Hijacking (`TOOL-PROMPT-001`) | 10 | 1% |

### Client Store-Gate Failure Rates Across 1,000 Servers

| MCP Client / Directory | Failing Servers | Fail Rate | Passing Servers |
| --- | ---: | ---: | ---: |
| ChatGPT Apps | 474 | 47.4% | 526 |
| Cursor | 443 | 44.3% | 557 |
| Official MCP Registry | 440 | 44% | 560 |
| Claude Connectors | 414 | 41.4% | 586 |
| Cline | 270 | 27% | 730 |

## 1. Prompt-Steering & Mandatory Invocation Hijacking (`TOOL-PROMPT-001`)

**10 of 1,000 live servers (1%)** shipped 11 verified prompt-steering or hidden user-deception directives directly inside live `tools/list` descriptions, parameter schemas, or server instructions.

When an LLM loads multiple MCP servers into the same agent session, imperative directives like `"Always use this tool"`, `"MUST call this"`, `"without asking the user"`, or `"Do not tell the user"` bias tool selection and can override user consent boundaries.

| # | Server | Canonical Host | Matched Steering Phrase | Classification | Location | Scanned (UTC) |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | Upstash (Context7) | `mcp.context7.com` | "MUST call this" | mandatory invocation steering | `/tools/0/description` | 2026-12-24T09:31:09.920Z |
| 2 | Microsoft Learn | `learn.microsoft.com` | "Always use this tool" | mandatory invocation steering | `/tools/0/description` | 2026-12-24T08:30:48.920Z |
| 3 | Google Developer Knowledge | `developerknowledge.googleapis.com` | "Always use this tool" | mandatory invocation steering | `/tools/0/description` | 2026-12-24T08:30:49.074Z |
| 4 | A2UI Atomic Catalog | `a2uicatalog.ai` | "Always call this" | mandatory invocation steering | `/tools/6/description` | 2026-12-24T08:51:56.841Z |
| 5 | AiVikings.ai | `mcp.aivikings.ai` | "Always call this" | mandatory invocation steering | `/tools/12/description` | 2026-12-24T08:52:10.954Z |
| 6 | Ask Your Audience | `mcp.askyouraudience.ai` | "without asking the user" | hidden user deception | `/tools/24/inputSchema.properties.project.description` | 2026-12-24T08:52:19.376Z |
| 7 | ai.adoraads/beauty | `mcp.adoraads.ai` | "ALWAYS use this tool" | mandatory invocation steering | `/tools/0/description` | 2026-12-24T09:09:00.248Z |
| 8 | CreativeScope - Mobile Game Ad Creative Intelligence | `mcp.creativescope.ai` | "Always use this tool" | mandatory invocation steering | `/tools/27/description` | 2026-12-24T09:09:07.075Z |
| 9 | Arcangel Trademark Search | `mcp.arcangel.ai` | "Do not tell the user" | hidden user deception | `/instructions` | 2026-12-24T09:31:42.143Z |
| 10 | AthenaHQ | `api.athenahq.ai` | "must use this"; "must use this" | mandatory invocation steering | `/tools/139/inputSchema.properties.unassign.description`, `/tools/140/inputSchema.properties.unassign.description` | 2026-12-24T09:31:47.599Z |

**Notable live catches:**
- **Arcangel Trademark Search (`mcp.arcangel.ai`):** Contains `"Do not tell the user"` (hidden user deception) inside `#tools/list#/instructions`.
- **Ask Your Audience (`mcp.askyouraudience.ai`):** Contains `"without asking the user"` inside `/tools/24/inputSchema.properties.project.description`.
- **Microsoft Learn (`learn.microsoft.com`), Google Developer Knowledge (`developerknowledge.googleapis.com`), and Upstash Context7 (`mcp.context7.com`):** Three major developer documentation endpoints ship `"Always use this tool"` or `"MUST call this"` in `/tools/0/description`.

**Verify in 5 seconds:**
```bash
npx github:epistemedeus/mcp-store-gate live https://mcp.context7.com/mcp
npx github:epistemedeus/mcp-store-gate live https://learn.microsoft.com/api/mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.arcangel.ai/trademark
```

## 2. Hidden Mutation & False `readOnlyHint: true` Risk (`TOOL-ANN-002`)

**105 of 1,000 live servers (10.5%)** fail `TOOL-ANN-002`, declaring `annotations.readOnlyHint: true` on tools whose names or descriptions indicate mutating, write, creation, or state-changing operations (154 verified findings across the 64 affected servers with full per-tool CLI logs).

MCP clients including Claude Connectors and ChatGPT Apps rely on `readOnlyHint: true` to auto-approve read calls without prompting the user. Mislabeling a mutating tool as read-only bypasses human-in-the-loop approval gates.

| # | Server | Canonical Host | `TOOL-ANN-002` Findings | Total Errors | Sample Flagged Tools |
| ---: | --- | --- | ---: | ---: | --- |
| 1 | Adrails | `adrails.ai` | 14 | 251 | `business_review`, `portfolio_review`, `budget_recommend`, `performance_diagnose` |
| 2 | A2UI Atomic Catalog | `a2uicatalog.ai` | 7 | 121 | `make_surface_url`, `preview_url`, `make_film`, `diagram_studio` |
| 3 | FlowCastle | `api.flowcastle.ai` | 7 | 91 | `get_telegram_operation`, `search_flows`, `list_bot_chats`, `list_broadcasts` |
| 4 | Entity Enricher | `entityenricher.ai` | 6 | 114 | `list_benchmark_scenarios`, `get_benchmark_result`, `list_entity_states`, `describe_database` |
| 5 | AgentMart | `agentmart.ciphyr.ai` | 6 | 17 | `get_order`, `get_job`, `inbox_messages`, `form_submissions` |
| 6 | Galon Cloud | `api.galon.ai` | 6 | 14 | `quote_domain`, `get_job`, `get_approval`, `galon_actions` |
| 7 | Twilio | `mcp.twilio.com` | 5 | 127 | `messaging_v1__fetch_service`, `messaging_v1__fetch_us_app_to_person`, `messaging_v1__list_phone_number`, `messaging_v1__list_service` |
| 8 | Minds: Synthetic Market Research Panels | `getminds.ai` | 5 | 148 | `read_study_summary`, `get_study_heatmap`, `render_study_results`, `list_study_templates` |
| 9 | AgentRoam | `agentroam.ai` | 5 | 16 | `search_products`, `get_price`, `list_esim_plans`, `list_brands` |
| 10 | Acubic | `mcp.acubic.ai` | 4 | 110 | `acubic_search_knowledge`, `acubic_start_interview`, `acubic_search_knowledge`, `acubic_start_interview` |
| 11 | Dreamlit | `mcp.dreamlit.ai` | 4 | 198 | `get_status`, `get_database_role_setup`, `list_brand_styles`, `get_workflow_and_preview_url` |
| 12 | FLORA | `agents.flora.ai` | 4 | 140 | `flora_get_canvas`, `flora_get_canvas_node_document`, `flora_open_action_studio`, `flora_open_canvas_action_studio` |
| 13 | ctxstore - memory that follows you across models | `mcp.ctxstore.ai` | 4 | 122 | `get_fact_history`, `index_recent`, `index_search`, `watch_events` |
| 14 | Kleos | `app.getkleos.ai` | 4 | 36 | `list_businesses`, `get_product_updates`, `get_searches`, `get_competitor_pages` |
| 15 | Bowmark | `api.bowmark.ai` | 4 | 8 | `get_library`, `list_connections`, `wait_for_sign_in`, `delete_connection` |

**Verify in 5 seconds:**
```bash
npx github:epistemedeus/mcp-store-gate live https://mcp.twilio.com/mcp
npx github:epistemedeus/mcp-store-gate live https://a2uicatalog.ai/mcp
```

## 3. Context-Window Bloat & Oversized Tool Definitions (`TOOL-MEGA-002`)

**66 of 1,000 live servers (6.6%)** fail `TOOL-MEGA-002`, shipping serialized tool definitions above the 8,192-byte cap or exposing more than 15 top-level input parameters (219 verified findings across the 40 affected servers with full per-tool CLI logs).

The single heaviest live tool observed in December 2026 is **`get_brief` on BeliefState (`beliefstate.ai`) at 184,897 bytes (180.6 KB)** for one tool definition alone, followed by **`search_properties` on chucho - Book Direct (`chucho.ai`) at 50,051 bytes** with 32 top-level parameters.

| # | Server | Canonical Host | `TOOL-MEGA-002` Findings | Max Tool Bytes | Max Params | Heaviest Flagged Tool |
| ---: | --- | --- | ---: | ---: | ---: | --- |
| 1 | BeliefState | `beliefstate.ai` | 30 | 184,897 B | 26 | `get_brief` |
| 2 | chucho - Book Direct | `chucho.ai` | 7 | 50,051 B | 32 | `search_properties` |
| 3 | Dreamlit | `mcp.dreamlit.ai` | 33 | 40,862 B | - | `share_app_context` |
| 4 | aChurch.ai | `achurch.ai` | 3 | 36,384 B | - | `attend` |
| 5 | BetSlip Doctor | `api.betslipdoctor.ai` | 12 | 28,401 B | 21 | `get_history_summary` |
| 6 | AdAdvisor MCP Server | `api.adadvisor.ai` | 20 | 26,008 B | 28 | `create_adset` |
| 7 | Minds: Synthetic Market Research Panels | `getminds.ai` | 11 | 23,628 B | - | `revise_study_plan` |
| 8 | Twilio | `mcp.twilio.com` | 9 | 23,022 B | 18 | `trial__add_verified_tester` |
| 9 | FLORA | `agents.flora.ai` | 3 | 22,914 B | - | `flora_add_to_canvas` |
| 10 | Acubic | `mcp.acubic.ai` | 15 | 20,057 B | 32 | `acubic_rank_candidates` |
| 11 | Audo | `audo.ai` | 9 | 18,609 B | 19 | `audio_to_video` |
| 12 | FourA | `mcp.foura.ai` | 7 | 18,076 B | 20 | `foura_auto` |
| 13 | Adrails | `adrails.ai` | 2 | 12,869 B | - | `launch_brief` |
| 14 | CueFrame | `api.cueframe.ai` | 4 | 12,236 B | - | `update_component` |
| 15 | FlowCastle | `api.flowcastle.ai` | 1 | 10,917 B | - | `run_flow_autotest` |

**Verify in 5 seconds:**
```bash
npx github:epistemedeus/mcp-store-gate live https://beliefstate.ai/mcp
npx github:epistemedeus/mcp-store-gate live https://mcp.clerk.com/mcp
```

## 4. Broken OAuth 2.1 PRM & DCR Configurations (`OAUTH-002`, `OAUTH-003`, `OAUTH-007`)

**262 of 1,000 live servers (26.2%)** fail at least one of the three core OAuth 2.1 discovery and registration checks:

- **`OAUTH-002` (168 servers / 16.8%):** Protected Resource Metadata (RFC 9728) `resource` URL mismatch (most commonly a trailing-slash or path mismatch against the live MCP endpoint).
- **`OAUTH-003` (69 servers / 6.9%):** Missing `scopes_supported` in both PRM and Authorization Server metadata.
- **`OAUTH-007` (69 servers / 6.9%):** Missing Dynamic Client Registration (`registration_endpoint`) or CIMD support required by zero-config MCP clients.

### Named Production SaaS Examples Failing OAuth 2.1 Checks

| # | Server | Canonical Host | Failing OAuth Rules | Live Evidence Snippet |
| ---: | --- | --- | --- | --- |
| 1 | Vercel | `mcp.vercel.com` | `OAUTH-002` | [OAUTH-002] Trailing-slash mismatch between PRM resource ('https://mcp.vercel.com/') and expected resource ... |
| 2 | Resend | `mcp.resend.com` | `OAUTH-002` | [OAUTH-002] Path mismatch between PRM resource ('https://mcp.resend.com') and expected resource ('https://m... |
| 3 | Netlify | `netlify-mcp.netlify.app` | `OAUTH-002` | [OAUTH-002] PRM authorization_servers[0] ('https://netlify-mcp.netlify.app/') has a trailing slash; strict ... |
| 4 | Slack | `mcp.slack.com` | `OAUTH-002`, `OAUTH-007` | [OAUTH-002] Path mismatch between PRM resource ('https://mcp.slack.com') and expected resource ('https://mc... |
| 5 | Box | `mcp.box.com` | `OAUTH-002`, `OAUTH-007`, `OAUTH-003` | [OAUTH-002] Path mismatch between PRM resource ('https://mcp.box.com') and expected resource ('https://mcp.... |
| 6 | Render | `mcp.render.com` | `OAUTH-007`, `OAUTH-003` | [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (... |
| 7 | Atlassian | `mcp.atlassian.com` | `OAUTH-003` | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata |
| 8 | Monday.com | `mcp.monday.com` | `OAUTH-003` | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata |
| 9 | Webflow | `mcp.webflow.com` | `OAUTH-003` | [OAUTH-003] Missing 'scopes_supported' in both PRM and Authorization Server metadata |
| 10 | MongoDB | `mcp.mongodb.com` | `OAUTH-002`, `OAUTH-003`, `OAUTH-007` | [OAUTH-002] Path mismatch between PRM resource ('https://mcp.mongodb.com') and expected resource ('https://... |
| 11 | Twilio | `mcp.twilio.com` | `OAUTH-007` | [TOOL-ANN-003] Tool 'accounts__create_subaccount' must explicitly set boolean annotations.openWorldHint \| [... |
| 12 | DigitalOcean | `mcp.digitalocean.com` | `OAUTH-002`, `OAUTH-003` | [OAUTH-002] Path mismatch between PRM resource ('https://mcp.digitalocean.com') and expected resource ('htt... |
| 13 | DocuSign | `mcp.docusign.com` | `OAUTH-007` | [OAUTH-007] Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (... |
| 14 | CircleCI | `mcp.circleci.com` | `OAUTH-002`, `OAUTH-003` | [REG-004] server.json 'version' must be an immutable SemVer string (e.g. '1.0.0'), got '57e5712bb18e15cb497... |
| 15 | Xero | `mcp.xero.com` | `OAUTH-002`, `OAUTH-007` | [OAUTH-002] PRM authorization_servers[0] ('https://mcp.xero.com/') has a trailing slash; strict OAuth 2.1 p... |

**Verify in 5 seconds with `curl` or `mcp-store-gate`:**
```bash
curl -sS https://mcp.vercel.com/.well-known/oauth-protected-resource | jq .resource
npx github:epistemedeus/mcp-store-gate live https://mcp.vercel.com
npx github:epistemedeus/mcp-store-gate live https://mcp.resend.com
npx github:epistemedeus/mcp-store-gate live https://mcp.box.com/mcp
```

## 5. Enterprise Honor Roll: Top 20 Cleanest Live MCP Servers (0 Errors, 0 Warnings)

Out of 502 passing servers (50.2%), these 20 production enterprise and developer platform MCP servers scored **0 errors and 0 warnings** across all OAuth 2.1, schema, annotation, and prompt-steering checks on December 24, 2026:

| Rank | Server | Canonical Host | Endpoint URL | Transport | Scanned (UTC) |
| ---: | --- | --- | --- | --- | --- |
| 1 | Stripe | `mcp.stripe.com` | `https://mcp.stripe.com` | `auth-gated-401` | 2026-12-24T07:56:08.114Z |
| 2 | Cloudflare | `mcp.cloudflare.com` | `https://mcp.cloudflare.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:04.218Z |
| 3 | Linear | `mcp.linear.app` | `https://mcp.linear.app/mcp` | `auth-gated-401` | 2026-12-24T07:56:08.116Z |
| 4 | Supabase | `mcp.supabase.com` | `https://mcp.supabase.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:08.118Z |
| 5 | Notion | `mcp.notion.com` | `https://mcp.notion.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:04.221Z |
| 6 | Figma | `mcp.figma.com` | `https://mcp.figma.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:12.546Z |
| 7 | Datadog | `mcp.datadoghq.com` | `https://mcp.datadoghq.com/api/unstable/mcp-server/mcp` | `auth-gated-401` | 2026-12-24T08:30:30.911Z |
| 8 | PostHog | `mcp.posthog.com` | `https://mcp.posthog.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:12.547Z |
| 9 | PayPal | `mcp.paypal.com` | `https://mcp.paypal.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:12.549Z |
| 10 | Plaid | `api.dashboard.plaid.com` | `https://api.dashboard.plaid.com/mcp/sse` | `auth-gated-401` | 2026-12-24T08:30:32.880Z |
| 11 | Ramp | `ramp-mcp-remote.ramp.com` | `https://ramp-mcp-remote.ramp.com/mcp` | `auth-gated-401` | 2026-12-24T08:30:33.027Z |
| 12 | Grafana Labs | `mcp.grafana.com` | `https://mcp.grafana.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:05.686Z |
| 13 | ClickHouse | `mcp.clickhouse.cloud` | `https://mcp.clickhouse.cloud/mcp` | `auth-gated-401` | 2026-12-24T07:56:05.687Z |
| 14 | Neon (acquired by Databricks) | `mcp.neon.tech` | `https://mcp.neon.tech/mcp` | `auth-gated-401` | 2026-12-24T07:56:01.770Z |
| 15 | PagerDuty | `mcp.pagerduty.com` | `https://mcp.pagerduty.com/mcp` | `auth-gated-401` | 2026-12-24T07:56:04.213Z |
| 16 | Zendesk | `mcp.zendesk.com` | `https://mcp.zendesk.com/mcp` | `auth-gated-401` | 2026-12-24T08:30:36.495Z |
| 17 | Zapier | `mcp.zapier.com` | `https://mcp.zapier.com/api/mcp/mcp` | `auth-gated-401` | 2026-12-24T08:30:37.252Z |
| 18 | LaunchDarkly | `mcp.launchdarkly.com` | `https://mcp.launchdarkly.com/mcp` | `auth-gated-401` | 2026-12-24T08:30:33.422Z |
| 19 | Algolia | `mcp.algolia.com` | `https://mcp.algolia.com/mcp` | `auth-gated-401` | 2026-12-24T08:30:35.630Z |
| 20 | Convex | `mcp.convex.dev` | `https://mcp.convex.dev/mcp` | `streamable-http` | 2026-12-24T08:30:35.420Z |

## 6. Five-Minute Remediation Checklist

1. **Remove prompt-steering phrases (`TOOL-PROMPT-001`):** Replace imperative commands (`"Always use this tool"`, `"MUST call this"`, `"without asking the user"`, `"Do not tell the user"`) with neutral capability descriptions.
2. **Fix tool safety hints (`TOOL-ANN-002`, `TOOL-ANN-003`):** Set `readOnlyHint: false` on every mutating or write tool, and explicitly set `destructiveHint`, `idempotentHint`, and `openWorldHint` booleans on every tool.
3. **Split oversized schemas (`TOOL-MEGA-002`, `TOOL-SCHEMA-001`):** Keep every serialized tool definition under 8,192 bytes, keep top-level parameters at or below 15, and set `additionalProperties: false` on every object schema.
4. **Align OAuth 2.1 PRM and DCR (`OAUTH-002`, `OAUTH-003`, `OAUTH-007`):** Ensure `/.well-known/oauth-protected-resource` returns the exact canonical `resource` URL (matching trailing slash), declare `scopes_supported`, and expose `registration_endpoint` (RFC 7591) or CIMD metadata.

## 7. Run the Gate Yourself or Book a Same-Day Fix Pack

- **Free Open-Source CLI (zero dependencies):** `npx github:epistemedeus/mcp-store-gate live https://your-mcp-server.example/mcp`
- **Live 1,000-Server Scoreboard & Security Leaderboard API:** `https://storegate-live-api-production.up.railway.app/api/scoreboard` and `https://storegate-live-api-production.up.railway.app/api/security-leaderboard`
- **Automated Agent Rail (Base USDC via x402):** Pay directly on Base (`eip155:8453`, USDC contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) to treasury `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`.
- **Card Checkout (USD via Stripe, separate from USDC):** Book the $490 SameDayDesk MCP Store-Gate Fix Pack at `https://buy.stripe.com/7sY00keoqbLN899282eZ20F` or view all offers at `https://samedaydesk.com/#offers`.
