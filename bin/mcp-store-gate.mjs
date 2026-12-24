#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  VERSION,
  checkBundlePath,
  checkSemanticSpec,
  generateEvalScaffold,
  probeLiveServer,
  summarizeFindings,
  formatTextReport,
  formatJsonReport,
  formatGithubAnnotations,
  generateRemediationPatches,
  formatSarif,
  generateOidcScaffold,
  formatOidcScaffold,
  formatRemediationPatches,
  evaluateClientMatrix,
  formatClientMatrix,
  EXIT_CODES,
} from "../src/index.mjs";

const HELP = `mcp-store-gate v${VERSION}
Zero-dependency pre-submission gate for Claude Connectors, ChatGPT Apps,
Official MCP Registry, Cursor, Cline, and HTTP-200 silent semantic failures.

Usage:
  mcp-store-gate check <path> [--format text|json|sarif] [--sarif-file <file>] [--fail-on-warn] [--out <file>]
  mcp-store-gate live <url> [--format text|json|sarif] [--sarif-file <file>] [--timeout <ms>] [--no-mcp] [--fail-on-warn] [--out <file>]
  mcp-store-gate patch <url-or-file> [--format markdown|json|diff] [--timeout <ms>] [--no-mcp] [--out <file>]
  mcp-store-gate matrix <url-or-file> [--format text|markdown|json] [--timeout <ms>] [--no-mcp] [--fail-on-warn] [--out <file>]
  mcp-store-gate semantic <spec.json> [--format text|json|sarif] [--sarif-file <file>] [--fail-on-warn] [--out <file>]
  mcp-store-gate init-oidc --namespace io.github.<owner>/<slug> --mcp-url <https-url> [--dir <path>] [--version <semver>] [--title <title>] [--description <desc>] [--force] [--dry-run] [--format text|json]
  mcp-store-gate scaffold <tools.json> [--server <name>] [--out <file>]

Options:
  --format <fmt>          Output format (check/live/semantic: text|json|sarif; patch: markdown|json|diff; matrix: text|markdown|json; init-oidc: text|json)
  --sarif-file <file>     Also write a SARIF 2.1.0 log for GitHub Code Scanning (github/codeql-action/upload-sarif)
  --fail-on-warn          Exit 1 when warnings are present (also enabled by --strict)
  --strict                Alias for --fail-on-warn
  --out <file>            Write output to a file
  --timeout <ms>          HTTP timeout for live probe (default: 8000)
  --no-mcp                Skip read-only JSON-RPC initialize + tools/list during live probe
  --server <name>         Server name for generated scaffold
  --required-scope <s>    Require a scope in OAuth scopes_supported (repeatable)
  --namespace <ns>        init-oidc: Official MCP Registry name, io.github.<owner>/<slug>
  --mcp-url <https-url>   init-oidc: public Streamable HTTP endpoint of the MCP server
  --dir <path>            init-oidc: repository directory to write into (default: current directory)
  --title <title>         init-oidc: human-readable server title
  --description <desc>    init-oidc: server description (up to 100 characters)
  --force                 init-oidc: overwrite existing generated files
  --dry-run               init-oidc: print generated files without writing them
  --github-annotations    Emit GitHub Actions ::error::/::warning:: lines
  -v, --version           Show version number
  -h, --help              Show this help message

Exit codes:
  0  All checks passed
  1  Gate failures found
  2  CLI usage or input error
`;

