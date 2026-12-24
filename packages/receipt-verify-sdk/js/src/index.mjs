// @pilot/receipt-verify: zero-dependency Ed25519 compact JWS receipt verifier for Node 22.
import crypto from "node:crypto";

export const SERVICES = Object.freeze({
  receiptOracle: "https://agent-receipt-oracle-production.up.railway.app",
  deliveryEscrow: "https://agent-delivery-escrow-production.up.railway.app",
  webhookVerifier: "https://agent-webhook-verifier-production.up.railway.app",
});

const B64URL = /^[A-Za-z0-9_-]+$/;
const KEY_INJECTION_HEADERS = ["jwk", "jku", "x5u", "x5c"];
const jwksCache = new Map(); // jwksUrl -> { jwks, fetchedAt }

class VerifyError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new VerifyError(code, message); };

export function clearJwksCache() { jwksCache.clear(); }

function decodeSegment(seg, what) {
  const buf = Buffer.from(seg, "base64url");
  // Reject non-canonical encodings (stray trailing bits).
  if (buf.toString("base64url") !== seg) fail("JWS_MALFORMED", what + " is not canonical base64url");
  return buf;
}

function parseJsonSegment(seg, what, code) {
  let value;
  try { value = JSON.parse(decodeSegment(seg, what).toString("utf8")); } catch (err) {
    if (err instanceof VerifyError) throw err;
    fail(code, what + " is not valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(code, what + " must be a JSON object");
  return value;
}

function b64urlBytes(s) {
  if (typeof s !== "string" || !B64URL.test(s)) return null;
  const buf = Buffer.from(s, "base64url");
  return buf.toString("base64url") === s ? buf : null;
}

/** Validate a JWK is a public OKP Ed25519 signing key and return a KeyObject (private part stripped). */
export function importEd25519Jwk(jwk) {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) fail("KEY_TYPE_INVALID", "key must be a JWK object");
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519") fail("KEY_TYPE_INVALID", "key must be kty OKP and crv Ed25519");
  const x = b64urlBytes(jwk.x);
  if (!x || x.length !== 32) fail("KEY_TYPE_INVALID", "key x must be a 32 byte base64url Ed25519 public key");
  if (jwk.alg !== undefined && jwk.alg !== "EdDSA") fail("KEY_ALG_MISMATCH", "key alg must be EdDSA when present");
  if (jwk.use !== undefined && jwk.use !== "sig") fail("KEY_USE_INVALID", "key use must be sig when present");
  if (jwk.key_ops !== undefined && !(Array.isArray(jwk.key_ops) && jwk.key_ops.includes("verify"))) {
    fail("KEY_USE_INVALID", "key key_ops must include verify when present");
  }
  try {
    return crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x }, format: "jwk" });
  } catch {
    fail("KEY_TYPE_INVALID", "key could not be imported as Ed25519");
  }
}

function keysOf(jwks) {
  if (jwks && Array.isArray(jwks.keys)) return jwks.keys.filter((k) => k && typeof k === "object");
  if (jwks && typeof jwks === "object" && typeof jwks.kty === "string") return [jwks];
  fail("JWKS_INVALID", "JWKS must be an object with a keys array");
}

function selectKey(keys, kid) {
  if (kid !== null) {
    const withKid = keys.filter((k) => k.kid === kid);
    if (withKid.length) return withKid[0];
    const withoutKid = keys.filter((k) => k.kid === undefined);
    if (keys.length === 1 && withoutKid.length === 1) return keys[0];
    return null;
  }
  if (keys.length === 1) return keys[0];
  fail("KID_MISSING", "JWS header has no kid and the key set has more than one key");
}

async function fetchJwks(url, { fetchImpl, timeoutMs, nowMs }) {
  let res;
  try {
    res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    fail("JWKS_FETCH_FAILED", "JWKS fetch failed: " + (err && err.message ? err.message : String(err)));
  }
  if (!res.ok) fail("JWKS_FETCH_FAILED", "JWKS fetch returned HTTP " + res.status);
  let jwks;
  try { jwks = await res.json(); } catch { fail("JWKS_INVALID", "JWKS response is not valid JSON"); }
  keysOf(jwks);
  jwksCache.set(url, { jwks, fetchedAt: nowMs() });
  return jwks;
}

async function resolveFromUrl(url, kid, opts) {
  const cached = jwksCache.get(url);
  const fresh = cached && opts.nowMs() - cached.fetchedAt < opts.cacheTtlMs && opts.nowMs() >= cached.fetchedAt;
  if (fresh) {
    const key = selectKey(keysOf(cached.jwks), kid);
    if (key) return key;
    // Unknown kid on a cached set: refresh once to pick up key rotation.
  }
  const jwks = await fetchJwks(url, opts);
  const key = selectKey(keysOf(jwks), kid);
  if (!key) fail("KID_NOT_FOUND", "no JWKS key matches kid " + kid);
  return key;
}

function receiptTypeOf(payload) {
  if (typeof payload.type === "string") return payload.type;
  if (payload.issuer === "agent-receipt-oracle" || (typeof payload.receipt_id === "string" && payload.receipt_id.startsWith("rcpt_"))) return "delivery_receipt";
  return null;
}

function verdictOf(payload) {
  if (typeof payload.verdict === "string") return payload.verdict;
  if (typeof payload.valid === "boolean") return payload.valid ? "VALID" : "INVALID";
  return null;
}

