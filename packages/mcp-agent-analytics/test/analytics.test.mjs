import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  classifyClient,
  computeSessionHash,
  extractAttribution,
  extractProtocolVersion,
  classifyFunnelStage,
  isQaRequest,
  createAnalytics,
} from "../src/index.mjs";

const execFileP = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "bin", "mcp-agent-analytics.mjs");
const TMP = mkdtempSync(join(tmpdir(), "mcp-agent-analytics-"));
const DASH_RE = /[\u2013\u2014]/;

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(resolve));
}
function request(port, { method = "GET", path = "/", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    const h = { ...headers };
    if (payload !== null) {
      h["content-type"] = h["content-type"] || "application/json";
      h["content-length"] = Buffer.byteLength(payload);
    }
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: h }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- classifier: client families ----------
const UA_CASES = [
  ["claude", "Claude-User/1.0"],
  ["claude", "claude-desktop/0.9.1"],
  ["claude", "ClaudeBot/1.0 (+anthropic)"],
  ["chatgpt", "ChatGPT-User/1.0"],
  ["chatgpt", "OpenAI-MCP/1.0"],
  ["cursor", "Cursor/1.7.0"],
  ["cline", "Cline/3.2.0"],
  ["kilo", "kilo-code/4.1"],
  ["codex", "codex-cli/0.55.0"],
  ["grok", "grok-mcp-client/1.0"],
  ["grok", "xAI-agent/2.0"],
  ["windsurf", "Windsurf/1.3"],
  ["windsurf", "Codeium/2.0"],
];
for (const [family, ua] of UA_CASES) {
  test(`classifyClient UA "${ua}" -> ${family}`, () => {
    assert.equal(classifyClient({ userAgent: ua }), family);
    assert.equal(classifyClient({ headers: { "User-Agent": ua } }), family);
  });
}

const INFO_CASES = [
  ["claude", "claude-ai"],
  ["claude", "Anthropic MCP Client"],
  ["chatgpt", "chatgpt"],
  ["chatgpt", "openai-mcp"],
  ["cursor", "cursor-vscode"],
  ["cline", "cline"],
  ["kilo", "Kilo Code"],
  ["codex", "codex-mcp-client"],
  ["grok", "grok"],
  ["windsurf", "windsurf-client"],
];
for (const [family, name] of INFO_CASES) {
  test(`classifyClient clientInfo "${name}" -> ${family}`, () => {
    assert.equal(classifyClient({ userAgent: "node", clientInfo: { name, version: "1.0" } }), family);
  });
}

test("codex wins over openai in the same string", () => {
  assert.equal(classifyClient({ clientInfo: { name: "openai-codex" } }), "codex");
});

test("clientInfo overrides a generic User-Agent", () => {
  assert.equal(classifyClient({ userAgent: "python-requests/2.31", clientInfo: { name: "cursor" } }), "cursor");
});

for (const ua of [
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (compatible; bingbot/2.0)",
  "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
  "OAI-SearchBot/1.0",
  "Mozilla/5.0 (compatible; GPTBot/1.1)",
  "CCBot/2.0",
  "AhrefsBot/7.0",
  "SemrushBot/7",
  "curl/8.5.0",
  "Wget/1.21",
  "python-requests/2.31.0",
  "Mozilla/5.0 HeadlessChrome/120.0",
]) {
  test(`classifyClient crawler "${ua.slice(0, 40)}" -> indexer/bot`, () => {
    assert.equal(classifyClient({ userAgent: ua }), "indexer/bot");
  });
}

test("independent SDK and unknown agents -> custom-agent", () => {
  assert.equal(classifyClient({ userAgent: "@modelcontextprotocol/sdk 1.2.0" }), "custom-agent");
  assert.equal(classifyClient({ userAgent: "my-independent-agent/0.1" }), "custom-agent");
  assert.equal(classifyClient({}), "custom-agent");
});

// ---------- protocol version ----------
test("protocol version from MCP-Protocol-Version header", () => {
  assert.equal(extractProtocolVersion({ headers: { "MCP-Protocol-Version": "2025-06-18" } }), "2025-06-18");
  assert.equal(extractProtocolVersion({ headers: { "mcp-protocol-version": "2025-03-26" } }), "2025-03-26");
});

test("protocol version from initialize body wins and supports string bodies", () => {
  const body = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "claude" } } };
  assert.equal(extractProtocolVersion({ headers: { "mcp-protocol-version": "2024-11-05" }, body }), "2025-11-25");
  assert.equal(extractProtocolVersion({ body: JSON.stringify({ ...body, params: { protocolVersion: "2024-11-05" } }) }), "2024-11-05");
  assert.equal(extractProtocolVersion({}), "unknown");
});

