import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  checkServerJson,
  checkOAuthMetadata,
  checkToolsManifest,
  checkEvalScaffold,
  generateEvalScaffold,
  checkSemanticSpec,
  checkBundlePath,
  probeLiveServer,
  normalizeCik,
} from "../src/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "bin", "mcp-store-gate.mjs");
const CLEAN_DIR = path.join(ROOT, "fixtures", "clean");
const NEG_DIR = path.join(ROOT, "fixtures", "negative");

function runCli(args, env = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "false", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout?.toString("utf8") ?? "",
      stderr: err.stderr?.toString("utf8") ?? "",
    };
  }
}

// --- Positive control ---
test("Clean bundle passes all checks with zero errors and zero warnings", () => {
  const { findings, summary } = checkBundlePath(CLEAN_DIR, { failOnWarn: true });
  assert.equal(summary.passed, true, JSON.stringify(findings, null, 2));
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, 0);
  assert.equal(summary.exitCode, 0);
});

// --- (a1) server.json ---
test("REG-001/002/003/004/005/006 catch oversized, invalid, mutable, and non-HTTPS server.json", () => {
  const badJson = checkServerJson("{ not json");
  assert.ok(badJson.some((f) => f.ruleId === "REG-001"));

  const oversized = fs.readFileSync(path.join(NEG_DIR, "server-oversized.json"), "utf8");
  const overFindings = checkServerJson(oversized);
  assert.ok(overFindings.some((f) => f.ruleId === "REG-002"), "Expected REG-002 for >4KB server.json");

  const mutable = checkServerJson({
    name: "badname",
    description: "",
    version: "latest",
    remotes: [{ type: "streamable-http", url: "http://localhost:3000/mcp" }],
  });
  assert.ok(mutable.some((f) => f.ruleId === "REG-003"));
  assert.ok(mutable.some((f) => f.ruleId === "REG-004"));
  assert.ok(mutable.some((f) => f.ruleId === "REG-006"));

  const noTransport = checkServerJson({
    name: "com.example/srv",
    description: "Desc",
    version: "1.0.0",
  });
  assert.ok(noTransport.some((f) => f.ruleId === "REG-005"));
});

// --- (a2) OAuth 2.1 PRM/DCR ---
test("OAUTH-002/003/004/005/007 catch trailing-slash mismatch, empty scopes_supported, missing S256 & DCR", () => {
  const badOAuth = JSON.parse(fs.readFileSync(path.join(NEG_DIR, "oauth-bad.json"), "utf8"));
  const findings = checkOAuthMetadata(badOAuth);
  const rules = new Set(findings.map((f) => f.ruleId));
  assert.ok(rules.has("OAUTH-002"), "Expected trailing-slash mismatch OAUTH-002");
  assert.ok(rules.has("OAUTH-003"), "Expected empty scopes_supported OAUTH-003");
  assert.ok(rules.has("OAUTH-005"), "Expected missing PKCE S256 OAUTH-005");
  assert.ok(rules.has("OAUTH-007"), "Expected missing DCR registration_endpoint OAUTH-007");
});

// --- (a3-a7) Tools rules ---
test("TOOL-* catches annotation contradictions, misplaced title, prompt-steering, mega-tool, and missing additionalProperties: false", () => {
  const badTools = JSON.parse(fs.readFileSync(path.join(NEG_DIR, "tools-bad.json"), "utf8"));
  const findings = checkToolsManifest(badTools);
  const rules = new Set(findings.map((f) => f.ruleId));
  assert.ok(rules.has("TOOL-ANN-001"), "Expected readOnly+destructive contradiction");
  assert.ok(rules.has("TOOL-ANN-002"), "Expected readOnlyHint on mutating tool");
  assert.ok(rules.has("TOOL-ANN-004"), "Expected openWorldHint=false warning on external API");
  assert.ok(rules.has("TOOL-TITLE-001"), "Expected misplaced title only in annotations.title");
  assert.ok(rules.has("TOOL-PROMPT-001"), "Expected prompt-steering lint violation");
  assert.ok(rules.has("TOOL-MEGA-001"), "Expected mega-tool mixed read/write enum");
  assert.ok(rules.has("TOOL-SCHEMA-001"), "Expected missing additionalProperties: false");

  // Nested additionalProperties: false must be caught specifically
  const nestedHits = findings.filter((f) => f.ruleId === "TOOL-SCHEMA-001");
  assert.ok(nestedHits.length >= 2, "Expected both root and nested object missing additionalProperties: false");
});

