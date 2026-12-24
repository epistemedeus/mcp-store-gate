// Client family, protocol version, session hash, attribution, and funnel stage classification.
import { createHash } from "node:crypto";

export const CLIENT_FAMILIES = Object.freeze([
  "claude",
  "chatgpt",
  "cursor",
  "cline",
  "kilo",
  "codex",
  "grok",
  "windsurf",
  "indexer/bot",
  "custom-agent",
]);

export const FUNNEL_STAGES = Object.freeze([
  "discovery",
  "initialize",
  "tools/list",
  "tools/call",
  "402_challenge",
  "paid_conversion",
  "repeat_day2+",
]);

// Order matters: codex is checked before chatgpt because Codex clients run on OpenAI infrastructure.
const FAMILY_RULES = [
  ["codex", /codex/],
  ["claude", /claude|anthropic/],
  ["chatgpt", /chatgpt|openai/],
  ["cursor", /cursor/],
  ["cline", /cline/],
  ["kilo", /kilo/],
  ["grok", /grok|\bx[\s._-]?ai\b/],
  ["windsurf", /windsurf|codeium/],
];

const CRAWLER_RE =
  /googlebot|bingbot|perplexitybot|oai-searchbot|gptbot|ccbot|ahrefsbot|semrushbot|duckduckbot|yandexbot|baiduspider|applebot|bytespider|amazonbot|petalbot|curl\/|wget\/|python-requests|python-urllib|go-http-client|scrapy|headlesschrome|phantomjs|\bbot\b|bot\/|spider|crawler|indexer/;

function lower(value) {
  return typeof value === "string" ? value.toLowerCase() : "";
}

export function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return undefined;
  const want = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === want) {
      const v = headers[key];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function clientInfoName(clientInfo) {
  if (!clientInfo) return "";
  if (typeof clientInfo === "string") return clientInfo;
  if (typeof clientInfo === "object") {
    return [clientInfo.name, clientInfo.title].filter((x) => typeof x === "string").join(" ");
  }
  return "";
}

function matchFamily(text) {
  for (const [family, re] of FAMILY_RULES) if (re.test(text)) return family;
  return null;
}

/**
 * Classify a request into a client family.
 * MCP clientInfo from initialize wins over the User-Agent because it names the calling application.
 */
export function classifyClient({ userAgent, clientInfo, headers } = {}) {
  const ua = lower(userAgent) || lower(headerValue(headers, "user-agent"));
  const info = lower(clientInfoName(clientInfo));
  if (info) {
    const fromInfo = matchFamily(info);
    if (fromInfo) return fromInfo;
  }
  const fromUa = matchFamily(ua);
  if (fromUa) return fromUa;
  if (CRAWLER_RE.test(ua)) return "indexer/bot";
  return "custom-agent";
}

function parseBody(body) {
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    try {
      return JSON.parse(body.toString());
    } catch {
      return null;
    }
  }
  return body;
}

