import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { publishFleet } from "../scripts/publish-mcp-fleet.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "publish-mcp-fleet.mjs");

function makeManifest(name, version = "1.0.0", description = "Valid short description.") {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name,
    description,
    version,
    remotes: [{ type: "streamable-http", url: "https://example.samedaydesk.com/mcp" }],
  };
}

function writeJson(dir, filename, obj) {
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
  return filePath;
}

/**
 * Creates a stateful offline mcp-publisher substitute that mimics upstream
 * cmd/publisher/commands/publish.go semantics:
 * - --version prints the configured version
 * - publish --help advertises --skip-existing (unless disabled)
 * - validate checks schema/description length and optional injected failures
 * - login checks auth configuration
 * - publish --skip-existing accepts ONLY identical active versions; rejects
 *   changed same-version, auth refusal (401/403), validation errors (422),
 *   and provider errors (500/502/503).
 */
function createOfflinePublisher(config = {}) {
  const calls = [];
  const state = {
    loggedIn: false,
    published: new Map(Object.entries(config.initialPublished || {})),
  };

  const exec = (_cmd, args) => {
    calls.push([...args]);
    if (args[0] === "--version") {
      return { status: 0, stdout: config.version || "mcp-publisher v1.8.44\n", stderr: "" };
    }
    if (args[0] === "publish" && args[1] === "--help") {
      const flag = config.supportsSkipExisting === false ? "" : "  --skip-existing  accept an identical active version\n";
      return { status: 0, stdout: `Usage: mcp-publisher publish [flags] [server.json]\n${flag}`, stderr: "" };
    }
    if (args[0] === "validate") {
      const file = args[1];
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      if (config.validateFailOn && config.validateFailOn(file, payload)) {
        return {
          status: 1,
          stdout: "",
          stderr: `validation failed: ${config.validateFailOn(file, payload)}\n`,
        };
      }
      if (!payload.description || payload.description.length > 100) {
        return { status: 1, stdout: "", stderr: "validation failed: description exceeds 100 chars\n" };
      }
      return { status: 0, stdout: "server.json is valid\n", stderr: "" };
    }
    if (args[0] === "login") {
      if (config.loginFail) {
        return { status: 1, stdout: "", stderr: "Error: OIDC token exchange refused (401 Unauthorized)\n" };
      }
      state.loggedIn = true;
      return { status: 0, stdout: "Successfully logged in\n", stderr: "" };
    }
    if (args[0] === "publish") {
      const skipExisting = args.includes("--skip-existing");
      const file = args[args.length - 1];
      if (!state.loggedIn) {
        return {
          status: 1,
          stdout: "",
          stderr: "Error: publish failed: registry rejected the token (401 Unauthorized)\n",
        };
      }
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      const key = `${payload.name}@${payload.version}`;
      if (config.publishAuthFailFor === payload.name) {
        return {
          status: 1,
          stdout: "",
          stderr: `Error: publish failed: check your publication permissions for ${payload.name} (403 Forbidden)\n`,
        };
      }
      if (config.providerErrorFor && config.providerErrorFor(payload, calls.length)) {
        return {
          status: 1,
          stdout: "",
          stderr: "Error: server returned status 502: Bad Gateway\n",
        };
      }
      const serialized = JSON.stringify(payload);
      if (state.published.has(key)) {
        const existing = state.published.get(key);
        if (!skipExisting) {
          return {
            status: 1,
            stdout: "",
            stderr: `Error: publish failed: duplicate version: ${key} already exists. For an identical active version, rerun with --skip-existing.\n`,
          };
        }
        if (existing === serialized) {
          return {
            status: 0,
            stdout: `Server ${key} already exists with identical active content; skipped\n`,
            stderr: "",
          };
        }
        return {
          status: 1,
          stdout: "",
          stderr: `Error: publish failed: ${key} already exists with different content; bump version to publish changes\n`,
        };
      }
      state.published.set(key, serialized);
      return {
        status: 0,
        stdout: `Successfully published\nServer ${payload.name} version ${payload.version}\n`,
        stderr: "",
      };
    }
    return { status: 2, stdout: "", stderr: `unexpected args: ${args.join(" ")}` };
  };

  return { exec, calls, state };
}

