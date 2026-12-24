import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  VERSION,
  checkBundlePath,
  formatSarif,
  SARIF_RULE_CATALOG,
  generateOidcScaffold,
} from "../src/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "bin", "mcp-store-gate.mjs");
const CLEAN_DIR = path.join(ROOT, "fixtures", "clean");
const NEG_DIR = path.join(ROOT, "fixtures", "negative");
const GUIDES = "https://storegate-live-api-production.up.railway.app/guides";

function runCli(args, opts = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      cwd: opts.cwd || ROOT,
      env: { ...process.env, GITHUB_ACTIONS: "false" },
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

function runCliAsync(args) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { encoding: "utf8", cwd: ROOT, env: { ...process.env, GITHUB_ACTIONS: "false" } },
      (err, stdout, stderr) => {
        resolve({ status: err ? (err.code ?? 1) : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
      }
    );
  });
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function assertRelativeUri(uri) {
  assert.equal(typeof uri, "string");
  assert.ok(uri.length > 0, "uri must be non-empty");
  assert.ok(!uri.startsWith("/"), `uri must be relative, got ${uri}`);
  assert.ok(!/^[a-z][a-z0-9+.-]*:\/\//i.test(uri), `uri must not be a URL, got ${uri}`);
  assert.ok(!uri.includes("#"), `uri must not carry a fragment, got ${uri}`);
}

function assertSarifShape(sarif) {
  assert.equal(sarif.$schema, "https://json.schemastore.org/sarif-2.1.0.json");
  assert.equal(sarif.version, "2.1.0");
  assert.ok(Array.isArray(sarif.runs) && sarif.runs.length === 1);
  const run = sarif.runs[0];
  const driver = run.tool.driver;
  assert.equal(driver.name, "mcp-store-gate");
  assert.equal(driver.version, "1.0.0");
  assert.equal(driver.informationUri, "https://github.com/epistemedeus/mcp-store-gate");
  assert.ok(Array.isArray(driver.rules) && driver.rules.length >= 40);
  assert.ok(Array.isArray(run.results));
  for (const r of run.results) {
    assert.ok(["error", "warning", "note"].includes(r.level), `bad level ${r.level}`);
    assert.equal(typeof r.message?.text, "string");
    assert.ok(Array.isArray(r.locations) && r.locations.length >= 1, "locations required");
    const phys = r.locations[0].physicalLocation;
    assertRelativeUri(phys.artifactLocation.uri);
    assert.equal(phys.region.startLine, 1);
    assert.match(r.partialFingerprints.primaryLocationLineHash, /^[0-9a-f]{16,}$/);
    assert.equal(driver.rules[r.ruleIndex].id, r.ruleId, "ruleIndex must point at the matching rule");
  }
  return run;
}

// --- Version ---
test("v1.0.0: CLI --version returns 1.0.0", () => {
  assert.equal(VERSION, "1.0.0");
  const ver = runCli(["--version"]);
  assert.equal(ver.status, 0);
  assert.equal(ver.stdout.trim(), "mcp-store-gate 1.0.0");
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version, "1.0.0");
});

// --- SARIF ---
test("SARIF: top-level schema, driver metadata, and library export", () => {
  const sarif = JSON.parse(formatSarif(checkBundlePath(CLEAN_DIR)));
  assertSarifShape(sarif);
});

test("SARIF: every catalog rule has helpUri under the guides base, level, tags, precision, and numeric security-severity", () => {
  const ids = new Set();
  for (const rule of SARIF_RULE_CATALOG) {
    assert.ok(!ids.has(rule.id), `duplicate rule ${rule.id}`);
    ids.add(rule.id);
    assert.match(rule.name, /^[A-Z][A-Za-z0-9]+$/, `${rule.id} name must be PascalCase`);
    assert.ok(rule.shortDescription.text.length > 0);
    assert.ok(rule.fullDescription.text.length > 0);
    assert.ok(rule.helpUri === GUIDES || rule.helpUri.startsWith(GUIDES + "/"), `${rule.id} helpUri ${rule.helpUri}`);
    assert.ok(["error", "warning", "note"].includes(rule.defaultConfiguration.level));
    assert.ok(rule.properties.tags.includes("security") && rule.properties.tags.includes("mcp"));
    assert.ok(["high", "very-high", "medium"].includes(rule.properties.precision));
    const sev = rule.properties["security-severity"];
    assert.equal(typeof sev, "string");
    assert.match(sev, /^\d{1,2}\.\d$/);
    assert.ok(Number(sev) >= 0 && Number(sev) <= 10);
  }
});