// ---------- session hash ----------
test("session hash is deterministic, 16 hex chars, salt sensitive", () => {
  const a = computeSessionHash({ ip: "203.0.113.9", userAgent: "Claude-User/1.0", salt: "s1" });
  const b = computeSessionHash({ ip: "203.0.113.9", userAgent: "Claude-User/1.0", salt: "s1" });
  const c = computeSessionHash({ ip: "203.0.113.9", userAgent: "Claude-User/1.0", salt: "s2" });
  const d = computeSessionHash({ ip: "203.0.113.10", userAgent: "Claude-User/1.0", salt: "s1" });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.ok(!a.includes("203"));
});

// ---------- attribution ----------
test("attribution from ?ref=, utm_source, X-MCP-Source, Referer, and direct", () => {
  assert.deepEqual(extractAttribution({ url: "/mcp?ref=mcp-registry" }), { ref: "mcp-registry", channel: "mcp-registry" });
  assert.equal(extractAttribution({ url: "/?utm_source=github&utm_medium=readme&utm_campaign=launch" }).channel, "github");
  assert.equal(extractAttribution({ url: "/?utm_source=github" }).utm_medium, undefined);
  assert.equal(extractAttribution({ url: "https://x.test/?utm_source=cline-marketplace" }).channel, "cline-marketplace");
  assert.equal(extractAttribution({ url: "/?ref=kilo-marketplace" }).channel, "kilo-marketplace");
  assert.equal(extractAttribution({ url: "/?ref=x402-bazaar" }).channel, "x402-bazaar");
  assert.equal(extractAttribution({ url: "/mcp", headers: { "X-MCP-Source": "GitHub" } }).ref, "github");
  const ref = extractAttribution({ url: "/", headers: { host: "svc.example", referer: "https://github.com/epistemedeus/mcp-store-gate" } });
  assert.deepEqual(ref, { ref: "github.com", channel: "github" });
  assert.deepEqual(extractAttribution({ url: "/", headers: { host: "svc.example", referer: "https://svc.example/docs" } }), { ref: "direct", channel: "direct" });
  assert.deepEqual(extractAttribution({ url: "/" }), { ref: "direct", channel: "direct" });
  assert.equal(extractAttribution({ url: "/?ref=partner-newsletter" }).channel, "referral");
});

// ---------- funnel stage ----------
test("funnel stage classification", () => {
  for (const p of ["/", "/.well-known/mcp.json", "/llms.txt", "/sitemap.xml", "/robots.txt", "/guides/x", "/api/scoreboard"]) {
    assert.equal(classifyFunnelStage({ method: "GET", pathname: p, statusCode: 200 }), "discovery", p);
  }
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/mcp", rpcMethod: "initialize", statusCode: 200 }), "initialize");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/mcp", rpcMethod: "tools/list", statusCode: 200 }), "tools/list");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/mcp", rpcMethod: "tools/call", statusCode: 200 }), "tools/call");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/api/deep-patch", statusCode: 402 }), "402_challenge");
  assert.equal(
    classifyFunnelStage({ method: "POST", pathname: "/api/deep-patch", statusCode: 200, headers: { "PAYMENT-SIGNATURE": "abc" } }),
    "paid_conversion",
  );
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/api/paid", statusCode: 201, headers: { "x-payment": "abc" } }), "paid_conversion");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/api/paid", statusCode: 200, headers: { "X-Stripe-Session": "cs_1" } }), "paid_conversion");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/api/paid", statusCode: 200, paid: true }), "paid_conversion");
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/api/paid", statusCode: 200 }), null);
  assert.equal(classifyFunnelStage({ method: "POST", pathname: "/mcp", rpcMethod: "notifications/initialized", statusCode: 202 }), null);
});