/**
 * Verify a compact Ed25519 JWS receipt.
 * @returns {Promise<{valid:true,kid,alg,header,payload,receiptType,verdict}|{valid:false,code,error}>}
 */
export async function verifyReceiptJws(jws, options = {}) {
  try {
    const opts = {
      cacheTtlMs: options.cacheTtlMs ?? 300000,
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
      nowMs: options.nowMs ?? (() => Date.now()),
      timeoutMs: options.timeoutMs ?? 10000,
    };
    if (typeof jws !== "string") fail("JWS_MALFORMED", "jws must be a string");
    const parts = jws.split(".");
    if (parts.length !== 3) fail("JWS_MALFORMED", "jws must have exactly three dot separated parts");
    if (!parts.every((p) => B64URL.test(p))) fail("JWS_MALFORMED", "jws parts must be unpadded base64url");
    const [h, p, s] = parts;

    const header = parseJsonSegment(h, "jws header", "HEADER_INVALID");
    if (header.alg !== "EdDSA") fail("ALG_NOT_ALLOWED", "jws header alg must be EdDSA, got " + JSON.stringify(header.alg ?? null));
    for (const k of KEY_INJECTION_HEADERS) {
      if (Object.prototype.hasOwnProperty.call(header, k)) fail("HEADER_KEY_INJECTION", "jws header must not carry " + k);
    }
    if (header.crit !== undefined) fail("HEADER_UNSUPPORTED", "jws header crit is not supported");
    if (header.kid !== undefined && typeof header.kid !== "string") fail("HEADER_INVALID", "jws header kid must be a string");
    const kid = typeof header.kid === "string" ? header.kid : null;
    if (options.expectedKid !== undefined && options.expectedKid !== null && kid !== options.expectedKid) {
      fail("KID_MISMATCH", "jws kid " + JSON.stringify(kid) + " does not match expectedKid " + JSON.stringify(options.expectedKid));
    }

    let jwk;
    if (options.jwk) {
      jwk = options.jwk;
      if (kid !== null && typeof jwk.kid === "string" && jwk.kid !== kid) fail("KID_MISMATCH", "jwk kid does not match jws kid");
    } else if (options.jwks) {
      jwk = selectKey(keysOf(options.jwks), kid);
      if (!jwk) fail("KID_NOT_FOUND", "no JWKS key matches kid " + kid);
    } else if (options.jwksUrl) {
      jwk = await resolveFromUrl(String(options.jwksUrl), kid, opts);
    } else {
      fail("NO_KEY_SOURCE", "provide jwksUrl, jwks, or jwk");
    }
    const publicKey = importEd25519Jwk(jwk);

    const sig = decodeSegment(s, "jws signature");
    if (sig.length !== 64) fail("SIGNATURE_LENGTH_INVALID", "signature must be 64 bytes");
    if (!crypto.verify(null, Buffer.from(h + "." + p, "utf8"), publicKey, sig)) fail("SIGNATURE_INVALID", "signature verification failed");

    const payload = parseJsonSegment(p, "jws payload", "PAYLOAD_INVALID");
    return { valid: true, kid, alg: "EdDSA", header, payload, receiptType: receiptTypeOf(payload), verdict: verdictOf(payload) };
  } catch (err) {
    if (err instanceof VerifyError) return { valid: false, code: err.code, error: err.message };
    return { valid: false, code: "VERIFY_ERROR", error: err && err.message ? err.message : String(err) };
  }
}

/** Verify and throw Error (with .code) when the receipt is not valid. */
export async function assertReceiptJws(jws, options = {}) {
  const result = await verifyReceiptJws(jws, options);
  if (result.valid !== true) {
    const err = new Error("receipt verification failed: " + result.code + ": " + result.error);
    err.code = result.code;
    throw err;
  }
  return result;
}

const stripSlash = (u) => String(u).replace(/\/+$/, "");

/**
 * Ask Agent Receipt Oracle to check a delivery and return its signed receipt, verified locally by default.
 */
export async function requestReceipt(oracleUrl, expected, delivered, options = {}) {
  const base = stripSlash(oracleUrl);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const body = { expected, delivered };
  for (const k of ["task_id", "tool_name", "provider", "metadata"]) if (options[k] !== undefined) body[k] = options[k];
  const headers = { "content-type": "application/json", accept: "application/json", ...(options.headers || {}) };
  const res = await fetchImpl(base + "/api/verify", {
    method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw Object.assign(new Error("oracle returned non JSON response, HTTP " + res.status), { code: "ORACLE_BAD_RESPONSE" }); }
  if (!res.ok) throw Object.assign(new Error("oracle returned HTTP " + res.status + ": " + (data && data.error ? data.error : text)), { code: "ORACLE_HTTP_ERROR", status: res.status });

  let verification = null;
  let verified = null;
  if (options.verify !== false) {
    verification = await verifyReceiptJws(data.jws, {
      jwksUrl: options.jwksUrl || base + "/.well-known/jwks.json",
      jwk: options.jwk, jwks: options.jwks, expectedKid: options.expectedKid,
      cacheTtlMs: options.cacheTtlMs, fetchImpl, timeoutMs: options.timeoutMs, nowMs: options.nowMs,
    });
    verified = verification.valid === true && verification.payload.receipt_id === data.receipt_id && verification.verdict === data.verdict;
  }
  return {
    verdict: data.verdict,
    receipt: data.receipt,
    jws: data.jws,
    verified,
    verification,
    hashes: data.hashes,
    semantic_diff: data.semantic_diff,
    receipt_id: data.receipt_id,
  };
}