function messagesOf(body) {
  const parsed = parseBody(body);
  if (!parsed) return [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

export function findClientInfo(body) {
  for (const msg of messagesOf(body)) {
    if (msg && typeof msg === "object" && msg.method === "initialize" && msg.params && msg.params.clientInfo) {
      return msg.params.clientInfo;
    }
  }
  return null;
}

export function rpcMethodsOf(body) {
  return messagesOf(body)
    .filter((m) => m && typeof m === "object" && typeof m.method === "string")
    .map((m) => ({ method: m.method, tool: m.method === "tools/call" && m.params && typeof m.params.name === "string" ? m.params.name : null }));
}

export function extractProtocolVersion({ headers, body } = {}) {
  for (const msg of messagesOf(body)) {
    if (msg && typeof msg === "object" && msg.method === "initialize") {
      const v = msg.params && msg.params.protocolVersion;
      if (typeof v === "string" && v.trim()) return v.trim().slice(0, 32);
    }
  }
  const fromHeader = headerValue(headers, "mcp-protocol-version");
  if (typeof fromHeader === "string" && fromHeader.trim()) return fromHeader.trim().slice(0, 32);
  return "unknown";
}

/** Privacy-safe salted SHA-256 session hash: 16 hex chars, never echoing the IP or User-Agent. */
export function computeSessionHash({ ip, userAgent, salt } = {}) {
  const material = `${salt ?? ""}|${ip ?? ""}|${userAgent ?? ""}`;
  return createHash("sha256").update(material).digest("hex").slice(0, 16);
}

export function dailySalt(baseSalt, nowMs = Date.now()) {
  return `${baseSalt ?? ""}|${new Date(nowMs).toISOString().slice(0, 10)}`;
}

const CHANNEL_RULES = [
  ["mcp-registry", /mcp[-_ ]?registry|registry\.modelcontextprotocol|modelcontextprotocol\.io/],
  ["cline-marketplace", /cline[-_ ]?marketplace|cline\.bot/],
  ["kilo-marketplace", /kilo[-_ ]?marketplace|kilocode/],
  ["x402-bazaar", /x402|bazaar|payai/],
  ["github", /github/],
  ["claude-directory", /claude\.ai|anthropic\.com/],
  ["chatgpt-directory", /chatgpt\.com|openai\.com/],
  ["search", /google\.|bing\.com|duckduckgo|perplexity\.ai/],
  ["social", /(^|\.)x\.com|twitter\.com|(^|\.)t\.co$|linkedin\.com|reddit\.com|news\.ycombinator/],
];

function sanitizeRef(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/[^a-z0-9._:/+-]/g, "").slice(0, 64);
}

function hostOf(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function channelFor(ref) {
  const r = lower(ref);
  if (!r || r === "direct") return "direct";
  for (const [channel, re] of CHANNEL_RULES) if (re.test(r)) return channel;
  return "referral";
}

/** Normalize ref, utm_source, X-MCP-Source, and the Referer host into { ref, channel }. */
export function extractAttribution({ url, headers } = {}) {
  let params = null;
  if (url) {
    try {
      params = new URL(url, "http://localhost").searchParams;
    } catch {
      params = null;
    }
  }
  const hostHeader = headerValue(headers, "x-forwarded-host") || headerValue(headers, "host");
  const selfHost = typeof hostHeader === "string" ? hostHeader.split(":")[0].toLowerCase() : "";

  const candidates = [
    params && params.get("ref"),
    params && params.get("utm_source"),
    headerValue(headers, "x-mcp-source"),
    headerValue(headers, "x-ref"),
  ];
  let ref = "";
  for (const c of candidates) {
    const s = sanitizeRef(c);
    if (s) {
      ref = s;
      break;
    }
  }
  if (!ref) {
    const refHost = hostOf(headerValue(headers, "referer") || headerValue(headers, "referrer"));
    if (refHost && refHost !== selfHost) ref = sanitizeRef(refHost);
  }
  if (!ref) ref = "direct";
  const out = { ref, channel: ref === "direct" ? "direct" : channelFor(ref) };
  const medium = sanitizeRef(params && params.get("utm_medium"));
  const campaign = sanitizeRef(params && params.get("utm_campaign"));
  if (medium) out.utm_medium = medium;
  if (campaign) out.utm_campaign = campaign;
  return out;
}

const DISCOVERY_EXACT = new Set(["/", "/llms.txt", "/sitemap.xml", "/robots.txt", "/api/scoreboard", "/badge"]);

function isDiscoveryPath(pathname) {
  if (DISCOVERY_EXACT.has(pathname)) return true;
  if (pathname.startsWith("/.well-known/")) return true;
  if (pathname === "/guides" || pathname.startsWith("/guides/")) return true;
  return false;
}

export function pathMatches(pathname, patterns) {
  return (patterns || []).some((p) =>
    p instanceof RegExp ? p.test(pathname) : pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"),
  );
}

export function hasPaymentSignal(headers, paid) {
  for (const name of ["payment-signature", "x-payment", "x-stripe-session", "payment-response"]) {
    const v = headerValue(headers, name);
    if (typeof v === "string" && v.trim()) return true;
  }
  return paid === true || paid === "true";
}

/**
 * Map one request and its response to a funnel stage, or null when it belongs to no stage.
 * repeat_day2+ is session based and computed by the metrics store.
 */
export function classifyFunnelStage({ method, pathname, rpcMethod, statusCode, headers, paidPaths, paid } = {}) {
  const m = (method || "GET").toUpperCase();
  const path = (pathname || "/").split("?")[0];
  const status = Number(statusCode) || 0;
  const paidList = paidPaths || ["/api/deep-patch", "/api/paid"];

  if (status === 402) return "402_challenge";
  if ((status === 200 || status === 201) && (pathMatches(path, paidList) || paid === true) && hasPaymentSignal(headers, paid)) {
    return "paid_conversion";
  }
  if (m === "POST" && typeof rpcMethod === "string") {
    if (rpcMethod === "initialize") return "initialize";
    if (rpcMethod === "tools/list") return "tools/list";
    if (rpcMethod === "tools/call") return "tools/call";
  }
  if ((m === "GET" || m === "HEAD") && isDiscoveryPath(path)) return "discovery";
  return null;
}

export function isQaRequest(headers) {
  const v = headerValue(headers, "x-pilot-qa");
  if (v === undefined || v === null) return false;
  const s = String(v).trim().toLowerCase();
  return s === "1" || s === "true";
}
