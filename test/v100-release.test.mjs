import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "bin", "mcp-store-gate.mjs");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const DASHES = /[\u2013\u2014]/;

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, GITHUB_ACTIONS: "false" },
  });
}

test("v1.0.0: package.json carries npm publication metadata", () => {
  assert.equal(pkg.name, "mcp-store-gate");
  assert.equal(pkg.version, "1.0.0");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.engines?.node, ">=22");
  assert.equal(pkg.bin?.["mcp-store-gate"], "bin/mcp-store-gate.mjs");
  assert.equal(pkg.repository?.url, "git+https://github.com/epistemedeus/mcp-store-gate.git");
  assert.equal(pkg.homepage, "https://storegate-live-api-production.up.railway.app");
  assert.equal(pkg.bugs?.url, "https://github.com/epistemedeus/mcp-store-gate/issues");
  for (const k of ["mcp", "model-context-protocol", "claude", "chatgpt", "oauth", "sarif", "github-action", "linter", "security", "oidc", "mcp-registry"]) {
    assert.ok(pkg.keywords.includes(k), `missing keyword ${k}`);
  }
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.peerDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
});

test("v1.0.0: files whitelist ships only runtime and Marketplace files", () => {
  assert.deepEqual([...pkg.files].sort(), ["LICENSE", "README.md", "action.yml", "bin/", "src/"]);
  assert.ok(fs.existsSync(path.join(ROOT, "LICENSE")));
  assert.match(fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8"), /^MIT License\n\nCopyright \(c\) 2026 Epistemedeus \/ Pilot/);
});

test("v1.0.0: package exports resolve and expose the public API", async () => {
  assert.deepEqual(Object.keys(pkg.exports).sort(), [".", "./init-oidc", "./package.json", "./patch", "./sarif"]);
  const root = await import("mcp-store-gate");
  for (const fn of ["checkBundlePath", "probeLiveServer", "generateRemediationPatches", "evaluateClientMatrix", "formatSarif", "generateOidcScaffold", "generateEvalScaffold", "checkSemanticSpec"]) {
    assert.equal(typeof root[fn], "function", `missing export ${fn}`);
  }
  assert.equal(root.VERSION, "1.0.0");
  const patch = await import("mcp-store-gate/patch");
  assert.equal(typeof patch.generateRemediationPatches, "function");
  const sarif = await import("mcp-store-gate/sarif");
  assert.equal(typeof sarif.formatSarif, "function");
  const oidc = await import("mcp-store-gate/init-oidc");
  assert.equal(typeof oidc.generateOidcScaffold, "function");
  const meta = await import("mcp-store-gate/package.json", { with: { type: "json" } });
  assert.equal(meta.default.version, "1.0.0");
});

test("v1.0.0: CLI --version prints 1.0.0 and VERSION is read from package.json", async () => {
  const ver = runCli(["--version"]);
  assert.equal(ver.status, 0);
  assert.equal(ver.stdout.trim(), "mcp-store-gate 1.0.0");
  const { VERSION } = await import(pathToFileURL(path.join(ROOT, "src", "version.mjs")).href);
  assert.equal(VERSION, pkg.version);
  const help = runCli(["--help"]);
  assert.match(help.stdout, /mcp-store-gate v1\.0\.0/);
});

test("v1.0.0: SARIF driver.version is 1.0.0", () => {
  const res = runCli(["check", path.join("fixtures", "negative", "tools-bad.json"), "--format", "sarif"]);
  const sarif = JSON.parse(res.stdout);
  assert.equal(sarif.runs[0].tool.driver.name, "mcp-store-gate");
  assert.equal(sarif.runs[0].tool.driver.version, "1.0.0");
  assert.equal(sarif.runs[0].tool.driver.semanticVersion, "1.0.0");
  const json = runCli(["check", path.join("fixtures", "clean"), "--format", "json"]);
  assert.equal(JSON.parse(json.stdout).version, "1.0.0");
});

test("v1.0.0: action.yml is Marketplace ready", () => {
  const raw = fs.readFileSync(path.join(ROOT, "action.yml"), "utf8");
  assert.match(raw, /^name: "MCP Store Gate"$/m);
  assert.match(raw, /^description: ".+"$/m);
  assert.match(raw, /^branding:\n  icon: "shield"\n  color: "green"$/m);
  assert.match(raw, /^  sarif-file:$/m);
  assert.match(raw, /^runs:\n  using: "composite"$/m);
  assert.ok(raw.includes("ACTION_PATH: ${{ github.action_path }}"));
  assert.ok(raw.includes('node "$ACTION_PATH/bin/mcp-store-gate.mjs"'));
  assert.ok(!raw.includes("0.4.0"));
});

test("v1.0.0: README carries the required release elements", () => {
  const raw = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  for (const needle of [
    "npx mcp-store-gate live https://your-server.example.com/mcp",
    "uses: epistemedeus/mcp-store-gate@v1",
    "sarif-file: storegate.sarif",
    "github/codeql-action/upload-sarif@v3",
    "npx mcp-store-gate init-oidc --namespace io.github.<owner>/<slug> --mcp-url https://your-server.example.com/mcp",
    "493 / 1,000 (49.3%)",
    "11,132 total findings",
    "https://storegate-live-api-production.up.railway.app/api/scoreboard",
    "[![StoreGate](https://storegate-live-api-production.up.railway.app/badge?url=https%3A%2F%2Fyour-server.example.com%2Fmcp)](https://storegate-live-api-production.up.railway.app)",
    "https://samedaydesk.com/first-use-report",
    "https://buy.stripe.com/7sY00keoqbLN899282eZ20F",
    "https://storegate-live-api-production.up.railway.app/api/deep-patch",
    "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee",
    "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  ]) {
    assert.ok(raw.includes(needle), `README missing: ${needle}`);
  }
  assert.ok(!raw.includes("0.4.0"));
});

test("v1.0.0: zero em or en dashes in customer-facing files", () => {
  const files = ["README.md", "action.yml", "package.json", "LICENSE"];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(path.relative(ROOT, p));
    }
  };
  walk(path.join(ROOT, "src"));
  walk(path.join(ROOT, "bin"));
  if (fs.existsSync(path.join(ROOT, "NPM-RELEASE-READY.md"))) files.push("NPM-RELEASE-READY.md");
  for (const f of files) {
    assert.ok(!DASHES.test(fs.readFileSync(path.join(ROOT, f), "utf8")), `${f} contains an em or en dash`);
  }
});
