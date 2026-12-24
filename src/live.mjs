import { makeFinding, SEVERITY } from "./types.mjs";
import { checkOAuthMetadata } from "./rules/oauth.mjs";
import { checkServerJson } from "./rules/server-json.mjs";
import { checkToolsManifest } from "./rules/tools.mjs";

import { VERSION } from "./version.mjs";

const USER_AGENT = `mcp-store-gate/${VERSION} (read-only)`;

export function parseResourceMetadataUrl(wwwAuthenticate) {
  if (typeof wwwAuthenticate !== "string" || wwwAuthenticate.trim().length === 0) return null;
  const quoted = wwwAuthenticate.match(/resource_metadata\s*=\s*"([^"]+)"/i);
  if (quoted && quoted[1]) return quoted[1].trim();
  const bare = wwwAuthenticate.match(/resource_metadata\s*=\s*([^,\s;]+)/i);
  if (bare && bare[1]) return bare[1].trim();
  return null;
}

export function parseSseJson(text) {
  if (typeof text !== "string") return null;
  let dataBuf = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      dataBuf.push(line.slice(5).trim());
    } else if (line.trim() === "" && dataBuf.length > 0) {
      const joined = dataBuf.join("\n");
      dataBuf = [];
      if (joined.startsWith("{") || joined.startsWith("[")) {
        try { return JSON.parse(joined); } catch { /* continue */ }
      }
    }
  }
  if (dataBuf.length > 0) {
    const joined = dataBuf.join("\n");
    if (joined.startsWith("{") || joined.startsWith("[")) {
      try { return JSON.parse(joined); } catch { /* ignore */ }
    }
  }
  return null;
}

async function fetchJsonSafe(url, { method = "GET", headers = {}, body = undefined, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/event-stream",
        ...headers,
      },
      body,
      redirect: "follow",
      signal: controller.signal,
    });
    const text = await res.text();
    const contentType = res.headers.get("content-type") || "";
    let json = null;
    if (text.trim().startsWith("{") || text.trim().startsWith("[")) {
      try { json = JSON.parse(text); } catch { /* ignore */ }
    } else if (contentType.includes("text/event-stream")) {
      json = parseSseJson(text);
    }
    return {
      ok: res.ok,
      status: res.status,
      url: res.url,
      contentType,
      headers: Object.fromEntries(res.headers.entries()),
      text: text.slice(0, 1024 * 256),
      json,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url,
      contentType: "",
      headers: {},
      text: "",
      json: null,
      error: err?.name === "AbortError" ? `timeout after ${timeoutMs}ms` : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeMcpEndpoint(mcpUrl, { timeoutMs, observations, findings }) {
  const initBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-store-gate", version: VERSION },
    },
  });
  const initRes = await fetchJsonSafe(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: initBody,
    timeoutMs,
  });
  const wwwAuth = initRes.headers["www-authenticate"] || null;
  const resourceMetadataUrl = parseResourceMetadataUrl(wwwAuth);
  observations.endpoints[`POST ${mcpUrl} (initialize)`] = {
    status: initRes.status,
    hasJson: Boolean(initRes.json),
    wwwAuthenticate: wwwAuth,
    resourceMetadataUrl,
    error: initRes.error,
  };

  if (initRes.ok && initRes.json?.result) {
    observations.mcpEndpointProbed = mcpUrl;
    const sessionId = initRes.headers["mcp-session-id"];
    const listHeaders = { "Content-Type": "application/json" };
    if (sessionId) listHeaders["Mcp-Session-Id"] = sessionId;
    const listBody = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const listRes = await fetchJsonSafe(mcpUrl, {
      method: "POST",
      headers: listHeaders,
      body: listBody,
      timeoutMs,
    });
    observations.endpoints[`POST ${mcpUrl} (tools/list)`] = {
      status: listRes.status,
      hasJson: Boolean(listRes.json),
      error: listRes.error,
    };
    const tools = listRes.json?.result?.tools;
    if (Array.isArray(tools)) {
      observations.toolCount = tools.length;
      const instructions = initRes.json?.result?.instructions || "";
      findings.push(...checkToolsManifest({ tools, instructions }, { filePath: `${mcpUrl}#tools/list` }));
    }
    return { initialized: true, resourceMetadataUrl };
  }

  return { initialized: false, resourceMetadataUrl };
}