test("SARIF: rule catalog covers OAUTH, TOOL, REG, EVAL, SEM, and LIVE families", () => {
  const ids = new Set(SARIF_RULE_CATALOG.map((r) => r.id));
  const expected = [
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => `OAUTH-00${n}`),
    "TOOL-ANN-001", "TOOL-ANN-002", "TOOL-ANN-003", "TOOL-ANN-004",
    "TOOL-TITLE-001", "TOOL-TITLE-002", "TOOL-TITLE-003", "TOOL-PROMPT-001",
    "TOOL-MEGA-001", "TOOL-MEGA-002", "TOOL-MEGA-003",
    "TOOL-SCHEMA-001", "TOOL-SCHEMA-002",
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => `REG-00${n}`),
    ...[1, 2, 3, 4, 5].map((n) => `EVAL-00${n}`),
    "SEM-000", "SEM-001", "SEM-002", "SEM-003", "SEM-004",
    "LIVE-001", "LIVE-002", "LIVE-003",
  ];
  for (const id of expected) assert.ok(ids.has(id), `catalog missing ${id}`);
});

test("SARIF: security-severity mapping puts critical OAuth, prompt steering, readOnlyHint, and CIK rules at 8.8", () => {
  const byId = Object.fromEntries(SARIF_RULE_CATALOG.map((r) => [r.id, r]));
  for (const id of ["OAUTH-002", "OAUTH-003", "TOOL-PROMPT-001", "TOOL-ANN-002", "SEM-001"]) {
    assert.equal(byId[id].properties["security-severity"], "8.8", id);
  }
  assert.equal(byId["TOOL-SCHEMA-001"].properties["security-severity"], "7.5");
  assert.equal(byId["REG-002"].properties["security-severity"], "5.5");
  assert.equal(byId["TOOL-ANN-004"].properties["security-severity"], "3.5");
  assert.equal(byId["TOOL-ANN-004"].defaultConfiguration.level, "warning");
  assert.equal(byId["LIVE-002"].properties["security-severity"], "1.0");
  assert.equal(byId["LIVE-002"].defaultConfiguration.level, "note");
  assert.equal(byId["OAUTH-002"].helpUri, GUIDES + "/fixing-oauth-2-1-prm-trailing-slash-mismatches-oauth-002");
  assert.equal(byId["SEM-001"].helpUri, GUIDES + "/http-200-silent-failures-ai-agents-wrong-company");
});

test("SARIF: failing negative fixtures produce non-empty results with relative locations and fingerprints", () => {
  for (const f of ["oauth-bad.json", "tools-bad.json", "semantic-bad.json", "server-oversized.json", "evals-short.json"]) {
    const res = runCli(["check", path.join("fixtures", "negative", f), "--format", "sarif"]);
    assert.equal(res.status, 1, f);
    const run = assertSarifShape(JSON.parse(res.stdout));
    assert.ok(run.results.length > 0, `${f} should have results`);
  }
  const tools = JSON.parse(runCli(["check", path.join(NEG_DIR, "tools-bad.json"), "--format", "sarif"]).stdout);
  const warn = tools.runs[0].results.find((r) => r.ruleId === "TOOL-ANN-004");
  assert.equal(warn.level, "warning");
});

test("SARIF: clean fixtures produce results [] and exit 0", () => {
  const res = runCli(["check", "fixtures/clean", "--format", "sarif"]);
  assert.equal(res.status, 0);
  const run = assertSarifShape(JSON.parse(res.stdout));
  assert.deepEqual(run.results, []);
});

