# VERIFY: mcp-agent-analytics 0.1.0

Local verification on the build VM. Node v22.23.2. Verified at 2026-12-24 01:31 PST (Pacific).

## 1. npm test

```
$ npm test
ok 1 - classifyClient UA "Claude-User/1.0" -> claude
ok 2 - classifyClient UA "claude-desktop/0.9.1" -> claude
ok 3 - classifyClient UA "ClaudeBot/1.0 (+anthropic)" -> claude
ok 4 - classifyClient UA "ChatGPT-User/1.0" -> chatgpt
ok 5 - classifyClient UA "OpenAI-MCP/1.0" -> chatgpt
ok 6 - classifyClient UA "Cursor/1.7.0" -> cursor
ok 7 - classifyClient UA "Cline/3.2.0" -> cline
ok 8 - classifyClient UA "kilo-code/4.1" -> kilo
ok 9 - classifyClient UA "codex-cli/0.55.0" -> codex
ok 10 - classifyClient UA "grok-mcp-client/1.0" -> grok
ok 11 - classifyClient UA "xAI-agent/2.0" -> grok
ok 12 - classifyClient UA "Windsurf/1.3" -> windsurf
ok 13 - classifyClient UA "Codeium/2.0" -> windsurf
ok 14 - classifyClient clientInfo "claude-ai" -> claude
ok 15 - classifyClient clientInfo "Anthropic MCP Client" -> claude
ok 16 - classifyClient clientInfo "chatgpt" -> chatgpt
ok 17 - classifyClient clientInfo "openai-mcp" -> chatgpt
ok 18 - classifyClient clientInfo "cursor-vscode" -> cursor
ok 19 - classifyClient clientInfo "cline" -> cline
ok 20 - classifyClient clientInfo "Kilo Code" -> kilo
ok 21 - classifyClient clientInfo "codex-mcp-client" -> codex
ok 22 - classifyClient clientInfo "grok" -> grok
ok 23 - classifyClient clientInfo "windsurf-client" -> windsurf
ok 24 - codex wins over openai in the same string
ok 25 - clientInfo overrides a generic User-Agent
ok 26 - classifyClient crawler "Mozilla/5.0 (compatible; Googlebot/2.1; " -> indexer/bot
ok 27 - classifyClient crawler "Mozilla/5.0 (compatible; bingbot/2.0)" -> indexer/bot
ok 28 - classifyClient crawler "Mozilla/5.0 (compatible; PerplexityBot/1" -> indexer/bot
ok 29 - classifyClient crawler "OAI-SearchBot/1.0" -> indexer/bot
ok 30 - classifyClient crawler "Mozilla/5.0 (compatible; GPTBot/1.1)" -> indexer/bot
ok 31 - classifyClient crawler "CCBot/2.0" -> indexer/bot
ok 32 - classifyClient crawler "AhrefsBot/7.0" -> indexer/bot
ok 33 - classifyClient crawler "SemrushBot/7" -> indexer/bot
ok 34 - classifyClient crawler "curl/8.5.0" -> indexer/bot
ok 35 - classifyClient crawler "Wget/1.21" -> indexer/bot
ok 36 - classifyClient crawler "python-requests/2.31.0" -> indexer/bot
ok 37 - classifyClient crawler "Mozilla/5.0 HeadlessChrome/120.0" -> indexer/bot
ok 38 - independent SDK and unknown agents -> custom-agent
ok 39 - protocol version from MCP-Protocol-Version header
ok 40 - protocol version from initialize body wins and supports string bodies
ok 41 - session hash is deterministic, 16 hex chars, salt sensitive
ok 42 - attribution from ?ref=, utm_source, X-MCP-Source, Referer, and direct
ok 43 - funnel stage classification
ok 44 - isQaRequest is case-insensitive and accepts 1 and true
ok 45 - metrics JSON and JSONL never contain raw IP or raw User-Agent
ok 46 - QA records are excluded by record()
ok 47 - returning sessions and return rate
ok 48 - day-2+ retention uses the injected clock (>= 24h or next UTC day)
ok 49 - full 7-stage funnel math and conversion rates
ok 50 - initialize clientInfo upgrades the session family for later generic-UA requests
ok 51 - JSONL persistence reloads across restarts
ok 52 - wrapHandler serves GET /api/metrics as JSON and does not count it
ok 53 - wrapHandler leaves the request body intact for the downstream handler
ok 54 - wrapHandler tracks discovery, tools, 402, and paid conversion
ok 55 - wrapHandler excludes X-Pilot-QA requests from metrics and JSONL
ok 56 - Express-style middleware records after body parsing and excludes QA
ok 57 - middleware mounted after a body parser reads pre-parsed req.body
ok 58 - Fastify-style plugin registers onRequest hook and serves metrics
ok 59 - CLI --once --format text against a live local /api/metrics
ok 60 - CLI --once --format json against a live local /api/metrics
ok 61 - CLI passes --header to the metrics endpoint
ok 62 - CLI reads a local JSONL file in text and json formats
ok 63 - CLI error paths: missing target exits 2, unknown file exits 1, --version prints 0.1.0
ok 64 - package has zero runtime dependencies and Node >= 22
# tests 64
# suites 0
# pass 64
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 781.126577
```