function parseArgs(argv) {
  const args = [];
  const flags = {
    format: null,
    failOnWarn: false,
    out: null,
    timeout: 8000,
    noMcp: false,
    server: "mcp-server",
    requiredScopes: [],
    githubAnnotations: process.env.GITHUB_ACTIONS === "true",
    sarifFile: null,
    namespace: undefined,
    mcpUrl: undefined,
    dir: undefined,
    serverVersion: undefined,
    title: undefined,
    description: undefined,
    force: false,
    dryRun: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      flags.help = true;
    } else if (a === "--version" && argv.includes("init-oidc")) {
      const value = argv[++i];
      if (value === undefined) return { error: "--version requires a value for 'init-oidc'" };
      flags.serverVersion = value;
    } else if (a.startsWith("--version=") && argv.includes("init-oidc")) {
      flags.serverVersion = a.slice("--version=".length);
    } else if (a === "-v" || a === "--version") {
      flags.version = true;
    } else if (a === "--fail-on-warn" || a === "--strict") {
      flags.failOnWarn = true;
    } else if (a === "--no-mcp") {
      flags.noMcp = true;
    } else if (a === "--github-annotations") {
      flags.githubAnnotations = true;
    } else if (a === "--format") {
      flags.format = argv[++i];
    } else if (a.startsWith("--format=")) {
      flags.format = a.slice("--format=".length);
    } else if (a === "--sarif-file") {
      flags.sarifFile = argv[++i];
      if (!flags.sarifFile) return { error: "--sarif-file requires a file path" };
    } else if (a.startsWith("--sarif-file=")) {
      flags.sarifFile = a.slice("--sarif-file=".length);
      if (!flags.sarifFile) return { error: "--sarif-file requires a file path" };
    } else if (a === "--force") {
      flags.force = true;
    } else if (a === "--dry-run") {
      flags.dryRun = true;
    } else if (["--namespace", "--mcp-url", "--dir", "--title", "--description"].includes(a) || (a.startsWith("--namespace=") || a.startsWith("--mcp-url=") || a.startsWith("--dir=") || a.startsWith("--title=") || a.startsWith("--description="))) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a : a.slice(0, eq);
      const value = eq === -1 ? argv[++i] : a.slice(eq + 1);
      if (value === undefined) return { error: name + " requires a value" };
      const key = { "--namespace": "namespace", "--mcp-url": "mcpUrl", "--dir": "dir", "--title": "title", "--description": "description" }[name];
      flags[key] = value;
    } else if (a === "--out") {
      flags.out = argv[++i];
    } else if (a.startsWith("--out=")) {
      flags.out = a.slice("--out=".length);
    } else if (a === "--timeout") {
      flags.timeout = Number(argv[++i]);
    } else if (a.startsWith("--timeout=")) {
      flags.timeout = Number(a.slice("--timeout=".length));
    } else if (a === "--required-scope") {
      flags.requiredScopes.push(argv[++i]);
    } else if (a.startsWith("--required-scope=")) {
      flags.requiredScopes.push(a.slice("--required-scope=".length));
    } else if (a === "--server") {
      flags.server = argv[++i];
    } else if (a.startsWith("--server=")) {
      flags.server = a.slice("--server=".length);
    } else if (a.startsWith("-")) {
      return { error: `Unknown option: ${a}` };
    } else {
      args.push(a);
    }
  }

  if (!Number.isFinite(flags.timeout) || flags.timeout <= 0) {
    return { error: "Invalid --timeout value" };
  }

  return { args, flags };
}

function writeOut(output, outPath) {
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, output, "utf8");
  }
  process.stdout.write(output);
}

function emitReport({ findings, summary, target, observations, flags }) {
  const fmt = flags.format || "text";
  const output = fmt === "sarif"
    ? formatSarif({ findings, summary, target })
    : fmt === "json"
      ? formatJsonReport({ findings, summary, target, observations })
      : formatTextReport({ findings, summary, target });

  if (flags.sarifFile) {
    fs.mkdirSync(path.dirname(path.resolve(flags.sarifFile)), { recursive: true });
    fs.writeFileSync(flags.sarifFile, formatSarif({ findings, summary, target }), "utf8");
  }

  writeOut(output, flags.out);

  if (flags.githubAnnotations && fmt !== "json" && fmt !== "sarif") {
    const ann = formatGithubAnnotations(findings);
    if (ann) process.stdout.write(ann);
  } else if (flags.githubAnnotations && fmt === "json") {
    const ann = formatGithubAnnotations(findings);
    if (ann) process.stderr.write(ann);
  }
}

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

