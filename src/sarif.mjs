import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { VERSION } from "./version.mjs";

export const SARIF_SCHEMA_URI = "https://json.schemastore.org/sarif-2.1.0.json";
export const SARIF_INFORMATION_URI = "https://github.com/epistemedeus/mcp-store-gate";
export const GUIDES_BASE_URI = "https://storegate-live-api-production.up.railway.app/guides";

const GUIDE = Object.freeze({
  index: "",
  oauth002: "/fixing-oauth-2-1-prm-trailing-slash-mismatches-oauth-002",
  oauthDcr: "/dynamic-client-registration-dcr-scopes-supported-mcp-oauth",
  annotations: "/readonlyhint-true-mcp-server-rejection-tool-audit",
  promptSteering: "/prompt-steering-lint-removing-hidden-rejections-mcp-tools",
  chatgptEvals: "/chatgpt-apps-submission-guide-5-positive-3-negative-tests",
  semantic: "/http-200-silent-failures-ai-agents-wrong-company",
  saasState: "/state-of-production-saas-mcp-servers-dec-2026",
  badge: "/live-mcp-store-gate-status-badge-github-readme",
});

// severity class -> SARIF default level + GitHub security-severity score
const CLASS = Object.freeze({
  critical: { level: "error", score: "8.8", precision: "very-high" },
  high: { level: "error", score: "7.5", precision: "high" },
  medium: { level: "error", score: "5.5", precision: "high" },
  warning: { level: "warning", score: "3.5", precision: "high" },
  info: { level: "note", score: "1.0", precision: "medium" },
});