test("fleet publisher: publishes new server and skips identical active version with --skip-existing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-new-"));
  try {
    const existing = makeManifest("io.github.epistemedeus/existing-one", "1.0.0", "Already live.");
    writeJson(dir, "01-existing.json", existing);
    writeJson(dir, "02-new.json", makeManifest("io.github.epistemedeus/new-one", "1.0.0", "Brand new."));

    const mock = createOfflinePublisher({
      initialPublished: {
        "io.github.epistemedeus/existing-one@1.0.0": JSON.stringify(existing),
      },
    });
    const res = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );

    assert.equal(res.ok, true);
    assert.equal(res.phase, "complete");
    assert.equal(res.skippedExisting.length, 1);
    assert.equal(res.published.length, 1);
    assert.equal(res.failed.length, 0);
    // Verify all validates ran before login and publish.
    const ops = mock.calls.map((c) => c[0]);
    const lastValidate = ops.lastIndexOf("validate");
    const loginIdx = ops.indexOf("login");
    const firstPublish = ops.indexOf("publish", 2);
    assert.ok(lastValidate < loginIdx && loginIdx < firstPublish, `unexpected order: ${ops.join(",")}`);
    // Verify --skip-existing flag was passed on publish calls.
    const publishCalls = mock.calls.filter((c) => c[0] === "publish" && c[1] !== "--help");
    assert.equal(publishCalls.length, 2);
    for (const pc of publishCalls) {
      assert.equal(pc[1], "--skip-existing");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: rejects changed same-version loudly instead of swallowing error", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-changed-"));
  try {
    const oldPayload = makeManifest("io.github.epistemedeus/svc-a", "1.0.0", "Original description.");
    const changedPayload = makeManifest("io.github.epistemedeus/svc-a", "1.0.0", "Modified description.");
    writeJson(dir, "01-svc-a.json", changedPayload);

    const mock = createOfflinePublisher({
      initialPublished: {
        "io.github.epistemedeus/svc-a@1.0.0": JSON.stringify(oldPayload),
      },
    });
    const res = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );

    assert.equal(res.ok, false);
    assert.equal(res.phase, "publish");
    assert.equal(res.failed.length, 1);
    assert.match(res.failed[0].reason, /different content/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: invalid description aborts complete batch before login or any publish write", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-invalid-"));
  try {
    writeJson(dir, "01-good.json", makeManifest("io.github.epistemedeus/good-one", "1.0.0", "Short valid description."));
    writeJson(dir, "02-too-long.json", makeManifest("io.github.epistemedeus/too-long", "1.0.0", "x".repeat(120)));

    const mock = createOfflinePublisher();
    const res = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );

    assert.equal(res.ok, false);
    assert.equal(res.phase, "validate");
    assert.equal(res.validationErrors.length, 1);
    assert.match(res.validationErrors[0].reason, /exceeds 100 characters/);
    assert.equal(res.published.length, 0);
    // Zero login or publish calls occurred.
    assert.equal(mock.calls.filter((c) => c[0] === "login").length, 0);
    assert.equal(mock.calls.filter((c) => c[0] === "publish" && c[1] !== "--help").length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: propagates authentication refusal at login and at publish", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-auth-"));
  try {
    writeJson(dir, "01-svc.json", makeManifest("io.github.epistemedeus/svc-auth", "1.0.0"));

    // Case A: login refused
    const mockLogin = createOfflinePublisher({ loginFail: true });
    const resLogin = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mockLogin.exec, log: () => {}, logErr: () => {} },
    );
    assert.equal(resLogin.ok, false);
    assert.equal(resLogin.phase, "login");
    assert.match(resLogin.failed[0].reason, /401 Unauthorized/);
    assert.equal(mockLogin.calls.filter((c) => c[0] === "publish" && c[1] !== "--help").length, 0);

    // Case B: 403 forbidden during publish
    const mockForbidden = createOfflinePublisher({ publishAuthFailFor: "io.github.epistemedeus/svc-auth" });
    const resForbidden = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mockForbidden.exec, log: () => {}, logErr: () => {} },
    );
    assert.equal(resForbidden.ok, false);
    assert.equal(resForbidden.phase, "publish");
    assert.match(resForbidden.failed[0].reason, /403 Forbidden/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: reports provider error, partial batch state, and supports safe idempotent retry", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-retry-"));
  try {
    writeJson(dir, "01-first.json", makeManifest("io.github.epistemedeus/first", "1.0.0"));
    writeJson(dir, "02-second.json", makeManifest("io.github.epistemedeus/second", "1.0.0"));
    writeJson(dir, "03-third.json", makeManifest("io.github.epistemedeus/third", "1.0.0"));

    let failSecondOnce = true;
    const mock = createOfflinePublisher({
      providerErrorFor: (payload) => {
        if (payload.name === "io.github.epistemedeus/second" && failSecondOnce) {
          failSecondOnce = false;
          return true;
        }
        return false;
      },
    });

    // Attempt 1: 01 succeeds, 02 hits 502 provider error, 03 is not attempted.
    const firstRun = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );
    assert.equal(firstRun.ok, false);
    assert.equal(firstRun.published.length, 1);
    assert.equal(firstRun.failed.length, 1);
    assert.match(firstRun.failed[0].reason, /502/);
    assert.equal(firstRun.notAttempted.length, 1);
    assert.ok(firstRun.notAttempted[0].endsWith("03-third.json"));

    // Attempt 2 (safe retry): 01 is skipped as identical via --skip-existing, 02 and 03 publish cleanly.
    const retryRun = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );
    assert.equal(retryRun.ok, true);
    assert.equal(retryRun.skippedExisting.length, 1);
    assert.ok(retryRun.skippedExisting[0].endsWith("01-first.json"));
    assert.equal(retryRun.published.length, 2);
    assert.equal(retryRun.failed.length, 0);
    assert.equal(retryRun.notAttempted.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: aborts preflight if installed mcp-publisher lacks --skip-existing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-oldbin-"));
  try {
    writeJson(dir, "01-svc.json", makeManifest("io.github.epistemedeus/svc", "1.0.0"));
    const mock = createOfflinePublisher({ supportsSkipExisting: false, version: "mcp-publisher v1.0.0\n" });
    const res = publishFleet(
      { publisher: "./mcp-publisher", dir, loginMethod: "github-oidc", skipLogin: false },
      { exec: mock.exec, log: () => {}, logErr: () => {} },
    );
    assert.equal(res.ok, false);
    assert.equal(res.phase, "preflight");
    assert.match(res.failed[0].reason, /--skip-existing/);
    assert.equal(mock.calls.filter((c) => c[0] === "login").length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet publisher: CLI exits non-zero when an executable offline substitute reports failure", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-pub-cli-"));
  try {
    const regDir = path.join(dir, "registry");
    fs.mkdirSync(regDir);
    writeJson(regDir, "01-svc.json", makeManifest("io.github.epistemedeus/cli-svc", "1.0.0"));
    const fakeBin = path.join(dir, "fake-mcp-publisher.sh");
    fs.writeFileSync(
      fakeBin,
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then echo "mcp-publisher v1.8.44"; exit 0; fi',
        'if [ "$1" = "publish" ] && [ "$2" = "--help" ]; then echo "  --skip-existing"; exit 0; fi',
        'if [ "$1" = "validate" ]; then echo "valid"; exit 0; fi',
        'if [ "$1" = "login" ]; then echo "ok"; exit 0; fi',
        'echo "server returned status 500: internal error" >&2',
        "exit 1",
      ].join("\n"),
      { mode: 0o755 },
    );
    const out = spawnSync(process.execPath, [SCRIPT, "--publisher", fakeBin, "--dir", regDir, "--json"], {
      encoding: "utf8",
    });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /status 500/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fleet workflow and current registry manifests satisfy publish contract", () => {
  const wf = fs.readFileSync(path.join(ROOT, ".github", "workflows", "publish-mcp-fleet.yml"), "utf8");
  assert.ok(wf.includes("node scripts/publish-mcp-fleet.mjs --publisher ./mcp-publisher --dir registry --login-method github-oidc"));
  assert.ok(wf.includes("id-token: write"));
  assert.ok(!wf.includes("|| echo"), "workflow must not mask publish failures with || echo");

  const regFiles = fs
    .readdirSync(path.join(ROOT, "registry"))
    .filter((f) => f.endsWith(".json"))
    .sort();
  assert.ok(regFiles.length >= 36);
  for (const name of regFiles) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, "registry", name), "utf8"));
    assert.ok(typeof data.description === "string" && data.description.length > 0 && data.description.length <= 100,
      `${name} description length invalid: ${data.description?.length}`);
  }
});