async function resolveTargetReport(target, flags) {
  if (isHttpUrl(target)) {
    const { findings, observations } = await probeLiveServer(target, {
      timeoutMs: flags.timeout,
      probeMcp: !flags.noMcp,
    });
    const summary = summarizeFindings(findings, { failOnWarn: flags.failOnWarn });
    return { target, findings, summary, observations };
  }
  if (!fs.existsSync(target)) {
    return { error: `path not found: ${target}` };
  }
  const { findings, summary, context } = checkBundlePath(target, {
    failOnWarn: flags.failOnWarn,
    requiredScopes: flags.requiredScopes,
  });
  return { target, findings, summary, context };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    process.stderr.write(`Error: ${parsed.error}\n\n${HELP}`);
    process.exit(EXIT_CODES.USAGE_ERROR);
  }

  const { args, flags } = parsed;
  if (flags.version) {
    process.stdout.write(`mcp-store-gate ${VERSION}\n`);
    process.exit(EXIT_CODES.PASS);
  }
  if (flags.help || args.length === 0) {
    process.stdout.write(HELP);
    process.exit(args.length === 0 && !flags.help ? EXIT_CODES.USAGE_ERROR : EXIT_CODES.PASS);
  }

  const [cmd, target] = args;

  if (cmd === "check") {
    const fmt = flags.format || "text";
    if (fmt !== "text" && fmt !== "json" && fmt !== "sarif") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'check' (expected 'text', 'json', or 'sarif')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!target) {
      process.stderr.write("Error: 'check' requires a file or directory path.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!fs.existsSync(target)) {
      process.stderr.write(`Error: path not found: ${target}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const { findings, summary } = checkBundlePath(target, { failOnWarn: flags.failOnWarn, requiredScopes: flags.requiredScopes });
    emitReport({ findings, summary, target, flags: { ...flags, format: fmt } });
    process.exit(summary.exitCode);
  }

  if (cmd === "semantic") {
    const fmt = flags.format || "text";
    if (fmt !== "text" && fmt !== "json" && fmt !== "sarif") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'semantic' (expected 'text', 'json', or 'sarif')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!target) {
      process.stderr.write("Error: 'semantic' requires a semantic spec JSON file.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!fs.existsSync(target)) {
      process.stderr.write(`Error: file not found: ${target}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    let spec;
    try {
      spec = JSON.parse(fs.readFileSync(target, "utf8"));
    } catch (err) {
      process.stderr.write(`Error: invalid JSON in ${target}: ${err.message}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const findings = checkSemanticSpec(spec, { filePath: target });
    const summary = summarizeFindings(findings, { failOnWarn: flags.failOnWarn });
    emitReport({ findings, summary, target, flags: { ...flags, format: fmt } });
    process.exit(summary.exitCode);
  }

  if (cmd === "live") {
    const fmt = flags.format || "text";
    if (fmt !== "text" && fmt !== "json" && fmt !== "sarif") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'live' (expected 'text', 'json', or 'sarif')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!target) {
      process.stderr.write("Error: 'live' requires an MCP server URL.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const { findings, observations } = await probeLiveServer(target, {
      timeoutMs: flags.timeout,
      probeMcp: !flags.noMcp,
    });
    const summary = summarizeFindings(findings, { failOnWarn: flags.failOnWarn });
    emitReport({ findings, summary, target, observations, flags: { ...flags, format: fmt } });
    process.exit(summary.exitCode);
  }

  if (cmd === "patch") {
    const fmt = flags.format || "markdown";
    if (fmt !== "markdown" && fmt !== "json" && fmt !== "diff") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'patch' (expected 'markdown', 'json', or 'diff')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!target) {
      process.stderr.write("Error: 'patch' requires an MCP server URL or local file/directory path.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const report = await resolveTargetReport(target, flags);
    if (report.error) {
      process.stderr.write(`Error: ${report.error}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const patchResult = generateRemediationPatches(report, {
      endpointUrl: isHttpUrl(target) ? target : report.context?.oauth?.endpointUrl,
    });
    const output = formatRemediationPatches(patchResult, fmt);
    writeOut(output, flags.out);
    process.exit(EXIT_CODES.PASS);
  }

  if (cmd === "matrix") {
    const fmt = flags.format || "text";
    if (fmt !== "text" && fmt !== "markdown" && fmt !== "json" && fmt !== "sarif") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'matrix' (expected 'text', 'markdown', or 'json')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!target) {
      process.stderr.write("Error: 'matrix' requires an MCP server URL or local file/directory path.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const report = await resolveTargetReport(target, flags);
    if (report.error) {
      process.stderr.write(`Error: ${report.error}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const matrixResult = evaluateClientMatrix(report, { failOnWarn: flags.failOnWarn });
    const output = formatClientMatrix(matrixResult, fmt);
    writeOut(output, flags.out);
    process.exit(matrixResult.summary.exitCode);
  }

  if (cmd === "init-oidc") {
    const fmt = flags.format || "text";
    if (fmt !== "text" && fmt !== "json") {
      process.stderr.write(`Error: Unsupported --format '${fmt}' for 'init-oidc' (expected 'text' or 'json')\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (target !== undefined) {
      process.stderr.write(`Error: unexpected argument '${target}' for 'init-oidc'\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const result = generateOidcScaffold({
      namespace: flags.namespace,
      mcpUrl: flags.mcpUrl,
      dir: flags.dir,
      version: flags.serverVersion,
      title: flags.title,
      description: flags.description,
      force: flags.force,
      dryRun: flags.dryRun,
    });
    if (!result.ok) {
      if (fmt === "json") process.stdout.write(formatOidcScaffold(result, "json"));
      else process.stderr.write(formatOidcScaffold(result, "text"));
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    process.stdout.write(formatOidcScaffold(result, fmt));
    process.exit(EXIT_CODES.PASS);
  }

  if (cmd === "scaffold") {
    if (!target) {
      process.stderr.write("Error: 'scaffold' requires a tools.json path.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!fs.existsSync(target)) {
      process.stderr.write(`Error: file not found: ${target}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    let toolsData;
    try {
      toolsData = JSON.parse(fs.readFileSync(target, "utf8"));
    } catch (err) {
      process.stderr.write(`Error: invalid JSON in ${target}: ${err.message}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const scaffold = generateEvalScaffold(toolsData, { serverName: flags.server });
    const jsonOut = JSON.stringify(scaffold, null, 2) + "\n";
    writeOut(jsonOut, flags.out);
    process.exit(EXIT_CODES.PASS);
  }

  process.stderr.write(`Error: unknown command '${cmd}'\n\n${HELP}`);
  process.exit(EXIT_CODES.USAGE_ERROR);
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err?.stack || err}\n`);
  process.exit(EXIT_CODES.USAGE_ERROR);
});
