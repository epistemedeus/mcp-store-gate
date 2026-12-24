#!/usr/bin/env node
import fs from "node:fs";

function usage() {
  console.error("Usage: node diff-daily-mcp.mjs <old-scoreboard.json> <new-scoreboard.json> [--out <diff.json>]");
  process.exit(2);
}

const args = process.argv.slice(2);
if (args.length < 2) usage();

const oldPath = args[0];
const newPath = args[1];
let outPath = null;
for (let i = 2; i < args.length; i++) {
  if (args[i] === "--out" && args[i + 1]) {
    outPath = args[++i];
  }
}

function serverKey(s) {
  if (s.canonical_host) return String(s.canonical_host).toLowerCase().replace(/^www\./, "");
  try {
    return new URL(s.endpoint_url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return String(s.endpoint_url || s.slug || "").toLowerCase();
  }
}

const oldSb = JSON.parse(fs.readFileSync(oldPath, "utf8"));
const newSb = JSON.parse(fs.readFileSync(newPath, "utf8"));

const oldMap = new Map();
for (const s of oldSb.servers || []) oldMap.set(serverKey(s), s);

const newMap = new Map();
for (const s of newSb.servers || []) newMap.set(serverKey(s), s);

const newly_broken = [];
const newly_fixed = [];
const newly_listed = [];
const removed = [];

for (const [k, ns] of newMap.entries()) {
  const os = oldMap.get(k);
  if (!os) {
    newly_listed.push({
      canonical_host: k,
      slug: ns.slug,
      name: ns.name,
      endpoint_url: ns.endpoint_url,
      status: ns.status,
      error_count: ns.error_count,
      failing_rule_ids: ns.failing_rule_ids || [],
      scanned_at_utc: ns.scanned_at_utc,
    });
    continue;
  }

  const oldRules = new Set(os.failing_rule_ids || []);
  const newRules = new Set(ns.failing_rule_ids || []);
  const addedRules = [...newRules].filter(r => !oldRules.has(r));
  const resolvedRules = [...oldRules].filter(r => !newRules.has(r));

  if ((os.status !== "error" && ns.status === "error") || addedRules.length > 0) {
    newly_broken.push({
      canonical_host: k,
      slug: ns.slug,
      name: ns.name,
      endpoint_url: ns.endpoint_url,
      old_status: os.status,
      new_status: ns.status,
      added_rules: addedRules,
      old_rules: [...oldRules],
      new_rules: [...newRules],
    });
  }

  if ((os.status === "error" && ns.status !== "error") || resolvedRules.length > 0) {
    newly_fixed.push({
      canonical_host: k,
      slug: ns.slug,
      name: ns.name,
      endpoint_url: ns.endpoint_url,
      old_status: os.status,
      new_status: ns.status,
      resolved_rules: resolvedRules,
      old_rules: [...oldRules],
      new_rules: [...newRules],
    });
  }
}

for (const [k, os] of oldMap.entries()) {
  if (!newMap.has(k)) {
    removed.push({
      canonical_host: k,
      slug: os.slug,
      name: os.name,
      endpoint_url: os.endpoint_url,
      old_status: os.status,
    });
  }
}

// Explicit watchlist tracking for open issues/PRs
const WATCHLIST = [
  { key: "vercel", match: s => s.canonical_host === "mcp.vercel.com" || s.slug === "vercel" },
  { key: "resend", match: s => s.canonical_host === "mcp.resend.com" || s.slug === "resend" },
  { key: "context7", match: s => s.canonical_host === "mcp.context7.com" || s.slug === "upstash-context7" },
  { key: "netlify", match: s => s.canonical_host === "netlify-mcp.netlify.app" || s.slug === "netlify" },
  { key: "huggingface", match: s => s.canonical_host === "huggingface.co" || s.slug === "huggingface" },
];

const watchlist_status = WATCHLIST.map(w => {
  const os = (oldSb.servers || []).find(w.match) || null;
  const ns = (newSb.servers || []).find(w.match) || null;
  const oldRules = os ? (os.failing_rule_ids || []) : [];
  const newRules = ns ? (ns.failing_rule_ids || []) : [];
  const resolved = oldRules.filter(r => !newRules.includes(r));
  const fixed = Boolean(os && ns && os.status === "error" && ns.status !== "error");
  return {
    target: w.key,
    canonical_host: (ns && ns.canonical_host) || (os && os.canonical_host) || "",
    endpoint_url: (ns && ns.endpoint_url) || (os && os.endpoint_url) || "",
    old_status: os ? os.status : "missing",
    new_status: ns ? ns.status : "missing",
    old_error_count: os ? os.error_count : null,
    new_error_count: ns ? ns.error_count : null,
    old_rules: oldRules,
    new_rules: newRules,
    resolved_rules: resolved,
    old_scanned_at_utc: os ? os.scanned_at_utc : null,
    new_scanned_at_utc: ns ? ns.scanned_at_utc : null,
    fixed,
  };
});

// Per-rule server count delta
const oldRuleMap = oldSb.rule_breakdown_by_server || {};
const newRuleMap = newSb.rule_breakdown_by_server || {};
const allRuleIds = Array.from(new Set([...Object.keys(oldRuleMap), ...Object.keys(newRuleMap)]));
const rule_delta = {};
for (const r of allRuleIds.sort((a, b) => (newRuleMap[b] || 0) - (newRuleMap[a] || 0) || a.localeCompare(b))) {
  const oc = oldRuleMap[r] || 0;
  const nc = newRuleMap[r] || 0;
  rule_delta[r] = { old_count: oc, new_count: nc, delta: nc - oc };
}

const report = {
  generated_at_utc: new Date().toISOString(),
  old_snapshot: {
    path: oldPath,
    generated_at_utc: oldSb.generated_at_utc || null,
    total_servers: oldSb.total_servers || (oldSb.servers || []).length,
    errors: oldSb.summary ? oldSb.summary.errors : null,
    passes: oldSb.summary ? oldSb.summary.passes : null,
  },
  new_snapshot: {
    path: newPath,
    generated_at_utc: newSb.generated_at_utc || null,
    total_servers: newSb.total_servers || (newSb.servers || []).length,
    errors: newSb.summary ? newSb.summary.errors : null,
    passes: newSb.summary ? newSb.summary.passes : null,
  },
  counts: {
    newly_broken: newly_broken.length,
    newly_fixed: newly_fixed.length,
    newly_listed: newly_listed.length,
    removed: removed.length,
  },
  watchlist_status,
  rule_delta,
  newly_broken,
  newly_fixed,
  newly_listed,
  removed,
};

if (outPath) {
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
}

console.log(`MCP Drift Monitor: ${report.old_snapshot.total_servers} -> ${report.new_snapshot.total_servers} servers`);
console.log(`  newly_broken: ${newly_broken.length}`);
console.log(`  newly_fixed:  ${newly_fixed.length}`);
console.log(`  newly_listed: ${newly_listed.length}`);
console.log(`  removed:      ${removed.length}`);
console.log("Watchlist status:");
for (const w of watchlist_status) {
  console.log(`  - ${w.target} (${w.canonical_host}): ${w.old_status} -> ${w.new_status} | fixed=${w.fixed} | rules=[${w.new_rules.join(", ")}]`);
}
