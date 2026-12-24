import fs from "node:fs";
import path from "node:path";
import { checkServerJson } from "./rules/server-json.mjs";
import { checkOAuthMetadata } from "./rules/oauth.mjs";
import { checkToolsManifest } from "./rules/tools.mjs";
import { checkEvalScaffold, generateEvalScaffold } from "./rules/scaffold.mjs";
import { checkSemanticSpec, checkSemanticCase, normalizeCik } from "./rules/semantic.mjs";
import { probeLiveServer, parseResourceMetadataUrl, parseSseJson } from "./live.mjs";
import { summarizeFindings, makeFinding, SEVERITY, EXIT_CODES } from "./types.mjs";
import { formatTextReport, formatJsonReport, formatGithubAnnotations } from "./formatters.mjs";

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return { raw, data: JSON.parse(raw) };
}

export function checkBundlePath(targetPath, { failOnWarn = false, requiredScopes = [] } = {}) {
  const findings = [];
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
      return { findings, summary: summarizeFindings(findings, { failOnWarn }) };
    }

    if (base.includes("server")) {
      findings.push(...checkServerJson(raw, { filePath: targetPath }));
    } else if (base.includes("oauth")) {
      findings.push(...checkOAuthMetadata(data, { filePath: targetPath, requiredScopes }));
    } else if (base.includes("tool")) {
      findings.push(...checkToolsManifest(data, { filePath: targetPath }));
    } else if (base.includes("eval") || base.includes("scaffold")) {
      findings.push(...checkEvalScaffold(data, { filePath: targetPath }));
    } else if (base.includes("semantic") || base.includes("response")) {
      findings.push(...checkSemanticSpec(data, { filePath: targetPath }));
    } else {
      // Auto-detect by shape
      if (data.prm || data.asMetadata || data.authorization_servers) {
        findings.push(...checkOAuthMetadata(data.prm || data.asMetadata ? data : { prm: data }, { filePath: targetPath, requiredScopes }));
      } else if (Array.isArray(data) || Array.isArray(data.tools)) {
        findings.push(...checkToolsManifest(data, { filePath: targetPath }));
      } else if (Array.isArray(data.positive) || Array.isArray(data.negative)) {
        findings.push(...checkEvalScaffold(data, { filePath: targetPath }));
      } else if (Array.isArray(data.cases) && data.cases[0]?.actual !== undefined) {
        findings.push(...checkSemanticSpec(data, { filePath: targetPath }));
      } else {
        findings.push(...checkServerJson(raw, { filePath: targetPath }));
      }
    }

    return { findings, summary: summarizeFindings(findings, { failOnWarn }) };
  }

  // Directory bundle check
  let loadedTools = null;
  let loadedOAuth = null;
  let checkedAny = false;

  const serverFile = path.join(targetPath, "server.json");
  if (fs.existsSync(serverFile)) {
    checkedAny = true;
    const raw = fs.readFileSync(serverFile, "utf8");
    findings.push(...checkServerJson(raw, { filePath: serverFile }));
  }

  const oauthFile = path.join(targetPath, "oauth.json");
  if (fs.existsSync(oauthFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(oauthFile);
      loadedOAuth = data;
      findings.push(...checkOAuthMetadata(data, { filePath: oauthFile, requiredScopes }));
    } catch (err) {
      findings.push(makeFinding({ ruleId: "OAUTH-001", severity: SEVERITY.ERROR, category: "oauth", path: oauthFile, message: `Invalid JSON: ${err.message}` }));
    }
  }

  const toolsFile = path.join(targetPath, "tools.json");
  if (fs.existsSync(toolsFile)) {
    checkedAny = true;
    try {
      const { data } = readJsonFile(toolsFile);
      loadedTools = Array.isArray(data) ? data : (Array.isArray(data?.tools) ? data.tools : null);
      findings.push(...checkToolsManifest(data, { filePath: toolsFile }));
    } catch (err) {
      findings.push(makeFinding({ ruleId: "TOOL-SCHEMA-002", severity: SEVERITY.ERROR, category: "schema", path: toolsFile, message: `Invalid JSON: ${err.message}` }));
    }
  }

  for (const evalName of ["evals.json", "scaffold.json"]) {
    const evalFile = path.join(targetPath, evalName);
    if (fs.existsSync(evalFile)) {
      checkedAny = true;
      try {
        const { data } = readJsonFile(evalFile);
        findings.push(...checkEvalScaffold(data, { filePath: evalFile, tools: loadedTools }));
      } catch (err) {
        findings.push(makeFinding({ ruleId: "EVAL-001", severity: SEVERITY.ERROR, category: "eval-scaffold", path: evalFile, message: `Invalid JSON: ${err.message}` }));
      }
      break;
    }
  }

  for (const semName of ["semantic.json", "responses.json"]) {
    const semFile = path.join(targetPath, semName);
    if (fs.existsSync(semFile)) {
      checkedAny = true;
      try {
        const { data } = readJsonFile(semFile);
        findings.push(...checkSemanticSpec(data, { filePath: semFile }));
      } catch (err) {
        findings.push(makeFinding({ ruleId: "SEM-000", severity: SEVERITY.ERROR, category: "semantic", path: semFile, message: `Invalid JSON: ${err.message}` }));
      }
      break;
    }
  }


  // Cross-check: if tools.json declares mutating/non-read-only tools and oauth.json declares scopes_supported without any write scope, flag OAUTH-003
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

  return { findings, summary: summarizeFindings(findings, { failOnWarn }) };
}

export {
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
  SEVERITY,
  EXIT_CODES,
};