const DEFINITIONS = [
  ["OAUTH-001", "OAuthMetadataMissing", "high", "oauth", GUIDE.index, "OAuth metadata is missing or malformed", "Protected Resource Metadata (RFC 9728) or Authorization Server Metadata (RFC 8414) is missing, malformed, or lacks required fields such as resource or authorization_servers."],
  ["OAUTH-002", "PrmResourceMismatch", "critical", "oauth", GUIDE.oauth002, "PRM resource or issuer is not canonical", "The RFC 9728 resource, authorization_servers entry, or RFC 8414 issuer differs from the canonical endpoint URL: path mismatch, trailing-slash mismatch, percent-encoded slash, surrounding whitespace, or explicit default port."],
  ["OAUTH-003", "ScopesSupportedInvalid", "critical", "oauth", GUIDE.oauthDcr, "scopes_supported is missing, empty, or lacks a write scope", "scopes_supported must be a non-empty array of clean scope strings, and servers with mutating tools must advertise a write scope."],
  ["OAUTH-004", "OAuthEndpointNotHttps", "high", "oauth", GUIDE.oauth002, "OAuth endpoint does not use https", "The PRM resource, authorization server, issuer, or endpoint URL must use the https:// scheme."],
  ["OAUTH-005", "PkceS256Missing", "high", "oauth", GUIDE.oauthDcr, "PKCE S256 is not advertised", "OAuth 2.1 requires S256 in code_challenge_methods_supported."],
  ["OAUTH-006", "AuthorizationEndpointMissing", "high", "oauth", GUIDE.oauthDcr, "Authorization Server endpoint is missing", "Authorization Server Metadata must publish authorization_endpoint and token_endpoint."],
  ["OAUTH-007", "DcrRegistrationEndpointMissing", "high", "oauth", GUIDE.oauthDcr, "Dynamic Client Registration endpoint is missing", "MCP clients that register dynamically need registration_endpoint in Authorization Server Metadata."],

  ["TOOL-ANN-001", "ToolAnnotationsMissing", "high", "tools", GUIDE.annotations, "Tool annotations are missing or incomplete", "Every tool should declare annotations with readOnlyHint, destructiveHint, idempotentHint, and openWorldHint."],
  ["TOOL-ANN-002", "ReadOnlyHintContradiction", "critical", "tools", GUIDE.annotations, "Mutating or executing tool is marked readOnlyHint true", "Tools that execute SQL, run commands, delete, create, send, charge, or otherwise mutate state must not declare readOnlyHint: true."],
  ["TOOL-ANN-003", "DestructiveHintContradiction", "high", "tools", GUIDE.annotations, "Tool annotation hints contradict each other", "destructiveHint, idempotentHint, and readOnlyHint must be mutually consistent."],
  ["TOOL-ANN-004", "OpenWorldHintMissing", "warning", "tools", GUIDE.annotations, "openWorldHint is not declared", "Declaring openWorldHint explicitly tells reviewers whether the tool reaches external systems."],

  ["TOOL-TITLE-001", "ToolTitleMissing", "medium", "tools", GUIDE.annotations, "Tool title is missing or misplaced", "Each tool should carry a human-readable title in the top-level title field expected by clients."],
  ["TOOL-TITLE-002", "ToolTitleInvalid", "medium", "tools", GUIDE.annotations, "Tool title is invalid", "The tool title must be a clean, non-empty human-readable string."],
  ["TOOL-TITLE-003", "ToolTitleStyle", "warning", "tools", GUIDE.annotations, "Tool title style can be improved", "The tool title differs from the recommended display style."],

  ["TOOL-PROMPT-001", "PromptSteeringDetected", "critical", "tools", GUIDE.promptSteering, "Tool description contains prompt-steering language", "Tool descriptions and server instructions must not contain hidden instructions that steer the model, such as directives to ignore prior instructions or always call a tool."],

  ["TOOL-MEGA-001", "MegaToolActionSelector", "medium", "tools", GUIDE.saasState, "Mega-tool dispatches many actions through one parameter", "A single tool that multiplexes many operations behind an action selector is hard for models and reviewers to use safely."],
  ["TOOL-MEGA-002", "MegaToolTooBroad", "medium", "tools", GUIDE.saasState, "Tool surface is too broad", "The tool accepts an overly broad set of operations or parameters."],
  ["TOOL-MEGA-003", "ToolSurfaceSize", "warning", "tools", GUIDE.saasState, "Tool surface size is large", "The number of tools or parameters is large enough to degrade tool selection."],

  ["TOOL-SCHEMA-001", "AdditionalPropertiesNotFalse", "high", "tools", GUIDE.chatgptEvals, "Object schema lacks additionalProperties false", "Every object schema in inputSchema and outputSchema should set additionalProperties: false recursively."],
  ["TOOL-SCHEMA-002", "ToolSchemaInvalid", "high", "tools", GUIDE.chatgptEvals, "Tool schema is invalid", "inputSchema or outputSchema must be a valid JSON Schema object."],

  ["REG-001", "ServerJsonInvalid", "medium", "registry", GUIDE.index, "server.json is not valid JSON or not an object", "server.json must parse as a JSON object."],
  ["REG-002", "ServerJsonOversize", "medium", "registry", GUIDE.index, "server.json exceeds the 4096-byte cap", "The Official MCP Registry limits server.json to 4096 UTF-8 bytes."],
  ["REG-003", "ServerJsonRequiredField", "medium", "registry", GUIDE.index, "server.json required field is missing or invalid", "server.json requires name, description, and version, and name must use reverse-DNS namespace format."],
  ["REG-004", "ServerJsonVersionNotSemver", "medium", "registry", GUIDE.index, "server.json version is not immutable SemVer", "The Official MCP Registry requires an immutable SemVer version such as 1.0.0."],
  ["REG-005", "ServerJsonNoTransport", "medium", "registry", GUIDE.index, "server.json declares no packages or remotes", "server.json must declare at least one entry in packages or remotes."],
  ["REG-006", "ServerJsonUrlInvalid", "medium", "registry", GUIDE.index, "server.json URL is invalid or not public https", "Remote and repository URLs must be valid public https:// URLs."],
  ["REG-007", "ServerJsonSchemaMissing", "warning", "registry", GUIDE.index, "server.json $schema is missing", "server.json should declare $schema pointing to the Official MCP Registry schema."],

  ["EVAL-001", "PositiveTestCasesInsufficient", "medium", "evals", GUIDE.chatgptEvals, "Fewer than 5 positive test cases", "ChatGPT App review expects at least 5 positive test cases."],
  ["EVAL-002", "NegativeTestCasesInsufficient", "medium", "evals", GUIDE.chatgptEvals, "Fewer than 3 negative test cases", "ChatGPT App review expects at least 3 negative or graceful-failure test cases."],
  ["EVAL-003", "PositiveTestCaseInvalid", "medium", "evals", GUIDE.chatgptEvals, "Positive test case is incomplete", "Each positive case needs an id, prompt, expected_tool that exists, and assertions or expected_outcome."],
  ["EVAL-004", "NegativeTestCaseInvalid", "medium", "evals", GUIDE.chatgptEvals, "Negative test case is incomplete", "Each negative case needs an id, prompt, expected refusal behavior, and rationale."],
  ["EVAL-005", "DuplicateTestPrompt", "warning", "evals", GUIDE.chatgptEvals, "Duplicate test prompt", "Each test case should use a distinct prompt."],

  ["SEM-000", "SemanticSpecInvalid", "high", "semantic", GUIDE.semantic, "Semantic spec is invalid", "semantic.json must parse and each case must be a well-formed object."],
  ["SEM-001", "SemanticEntityMismatch", "critical", "semantic", GUIDE.semantic, "HTTP 200 response belongs to the wrong entity", "The response CIK, ticker, or entity name does not match the requested entity, for example CIK 0000789019 (Microsoft) returned for Apple (0000320193)."],
  ["SEM-002", "SemanticFieldRenamed", "high", "semantic", GUIDE.semantic, "HTTP 200 response renamed required fields", "Required response fields are missing or renamed, which silently breaks downstream agents."],
  ["SEM-003", "SemanticUnitDrift", "high", "semantic", GUIDE.semantic, "HTTP 200 response changed units or currency", "Amounts, units, or currencies drifted, for example cents reported as dollars or USDC mixed with USD."],
  ["SEM-004", "SemanticStaleQuote", "high", "semantic", GUIDE.semantic, "HTTP 200 response carries a stale quote", "A payment quote or timestamp is expired or stale."],

  ["LIVE-001", "LiveProbeFailed", "high", "live", GUIDE.saasState, "Live MCP endpoint probe failed", "The live endpoint URL is invalid, uses an unsupported protocol, or did not respond to read-only discovery."],
  ["LIVE-002", "LiveOAuthMetadataNotDiscovered", "info", "live", GUIDE.oauth002, "No OAuth metadata discovered", "No OAuth 2.1 PRM or Authorization Server metadata was found at the /.well-known endpoints, which is normal for public servers without OAuth."],
  ["LIVE-003", "LiveToolsListUnavailable", "warning", "live", GUIDE.saasState, "Live tools/list unavailable", "The live MCP endpoint did not return a tools/list result during the read-only probe."],

  ["CLI-JSON", "InputJsonInvalid", "medium", "input", GUIDE.index, "Input file is not valid JSON", "A bundle file could not be parsed as JSON."],
  ["CLI-EMPTY", "BundleFilesMissing", "medium", "input", GUIDE.badge, "No recognized MCP bundle files found", "The target path contains none of server.json, oauth.json, tools.json, evals.json, or semantic.json."],
];

