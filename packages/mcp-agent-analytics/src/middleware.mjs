// Drop-in Node http / Express / Fastify analytics wrapper with a PII-free metrics store.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  CLIENT_FAMILIES,
  FUNNEL_STAGES,
  classifyClient,
  classifyFunnelStage,
  computeSessionHash,
  dailySalt,
  extractAttribution,
  extractProtocolVersion,
  findClientInfo,
  headerValue,
  isQaRequest,
  rpcMethodsOf,
} from "./classifier.mjs";

export const VERSION = "0.1.0";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function ratio(num, den) {
  if (!den) return 0;
  return Math.round((num / den) * 10000) / 10000;
}

function clientIp(req) {
  const xff = headerValue(req.headers, "x-forwarded-for");
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  const real = headerValue(req.headers, "x-real-ip");
  if (typeof real === "string" && real.trim()) return real.trim();
  return (req.socket && req.socket.remoteAddress) || "";
}

function splitUrl(req) {
  const raw = req.url || "/";
  const q = raw.indexOf("?");
  return { pathname: q === -1 ? raw : raw.slice(0, q), search: q === -1 ? "" : raw.slice(q) };
}

/** Observe request body bytes without consuming the stream, so downstream parsers still receive it. */
function observeBody(req) {
  const state = { chunks: [], bytes: 0 };
  if (req.body !== undefined) return state;
  const origEmit = req.emit;
  req.emit = function patchedEmit(event, ...args) {
    if (event === "data" && args[0] != null && state.bytes < MAX_BODY_BYTES) {
      const buf = Buffer.isBuffer(args[0]) ? args[0] : Buffer.from(String(args[0]));
      state.chunks.push(buf);
      state.bytes += buf.length;
    }
    return origEmit.call(this, event, ...args);
  };
  return state;
}

function observedJson(req, state) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    try {
      return JSON.parse(req.body.toString());
    } catch {
      return null;
    }
  }
  if (!state.chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(state.chunks).toString("utf8"));
  } catch {
    return null;
  }
}

export class MetricsStore {
  constructor({ serviceName = "mcp-agent-analytics", logFile = null, now = () => Date.now() } = {}) {
    this.serviceName = serviceName;
    this.logFile = logFile;
    this.now = now;
    this.startedAt = now();
    this.records = [];
    this.sessions = new Map();
    if (logFile) {
      mkdirSync(dirname(logFile), { recursive: true });
      if (existsSync(logFile)) this.load();
    }
  }

