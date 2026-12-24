# mcp-agent-analytics

Zero-dependency drop-in agentic traffic attribution for MCP and API servers. See which agents call you (Claude, ChatGPT, Cursor, Cline, Kilo, Codex, Grok, Windsurf, indexers, and independent agents), which MCP protocol version they speak, where they came from, how often they return, and how discovery turns into tool calls and paid conversions. Node.js 22 built-ins only, with real-time `/api/metrics` JSON and a terminal funnel report CLI.

## Quickstart

Node `http`:

```js
import http from "node:http";
import { createAnalytics } from "mcp-agent-analytics";
const analytics = createAnalytics({ serviceName: "my-mcp-server", logFile: "/data/analytics.jsonl" });
http.createServer(analytics.wrapHandler(myHandler)).listen(process.env.PORT || 8080);
```

Express:

```js
import { createAnalytics } from "mcp-agent-analytics";
const analytics = createAnalytics({ serviceName: "my-mcp-server", logFile: "/data/analytics.jsonl" });
app.use(analytics.middleware()); // serves GET /api/metrics and records every other route
```

Fastify:

```js
import { createAnalytics } from "mcp-agent-analytics";
const analytics = createAnalytics({ serviceName: "my-mcp-server", logFile: "/data/analytics.jsonl" });
fastify.register(analytics.fastifyPlugin); // onRequest hook records responses and serves GET /api/metrics
```

Funnel report from the terminal:

```bash
npx mcp-agent-analytics https://your-server.example/api/metrics --once
npx mcp-agent-analytics /data/analytics.jsonl --watch --interval 5
```

## What you get

- **Client families:** `claude`, `chatgpt`, `cursor`, `cline`, `kilo`, `codex`, `grok`, `windsurf`, `indexer/bot`, `custom-agent`, read from the MCP `initialize` `clientInfo.name` first and the `User-Agent` second. When a session identifies itself at `initialize`, every request in that session is credited to that client.
- **Protocol versions:** `MCP-Protocol-Version` header or `initialize` `params.protocolVersion` (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`).
- **Attribution:** `?ref=`, `utm_source`, `utm_medium`, `utm_campaign`, `X-MCP-Source`, and the `Referer` host, normalized into `ref` and `channel` (`mcp-registry`, `github`, `cline-marketplace`, `kilo-marketplace`, `x402-bazaar`, `claude-directory`, `chatgpt-directory`, `search`, `social`, `referral`, `direct`).
- **7-stage funnel:** `discovery` -> `initialize` -> `tools/list` -> `tools/call` -> `402_challenge` -> `paid_conversion` -> `repeat_day2+`, with step conversion rates.
- **Retention:** unique sessions, returning sessions, return rate, and day-2+ sessions (same caller back on a later UTC day or 24 hours or more after first seen).
- **Privacy by design:** callers are stored only as a salted SHA-256 session hash (16 hex chars). Raw IP addresses, raw User-Agent strings, and tokens are never written to metrics or JSONL.
- **Clean counters:** requests carrying `X-Pilot-QA: 1` or `X-Pilot-QA: true` and reads of `/api/metrics` itself stay out of every counter and out of the JSONL log.
- **Durable:** append-only JSONL via `logFile`, reloaded on startup so counts survive restarts.

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `serviceName` | `"mcp-service"` | Name shown in `/api/metrics` and the CLI report |
| `salt` | `ANALYTICS_SALT` env or `"mcp-agent-analytics"` | Salt for session hashes; set a private value per deployment |
| `saltRotation` | `"instance"` | `"daily"` rotates the salt each UTC day |
| `logFile` | `null` | Append-only JSONL path, reloaded at startup |
| `metricsPath` | `"/api/metrics"` | Route served as metrics JSON |
| `paidPaths` | `["/api/deep-patch", "/api/paid"]` | Routes where a paid 200/201 counts as `paid_conversion` |
| `ignorePaths` | `[]` | Extra routes left out of counters |
| `now` | `() => Date.now()` | Injectable clock for retention tests |

A paid conversion is a `200` or `201` on a paid route that carries `PAYMENT-SIGNATURE`, `X-PAYMENT`, `X-Stripe-Session`, or `PAYMENT-RESPONSE`, or a response marked paid with `res.locals.paid = true` or `record({ paid: true })`.

Returned API: `record`, `getMetrics`, `middleware`, `wrapHandler`, `handleMetricsRequest`, `fastifyPlugin`, `store`, `metricsPath`.

## `/api/metrics` schema

```json
{
  "service": "my-mcp-server",
  "version": "0.1.0",
  "generated_at_utc": "2026-12-24T09:30:47.182Z",
  "uptime_s": 12,
  "total_external_requests": 22,
  "unique_sessions": 6,
  "returning_sessions": 4,
  "return_rate": 0.6667,
  "repeat_day2_plus_sessions": 0,
  "by_client": { "claude": 4, "chatgpt": 1, "cursor": 7, "cline": 4, "kilo": 0, "codex": 5, "grok": 0, "windsurf": 0, "indexer/bot": 1, "custom-agent": 0 },
  "by_protocol_version": { "unknown": 14, "2025-11-25": 8 },
  "by_ref": { "direct": 17, "mcp-registry": 4, "github": 1 },
  "by_channel": { "direct": 17, "mcp-registry": 4, "github": 1 },
  "by_tool": { "check_mcp_server": 4, "get_saas_scoreboard": 1 },
  "funnel": { "discovery": 6, "initialize": 4, "tools/list": 4, "tools/call": 5, "402_challenge": 2, "paid_conversion": 1, "repeat_day2+": 0 },
  "conversion_rates": { "discovery_to_initialize": 0.6667, "initialize_to_tools_list": 1, "tools_list_to_tools_call": 1.25, "challenge_402_to_paid": 0.5 }
}
```

## JSONL record

```json
{"ts":"2026-12-24T09:30:47.004Z","session":"3acae9cf9746aa66","client":"claude","protocol":"2025-11-25","ref":"mcp-registry","channel":"mcp-registry","method":"POST","path":"/mcp","status":200,"stage":"initialize","rpc":"initialize","client_info":{"name":"claude-ai"}}
```

## CLI

```
mcp-agent-analytics <metrics-url-or-jsonl-file> [options]

  --once                 Print one report and exit (default when output is not a TTY)
  --watch                Keep polling and refresh the report
  --interval <seconds>   Poll interval for --watch (default 5)
  --format <text|json>   Output format (default text)
  --header "Key: Value"  Extra request header, repeatable
  --service <name>       Service name for JSONL input
```

The text report prints service, uptime, external requests, unique, returning, and day-2+ sessions, return rate, an ASCII bar chart of the 7 funnel stages with step conversions, and breakdowns for client families, protocol versions, top referrers, and top tools.

## x402 paid routes

When your paid route answers `402`, publish the real Base USDC treasury as `payTo`: `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`, with the Base USDC asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` on `eip155:8453`. Keep USDC amounts separate from any USD card price.

## Development

```bash
npm test
```

## License

MIT. Repository: https://github.com/epistemedeus/mcp-agent-analytics