export async function probeLiveServer(targetUrl, { timeoutMs = 8000, probeMcp = true } = {}) {
  const findings = [];
  const observations = {
    targetUrl,
    probedAt: new Date().toISOString(),
    endpoints: {},
    mcpEndpointProbed: null,
    toolCount: null,
  };

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    findings.push(makeFinding({
      ruleId: "LIVE-001",
      severity: SEVERITY.ERROR,
      category: "live",
      path: targetUrl,
      message: `Invalid target URL: '${targetUrl}'`,
    }));
    return { findings, observations };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    findings.push(makeFinding({
      ruleId: "LIVE-001",
      severity: SEVERITY.ERROR,
      category: "live",
      path: targetUrl,
      message: `Unsupported protocol '${parsed.protocol}'`,
    }));
    return { findings, observations };
  }

  const origin = parsed.origin;
  const pathSuffix = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";

  // 1. Probe /.well-known/mcp.json or server-card.json
  let advertisedMcpUrl = null;
  for (const cardPath of ["/.well-known/mcp.json", "/.well-known/mcp/server-card.json"]) {
    const cardUrl = `${origin}${cardPath}`;
    const res = await fetchJsonSafe(cardUrl, { timeoutMs });
    observations.endpoints[cardUrl] = { status: res.status, hasJson: Boolean(res.json), error: res.error };
    if (res.ok && res.json && typeof res.json === "object") {
      if (typeof res.json.url === "string" && /^https?:\/\//i.test(res.json.url)) {
        advertisedMcpUrl = res.json.url;
      } else if (Array.isArray(res.json.remotes) && typeof res.json.remotes[0]?.url === "string") {
        advertisedMcpUrl = res.json.remotes[0].url;
      }
      if (res.json.name && res.json.version) {
        findings.push(...checkServerJson(res.text, { filePath: cardUrl }));
      }
      if (Array.isArray(res.json.tools)) {
        const hasObjectTools = res.json.tools.some((t) => t && typeof t === "object");
        if (hasObjectTools) {
          observations.toolCount = res.json.tools.length;
          findings.push(...checkToolsManifest(res.json, { filePath: cardUrl }));
        } else {
          observations.cardToolNamesCount = res.json.tools.length;
        }
      }
      break;
    }
  }

  // 2. Optional read-only MCP Streamable HTTP initialize + tools/list (NEVER tools/call)
  let discoveredResourceMetadataUrl = null;
  if (probeMcp) {
    const primary = await probeMcpEndpoint(targetUrl, { timeoutMs, observations, findings });
    if (primary.resourceMetadataUrl) discoveredResourceMetadataUrl = primary.resourceMetadataUrl;

    if (!primary.initialized && advertisedMcpUrl && advertisedMcpUrl !== targetUrl) {
      const secondary = await probeMcpEndpoint(advertisedMcpUrl, { timeoutMs, observations, findings });
      if (secondary.resourceMetadataUrl && !discoveredResourceMetadataUrl) {
        discoveredResourceMetadataUrl = secondary.resourceMetadataUrl;
      }
    }
  }

  // 3. Probe OAuth Protected Resource Metadata (RFC 9728, prioritizing WWW-Authenticate resource_metadata)
  const prmCandidates = [];
  if (discoveredResourceMetadataUrl) prmCandidates.push(discoveredResourceMetadataUrl);
  if (pathSuffix) prmCandidates.push(`${origin}/.well-known/oauth-protected-resource${pathSuffix}`);
  prmCandidates.push(`${origin}/.well-known/oauth-protected-resource`);

  let prm = null;
  let prmUrlHit = null;
  for (const u of [...new Set(prmCandidates)]) {
    const res = await fetchJsonSafe(u, { timeoutMs });
    observations.endpoints[u] = { status: res.status, hasJson: Boolean(res.json), error: res.error };
    if (res.ok && res.json && typeof res.json === "object") {
      prm = res.json;
      prmUrlHit = u;
      break;
    }
  }

  // 4. Probe OAuth Authorization Server Metadata (RFC 8414)
  let asMeta = null;
  let asUrlHit = null;
  const asCandidates = [];
  if (prm && Array.isArray(prm.authorization_servers)) {
    for (const srv of prm.authorization_servers) {
      if (typeof srv === "string") {
        const clean = srv.replace(/\/+$/, "");
        asCandidates.push(`${clean}/.well-known/oauth-authorization-server`);
        asCandidates.push(`${clean}/.well-known/openid-configuration`);
      }
    }
  }
  asCandidates.push(`${origin}/.well-known/oauth-authorization-server`);

  for (const u of [...new Set(asCandidates)]) {
    const res = await fetchJsonSafe(u, { timeoutMs });
    observations.endpoints[u] = { status: res.status, hasJson: Boolean(res.json), error: res.error };
    if (res.ok && res.json && typeof res.json === "object") {
      asMeta = res.json;
      asUrlHit = u;
      break;
    }
  }

  if (prm || asMeta) {
    observations.prm = prm;
    observations.asMetadata = asMeta;
    findings.push(...checkOAuthMetadata({ prm, asMetadata: asMeta, endpointUrl: targetUrl }, { filePath: prmUrlHit || asUrlHit || targetUrl }));
  } else {
    findings.push(makeFinding({
      ruleId: "LIVE-002",
      severity: SEVERITY.INFO,
      category: "live",
      path: targetUrl,
      message: "No OAuth 2.1 PRM or Authorization Server metadata discovered at /.well-known endpoints (public or non-OAuth server)",
    }));
  }

  return { findings, observations };
}