  load() {
    const text = readFileSync(this.logFile, "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const rec = JSON.parse(trimmed);
        if (rec && typeof rec.session === "string") this.apply(rec);
      } catch {
        // Skip partial or corrupt lines.
      }
    }
  }

  apply(rec) {
    this.records.push(rec);
    const ts = Date.parse(rec.ts);
    const t = Number.isFinite(ts) ? ts : this.now();
    const s = this.sessions.get(rec.session);
    if (!s) this.sessions.set(rec.session, { first: t, last: t, count: 1, day2: false });
    else {
      s.count += 1;
      if (t < s.first) s.first = t;
      if (t > s.last) s.last = t;
      if (t - s.first >= DAY_MS || utcDay(t) > utcDay(s.first)) s.day2 = true;
    }
  }

  add(rec) {
    this.apply(rec);
    if (this.logFile) appendFileSync(this.logFile, JSON.stringify(rec) + "\n");
  }

  metrics() {
    const by_client = Object.fromEntries(CLIENT_FAMILIES.map((f) => [f, 0]));
    const by_protocol_version = {};
    const by_ref = {};
    const by_channel = {};
    const by_tool = {};
    const funnel = Object.fromEntries(FUNNEL_STAGES.map((s) => [s, 0]));

    const sessionFamily = new Map();
    for (const rec of this.records) {
      if (rec.client_info && rec.client_info.name) {
        const fam = classifyClient({ clientInfo: rec.client_info });
        if (fam !== "custom-agent") sessionFamily.set(rec.session, fam);
      }
    }
    for (const rec of this.records) {
      const client = sessionFamily.get(rec.session) || rec.client;
      by_client[CLIENT_FAMILIES.includes(client) ? client : "custom-agent"] += 1;
      const pv = rec.protocol || "unknown";
      by_protocol_version[pv] = (by_protocol_version[pv] || 0) + 1;
      const ref = rec.ref || "direct";
      by_ref[ref] = (by_ref[ref] || 0) + 1;
      const ch = rec.channel || "direct";
      by_channel[ch] = (by_channel[ch] || 0) + 1;
      if (rec.tool) by_tool[rec.tool] = (by_tool[rec.tool] || 0) + 1;
      if (rec.stage && rec.stage in funnel && rec.stage !== "repeat_day2+") funnel[rec.stage] += 1;
    }

    let returning = 0;
    let day2 = 0;
    for (const s of this.sessions.values()) {
      if (s.count > 1) returning += 1;
      if (s.day2) day2 += 1;
    }
    funnel["repeat_day2+"] = day2;
    const unique = this.sessions.size;

    return {
      service: this.serviceName,
      version: VERSION,
      generated_at_utc: new Date(this.now()).toISOString(),
      uptime_s: Math.max(0, Math.floor((this.now() - this.startedAt) / 1000)),
      total_external_requests: this.records.length,
      unique_sessions: unique,
      returning_sessions: returning,
      return_rate: ratio(returning, unique),
      repeat_day2_plus_sessions: day2,
      by_client,
      by_protocol_version,
      by_ref,
      by_channel,
      by_tool,
      funnel,
      conversion_rates: {
        discovery_to_initialize: ratio(funnel.initialize, funnel.discovery),
        initialize_to_tools_list: ratio(funnel["tools/list"], funnel.initialize),
        tools_list_to_tools_call: ratio(funnel["tools/call"], funnel["tools/list"]),
        challenge_402_to_paid: ratio(funnel.paid_conversion, funnel["402_challenge"]),
      },
    };
  }
}