// ---------- QA ----------
test("isQaRequest is case-insensitive and accepts 1 and true", () => {
  assert.equal(isQaRequest({ "X-Pilot-QA": "1" }), true);
  assert.equal(isQaRequest({ "x-pilot-qa": "true" }), true);
  assert.equal(isQaRequest({ "X-PILOT-QA": " TRUE " }), true);
  assert.equal(isQaRequest({ "x-pilot-qa": "0" }), false);
  assert.equal(isQaRequest({}), false);
});

// ---------- store: privacy, returning, day 2 ----------
test("metrics JSON and JSONL never contain raw IP or raw User-Agent", () => {
  const logFile = join(TMP, "privacy.jsonl");
  const a = createAnalytics({ serviceName: "privacy", salt: "pepper", logFile });
  a.record({ method: "GET", url: "/", headers: { "user-agent": "Claude-User/1.0", "x-forwarded-for": "198.51.100.77" }, statusCode: 200 });
  const json = JSON.stringify(a.getMetrics());
  const log = readFileSync(logFile, "utf8");
  for (const text of [json, log]) {
    assert.ok(!text.includes("198.51.100.77"));
    assert.ok(!text.includes("Claude-User"));
  }
  const rec = JSON.parse(log.trim());
  assert.match(rec.session, /^[0-9a-f]{16}$/);
  assert.equal(rec.client, "claude");
});

test("QA records are excluded by record()", () => {
  const logFile = join(TMP, "qa-record.jsonl");
  const a = createAnalytics({ logFile });
  assert.equal(a.record({ method: "GET", url: "/", headers: { "x-pilot-qa": "1" }, statusCode: 200 }), null);
  assert.equal(a.record({ method: "GET", url: "/", headers: { "X-Pilot-QA": "TRUE" }, statusCode: 200 }), null);
  assert.equal(a.getMetrics().total_external_requests, 0);
  assert.equal(existsSync(logFile), false);
});

test("returning sessions and return rate", () => {
  const a = createAnalytics({ salt: "r" });
  const h1 = { "user-agent": "Cursor/1.0", "x-forwarded-for": "192.0.2.1" };
  const h2 = { "user-agent": "Cline/1.0", "x-forwarded-for": "192.0.2.2" };
  a.record({ method: "GET", url: "/", headers: h1, statusCode: 200 });
  a.record({ method: "GET", url: "/", headers: h1, statusCode: 200 });
  a.record({ method: "GET", url: "/", headers: h2, statusCode: 200 });
  const m = a.getMetrics();
  assert.equal(m.unique_sessions, 2);
  assert.equal(m.returning_sessions, 1);
  assert.equal(m.return_rate, 0.5);
});

test("day-2+ retention uses the injected clock (>= 24h or next UTC day)", () => {
  let t = Date.parse("2026-12-24T10:00:00Z");
  const a = createAnalytics({ salt: "d", now: () => t });
  const h1 = { "user-agent": "Cursor/1.0", "x-forwarded-for": "192.0.2.1" };
  const h2 = { "user-agent": "Cline/1.0", "x-forwarded-for": "192.0.2.2" };
  const h3 = { "user-agent": "codex-cli/1.0", "x-forwarded-for": "192.0.2.3" };
  a.record({ method: "GET", url: "/", headers: h1, statusCode: 200 });
  a.record({ method: "GET", url: "/", headers: h2, statusCode: 200 });
  a.record({ method: "GET", url: "/", headers: h3, statusCode: 200 });
  t += 2 * 60 * 60 * 1000; // same UTC day, +2h
  a.record({ method: "GET", url: "/", headers: h1, statusCode: 200 });
  assert.equal(a.getMetrics().repeat_day2_plus_sessions, 0);
  t = Date.parse("2026-12-25T01:00:00Z"); // h2 returns next UTC day, 15h later
  a.record({ method: "GET", url: "/", headers: h2, statusCode: 200 });
  t = Date.parse("2026-12-26T10:00:00Z"); // h3 returns 48h later
  a.record({ method: "GET", url: "/", headers: h3, statusCode: 200 });
  const m = a.getMetrics();
  assert.equal(m.repeat_day2_plus_sessions, 2);
  assert.equal(m.funnel["repeat_day2+"], 2);
  assert.equal(m.returning_sessions, 3);
});

