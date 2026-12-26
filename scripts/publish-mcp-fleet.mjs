#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const MAX_DESCRIPTION_LENGTH = 100;

export function parseArgs(argv) {
  const opts = {
    publisher: "./mcp-publisher",
    dir: "registry",
    loginMethod: "github-oidc",
    skipLogin: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--publisher") {
      opts.publisher = argv[++i];
    } else if (arg === "--dir") {
      opts.dir = argv[++i];
    } else if (arg === "--login-method") {
      opts.loginMethod = argv[++i];
    } else if (arg === "--skip-login") {
      opts.skipLogin = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.publisher) throw new Error("--publisher requires a value");
  if (!opts.dir) throw new Error("--dir requires a value");
  if (!opts.loginMethod) throw new Error("--login-method requires a value");
  return opts;
}

export function listManifestFiles(dir) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Registry directory not found: ${dir}`);
  }
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => path.join(dir, entry.name))
    .sort();
  if (files.length === 0) {
    throw new Error(`No registry manifest JSON files found in: ${dir}`);
  }
  return files;
}

export function runCommand(cmd, args, env = process.env) {
  const res = spawnSync(cmd, args, { encoding: "utf8", env });
  if (res.error) {
    return {
      status: 1,
      stdout: res.stdout || "",
      stderr: `${res.stderr || ""}${res.error.message}`,
    };
  }
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

export function checkManifestLocal(filePath) {
  const errors = [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    return [`invalid JSON: ${err.message}`];
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return ["manifest must be a JSON object"];
  }
  if (typeof data.name !== "string" || !data.name.trim()) {
    errors.push("missing non-empty name");
  }
  if (typeof data.version !== "string" || !data.version.trim()) {
    errors.push("missing non-empty version");
  }
  if (typeof data.description !== "string" || !data.description.trim()) {
    errors.push("missing non-empty description");
  } else if (data.description.length > MAX_DESCRIPTION_LENGTH) {
    errors.push(
      `description length ${data.description.length} exceeds ${MAX_DESCRIPTION_LENGTH} characters`,
    );
  }
  return errors;
}

export function publishFleet(opts, io = {}) {
  const exec = io.exec || runCommand;
  const log = io.log || ((line) => process.stdout.write(`${line}\n`));
  const logErr = io.logErr || ((line) => process.stderr.write(`${line}\n`));
  const files = listManifestFiles(opts.dir);

  const summary = {
    ok: false,
    phase: "init",
    publisherVersion: null,
    total: files.length,
    validated: [],
    validationErrors: [],
    published: [],
    skippedExisting: [],
    failed: [],
    notAttempted: [...files],
  };

  // 1. Confirm installed mcp-publisher version and --skip-existing flag support before any write.
  const versionRes = exec(opts.publisher, ["--version"]);
  if (versionRes.status !== 0) {
    summary.phase = "preflight";
    summary.failed.push({
      file: null,
      code: versionRes.status,
      reason: `mcp-publisher --version failed: ${(versionRes.stderr || versionRes.stdout).trim()}`,
    });
    logErr(summary.failed[0].reason);
    return summary;
  }
  summary.publisherVersion = versionRes.stdout.trim() || "unknown";
  log(`mcp-publisher version: ${summary.publisherVersion}`);

  const helpRes = exec(opts.publisher, ["publish", "--help"]);
  const helpText = `${helpRes.stdout}\n${helpRes.stderr}`;
  if (helpRes.status !== 0 || !helpText.includes("--skip-existing")) {
    summary.phase = "preflight";
    const reason =
      "Installed mcp-publisher does not support 'publish --skip-existing'; aborting before any writes.";
    summary.failed.push({ file: null, code: helpRes.status || 1, reason });
    logErr(reason);
    return summary;
  }

  // 2. Validate the complete batch before authentication or the first write.
  summary.phase = "validate";
  for (const file of files) {
    const localErrors = checkManifestLocal(file);
    if (localErrors.length > 0) {
      summary.validationErrors.push({
        file,
        reason: localErrors.join("; "),
      });
      logErr(`Validation failed (local) for ${file}: ${localErrors.join("; ")}`);
      continue;
    }
    const valRes = exec(opts.publisher, ["validate", file]);
    if (valRes.status !== 0) {
      const detail = (valRes.stderr || valRes.stdout).trim() || `exit ${valRes.status}`;
      summary.validationErrors.push({ file, reason: detail });
      logErr(`Validation failed for ${file}: ${detail}`);
    } else {
      summary.validated.push(file);
    }
  }

  if (summary.validationErrors.length > 0) {
    logErr(
      `Batch validation failed for ${summary.validationErrors.length}/${files.length} manifest(s); zero publish calls attempted.`,
    );
    return summary;
  }
  log(`Validated ${summary.validated.length}/${files.length} manifest(s) before publishing.`);

  // 3. Authenticate using the existing GitHub OIDC path unless explicitly skipped in tests.
  if (!opts.skipLogin) {
    summary.phase = "login";
    const loginRes = exec(opts.publisher, ["login", opts.loginMethod]);
    if (loginRes.status !== 0) {
      const detail = (loginRes.stderr || loginRes.stdout).trim() || `exit ${loginRes.status}`;
      summary.failed.push({ file: null, code: loginRes.status, reason: `login failed: ${detail}` });
      logErr(`Authentication failed (${opts.loginMethod}): ${detail}`);
      return summary;
    }
  }

  // 4. Publish every manifest with --skip-existing and fail closed on any error.
  summary.phase = "publish";
  summary.notAttempted = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    log(`=== Publishing ${file} ===`);
    const pubRes = exec(opts.publisher, ["publish", "--skip-existing", file]);
    const combined = `${pubRes.stdout}\n${pubRes.stderr}`.trim();
    if (pubRes.status !== 0) {
      summary.failed.push({
        file,
        code: pubRes.status,
        reason: combined || `exit ${pubRes.status}`,
      });
      summary.notAttempted = files.slice(i + 1);
      logErr(`Publish failed for ${file} (exit ${pubRes.status}): ${combined}`);
      return summary;
    }
    if (/already exists|identical|skipped/i.test(combined)) {
      summary.skippedExisting.push(file);
      log(`Skipped identical active version: ${file}`);
    } else {
      summary.published.push(file);
      log(`Published: ${file}`);
    }
  }

  summary.phase = "complete";
  summary.ok = true;
  log(
    `Fleet publish complete: ${summary.published.length} published, ${summary.skippedExisting.length} skipped identical, 0 failed.`,
  );
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const summary = publishFleet(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    process.exit(summary.ok ? 0 : 1);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
}