export function createAnalytics(options = {}) {
  const {
    serviceName = "mcp-service",
    salt = process.env.ANALYTICS_SALT || "mcp-agent-analytics",
    saltRotation = "instance",
    logFile = null,
    metricsPath = "/api/metrics",
    now = () => Date.now(),
    paidPaths = ["/api/deep-patch", "/api/paid"],
    ignorePaths = [],
  } = options;

  const store = new MetricsStore({ serviceName, logFile, now });
  const sessionClients = new Map();

  function effectiveSalt() {
    return saltRotation === "daily" ? dailySalt(salt, now()) : salt;
  }

  /**
   * Record one finished request. `input` accepts either a Node req-like object or explicit fields.
   * Returns the stored record, or null when the request is excluded (QA, metrics path).
   */
  function record(input = {}) {
    const req = input.req || input;
    const headers = input.headers || req.headers || {};
    if (isQaRequest(headers)) return null;
    const { pathname } = req.url ? splitUrl(req) : { pathname: input.pathname || "/" };
    const path = input.pathname || pathname;
    if (path === metricsPath || ignorePaths.includes(path)) return null;

    const ua = String(headerValue(headers, "user-agent") || input.userAgent || "");
    const ip = input.ip ?? (req.socket || req.headers ? clientIp(req) : "");
    const session = computeSessionHash({ ip, userAgent: ua, salt: effectiveSalt() });
    const body = input.body;
    const clientInfo = input.clientInfo || findClientInfo(body);
    if (clientInfo && typeof clientInfo === "object" && typeof clientInfo.name === "string") {
      sessionClients.set(session, { name: clientInfo.name.slice(0, 80) });
    }
    const known = sessionClients.get(session);
    const client = classifyClient({ userAgent: ua, clientInfo: clientInfo || known, headers });
    const protocol = extractProtocolVersion({ headers, body });
    const attribution = extractAttribution({ url: req.url || input.url || path, headers });
    const status = Number(input.statusCode ?? input.status ?? 200);
    const method = (input.method || req.method || "GET").toUpperCase();

    const rpc = input.rpcMethod ? [{ method: input.rpcMethod, tool: input.tool || null }] : rpcMethodsOf(body);
    const stages = rpc.map((call) => ({
      call,
      stage: classifyFunnelStage({ method, pathname: path, rpcMethod: call.method, statusCode: status, headers, paidPaths, paid: input.paid }),
    }));
    const priority = ["402_challenge", "paid_conversion", "tools/call", "tools/list", "initialize", "discovery"];
    stages.sort((x, y) => {
      const ix = x.stage ? priority.indexOf(x.stage) : 99;
      const iy = y.stage ? priority.indexOf(y.stage) : 99;
      return ix - iy;
    });
    const chosen = stages[0] || {
      call: { method: null, tool: null },
      stage: classifyFunnelStage({ method, pathname: path, rpcMethod: null, statusCode: status, headers, paidPaths, paid: input.paid }),
    };
    const rec = {
      ts: new Date(now()).toISOString(),
      session,
      client,
      protocol,
      ref: attribution.ref,
      channel: attribution.channel,
      method,
      path: path.slice(0, 200),
      status,
      stage: chosen.stage,
    };
    if (chosen.call.method) rec.rpc = chosen.call.method;
    const tool = chosen.call.tool || (rpc.find((c) => c.tool) || {}).tool;
    if (tool) rec.tool = tool.slice(0, 120);
    if (clientInfo && typeof clientInfo === "object" && typeof clientInfo.name === "string") {
      rec.client_info = { name: clientInfo.name.slice(0, 80) };
    }
    store.add(rec);
    return rec;
  }

  function getMetrics() {
    return store.metrics();
  }

  function handleMetricsRequest(req, res) {
    const payload = JSON.stringify(getMetrics(), null, 2) + "\n";
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    });
    res.end(payload);
  }

  function track(req, res) {
    const state = observeBody(req);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        record({ req, headers: req.headers, body: observedJson(req, state), statusCode: res.statusCode, paid: res.locals && res.locals.paid });
      } catch {
        // Analytics never breaks the response path.
      }
    };
    res.once("finish", finish);
    res.once("close", finish);
  }

  function wrapHandler(handler) {
    return function analyticsWrappedHandler(req, res) {
      const { pathname } = splitUrl(req);
      if (pathname === metricsPath && (req.method === "GET" || req.method === "HEAD")) {
        return handleMetricsRequest(req, res);
      }
      track(req, res);
      return handler.call(this, req, res);
    };
  }

  function middleware() {
    return function analyticsMiddleware(req, res, next) {
      const { pathname } = splitUrl(req);
      if (pathname === metricsPath && (req.method === "GET" || req.method === "HEAD")) {
        return handleMetricsRequest(req, res);
      }
      track(req, res);
      if (typeof next === "function") return next();
      return undefined;
    };
  }

  /** Fastify plugin shape: fastify.register(analytics.fastifyPlugin). */
  function fastifyPlugin(fastify, _opts, done) {
    fastify.addHook("onRequest", async (request, reply) => {
      const rawReq = request.raw;
      const rawRes = reply.raw;
      const { pathname } = splitUrl(rawReq);
      if (pathname === metricsPath && rawReq.method === "GET") {
        reply.code(200).header("content-type", "application/json; charset=utf-8").send(getMetrics());
        return;
      }
      rawReq.headers = rawReq.headers || request.headers;
      track(rawReq, rawRes);
    });
    if (typeof done === "function") done();
  }

  return { record, getMetrics, middleware, wrapHandler, handleMetricsRequest, fastifyPlugin, store, metricsPath };
}

/** Rebuild a metrics snapshot from JSONL text or an array of records (used by the CLI and offline jobs). */
export function metricsFromRecords(records, { serviceName = "mcp-agent-analytics", now } = {}) {
  const store = new MetricsStore({ serviceName, now });
  for (const rec of records) if (rec && typeof rec.session === "string") store.apply(rec);
  return store.metrics();
}

export function parseJsonl(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t));
    } catch {
      // Skip bad lines.
    }
  }
  return out;
}