test("SARIF: partialFingerprints are stable across runs and distinct per finding", () => {
  const a = JSON.parse(runCli(["check", "fixtures/negative/semantic-bad.json", "--format", "sarif"]).stdout);
  const b = JSON.parse(runCli(["check", "fixtures/negative/semantic-bad.json", "--format", "sarif"]).stdout);
  const fa = a.runs[0].results.map((r) => r.partialFingerprints.primaryLocationLineHash);
  const fb = b.runs[0].results.map((r) => r.partialFingerprints.primaryLocationLineHash);
  assert.deepEqual(fa, fb);
  assert.equal(new Set(fa).size, fa.length);
});

test("SARIF: --sarif-file writes SARIF to disk (creating parent dirs) while stdout keeps text or json", () => {
  const dir = tmpDir("msg-sarif-");
  const out = path.join(dir, "nested", "deep", "results.sarif");
  const text = runCli(["check", "fixtures/negative/oauth-bad.json", "--sarif-file", out]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /OAUTH-002/);
  assert.ok(!text.stdout.trim().startsWith("{"), "stdout should stay text");
  const run = assertSarifShape(JSON.parse(fs.readFileSync(out, "utf8")));
  assert.ok(run.results.some((r) => r.ruleId === "OAUTH-002"));

  const out2 = path.join(dir, "json.sarif");
  const json = runCli(["check", "fixtures/clean", "--format", "json", "--sarif-file", out2]);
  assert.equal(json.status, 0);
  assert.equal(JSON.parse(json.stdout).tool, "mcp-store-gate");
  assert.deepEqual(assertSarifShape(JSON.parse(fs.readFileSync(out2, "utf8"))).results, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("SARIF: semantic subcommand supports --format sarif and --sarif-file", () => {
  const bad = runCli(["semantic", "fixtures/negative/semantic-bad.json", "--format", "sarif"]);
  assert.equal(bad.status, 1);
  const run = assertSarifShape(JSON.parse(bad.stdout));
  assert.ok(run.results.some((r) => r.ruleId === "SEM-001"));
  assert.ok(run.results.every((r) => r.locations[0].physicalLocation.artifactLocation.uri === "fixtures/negative/semantic-bad.json"));

  const dir = tmpDir("msg-sem-");
  const out = path.join(dir, "sem.sarif");
  const clean = runCli(["semantic", "fixtures/clean/semantic.json", "--sarif-file", out]);
  assert.equal(clean.status, 0);
  assertSarifShape(JSON.parse(fs.readFileSync(out, "utf8")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("SARIF: live subcommand on local mock server emits SARIF with mcp-server.json fallback location", async () => {
  let port = 0;
  const server = http.createServer((req, res) => {
    if (req.url === "/.well-known/oauth-protected-resource/mcp" || req.url === "/.well-known/oauth-protected-resource") {
      res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
      res.end(JSON.stringify({
        resource: `http://127.0.0.1:${port}/mcp/`,
        authorization_servers: [`http://127.0.0.1:${port}`],
        scopes_supported: ["mcp:read"],
      }));
      return;
    }
    if (req.method === "POST" && req.url === "/mcp") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const rpc = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
        if (rpc.method === "initialize") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1.0.0" } } }));
          return;
        }
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
      });
      return;
    }
    res.writeHead(404, { Connection: "close" });
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  try {
    const url = `http://127.0.0.1:${port}/mcp`;
    const res = await runCliAsync(["live", url, "--format", "sarif"]);
    assert.equal(res.status, 1);
    const run = assertSarifShape(JSON.parse(res.stdout));
    assert.ok(run.results.some((r) => r.ruleId === "OAUTH-002"));
    assert.ok(run.results.every((r) => r.locations[0].physicalLocation.artifactLocation.uri === "mcp-server.json"));

    const dir = tmpDir("msg-live-");
    const out = path.join(dir, "live", "live.sarif");
    const both = await runCliAsync(["live", url, "--format", "json", "--sarif-file", out]);
    assert.equal(both.status, 1);
    assert.equal(JSON.parse(both.stdout).tool, "mcp-store-gate");
    assertSarifShape(JSON.parse(fs.readFileSync(out, "utf8")));
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    server.close();
  }
});

test("SARIF: unsupported format is rejected with exit 2", () => {
  const res = runCli(["check", "fixtures/clean", "--format", "xml"]);
  assert.equal(res.status, 2);
  const missing = runCli(["check", "fixtures/clean", "--sarif-file"]);
  assert.equal(missing.status, 2);
});

// --- init-oidc ---
const NS = "io.github.epistemedeus/storegate-live";
const MCP_URL = "https://storegate-live-api-production.up.railway.app/mcp";

test("init-oidc: generates server.json on the 2025-12-11 schema that passes check with 0 errors and 0 warnings", () => {
  const dir = tmpDir("msg-oidc-");
  const res = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir]);
  assert.equal(res.status, 0, res.stderr);
  const file = path.join(dir, "server.json");
  const sj = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(sj.$schema, "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
  assert.equal(sj.name, NS);
  assert.equal(sj.title, "Storegate Live");
  assert.equal(sj.version, "0.1.0");
  assert.deepEqual(sj.repository, { url: "https://github.com/epistemedeus/storegate-live", source: "github" });
  assert.deepEqual(sj.remotes, [{ type: "streamable-http", url: MCP_URL }]);
  assert.ok(sj.description.length <= 100);
  assert.ok(fs.statSync(file).size < 4096);
  const check = runCli(["check", file, "--format", "json", "--fail-on-warn"]);
  assert.equal(check.status, 0, check.stdout);
  const summary = JSON.parse(check.stdout).summary;
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init-oidc: honors --version, --title, and --description", () => {
  const dir = tmpDir("msg-oidc-");
  const res = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir, "--version", "1.4.2", "--title", "StoreGate Live API", "--description", "Pre-submission checks for MCP servers."]);
  assert.equal(res.status, 0, res.stderr);
  const sj = JSON.parse(fs.readFileSync(path.join(dir, "server.json"), "utf8"));
  assert.equal(sj.version, "1.4.2");
  assert.equal(sj.title, "StoreGate Live API");
  assert.equal(sj.description, "Pre-submission checks for MCP servers.");
  const bad = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", tmpDir("msg-oidc-"), "--version", "latest"]);
  assert.equal(bad.status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init-oidc: generates publish-mcp-registry.yml with OIDC permissions and mcp-publisher login github-oidc", () => {
  const dir = tmpDir("msg-oidc-");
  const res = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir]);
  assert.equal(res.status, 0, res.stderr);
  const yml = fs.readFileSync(path.join(dir, ".github", "workflows", "publish-mcp-registry.yml"), "utf8");
  assert.match(yml, /release:\n\s+types: \[published\]/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /permissions:\n\s+id-token: write\n\s+contents: read/);
  assert.match(yml, /mcp-store-gate check server\.json/);
  assert.match(yml, /mcp-publisher_linux_amd64\.tar\.gz/);
  assert.match(yml, /mcp-publisher login github-oidc/);
  assert.match(yml, /run: mcp-publisher publish/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init-oidc: rejects bad --namespace and non-https or non-canonical --mcp-url with exit 2", () => {
  const dir = tmpDir("msg-oidc-");
  const cases = [
    ["--namespace", "epistemedeus/storegate-live", "--mcp-url", MCP_URL],
    ["--namespace", "io.github.epistemedeus/StoreGate", "--mcp-url", MCP_URL],
    ["--namespace", NS, "--mcp-url", "http://storegate.example.com/mcp"],
    ["--namespace", NS, "--mcp-url", "https://storegate.example.com:443/mcp"],
    ["--namespace", NS, "--mcp-url", "https://storegate.example.com%2Fmcp"],
    ["--namespace", NS, "--mcp-url", " https://storegate.example.com/mcp"],
    ["--namespace", NS],
    ["--mcp-url", MCP_URL],
  ];
  for (const c of cases) {
    const res = runCli(["init-oidc", ...c, "--dir", dir]);
    assert.equal(res.status, 2, c.join(" "));
    assert.match(res.stderr, /Error:/);
  }
  assert.ok(!fs.existsSync(path.join(dir, "server.json")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init-oidc: refuses to overwrite existing files unless --force", () => {
  const dir = tmpDir("msg-oidc-");
  assert.equal(runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir]).status, 0);
  const again = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir, "--version", "2.0.0"]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /--force/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "server.json"), "utf8")).version, "0.1.0");
  const forced = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir, "--version", "2.0.0", "--force"]);
  assert.equal(forced.status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "server.json"), "utf8")).version, "2.0.0");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init-oidc: --dry-run --format json prints both files without writing", () => {
  const dir = tmpDir("msg-oidc-");
  const res = runCli(["init-oidc", "--namespace", NS, "--mcp-url", MCP_URL, "--dir", dir, "--dry-run", "--format", "json"]);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.written, false);
  assert.equal(out.dryRun, true);
  assert.deepEqual(out.files.map((f) => f.path), ["server.json", ".github/workflows/publish-mcp-registry.yml"]);
  assert.equal(JSON.parse(out.files[0].content).name, NS);
  assert.ok(!fs.existsSync(path.join(dir, "server.json")));
  assert.ok(!fs.existsSync(path.join(dir, ".github")));
  const lib = generateOidcScaffold({ namespace: NS, mcpUrl: MCP_URL, dir, dryRun: true });
  assert.equal(lib.ok, true);
  assert.equal(lib.written, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- action.yml ---
test("action.yml: declares sarif-file input and output and wires --sarif-file", () => {
  const yml = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
  const inputs = yml.slice(yml.indexOf("\ninputs:"), yml.indexOf("\noutputs:"));
  const outputs = yml.slice(yml.indexOf("\noutputs:"), yml.indexOf("\nruns:"));
  assert.match(inputs, /\n  sarif-file:\n/);
  assert.match(inputs, /github\/codeql-action\/upload-sarif@v3/);
  assert.match(outputs, /\n  sarif-file:\n\s+description:/);
  assert.match(outputs, /steps\.gate\.outputs\.sarif-file/);
  assert.match(yml, /INPUT_SARIF_FILE: \$\{\{ inputs\.sarif-file \}\}/);
  assert.match(yml, /sarif_args=\(--sarif-file /);
  assert.match(yml, /echo "sarif-file=\$SARIF_OUT" >> "\$GITHUB_OUTPUT"/);
});

test("action.yml: run step writes merged SARIF and outputs even when the gate fails", () => {
  const yml = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
  const script = yml.slice(yml.indexOf("      run: |") + "      run: |".length).split("\n").map((l) => l.replace(/^        /, "")).join("\n");
  const dir = tmpDir("msg-action-");
  const scriptPath = path.join(dir, "run.sh");
  fs.writeFileSync(scriptPath, script);
  const ghOut = path.join(dir, "gh-output.txt");
  fs.writeFileSync(ghOut, "");
  const sarifOut = path.join(dir, "sarif", "mcp-store-gate.sarif");
  let status = 0;
  try {
    execFileSync("bash", [scriptPath], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        RUNNER_TEMP: path.join(dir, "runner"),
        GITHUB_OUTPUT: ghOut,
        ACTION_PATH: ROOT,
        INPUT_PATH: "fixtures/negative/tools-bad.json",
        INPUT_URL: "",
        INPUT_SEMANTIC_SPEC: "fixtures/negative/semantic-bad.json",
        INPUT_STRICT: "false",
        INPUT_FAIL_ON_WARN: "false",
        INPUT_FORMAT: "json",
        INPUT_SARIF_FILE: sarifOut,
      },
    });
  } catch (err) {
    status = err.status ?? 1;
  }
  assert.equal(status, 1);
  const outputs = Object.fromEntries(fs.readFileSync(ghOut, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
  assert.equal(outputs.passed, "false");
  assert.equal(outputs["sarif-file"], sarifOut);
  const run = assertSarifShape(JSON.parse(fs.readFileSync(sarifOut, "utf8")));
  assert.ok(run.results.some((r) => r.ruleId.startsWith("TOOL-")));
  assert.ok(run.results.some((r) => r.ruleId.startsWith("SEM-")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("v1.0.0: zero runtime dependencies and no em or en dashes in shipped sources", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.deepEqual(pkg.dependencies ?? {}, {});
  const files = ["README.md", "action.yml", "bin/mcp-store-gate.mjs", "src/sarif.mjs", "src/init-oidc.mjs"];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.ok(!/[\u2013\u2014]/.test(text), `${f} contains an em or en dash`);
  }
});