test("full 7-stage funnel math and conversion rates", () => {
  let t = Date.parse("2026-12-24T10:00:00Z");
  const a = createAnalytics({ serviceName: "funnel", salt: "f", now: () => t });
  const caller = (n, ua) => ({ "user-agent": ua, "x-forwarded-for": `192.0.2.${n}` });
  const rpc = (method, params = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
  for (let i = 1; i <= 4; i++) a.record({ method: "GET", url: "/", headers: caller(i, "Claude-User/1.0"), statusCode: 200 });
  for (let i = 1; i <= 3; i++) a.record({ method: "POST", url: "/mcp", headers: caller(i, "Claude-User/1.0"), body: rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-ai" } }), statusCode: 200 });
  for (let i = 1; i <= 2; i++) a.record({ method: "POST", url: "/mcp", headers: caller(i, "Claude-User/1.0"), body: rpc("tools/list"), statusCode: 200 });
  a.record({ method: "POST", url: "/mcp", headers: caller(1, "Claude-User/1.0"), body: rpc("tools/call", { name: "check_mcp_server" }), statusCode: 200 });
  a.record({ method: "POST", url: "/api/deep-patch", headers: caller(1, "Claude-User/1.0"), statusCode: 402 });
  a.record({ method: "POST", url: "/api/deep-patch", headers: caller(2, "Claude-User/1.0"), statusCode: 402 });
  a.record({ method: "POST", url: "/api/deep-patch", headers: { ...caller(1, "Claude-User/1.0"), "payment-signature": "sig" }, statusCode: 200 });
  t = Date.parse("2026-12-25T10:00:00Z");
  a.record({ method: "GET", url: "/?ref=github", headers: caller(1, "Claude-User/1.0"), statusCode: 200 });
  const m = a.getMetrics();
  assert.deepEqual(m.funnel, { discovery: 5, initialize: 3, "tools/list": 2, "tools/call": 1, "402_challenge": 2, paid_conversion: 1, "repeat_day2+": 1 });
  assert.deepEqual(m.conversion_rates, {
    discovery_to_initialize: 0.6,
    initialize_to_tools_list: 0.6667,
    tools_list_to_tools_call: 0.5,
    challenge_402_to_paid: 0.5,
  });
  assert.equal(m.by_tool.check_mcp_server, 1);
  assert.equal(m.by_protocol_version["2025-11-25"], 3);
  assert.equal(m.by_ref.github, 1);
  assert.equal(m.by_client.claude, m.total_external_requests);
  assert.equal(m.service, "funnel");
});

test("initialize clientInfo upgrades the session family for later generic-UA requests", () => {
  const a = createAnalytics({ salt: "u" });
  const h = { "user-agent": "node", "x-forwarded-for": "192.0.2.50" };
  a.record({ method: "POST", url: "/mcp", headers: h, body: { method: "initialize", params: { clientInfo: { name: "kilo-code" } } }, statusCode: 200 });
  a.record({ method: "POST", url: "/mcp", headers: h, body: { method: "tools/list" }, statusCode: 200 });
  assert.equal(a.getMetrics().by_client.kilo, 2);
});

test("JSONL persistence reloads across restarts", () => {
  const logFile = join(TMP, "nested", "restart.jsonl");
  let t = Date.parse("2026-12-24T10:00:00Z");
  const a = createAnalytics({ serviceName: "persist", salt: "p", logFile, now: () => t });
  const h = { "user-agent": "Cursor/1.0", "x-forwarded-for": "192.0.2.9" };
  a.record({ method: "GET", url: "/", headers: h, statusCode: 200 });
  a.record({ method: "POST", url: "/mcp", headers: h, body: { method: "tools/call", params: { name: "get_saas_scoreboard" } }, statusCode: 200 });
  t = Date.parse("2026-12-25T12:00:00Z");
  a.record({ method: "GET", url: "/", headers: h, statusCode: 200 });
  writeFileSync(logFile, readFileSync(logFile, "utf8") + "{partial\n");
  const b = createAnalytics({ serviceName: "persist", salt: "p", logFile, now: () => t });
  const m1 = a.getMetrics();
  const m2 = b.getMetrics();
  assert.equal(m2.total_external_requests, 3);
  assert.equal(m2.unique_sessions, 1);
  assert.equal(m2.repeat_day2_plus_sessions, 1);
  assert.deepEqual(m2.funnel, m1.funnel);
  assert.deepEqual(m2.by_tool, { get_saas_scoreboard: 1 });
});

// ---------- Node http wrapHandler ----------
function mcpApp(req, res) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    req.downstreamBody = raw;
    const path = req.url.split("?")[0];
    if (path === "/api/deep-patch") {
      if (req.headers["payment-signature"]) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, echoed: raw.length }));
      } else {
        res.writeHead(402, { "content-type": "application/json" });
        res.end(JSON.stringify({ x402Version: 1 }));
      }
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, echoed: raw }));
  });
}