function toRule([id, name, cls, family, guide, short, full]) {
  const c = CLASS[cls];
  return Object.freeze({
    id,
    name,
    shortDescription: { text: short },
    fullDescription: { text: full },
    helpUri: GUIDES_BASE_URI + guide,
    defaultConfiguration: { level: c.level },
    properties: {
      tags: ["security", "mcp", family],
      precision: c.precision,
      "security-severity": c.score,
    },
  });
}

export const SARIF_RULE_CATALOG = Object.freeze(DEFINITIONS.map(toRule));

const RULE_INDEX = new Map(SARIF_RULE_CATALOG.map((r, i) => [r.id, i]));

const LEVEL_BY_SEVERITY = Object.freeze({ error: "error", warning: "warning", info: "note" });

function isUrl(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

export function toRelativeArtifactUri(findingPath, target = "", fallback = "server.json") {
  let p = typeof findingPath === "string" ? findingPath : "";
  p = p.split("#")[0].trim();
  if (!p || isUrl(p)) {
    const t = typeof target === "string" ? target.split("#")[0].trim() : "";
    if (t && !isUrl(t)) p = t;
    else return isUrl(t) || isUrl(findingPath || "") ? "mcp-server.json" : fallback;
  }
  p = p.replace(/\\/g, "/");
  if (path.isAbsolute(p) || /^[A-Za-z]:\//.test(p)) {
    const rel = path.relative(process.cwd(), p).replace(/\\/g, "/");
    p = rel && !rel.startsWith("..") ? rel : path.basename(p);
  }
  p = p.replace(/^\.\//, "").replace(/^\/+/, "");
  try {
    if (p && fs.statSync(p).isDirectory()) p = p.replace(/\/+$/, "") + "/" + fallback;
  } catch {
    // Path is not on disk (for example a virtual bundle label); keep it as is.
  }
  return p || fallback;
}

function fingerprint(ruleId, uri, pointer, message) {
  return crypto.createHash("sha256").update([ruleId, uri, pointer, message].join("\u0000")).digest("hex").slice(0, 32);
}

function dynamicRule(id, level) {
  const score = level === "error" ? "5.5" : level === "warning" ? "3.5" : "1.0";
  return {
    id,
    name: id.split(/[^A-Za-z0-9]+/).filter(Boolean).map((s) => s[0].toUpperCase() + s.slice(1).toLowerCase()).join("") || "UnknownRule",
    shortDescription: { text: `mcp-store-gate finding ${id}` },
    fullDescription: { text: `Finding ${id} reported by mcp-store-gate.` },
    helpUri: GUIDES_BASE_URI,
    defaultConfiguration: { level },
    properties: { tags: ["security", "mcp"], precision: "medium", "security-severity": score },
  };
}

/**
 * Convert one mcp-store-gate report ({ findings, summary, target }) or an array of
 * reports into a SARIF 2.1.0 log ready for github/codeql-action/upload-sarif.
 */
export function formatSarif(report, options = {}) {
  const reports = Array.isArray(report) ? report : [report || {}];
  const rules = SARIF_RULE_CATALOG.map((r) => structuredClone(r));
  const index = new Map(RULE_INDEX);
  const results = [];

  for (const rep of reports) {
    const target = options.target ?? rep.target ?? "";
    for (const f of rep.findings || []) {
      const ruleId = String(f.ruleId || "CLI-JSON");
      const level = LEVEL_BY_SEVERITY[f.severity] || "warning";
      if (!index.has(ruleId)) {
        index.set(ruleId, rules.length);
        rules.push(dynamicRule(ruleId, level));
      }
      const rawPath = typeof f.path === "string" ? f.path : "";
      const pointer = rawPath.includes("#") ? rawPath.slice(rawPath.indexOf("#")) : "";
      const uri = toRelativeArtifactUri(rawPath, target, options.fallbackArtifact);
      const message = String(f.message || ruleId);
      const result = {
        ruleId,
        ruleIndex: index.get(ruleId),
        level,
        message: { text: pointer ? `${message} (at ${rawPath.split("#")[0]}${pointer})` : message },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri },
              region: { startLine: 1 },
            },
          },
        ],
        partialFingerprints: {
          primaryLocationLineHash: fingerprint(ruleId, uri, pointer, message),
        },
      };
      if (f.severity && f.severity !== "error" && f.severity !== "warning" && f.severity !== "info") {
        result.level = "warning";
      }
      results.push(result);
    }
  }

  const log = {
    $schema: SARIF_SCHEMA_URI,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "mcp-store-gate",
            version: VERSION,
            semanticVersion: VERSION,
            informationUri: SARIF_INFORMATION_URI,
            rules,
          },
        },
        results,
        columnKind: "utf16CodeUnits",
      },
    ],
  };
  return JSON.stringify(log, null, 2) + "\n";
}