## 2. CLI smoke: live local http://127.0.0.1:<port>/api/metrics (--once, text)

Demo traffic: 4 MCP agents (Claude, Cursor, Codex, Cline) each doing discovery, initialize, tools/list, tools/call; one extra Cursor tools/call; GPTBot on /llms.txt; ChatGPT-User on /guides?utm_source=github; 2 unpaid deep-patch calls (402) and 1 paid retry; 1 request with X-Pilot-QA: 1.

```
mcp-agent-analytics funnel report: storegate-live-api
generated 2026-12-24T09:31:15.389Z   uptime 0s

external requests   22
unique sessions     6
returning sessions  4   return rate 66.7%
day-2+ sessions     0

Funnel
  discovery              6  ################################
  initialize             4  #####################             (66.7% from previous step)
  tools/list             4  #####################             (100.0% from previous step)
  tools/call             5  ###########################       (125.0% from previous step)
  402_challenge          2  ###########                     
  paid_conversion        1  #####                             (50.0% from previous step)
  repeat_day2+           0                                  

Client families
  claude                       4    18.2%
  chatgpt                      1     4.5%
  cursor                       7    31.8%
  cline                        4    18.2%
  kilo                         0     0.0%
  codex                        5    22.7%
  grok                         0     0.0%
  windsurf                     0     0.0%
  indexer/bot                  1     4.5%
  custom-agent                 0     0.0%

Protocol versions
  unknown                     14    63.6%
  2025-11-25                   8    36.4%

Top referrers
  direct                      17    77.3%
  mcp-registry                 4    18.2%
  github                       1     4.5%

Top tools
  check_mcp_server                   4    80.0%
  get_saas_scoreboard                1    20.0%

```

Result: 22 external requests (the QA request is excluded), 6 unique sessions, funnel and client breakdowns as shown.

## 3. CLI smoke: local JSONL file (--once --format json, excerpt)

```
{
  "service": "demo-analytics.jsonl",
  "version": "0.1.0",
  "generated_at_utc": "2026-12-24T09:31:15.447Z",
  "uptime_s": 0,
  "total_external_requests": 22,
  "unique_sessions": 6,
  "returning_sessions": 4,
  "return_rate": 0.6667,
  "repeat_day2_plus_sessions": 0,
  "by_client": {
    "claude": 4,
  ...
```

Sample JSONL record (salted session hash only, no IP or User-Agent):

```
{"ts":"2026-12-24T09:31:15.229Z","session":"3acae9cf9746aa66","client":"claude","protocol":"2025-11-25","ref":"mcp-registry","channel":"mcp-registry","method":"POST","path":"/mcp","status":200,"stage":"initialize","rpc":"initialize","client_info":{"name":"claude-ai"}}
```

## 4. CLI watch mode

```
watch exit 0 null reports: 4
```

## 5. Dependencies

```
runtime dependencies in package.json: 0
imports outside node: built-ins and relative files: 0
```

## 6. Em dash and en dash scan

```
$ grep -rnP dash-pattern .   (U+2013 and U+2014)
0 hits
```

## 7. Checksums

`SHA256SUMS.txt` lists the sha256 of every package file, including this one. Verify with `sha256sum -c SHA256SUMS.txt` (expected: all OK). The sha256 of `SHA256SUMS.txt` itself is reported in the delivery note, because a file cannot contain its own hash.