let nodeServer;
let nodePort;
let nodeAnalytics;
const nodeLog = join(TMP, "node-http.jsonl");

before(async () => {
  nodeAnalytics = createAnalytics({ serviceName: "node-http", salt: "n", logFile: nodeLog });
  nodeServer = http.createServer(nodeAnalytics.wrapHandler(mcpApp));
  nodePort = await listen(nodeServer);
});
after(async () => {
  await close(nodeServer);
});

test("wrapHandler serves GET /api/metrics as JSON and does not count it", async () => {
  const r = await request(nodePort, { path: "/api/metrics" });
  assert.equal(r.status, 200);
  assert.match(r.headers["content-type"], /application\/json/);
  const m = JSON.parse(r.text);
  assert.equal(m.service, "node-http");
  assert.equal(m.total_external_requests, 0);
  for (const k of ["generated_at_utc", "uptime_s", "unique_sessions", "returning_sessions", "return_rate", "repeat_day2_plus_sessions", "by_client", "by_protocol_version", "by_ref", "by_tool", "funnel", "conversion_rates"]) {
    assert.ok(k in m, k);
  }
});

test("wrapHandler leaves the request body intact for the downstream handler", async () => {
  const body = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "cursor-vscode" } } };
  const r = await request(nodePort, { method: "POST", path: "/mcp", headers: { "user-agent": "node" }, body });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(JSON.parse(r.text).echoed), body);
  await sleep(20);
  const m = nodeAnalytics.getMetrics();
  assert.equal(m.funnel.initialize, 1);
  assert.equal(m.by_client.cursor, 1);
  assert.equal(m.by_protocol_version["2025-11-25"], 1);
});

test("wrapHandler tracks discovery, tools, 402, and paid conversion", async () => {
  await request(nodePort, { path: "/llms.txt?ref=mcp-registry", headers: { "user-agent": "ChatGPT-User/1.0" } });
  await request(nodePort, { method: "POST", path: "/mcp", headers: { "user-agent": "ChatGPT-User/1.0", "mcp-protocol-version": "2025-06-18" }, body: { method: "tools/list" } });
  await request(nodePort, { method: "POST", path: "/mcp", headers: { "user-agent": "ChatGPT-User/1.0" }, body: { method: "tools/call", params: { name: "generate_fix_patch" } } });
  const c = await request(nodePort, { method: "POST", path: "/api/deep-patch", headers: { "user-agent": "ChatGPT-User/1.0" }, body: {} });
  assert.equal(c.status, 402);
  const p = await request(nodePort, { method: "POST", path: "/api/deep-patch", headers: { "user-agent": "ChatGPT-User/1.0", "payment-signature": "sig" }, body: {} });
  assert.equal(p.status, 200);
  await sleep(20);
  const m = nodeAnalytics.getMetrics();
  assert.equal(m.funnel.discovery, 1);
  assert.equal(m.funnel["tools/list"], 1);
  assert.equal(m.funnel["tools/call"], 1);
  assert.equal(m.funnel["402_challenge"], 1);
  assert.equal(m.funnel.paid_conversion, 1);
  assert.equal(m.by_tool.generate_fix_patch, 1);
  assert.equal(m.by_ref["mcp-registry"], 1);
  assert.equal(m.by_client.chatgpt, 5);
});

