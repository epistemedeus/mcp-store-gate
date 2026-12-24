// Terminal funnel report renderer. Uses plain ASCII only.
import { CLIENT_FAMILIES, FUNNEL_STAGES } from "./classifier.mjs";

const BAR_WIDTH = 32;

function pct(x) {
  return `${(Math.round((Number(x) || 0) * 1000) / 10).toFixed(1)}%`;
}

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

function padLeft(s, n) {
  s = String(s);
  return s.length >= n ? s : " ".repeat(n - s.length) + s;
}

function topEntries(obj, limit = 10) {
  return Object.entries(obj || {})
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit);
}

function table(title, rows, labelWidth = 22) {
  const lines = [title];
  if (!rows.length) {
    lines.push("  (none yet)");
    return lines;
  }
  const total = rows.reduce((a, [, v]) => a + v, 0) || 1;
  for (const [k, v] of rows) {
    lines.push(`  ${pad(k, labelWidth)} ${padLeft(v, 7)}  ${padLeft(pct(v / total), 7)}`);
  }
  return lines;
}

export function renderReport(m) {
  const f = m.funnel || {};
  const cr = m.conversion_rates || {};
  const max = Math.max(1, ...FUNNEL_STAGES.map((s) => Number(f[s]) || 0));
  const lines = [];
  lines.push(`mcp-agent-analytics funnel report: ${m.service || "service"}`);
  lines.push(`generated ${m.generated_at_utc || ""}   uptime ${m.uptime_s ?? 0}s`);
  lines.push("");
  lines.push(`external requests   ${m.total_external_requests ?? 0}`);
  lines.push(`unique sessions     ${m.unique_sessions ?? 0}`);
  lines.push(`returning sessions  ${m.returning_sessions ?? 0}   return rate ${pct(m.return_rate)}`);
  lines.push(`day-2+ sessions     ${m.repeat_day2_plus_sessions ?? 0}`);
  lines.push("");
  lines.push("Funnel");
  const stepConv = {
    initialize: cr.discovery_to_initialize,
    "tools/list": cr.initialize_to_tools_list,
    "tools/call": cr.tools_list_to_tools_call,
    paid_conversion: cr.challenge_402_to_paid,
  };
  for (const stage of FUNNEL_STAGES) {
    const v = Number(f[stage]) || 0;
    const len = v === 0 ? 0 : Math.max(1, Math.round((v / max) * BAR_WIDTH));
    const conv = stage in stepConv ? `  (${pct(stepConv[stage])} from previous step)` : "";
    lines.push(`  ${pad(stage, 16)} ${padLeft(v, 7)}  ${pad("#".repeat(len), BAR_WIDTH)}${conv}`);
  }
  lines.push("");
  const clients = CLIENT_FAMILIES.map((c) => [c, Number((m.by_client || {})[c]) || 0]);
  lines.push(...table("Client families", clients));
  lines.push("");
  lines.push(...table("Protocol versions", topEntries(m.by_protocol_version)));
  lines.push("");
  lines.push(...table("Top referrers", topEntries(m.by_ref)));
  lines.push("");
  lines.push(...table("Top tools", topEntries(m.by_tool), 28));
  return lines.join("\n") + "\n";
}
