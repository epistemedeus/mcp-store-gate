#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  checkBundlePath,
  checkSemanticSpec,
  generateEvalScaffold,
  probeLiveServer,
  summarizeFindings,
  formatTextReport,
  formatJsonReport,
  formatGithubAnnotations,
  EXIT_CODES,
} from "../src/index.mjs";

const HELP = `mcp-store-gate v0.1.0
Zero-dependency pre-submission gate for Claude Connectors, ChatGPT Apps,
Official MCP Registry, and HTTP-200 silent semantic failures.

Usage:
  mcp-store-gate check <path> [--format text|json] [--fail-on-warn] [--out <file>]
  mcp-store-gate live <url> [--format text|json] [--timeout <ms>] [--no-mcp] [--fail-on-warn] [--out <file>]
  mcp-store-gate semantic <spec.json> [--format text|json] [--fail-on-warn] [--out <file>]
  mcp-store-gate scaffold <tools.json> [--server <name>] [--out <file>]

Options:
  --format <text|json>    Output format (default: text)
  --fail-on-warn          Exit 1 when warnings are present (also enabled by --strict)
  --strict                Alias for --fail-on-warn
  --out <file>            Write report or generated scaffold to a file
  --timeout <ms>          HTTP timeout for live probe (default: 8000)
  --no-mcp                Skip read-only JSON-RPC initialize + tools/list during live probe
  --server <name>         Server name for generated scaffold
  --required-scope <s>    Require a scope in OAuth scopes_supported (repeatable)
  --github-annotations    Emit GitHub Actions ::error::/::warning:: lines
  -h, --help              Show this help message

Exit codes:
  0  All checks passed
  1  Gate failures found
  2  CLI usage or input error
`;

function parseArgs(argv) {
  const args = [];
  const flags = {
    format: "text",
    failOnWarn: false,
    out: null,
    timeout: 8000,
    noMcp: false,
    server: "mcp-server",
    requiredScopes: [],
    githubAnnotations: process.env.GITHUB_ACTIONS === "true",
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      flags.help = true;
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

  if (flags.format !== "text" && flags.format !== "json") {
    return { error: `Unsupported --format '${flags.format}' (expected 'text' or 'json')` };
  }
  if (!Number.isFinite(flags.timeout) || flags.timeout <= 0) {
    return { error: `Invalid --timeout value` };
  }

  return { args, flags };
}

function emitReport({ findings, summary, target, observations, flags }) {
  const output = flags.format === "json"
    ? formatJsonReport({ findings, summary, target, observations })
    : formatTextReport({ findings, summary, target });

  if (flags.out) {
    fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
    fs.writeFileSync(flags.out, output, "utf8");
  }
  process.stdout.write(output);

  if (flags.githubAnnotations && flags.format !== "json") {
    const ann = formatGithubAnnotations(findings);
    if (ann) process.stdout.write(ann);
  } else if (flags.githubAnnotations && flags.format === "json") {
    const ann = formatGithubAnnotations(findings);
    if (ann) process.stderr.write(ann);
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    process.stderr.write(`Error: ${parsed.error}\n\n${HELP}`);
    process.exit(EXIT_CODES.USAGE_ERROR);
  }

  const { args, flags } = parsed;
  if (flags.help || args.length === 0) {
    process.stdout.write(HELP);
    process.exit(args.length === 0 && !flags.help ? EXIT_CODES.USAGE_ERROR : EXIT_CODES.PASS);
  }

  const [cmd, target] = args;

  if (cmd === "check") {
    if (!target) {
      process.stderr.write("Error: 'check' requires a file or directory path.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    if (!fs.existsSync(target)) {
      process.stderr.write(`Error: path not found: ${target}\n`);
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const { findings, summary } = checkBundlePath(target, { failOnWarn: flags.failOnWarn, requiredScopes: flags.requiredScopes });
    emitReport({ findings, summary, target, flags });
    process.exit(summary.exitCode);
  }

  if (cmd === "semantic") {
    if (!target) {
      process.stderr.write("Error: 'semantic' requires a semantic spec JSON file path.\n");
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
    emitReport({ findings, summary, target, flags });
    process.exit(summary.exitCode);
  }

  if (cmd === "live") {
    if (!target) {
      process.stderr.write("Error: 'live' requires an MCP server URL.\n");
      process.exit(EXIT_CODES.USAGE_ERROR);
    }
    const { findings, observations } = await probeLiveServer(target, {
      timeoutMs: flags.timeout,
      probeMcp: !flags.noMcp,
    });
    const summary = summarizeFindings(findings, { failOnWarn: flags.failOnWarn });
    emitReport({ findings, summary, target, observations, flags });
    process.exit(summary.exitCode);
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
    if (flags.out) {
      fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
      fs.writeFileSync(flags.out, jsonOut, "utf8");
    }
    process.stdout.write(jsonOut);
    process.exit(EXIT_CODES.PASS);
  }

  process.stderr.write(`Error: unknown command '${cmd}'\n\n${HELP}`);
  process.exit(EXIT_CODES.USAGE_ERROR);
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err?.stack || err}\n`);
  process.exit(EXIT_CODES.USAGE_ERROR);
});