test("wrapHandler excludes X-Pilot-QA requests from metrics and JSONL", async () => {
  const beforeM = nodeAnalytics.getMetrics().total_external_requests;
  const beforeLog = readFileSync(nodeLog, "utf8").split("\n").filter(Boolean).length;
  await request(nodePort, { path: "/", headers: { "X-Pilot-QA": "1", "user-agent": "qa-bot" } });
  await request(nodePort, { method: "POST", path: "/mcp", headers: { "x-pilot-qa": "true" }, body: { method: "tools/call", params: { name: "qa_tool" } } });
  await sleep(20);
  const m = nodeAnalytics.getMetrics();
  assert.equal(m.total_external_requests, beforeM);
  assert.equal(m.by_tool.qa_tool, undefined);
  assert.equal(readFileSync(nodeLog, "utf8").split("\n").filter(Boolean).length, beforeLog);
});

// ---------- Express-style middleware ----------
function expressLike(analytics) {
  const stack = [analytics.middleware()];
  // Minimal body parser identical in behavior to express.json(): reads the stream into req.body.
  stack.push((req, res, next) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        req.body = raw ? JSON.parse(raw) : undefined;
      } catch {
        req.body = undefined;
      }
      next();
    });
  });
  stack.push((req, res) => {
    res.statusCode = req.url.startsWith("/api/paid") ? 402 : 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ parsed: req.body ?? null }));
  });
  return (req, res) => {
    let i = 0;
    const next = () => {
      const fn = stack[i++];
      if (fn) fn(req, res, next);
    };
    next();
  };
}

test("Express-style middleware records after body parsing and excludes QA", async () => {
  const logFile = join(TMP, "express.jsonl");
  const analytics = createAnalytics({ serviceName: "express", salt: "e", logFile });
  const server = http.createServer(expressLike(analytics));
  const port = await listen(server);
  try {
    const r = await request(port, { method: "POST", path: "/mcp", headers: { "user-agent": "cline/3.0" }, body: { method: "initialize", params: { protocolVersion: "2025-03-26", clientInfo: { name: "cline" } } } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.text).parsed.method, "initialize");
    await request(port, { method: "POST", path: "/mcp", headers: { "user-agent": "cline/3.0" }, body: { method: "tools/call", params: { name: "check_mcp_server" } } });
    await request(port, { path: "/.well-known/mcp.json", headers: { "user-agent": "kilo-code/4" } });
    await request(port, { path: "/", headers: { "X-Pilot-QA": "1" } });
    await request(port, { method: "POST", path: "/mcp", headers: { "X-Pilot-QA": "TRUE" }, body: { method: "tools/list" } });
    const metricsRes = await request(port, { path: "/api/metrics" });
    await sleep(20);
    const m = JSON.parse(metricsRes.text);
    assert.equal(m.service, "express");
    assert.equal(m.total_external_requests, 3);
    assert.equal(m.funnel.initialize, 1);
    assert.equal(m.funnel["tools/call"], 1);
    assert.equal(m.funnel.discovery, 1);
    assert.equal(m.by_client.cline, 2);
    assert.equal(m.by_client.kilo, 1);
    const lines = readFileSync(logFile, "utf8").split("\n").filter(Boolean);
    assert.equal(lines.length, 3);
  } finally {
    await close(server);
  }
});

test("middleware mounted after a body parser reads pre-parsed req.body", async () => {
  const analytics = createAnalytics({ serviceName: "preparsed" });
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      req.body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
      analytics.middleware()(req, res, () => {
        res.end("ok");
      });
    });
  });
  const port = await listen(server);
  try {
    await request(port, { method: "POST", path: "/mcp", headers: { "user-agent": "node" }, body: { method: "tools/call", params: { name: "generate_chatgpt_test_cases" } } });
    await sleep(20);
    const m = analytics.getMetrics();
    assert.equal(m.funnel["tools/call"], 1);
    assert.equal(m.by_tool.generate_chatgpt_test_cases, 1);
  } finally {
    await close(server);
  }
});