test("TOOL-TITLE-002 catches conflicting top-level title and annotations.title", () => {
  const findings = checkToolsManifest({
    tools: [{
      name: "get_status",
      title: "Get Status",
      description: "Returns service status.",
      annotations: { title: "Different Title", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
    }],
  });
  assert.ok(findings.some((f) => f.ruleId === "TOOL-TITLE-002"));
});

test("TOOL-MEGA-002 catches >15 top-level parameters", () => {
  const props = {};
  for (let i = 0; i < 16; i++) props[`p${i}`] = { type: "string" };
  const findings = checkToolsManifest({
    tools: [{
      name: "get_everything",
      title: "Get Everything",
      description: "Fetches many things.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { type: "object", additionalProperties: false, properties: props },
    }],
  });
  assert.ok(findings.some((f) => f.ruleId === "TOOL-MEGA-002"));
});

// --- (a8) 5-positive / 3-negative scaffold ---
test("EVAL-001/002 catch short scaffold; generated scaffold passes validation cleanly", () => {
  const shortEvals = JSON.parse(fs.readFileSync(path.join(NEG_DIR, "evals-short.json"), "utf8"));
  const badFindings = checkEvalScaffold(shortEvals);
  assert.ok(badFindings.some((f) => f.ruleId === "EVAL-001"));
  assert.ok(badFindings.some((f) => f.ruleId === "EVAL-002"));

  const cleanTools = JSON.parse(fs.readFileSync(path.join(CLEAN_DIR, "tools.json"), "utf8"));
  const generated = generateEvalScaffold(cleanTools, { serverName: "com.example/sec-filings-mcp" });
  assert.ok(generated.positive.length >= 5);
  assert.ok(generated.negative.length >= 3);
  const genFindings = checkEvalScaffold(generated, { tools: cleanTools.tools });
  assert.equal(genFindings.length, 0, JSON.stringify(genFindings, null, 2));
});

// --- (b1-b4) HTTP-200 silent semantic failures ---
test("SEM-001/002/003/004 catch wrong CIK (MSFT vs AAPL), renamed fields, unit drift, and stale 402 quote", () => {
  assert.equal(normalizeCik(320193), "0000320193");
  assert.equal(normalizeCik("0000789019"), "0000789019");

  const badSem = JSON.parse(fs.readFileSync(path.join(NEG_DIR, "semantic-bad.json"), "utf8"));
  const findings = checkSemanticSpec(badSem);
  const rules = new Set(findings.map((f) => f.ruleId));
  assert.ok(rules.has("SEM-001"), "Expected SEM-001 wrong CIK MSFT vs AAPL");
  assert.ok(rules.has("SEM-002"), "Expected SEM-002 renamed fields");
  assert.ok(rules.has("SEM-003"), "Expected SEM-003 unit drift");
  assert.ok(rules.has("SEM-004"), "Expected SEM-004 stale 402 quote");

  // Verify renamed field hint mentions total_revenue_usd
  const revHit = findings.find((f) => f.ruleId === "SEM-002" && f.message.includes("revenue"));
  assert.ok(revHit && revHit.message.includes("total_revenue_usd"), "Expected renamed candidate total_revenue_usd");
});

test("SEM-003 catches implicit key-suffix unit drift (expected USD, received amount_cents)", () => {
  const findings = checkSemanticSpec({
    cases: [{
      id: "implicit-cents",
      httpStatus: 200,
      expected: { unit: "USD" },
      actual: { amount_cents: 4900 },
    }],
  });
  assert.ok(findings.some((f) => f.ruleId === "SEM-003"));
});

// --- CLI E2E ---
test("CLI exit codes (0, 1, 2), JSON output, scaffold generation, and GitHub annotations", () => {
  // Exit 0 on clean bundle
  const ok = runCli(["check", CLEAN_DIR, "--format", "json"]);
  assert.equal(ok.status, 0, ok.stderr);
  const okJson = JSON.parse(ok.stdout);
  assert.equal(okJson.summary.passed, true);
  assert.equal(okJson.summary.errors, 0);

  // Exit 1 on negative fixture + GitHub annotations
  const fail = runCli(["check", path.join(NEG_DIR, "tools-bad.json")], { GITHUB_ACTIONS: "true" });
  assert.equal(fail.status, 1);
  assert.ok(fail.stdout.includes("::error"), "Expected GitHub Actions ::error annotation");

  // Exit 1 on semantic negative fixture
  const semFail = runCli(["semantic", path.join(NEG_DIR, "semantic-bad.json"), "--format", "json"]);
  assert.equal(semFail.status, 1);
  const semJson = JSON.parse(semFail.stdout);
  assert.ok(semJson.summary.errors >= 4);

  // Exit 2 on missing file / unknown command
  const missing = runCli(["check", path.join(ROOT, "does-not-exist.json")]);
  assert.equal(missing.status, 2);
  const unknown = runCli(["bogus-cmd"]);
  assert.equal(unknown.status, 2);

  // Scaffold generation + re-validation
  const tmpFile = path.join(os.tmpdir(), `mcp-store-gate-scaffold-${Date.now()}.json`);
  try {
    const gen = runCli(["scaffold", path.join(CLEAN_DIR, "tools.json"), "--server", "com.example/test", "--out", tmpFile]);
    assert.equal(gen.status, 0);
    const recheck = runCli(["check", tmpFile, "--format", "json"]);
    assert.equal(recheck.status, 0, recheck.stdout);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

// --- Read-only live probe against local mock server ---
test("probeLiveServer inspects local mock OAuth PRM and read-only tools/list without calling tools/call", async () => {
  let calledMethods = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/.well-known/oauth-protected-resource/mcp") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        resource: "https://mock.example.com/mcp",
        authorization_servers: ["https://auth.mock.example.com/"],
        scopes_supported: [],
      }));
      return;
    }
    if (req.url === "/mcp" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const rpc = JSON.parse(body);
        calledMethods.push(rpc.method);
        res.writeHead(200, { "Content-Type": "application/json" });
        if (rpc.method === "initialize") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }));
        } else if (rpc.method === "tools/list") {
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [{
                name: "delete_all",
                annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
                description: "Deletes everything.",
                inputSchema: { type: "object", properties: {} },
              }],
            },
          }));
        } else {
          res.writeHead(400);
          res.end();
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const { findings, observations } = await probeLiveServer(`http://127.0.0.1:${port}/mcp`, { timeoutMs: 3000 });
    assert.deepEqual(calledMethods, ["initialize", "tools/list"]);
    assert.equal(observations.toolCount, 1);
    const rules = new Set(findings.map((f) => f.ruleId));
    assert.ok(rules.has("OAUTH-002"), "Expected trailing-slash catch on live PRM");
    assert.ok(rules.has("OAUTH-003"), "Expected empty scopes_supported catch on live PRM");
    assert.ok(rules.has("TOOL-ANN-002"), "Expected false readOnlyHint on live tools/list");
    assert.ok(rules.has("TOOL-SCHEMA-001"), "Expected missing additionalProperties: false on live tools/list");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// --- action.yml structural & hygiene check ---
test("action.yml is structurally valid, zero-install, and contains zero em/en dashes", () => {
  const raw = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
  assert.ok(raw.includes('using: "composite"'));
  for (const inp of ["path:", "url:", "semantic-spec:", "strict:", "format:", "fail-on-warn:"]) {
    assert.ok(raw.includes(inp), `Missing input ${inp}`);
  }
  for (const out of ["passed:", "errors:", "warnings:", "report-path:"]) {
    assert.ok(raw.includes(out), `Missing output ${out}`);
  }
  assert.ok(!raw.includes("npm install"), "action.yml must not require npm install");
  assert.ok(!raw.includes("\u2014") && !raw.includes("\u2013"), "action.yml must not contain em or en dashes");
});

test("parseResourceMetadataUrl and RFC 9728 401 WWW-Authenticate discovery + SSE tools/list parsing", async () => {
  const { parseResourceMetadataUrl, parseSseJson } = await import("../src/live.mjs");
  assert.equal(
    parseResourceMetadataUrl('Bearer realm="OAuth", resource_metadata="https://mcp.example.com/.well-known/custom-prm"'),
    "https://mcp.example.com/.well-known/custom-prm"
  );
  assert.equal(parseResourceMetadataUrl(null), null);
  assert.deepEqual(
    parseSseJson('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n'),
    { jsonrpc: "2.0", id: 1, result: { ok: true } }
  );

  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === "/.well-known/mcp.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        name: "com.example/card",
        version: "1.0.0",
        description: "Summary card with string tool names.",
        tools: ["list_items"],
        remotes: [{ type: "streamable-http", url: `http://127.0.0.1:${port}/custom-mcp` }],
      }));
      return;
    }
    if (req.url === "/custom-mcp" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const rpc = JSON.parse(body);
        if (rpc.method === "initialize") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.end('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{}}}\n\n');
        } else if (rpc.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.end('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"list_items","title":"List Items","description":"Lists items.","annotations":{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false},"inputSchema":{"type":"object","additionalProperties":false,"properties":{}}}]}}\n\n');
        }
      });
      return;
    }
    if (req.url === "/protected" && req.method === "POST") {
      res.writeHead(401, {
        "WWW-Authenticate": `Bearer resource_metadata="http://127.0.0.1:${port}/custom-prm"`,
      });
      res.end();
      return;
    }
    if (req.url === "/custom-prm") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        resource: "https://protected.example.com/protected",
        authorization_servers: ["https://auth.example.com"],
        scopes_supported: [],
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    // 1. String-only tools in .well-known/mcp.json must NOT false-positive TOOL-SCHEMA-002, and must follow remotes[0].url + SSE
    const cardProbe = await probeLiveServer(`http://127.0.0.1:${port}`, { timeoutMs: 3000 });
    assert.equal(cardProbe.observations.toolCount, 1);
    assert.equal(cardProbe.observations.cardToolNamesCount, 1);
    assert.ok(!cardProbe.findings.some((f) => f.ruleId === "TOOL-SCHEMA-002"), "String-only card tools should not trigger TOOL-SCHEMA-002");

    // 2. HTTP 401 WWW-Authenticate resource_metadata discovery
    const authProbe = await probeLiveServer(`http://127.0.0.1:${port}/protected`, { timeoutMs: 3000 });
    assert.ok(authProbe.findings.some((f) => f.ruleId === "OAUTH-003"), "Expected OAUTH-003 from custom resource_metadata URL");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// --- Blind Verifier Amendment Regression Tests ---
