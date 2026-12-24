import { SEVERITY } from "./types.mjs";
import { VERSION } from "./version.mjs";

export function formatTextReport({ findings, summary, target = "" }) {
  const lines = [];
  lines.push(`mcp-store-gate report${target ? `: ${target}` : ""}`);
  lines.push(`Status: ${summary.passed ? "PASS" : "FAIL"} | Errors: ${summary.errors} | Warnings: ${summary.warnings} | Info: ${summary.infos}`);
  if (findings.length === 0) {
    lines.push("No issues found.");
    return lines.join("\n") + "\n";
  }
  lines.push("");
  for (const f of findings) {
    const tag = f.severity.toUpperCase().padEnd(7);
    const loc = f.path ? ` [${f.path}]` : "";
    lines.push(`[${tag}] ${f.ruleId}${loc}: ${f.message}`);
  }
  return lines.join("\n") + "\n";
}

export function formatJsonReport({ findings, summary, target = "", observations = undefined }) {
  const payload = {
    tool: "mcp-store-gate",
    version: VERSION,
    target,
    summary,
    findings,
  };
  if (observations !== undefined) payload.observations = observations;
  return JSON.stringify(payload, null, 2) + "\n";
}

export function formatGithubAnnotations(findings) {
  const lines = [];
  for (const f of findings) {
    const cmd = f.severity === SEVERITY.ERROR ? "error" : (f.severity === SEVERITY.WARNING ? "warning" : "notice");
    const file = (f.path || "").split("#")[0];
    const filePart = file ? ` file=${file}` : "";
    const msg = `[${f.ruleId}] ${f.message}`.replace(/\r?\n/g, " ");
    lines.push(`::${cmd}${filePart},title=${f.ruleId}::${msg}`);
  }
  return lines.length > 0 ? lines.join("\n") + "\n" : "";
}
