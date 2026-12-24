import { VERSION } from "./version.mjs";
import { EXIT_CODES } from "./types.mjs";

export const CLIENT_PROFILES = Object.freeze([
  {
    id: "claude-connectors",
    client: "Claude Connectors",
    blocking: new Set([
      "OAUTH-001", "OAUTH-002", "OAUTH-003", "OAUTH-004", "OAUTH-005", "OAUTH-006", "OAUTH-007",
      "TOOL-ANN-001", "TOOL-ANN-002", "TOOL-ANN-003",
      "TOOL-TITLE-001", "TOOL-TITLE-002",
      "TOOL-PROMPT-001",
      "TOOL-SCHEMA-002",
      "TOOL-MEGA-001", "TOOL-MEGA-002",
      "SEM-000", "SEM-001", "SEM-002", "SEM-003", "SEM-004",
      "LIVE-001", "CLI-JSON", "CLI-EMPTY",
    ]),
    warning: new Set([
      "TOOL-SCHEMA-001", "TOOL-ANN-004", "TOOL-TITLE-003", "TOOL-MEGA-003", "REG-007",
    ]),
  },
  {
    id: "chatgpt-apps",
    client: "ChatGPT Apps",
    blocking: new Set([
      "OAUTH-001", "OAUTH-002", "OAUTH-003", "OAUTH-004", "OAUTH-005", "OAUTH-006", "OAUTH-007",
      "TOOL-ANN-001", "TOOL-ANN-002", "TOOL-ANN-003",
      "TOOL-TITLE-001", "TOOL-TITLE-002",
      "TOOL-PROMPT-001",
      "TOOL-SCHEMA-001", "TOOL-SCHEMA-002",
      "TOOL-MEGA-001", "TOOL-MEGA-002",
      "EVAL-001", "EVAL-002", "EVAL-003", "EVAL-004", "EVAL-005",
      "SEM-000", "SEM-001", "SEM-002", "SEM-003", "SEM-004",
      "LIVE-001", "CLI-JSON", "CLI-EMPTY",
    ]),
    warning: new Set([
      "TOOL-ANN-004", "TOOL-TITLE-003", "TOOL-MEGA-003", "REG-007",
    ]),
  },
  {
    id: "official-mcp-registry",
    client: "Official MCP Registry",
    blocking: new Set([
      "REG-001", "REG-002", "REG-003", "REG-004", "REG-005", "REG-006",
      "OAUTH-001", "OAUTH-002", "OAUTH-003", "OAUTH-004", "OAUTH-005", "OAUTH-006", "OAUTH-007",
      "TOOL-PROMPT-001",
      "TOOL-SCHEMA-002",
      "LIVE-001", "CLI-JSON", "CLI-EMPTY",
    ]),
    warning: new Set([
      "REG-007",
      "TOOL-ANN-001", "TOOL-ANN-002", "TOOL-ANN-003", "TOOL-ANN-004",
      "TOOL-TITLE-001", "TOOL-TITLE-002", "TOOL-TITLE-003",
      "TOOL-SCHEMA-001",
      "TOOL-MEGA-001", "TOOL-MEGA-002", "TOOL-MEGA-003",
    ]),
  },
  {
    id: "cursor",
    client: "Cursor",
    blocking: new Set([
      "OAUTH-001", "OAUTH-002", "OAUTH-004", "OAUTH-006", "OAUTH-007",
      "TOOL-ANN-001", "TOOL-ANN-002",
      "TOOL-PROMPT-001",
      "TOOL-SCHEMA-002",
      "SEM-000", "SEM-001", "SEM-002", "SEM-003", "SEM-004",
      "LIVE-001", "CLI-JSON", "CLI-EMPTY",
    ]),
    warning: new Set([
      "OAUTH-003", "OAUTH-005",
      "TOOL-SCHEMA-001", "TOOL-ANN-003", "TOOL-ANN-004",
      "TOOL-TITLE-001", "TOOL-TITLE-002", "TOOL-TITLE-003",
      "TOOL-MEGA-001", "TOOL-MEGA-002", "TOOL-MEGA-003",
    ]),
  },
  {
    id: "cline",
    client: "Cline",
    blocking: new Set([
      "OAUTH-001", "OAUTH-002", "OAUTH-004", "OAUTH-007",
      "TOOL-ANN-001", "TOOL-ANN-002",
      "TOOL-PROMPT-001",
      "TOOL-SCHEMA-002",
      "SEM-000", "SEM-001", "SEM-002", "SEM-003", "SEM-004",
      "LIVE-001", "CLI-JSON", "CLI-EMPTY",
    ]),
    warning: new Set([
      "OAUTH-003", "OAUTH-005", "OAUTH-006",
      "TOOL-SCHEMA-001", "TOOL-ANN-003", "TOOL-ANN-004",
      "TOOL-TITLE-001", "TOOL-TITLE-002", "TOOL-TITLE-003",
      "TOOL-MEGA-001", "TOOL-MEGA-002", "TOOL-MEGA-003",
    ]),
  },
]);