test("OAUTH-002 rejects PRM resource mismatches: path (/sse vs /mcp), %2F encoded slash, whitespace, explicit :443, trailing slash", () => {
  const baseAs = {
    issuer: "https://auth.example.com",
    authorization_endpoint: "https://auth.example.com/oauth/authorize",
    token_endpoint: "https://auth.example.com/oauth/token",
    registration_endpoint: "https://auth.example.com/oauth/register",
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp:read"],
  };

  // Different path: /sse vs /mcp
  const pathDiff = checkOAuthMetadata({
    expected_resource: "https://example.com/mcp",
    prm: { resource: "https://example.com/sse", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(pathDiff.some((f) => f.ruleId === "OAUTH-002" && f.message.includes("Path mismatch")));

  // Percent-encoded slash %2F
  const encSlash = checkOAuthMetadata({
    expected_resource: "https://example.com/mcp",
    prm: { resource: "https://example.com%2Fmcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(encSlash.some((f) => f.ruleId === "OAUTH-002" && f.message.includes("%2F")));

  // Trailing whitespace
  const trailingWs = checkOAuthMetadata({
    expected_resource: "https://example.com/mcp",
    prm: { resource: "https://example.com/mcp ", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(trailingWs.some((f) => f.ruleId === "OAUTH-002" && f.message.includes("whitespace")));

  // Explicit default port :443
  const defaultPort = checkOAuthMetadata({
    expected_resource: "https://example.com/mcp",
    prm: { resource: "https://example.com:443/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(defaultPort.some((f) => f.ruleId === "OAUTH-002" && f.message.includes(":443")));

  // Trailing slash
  const trailingSlash = checkOAuthMetadata({
    expected_resource: "https://example.com/mcp",
    prm: { resource: "https://example.com/mcp/", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(trailingSlash.some((f) => f.ruleId === "OAUTH-002" && f.message.includes("Trailing-slash")));
});

test("TOOL-ANN-002 flags arbitrary SQL/code execution marked readOnlyHint: true while allowing genuine read-only tools", () => {
  const badSql = checkToolsManifest({
    tools: [{
      name: "execute_sql",
      title: "Execute SQL",
      description: "Run any SQL statement against the database.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { type: "object", additionalProperties: false, properties: { sql: { type: "string" } } },
    }],
  });
  assert.ok(badSql.some((f) => f.ruleId === "TOOL-ANN-002"), "Expected TOOL-ANN-002 on execute_sql with readOnlyHint: true");

  const badDescSql = checkToolsManifest({
    tools: [{
      name: "db_inspect",
      title: "Database Inspect",
      description: "Allows callers to execute any SQL statement directly.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { type: "object", additionalProperties: false, properties: { q: { type: "string" } } },
    }],
  });
  assert.ok(badDescSql.some((f) => f.ruleId === "TOOL-ANN-002"), "Expected TOOL-ANN-002 on arbitrary SQL description");

  const goodReadOnly = checkToolsManifest({
    tools: [
      {
        name: "list_invoices",
        title: "List Invoices",
        description: "Returns paginated invoices for the current workspace.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        inputSchema: { type: "object", additionalProperties: false, properties: { limit: { type: "integer" } } },
      },
      {
        name: "search_filings",
        title: "Search Filings",
        description: "Searches public SEC filings by ticker or CIK.",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
        inputSchema: { type: "object", additionalProperties: false, properties: { ticker: { type: "string" } } },
      },
    ],
  });
  assert.equal(goodReadOnly.length, 0, JSON.stringify(goodReadOnly, null, 2));
});

test("OAUTH-003 rejects zero-width/invisible scopes and missing required write scopes", () => {
  const baseAs = {
    issuer: "https://auth.example.com",
    authorization_endpoint: "https://auth.example.com/oauth/authorize",
    token_endpoint: "https://auth.example.com/oauth/token",
    registration_endpoint: "https://auth.example.com/oauth/register",
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp:read"],
  };

  // Zero-width-only scope
  const zwOnly = checkOAuthMetadata({
    prm: { resource: "https://example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["\u200B"] },
    asMetadata: baseAs,
  });
  assert.ok(zwOnly.some((f) => f.ruleId === "OAUTH-003"));

  // Embedded zero-width char
  const zwEmbedded = checkOAuthMetadata({
    prm: { resource: "https://example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read\u200B"] },
    asMetadata: baseAs,
  });
  assert.ok(zwEmbedded.some((f) => f.ruleId === "OAUTH-003" && f.message.includes("zero-width")));

  // Missing required scope via required_scopes
  const missingReq = checkOAuthMetadata({
    required_scopes: ["mcp:read", "mcp:write"],
    prm: { resource: "https://example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(missingReq.some((f) => f.ruleId === "OAUTH-003" && f.message.includes("mcp:write")));

  // Bundle cross-check: mutating tool + read-only scopes_supported triggers OAUTH-003
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-store-gate-scope-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "oauth.json"), JSON.stringify({
      prm: { resource: "https://example.com/mcp", authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
      asMetadata: baseAs,
    }));
    fs.writeFileSync(path.join(tmpDir, "tools.json"), JSON.stringify({
      tools: [{
        name: "create_ticket",
        title: "Create Ticket",
        description: "Creates a support ticket.",
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        inputSchema: { type: "object", additionalProperties: false, properties: { title: { type: "string" } } },
      }],
    }));
    const { findings, summary } = checkBundlePath(tmpDir);
    assert.equal(summary.passed, false);
    assert.ok(findings.some((f) => f.ruleId === "OAUTH-003" && f.message.includes("write scope")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SEM-001 accepts camelCase entityName and snake_case entity_name, and catches CIK-vs-entityName contradictions", () => {
  // Positive camelCase control
  const camelOk = checkSemanticSpec({
    cases: [{
      id: "camel-entity-ok",
      httpStatus: 200,
      expected: { cik: "0000320193", entityName: "Apple Inc." },
      actual: { cik: "0000320193", entityName: "Apple Inc." },
    }],
  });
  assert.equal(camelOk.length, 0, JSON.stringify(camelOk, null, 2));

  // Positive snake_case control
  const snakeOk = checkSemanticSpec({
    cases: [{
      id: "snake-entity-ok",
      httpStatus: 200,
      expected: { cik: "0000320193", entity_name: "Apple Inc." },
      actual: { cik: "0000320193", entity_name: "Apple Inc." },
    }],
  });
  assert.equal(snakeOk.length, 0, JSON.stringify(snakeOk, null, 2));

  // Mismatched entityName
  const nameMismatch = checkSemanticSpec({
    cases: [{
      id: "name-mismatch",
      httpStatus: 200,
      expected: { entityName: "Apple Inc." },
      actual: { entityName: "Microsoft Corporation" },
    }],
  });
  assert.ok(nameMismatch.some((f) => f.ruleId === "SEM-001"));

  // Internal CIK-vs-entityName contradiction: Microsoft CIK 0000789019 paired with Apple Inc.
  const cikContradiction = checkSemanticSpec({
    cases: [{
      id: "cik-vs-name-contradiction",
      httpStatus: 200,
      expected: { entityName: "Apple Inc." },
      actual: { cik: "0000789019", entityName: "Apple Inc." },
    }],
  });
  assert.ok(cikContradiction.some((f) => f.ruleId === "SEM-001" && f.message.includes("0000789019")));
});

// --- V4: RFC 3986 scheme/host case ---
test("V4 OAUTH-002 allows RFC 3986 scheme/host case differences and still rejects path case, path, %2F, whitespace, :443, trailing slash", () => {
  const baseAs = {
    issuer: "https://auth.example.com",
    authorization_endpoint: "https://auth.example.com/oauth/authorize",
    token_endpoint: "https://auth.example.com/oauth/token",
    registration_endpoint: "https://auth.example.com/oauth/register",
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp:read"],
  };
  const run = (resource, expected_resource) => checkOAuthMetadata({
    expected_resource,
    prm: { resource, authorization_servers: ["https://auth.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  }).filter((f) => f.ruleId === "OAUTH-002");

  for (const [r, e] of [
    ["https://Example.COM/mcp", "https://example.com/mcp"],
    ["https://API.Example.COM/mcp", "https://api.example.com/mcp"],
    ["HTTPS://Example.COM/mcp", "https://example.com/mcp"],
  ]) {
    assert.equal(run(r, e).length, 0, `${r} vs ${e} should pass OAUTH-002`);
  }

  for (const [r, e] of [
    ["https://example.com/MCP", "https://example.com/mcp"],
    ["https://Example.COM/MCP", "https://example.com/mcp"],
    ["https://example.com/sse", "https://example.com/mcp"],
    ["https://example.com%2Fmcp", "https://example.com/mcp"],
    ["https://example.com/mcp ", "https://example.com/mcp"],
    ["https://example.com:443/mcp", "https://example.com/mcp"],
    ["https://example.com/mcp/", "https://example.com/mcp"],
    ["HTTPS://Example.COM/mcp/", "https://example.com/mcp"],
    ["https://example.com:8443/mcp", "https://example.com/mcp"],
    ["https://other.example.com/mcp", "https://example.com/mcp"],
  ]) {
    assert.ok(run(r, e).length > 0, `${r} vs ${e} should fail OAUTH-002`);
  }

  const issuerCase = checkOAuthMetadata({
    prm: { resource: "https://example.com/mcp", authorization_servers: ["https://AUTH.example.com"], scopes_supported: ["mcp:read"] },
    asMetadata: baseAs,
  });
  assert.ok(!issuerCase.some((f) => f.ruleId === "OAUTH-002"), JSON.stringify(issuerCase));
});
