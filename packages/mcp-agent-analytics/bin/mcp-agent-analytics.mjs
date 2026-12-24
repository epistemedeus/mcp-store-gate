#!/usr/bin/env node
// mcp-agent-analytics CLI: poll a live /api/metrics URL or read a local JSONL file and print a funnel report.
import { readFileSync, existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import http from "node:http";
import https from "node:https";
import { metricsFromRecords, parseJsonl } from "../src/middleware.mjs";
import { renderReport } from "../src/report.mjs";
import { VERSION } from "../src/middleware.mjs";

const USAGE = `mcp-agent-analytics ${VERSION}

Usage:
  mcp-agent-analytics <metrics-url-or-jsonl-file> [options]

Options:
  --once                 Print one report and exit (default when output is not a TTY)
  --watch                Keep polling and refresh the report
  --interval <seconds>   Poll interval for --watch (default 5)
  --format <text|json>   Output format (default text)
  --header "Key: Value"  Extra request header, repeatable
  --service <name>       Service name for JSONL input
  --help                 Show this help
  --version              Show version
`;

function parseArgs(argv) {
  const opts = { headers: {}, format: "text", interval: 5, once: false, watch: false, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--once") opts.once = true;
    else if (a === "--watch") opts.watch = true;
    else if (a === "--interval") opts.interval = Number(argv[++i]);
    else if (a.startsWith("--interval=")) opts.interval = Number(a.slice(11));
    else if (a === "--format") opts.format = argv[++i];
    else if (a.startsWith("--format=")) opts.format = a.slice(9);
    else if (a === "--service") opts.service = argv[++i];
    else if (a === "--header" || a.startsWith("--header=")) {
      const hv = a === "--header" ? argv[++i] : a.slice(9);
      const idx = String(hv || "").indexOf(":");
      if (idx > 0) opts.headers[hv.slice(0, idx).trim()] = hv.slice(idx + 1).trim();
    } else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--version" || a === "-v") opts.version = true;
    else opts.positional.push(a);
  }
  return opts;
}

function fetchJson(url, headers, redirects = 3) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.get(u, { headers: { accept: "application/json", "user-agent": `mcp-agent-analytics/${VERSION}`, ...headers }, timeout: 10000 }, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(fetchJson(new URL(res.headers.location, u).toString(), headers, redirects - 1));
        return;
      }
      const chunks = [];
      let bytes = 0;
      res.on("data", (c) => {
        bytes += c.length;
        if (bytes > 8 * 1024 * 1024) req.destroy(new Error("metrics response exceeds 8 MB"));
        chunks.push(c);
      });
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} from ${u.host}`));
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(new Error(`non JSON response from ${u.host}`));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("request timed out after 10s")));
    req.on("error", reject);
  });
}

function readJsonlMetrics(file, service) {
  const text = readFileSync(file, "utf8");
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && !trimmed.includes("\n{")) {
    const obj = JSON.parse(trimmed);
    if (obj && obj.funnel) return obj;
  }
  const records = parseJsonl(text).filter((r) => r && typeof r.session === "string");
  return metricsFromRecords(records, { serviceName: service || basename(file) });
}

async function loadMetrics(target, opts) {
  if (/^https?:\/\//i.test(target)) return fetchJson(target, opts.headers);
  if (existsSync(target) && statSync(target).isFile()) return readJsonlMetrics(target, opts.service);
  throw new Error(`target not found: ${target}`);
}

function output(metrics, opts) {
  if (opts.format === "json") process.stdout.write(JSON.stringify(metrics, null, 2) + "\n");
  else process.stdout.write(renderReport(metrics));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) {
    process.stdout.write(VERSION + "\n");
    return 0;
  }
  if (opts.help || !opts.positional.length) {
    process.stdout.write(USAGE);
    return opts.help ? 0 : 2;
  }
  if (!Number.isFinite(opts.interval) || opts.interval <= 0) {
    process.stderr.write("error: --interval must be a positive number of seconds\n");
    return 2;
  }
  if (!["text", "json"].includes(opts.format)) {
    process.stderr.write("error: --format must be text or json\n");
    return 2;
  }
  const target = opts.positional[0];
  const watch = opts.watch && !opts.once;

  if (!watch) {
    try {
      output(await loadMetrics(target, opts), opts);
      return 0;
    } catch (err) {
      process.stderr.write(`error: ${err.message}\n`);
      return 1;
    }
  }

  let stopped = false;
  let timer = null;
  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (process.stdout.isTTY) process.stdout.write("\x1b[?25h");
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (process.stdout.isTTY) process.stdout.write("\x1b[?25l");
  while (!stopped) {
    try {
      const m = await loadMetrics(target, opts);
      if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
      output(m, opts);
    } catch (err) {
      process.stderr.write(`error: ${err.message}\n`);
    }
    await new Promise((resolve) => {
      timer = setTimeout(resolve, opts.interval * 1000);
    });
  }
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`error: ${err && err.message}\n`);
    process.exitCode = 1;
  },
);