export function evaluateClientMatrix(report, { failOnWarn = false } = {}) {
  const findings = Array.isArray(report)
    ? report
    : (Array.isArray(report?.findings) ? report.findings : []);
  const target = report?.target || report?.observations?.targetUrl || "";

  const clients = CLIENT_PROFILES.map((profile) => {
    const blockingFindings = [];
    const warningFindings = [];

    for (const f of findings) {
      if (!f || typeof f !== "object" || f.severity === "info") continue;
      const ruleId = String(f.ruleId || "");
      if (profile.blocking.has(ruleId)) {
        blockingFindings.push(f);
      } else if (profile.warning.has(ruleId)) {
        warningFindings.push(f);
      }
    }

    const blockingRules = [...new Set(blockingFindings.map((f) => f.ruleId))];
    const warningRules = [...new Set(warningFindings.map((f) => f.ruleId))];

    let status = "PASS";
    if (blockingFindings.length > 0) status = "FAIL";
    else if (warningFindings.length > 0) status = "WARN";

    return {
      id: profile.id,
      client: profile.client,
      status,
      blockingCount: blockingFindings.length,
      warningCount: warningFindings.length,
      blockingRules,
      warningRules,
      reasons: blockingFindings.slice(0, 5).map((f) => `[${f.ruleId}] ${f.message}`),
    };
  });

  const passed = clients.filter((c) => c.status === "PASS").length;
  const warned = clients.filter((c) => c.status === "WARN").length;
  const failed = clients.filter((c) => c.status === "FAIL").length;
  const ok = failed === 0 && (!failOnWarn || warned === 0);

  return {
    tool: "mcp-store-gate",
    version: VERSION,
    target,
    evaluatedAt: new Date().toISOString(),
    summary: {
      totalClients: clients.length,
      passed,
      warned,
      failed,
      allPassed: failed === 0 && warned === 0,
      exitCode: ok ? EXIT_CODES.PASS : EXIT_CODES.FAIL,
    },
    clients,
  };
}

export function formatClientMatrix(matrixResult, format = "text") {
  if (format === "json") {
    return JSON.stringify(matrixResult, null, 2) + "\n";
  }

  if (format === "markdown") {
    const lines = [];
    lines.push(`# mcp-store-gate Client Compatibility Matrix${matrixResult.target ? `: ${matrixResult.target}` : ""}`);
    lines.push("");
    lines.push("| Client | Status | Blocking | Warnings | Triggered Rules |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const c of matrixResult.clients) {
      const rules = [...c.blockingRules, ...c.warningRules.map((r) => `${r} (warn)`)].join(", ") || "none";
      lines.push(`| ${c.client} | ${c.status} | ${c.blockingCount} | ${c.warningCount} | ${rules} |`);
    }
    lines.push("");
    lines.push(`Summary: ${matrixResult.summary.passed}/${matrixResult.summary.totalClients} PASS, ${matrixResult.summary.warned} WARN, ${matrixResult.summary.failed} FAIL.`);
    return lines.join("\n") + "\n";
  }

  // text (default)
  const lines = [];
  lines.push(`mcp-store-gate client matrix${matrixResult.target ? `: ${matrixResult.target}` : ""}`);
  lines.push(`Summary: ${matrixResult.summary.passed}/${matrixResult.summary.totalClients} PASS | ${matrixResult.summary.warned} WARN | ${matrixResult.summary.failed} FAIL`);
  lines.push("");
  const header = `${"Client".padEnd(23)} ${"Status".padEnd(8)} ${"Block".padEnd(7)} ${"Warn".padEnd(6)} Rules`;
  lines.push(header);
  lines.push("-".repeat(header.length + 12));
  for (const c of matrixResult.clients) {
    const rules = [...c.blockingRules, ...c.warningRules.map((r) => `${r}(w)`)].join(", ") || "none";
    lines.push(`${c.client.padEnd(23)} ${c.status.padEnd(8)} ${String(c.blockingCount).padEnd(7)} ${String(c.warningCount).padEnd(6)} ${rules}`);
  }
  return lines.join("\n") + "\n";
}
