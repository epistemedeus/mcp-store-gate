import fs from "node:fs";
import path from "node:path";
import { VERSION } from "./version.mjs";
import { checkServerJson } from "./rules/server-json.mjs";
import { checkOAuthMetadata } from "./rules/oauth.mjs";
import { checkToolsManifest } from "./rules/tools.mjs";
import { checkEvalScaffold, generateEvalScaffold } from "./rules/scaffold.mjs";
import { checkSemanticSpec, checkSemanticCase, normalizeCik } from "./rules/semantic.mjs";
import { probeLiveServer, parseResourceMetadataUrl, parseSseJson } from "./live.mjs";
import { summarizeFindings, makeFinding, SEVERITY, EXIT_CODES } from "./types.mjs";
import { formatTextReport, formatJsonReport, formatGithubAnnotations } from "./formatters.mjs";
import {
  generateRemediationPatches,
  formatRemediationPatches,
  addAdditionalPropertiesFalse,
  neutralizeToolDescription,
  buildUnifiedDiff,
} from "./patch.mjs";
import {
  evaluateClientMatrix,
  formatClientMatrix,
  CLIENT_PROFILES,
} from "./matrix.mjs";

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return { raw, data: JSON.parse(raw) };
}

export function checkBundlePath(targetPath, { failOnWarn = false, requiredScopes = [] } = {}) {
  const findings = [];
  const context = {};
  const stat = fs.statSync(targetPath);

  if (stat.isFile()) {
    const base = path.basename(targetPath).toLowerCase();
    const raw = fs.readFileSync(targetPath, "utf8");
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "CLI-JSON",
        severity: SEVERITY.ERROR,
        category: "input",
        path: targetPath,
        message: `Invalid JSON in '${targetPath}': ${err.message}`,
      }));
      return { findings, summary: summarizeFindings(findings, { failOnWarn }), context };
    }

    if (base.includes("server")) {
      context.serverJson = data;
      findings.push(...checkServerJson(raw, { filePath: targetPath }));
    } else if (base.includes("oauth")) {
      context.oauth = data;
      findings.push(...checkOAuthMetadata(data, { filePath: targetPath, requiredScopes }));
    } else if (base.includes("tool")) {
      context.tools = Array.isArray(data) ? data : (Array.isArray(data?.tools) ? data.tools : []);
      findings.push(...checkToolsManifest(data, { filePath: targetPath }));
    } else if (base.includes("eval") || base.includes("scaffold")) {
      findings.push(...checkEvalScaffold(data, { filePath: targetPath }));
    } else if (base.includes("semantic") || base.includes("response")) {
      findings.push(...checkSemanticSpec(data, { filePath: targetPath }));
    } else {
      if (data.prm || data.asMetadata || data.authorization_servers) {
        context.oauth = data.prm || data.asMetadata ? data : { prm: data };
        findings.push(...checkOAuthMetadata(context.oauth, { filePath: targetPath, requiredScopes }));
      } else if (Array.isArray(data) || Array.isArray(data.tools)) {
        context.tools = Array.isArray(data) ? data : data.tools;
        findings.push(...checkToolsManifest(data, { filePath: targetPath }));
      } else if (data.positive || data.negative) {
        findings.push(...checkEvalScaffold(data, { filePath: targetPath }));
      } else if (data.cases || data.expected) {
        findings.push(...checkSemanticSpec(data, { filePath: targetPath }));
      } else {
        context.serverJson = data;
        findings.push(...checkServerJson(raw, { filePath: targetPath }));
      }
    }
    return { findings, summary: summarizeFindings(findings, { failOnWarn }), context };
  }

  let checkedAny = false;
  let loadedTools = null;
  let loadedOAuth = null;

  const serverFile = path.join(targetPath, "server.json");
  if (fs.existsSync(serverFile)) {
    checkedAny = true;
    try {
      const { raw, data } = readJsonFile(serverFile);
      context.serverJson = data;
      findings.push(...checkServerJson(raw, { filePath: serverFile }));
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "REG-001",
        severity: SEVERITY.ERROR,
        category: "registry",
        path: serverFile,
        message: `Invalid JSON in server.json: ${err.message}`,
      }));
    }
  }

  const oauthFile = path.join(targetPath, "oauth.json");
  if (fs.existsSync(oauthFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(oauthFile);
      loadedOAuth = data;
      context.oauth = data;
      findings.push(...checkOAuthMetadata(data, { filePath: oauthFile, requiredScopes }));
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "OAUTH-001",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: oauthFile,
        message: `Invalid JSON in oauth.json: ${err.message}`,
      }));
    }
  }

  const toolsFile = path.join(targetPath, "tools.json");
  if (fs.existsSync(toolsFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(toolsFile);
      loadedTools = Array.isArray(data) ? data : (Array.isArray(data?.tools) ? data.tools : null);
      context.tools = loadedTools;
      findings.push(...checkToolsManifest(data, { filePath: toolsFile }));
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "TOOL-SCHEMA-002",
        severity: SEVERITY.ERROR,
        category: "schema",
        path: toolsFile,
        message: `Invalid JSON in tools.json: ${err.message}`,
      }));
    }
  }

  const evalFile = path.join(targetPath, "evals.json");
  if (fs.existsSync(evalFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(evalFile);
      findings.push(...checkEvalScaffold(data, { filePath: evalFile }));
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "EVAL-001",
        severity: SEVERITY.ERROR,
        category: "eval-scaffold",
        path: evalFile,
        message: `Invalid JSON in evals.json: ${err.message}`,
      }));
    }
  }

  const semanticFile = path.join(targetPath, "semantic.json");
  if (fs.existsSync(semanticFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(semanticFile);
      findings.push(...checkSemanticSpec(data, { filePath: semanticFile }));
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "SEM-000",
        severity: SEVERITY.ERROR,
        category: "semantic",
        path: semanticFile,
        message: `Invalid JSON in semantic.json: ${err.message}`,
      }));
    }
  }

  if (loadedTools && loadedOAuth) {
    const hasMutatingTool = loadedTools.some((t) => t?.annotations?.readOnlyHint === false || t?.annotations?.destructiveHint === true);
    if (hasMutatingTool) {
      const scopes = [
        ...(Array.isArray(loadedOAuth.prm?.scopes_supported) ? loadedOAuth.prm.scopes_supported : []),
        ...(Array.isArray(loadedOAuth.asMetadata?.scopes_supported) ? loadedOAuth.asMetadata.scopes_supported : []),
      ].filter((s) => typeof s === "string" && s.trim().length > 0);
      const hasWriteScope = scopes.some((s) => /(?:^|[:._-])(write|admin|delete|manage|mutate|edit|create|update|full|all)(?:$|[:._-])/i.test(s));
      if (scopes.length > 0 && !hasWriteScope) {
        findings.push(makeFinding({
          ruleId: "OAUTH-003",
          severity: SEVERITY.ERROR,
          category: "oauth",
          path: `${oauthFile}#/scopes_supported`,
          message: "Tools manifest includes mutating/non-read-only tools, but oauth.json scopes_supported lacks a write scope (for example 'mcp:write')",
          details: { declaredScopes: scopes },
        }));
      }
    }
  }

  if (!checkedAny) {
    findings.push(makeFinding({
      ruleId: "CLI-EMPTY",
      severity: SEVERITY.ERROR,
      category: "input",
      path: targetPath,
      message: `No recognized MCP bundle files (server.json, oauth.json, tools.json, evals.json, semantic.json) found in '${targetPath}'`,
    }));
  }

  return { findings, summary: summarizeFindings(findings, { failOnWarn }), context };
}

export { formatSarif, SARIF_RULE_CATALOG, SARIF_SCHEMA_URI, GUIDES_BASE_URI, toRelativeArtifactUri } from "./sarif.mjs";
export {
  generateOidcScaffold,
  formatOidcScaffold,
  buildServerJson,
  buildPublishWorkflow,
  validateNamespace,
  validateMcpUrl,
  SERVER_JSON_SCHEMA_2025_12_11,
} from "./init-oidc.mjs";

export {
  VERSION,
  checkServerJson,
  checkOAuthMetadata,
  checkToolsManifest,
  checkEvalScaffold,
  generateEvalScaffold,
  checkSemanticSpec,
  checkSemanticCase,
  normalizeCik,
  probeLiveServer,
  parseResourceMetadataUrl,
  parseSseJson,
  summarizeFindings,
  formatTextReport,
  formatJsonReport,
  formatGithubAnnotations,
  generateRemediationPatches,
  formatRemediationPatches,
  addAdditionalPropertiesFalse,
  neutralizeToolDescription,
  buildUnifiedDiff,
  evaluateClientMatrix,
  formatClientMatrix,
  CLIENT_PROFILES,
  SEVERITY,
  EXIT_CODES,
};