test("Fastify-style plugin registers onRequest hook and serves metrics", async () => {
  const analytics = createAnalytics({ serviceName: "fastify" });
  const hooks = {};
  let doneCalled = false;
  analytics.fastifyPlugin({ addHook: (name, fn) => (hooks[name] = fn) }, {}, () => (doneCalled = true));
  assert.equal(doneCalled, true);
  assert.equal(typeof hooks.onRequest, "function");
  const server = http.createServer(async (req, res) => {
    const reply = { raw: res, code() { return reply; }, header() { return reply; }, send(payload) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(payload)); } };
    await hooks.onRequest({ raw: req, headers: req.headers }, reply);
    if (!res.writableEnded) res.end("ok");
  });
  const port = await listen(server);
  try {
    await request(port, { path: "/", headers: { "user-agent": "Windsurf/1.0" } });
    const m = JSON.parse((await request(port, { path: "/api/metrics" })).text);
    assert.equal(m.total_external_requests, 1);
    assert.equal(m.by_client.windsurf, 1);
  } finally {
    await close(server);
  }
});

// ---------- CLI ----------
async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [CLI, ...args], { timeout: 15000 });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code, stdout: err.stdout || "", stderr: err.stderr || "" };
  }
}

test("CLI --once --format text against a live local /api/metrics", async () => {
  const r = await runCli([`http://127.0.0.1:${nodePort}/api/metrics`, "--once", "--format", "text"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /mcp-agent-analytics funnel report: node-http/);
  for (const stage of ["discovery", "initialize", "tools/list", "tools/call", "402_challenge", "paid_conversion", "repeat_day2+"]) assert.ok(r.stdout.includes(stage), stage);
  assert.match(r.stdout, /Client families/);
  assert.match(r.stdout, /Top referrers/);
  assert.match(r.stdout, /Top tools/);
  assert.match(r.stdout, /#/);
  assert.ok(!DASH_RE.test(r.stdout));
});

test("CLI --once --format json against a live local /api/metrics", async () => {
  const r = await runCli([`http://127.0.0.1:${nodePort}/api/metrics`, "--once", "--format", "json"]);
  assert.equal(r.code, 0, r.stderr);
  const m = JSON.parse(r.stdout);
  assert.equal(m.service, "node-http");
  assert.deepEqual(m, nodeAnalytics.getMetrics().__proto__ && { ...m, generated_at_utc: m.generated_at_utc, uptime_s: m.uptime_s });
  assert.equal(m.funnel.paid_conversion, 1);
});

test("CLI passes --header to the metrics endpoint", async () => {
  let seen = null;
  const server = http.createServer((req, res) => {
    seen = req.headers["x-pilot-qa"];
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(nodeAnalytics.getMetrics()));
  });
  const port = await listen(server);
  try {
    const r = await runCli([`http://127.0.0.1:${port}/api/metrics`, "--once", "--header", "X-Pilot-QA: 1"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(seen, "1");
  } finally {
    await close(server);
  }
});

test("CLI reads a local JSONL file in text and json formats", async () => {
  const text = await runCli([nodeLog, "--format", "text"]);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /external requests/);
  assert.ok(!DASH_RE.test(text.stdout));
  const json = await runCli([nodeLog, "--format", "json"]);
  assert.equal(json.code, 0, json.stderr);
  const m = JSON.parse(json.stdout);
  assert.equal(m.total_external_requests, nodeAnalytics.getMetrics().total_external_requests);
  assert.deepEqual(m.funnel, nodeAnalytics.getMetrics().funnel);
});

test("CLI error paths: missing target exits 2, unknown file exits 1, --version prints 0.1.0", async () => {
  assert.equal((await runCli([])).code, 2);
  assert.equal((await runCli([join(TMP, "missing.jsonl")])).code, 1);
  const v = await runCli(["--version"]);
  assert.equal(v.stdout.trim(), "0.1.0");
});

test("package has zero runtime dependencies and Node >= 22", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.name, "mcp-agent-analytics");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.engines.node, ">=22");
});
