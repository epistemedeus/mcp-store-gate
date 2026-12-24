import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyReceiptJws, assertReceiptJws, requestReceipt, clearJwksCache, SERVICES } from "../src/index.mjs";
import { createOracleServer } from "../../../09-receipt-oracle/src/server.mjs";
import { createEscrowServer } from "../../../w3-delivery-escrow/src/server.mjs";
import { createVerifierServer } from "../../../w4-webhook-verifier/src/server.mjs";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve("http://127.0.0.1:" + server.address().port)));
const close = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-pilot-qa": "1" }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

let oracle, escrow, webhook;
const urls = {};
const receipts = {};

before(async () => {
  oracle = createOracleServer({ env: {} });
  escrow = createEscrowServer({ env: {} });
  webhook = createVerifierServer({ env: {} });
  urls.oracle = await listen(oracle);
  urls.escrow = await listen(escrow);
  urls.webhook = await listen(webhook);

  const o = await post(urls.oracle + "/api/verify", { expected: { required_fields: ["id"], expected_values: { status: "ok" } }, delivered: { id: "a1", status: "ok" } });
  assert.equal(o.status, 200);
  receipts.oracle = o.json.jws;

  const contract = { buyer: "agent-buyer", seller: "market-data-seller", schema: { required: ["order_id", "items"], properties: { items: { type: "array", min_items: 1 } } }, semantic_assertions: [{ path: "status", op: "eq", value: "filled" }], deadline_iso: "2026-12-31T23:59:59Z", milestone_id: "m1" };
  const c = await post(urls.escrow + "/api/contract", contract);
  assert.equal(c.status, 200);
  receipts.contract = c.json.jws;
  const a = await post(urls.escrow + "/api/attest", { contract, delivered: { order_id: "ord_123", status: "filled", items: [{ sku: "A1", qty: 2 }] }, delivered_at_iso: "2026-12-24T09:00:00Z" });
  assert.equal(a.status, 200);
  receipts.attest = a.json.jws;

  const raw = '{"zen":"hello"}';
  const secret = "gh-secret";
  const sig = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const w = await post(urls.webhook + "/api/verify-webhook", { provider: "github", raw_body: raw, headers: { "X-Hub-Signature-256": sig, "X-GitHub-Delivery": "d-1" }, secret });
  assert.equal(w.status, 200);
  receipts.webhook = w.json.signed_audit_jws;
  for (const [k, v] of Object.entries(receipts)) assert.equal(typeof v, "string", k + " jws missing");
});

after(async () => { await Promise.all([close(oracle), close(escrow), close(webhook)]); });

const jwksOf = async (base) => (await fetch(base + "/.well-known/jwks.json")).json();
function countingFetch() {
  const f = async (...args) => { f.calls++; return fetch(...args); };
  f.calls = 0;
  return f;
}
function resign(jws, headerPatch, priv) {
  const [h, p] = jws.split(".");
  const header = { ...JSON.parse(Buffer.from(h, "base64url").toString()), ...headerPatch };
  const nh = b64u(header);
  const sig = priv ? crypto.sign(null, Buffer.from(nh + "." + p), priv) : Buffer.from(jws.split(".")[2], "base64url");
  return nh + "." + p + "." + sig.toString("base64url");
}

// ---------- real receipts from all three services ----------
test("verifies real Agent Receipt Oracle receipt via jwksUrl", async () => {
  clearJwksCache();
  const r = await verifyReceiptJws(receipts.oracle, { jwksUrl: urls.oracle + "/.well-known/jwks.json" });
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.equal(r.alg, "EdDSA");
  assert.equal(r.verdict, "VERIFIED");
  assert.equal(r.receiptType, "delivery_receipt");
  assert.ok(r.kid.startsWith("aro-"));
});

test("verifies real escrow contract commitment via jwks", async () => {
  const r = await verifyReceiptJws(receipts.contract, { jwks: await jwksOf(urls.escrow) });
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.equal(r.receiptType, "contract_commitment");
});

test("verifies real escrow milestone attestation via jwk", async () => {
  const jwks = await jwksOf(urls.escrow);
  const r = await verifyReceiptJws(receipts.attest, { jwk: jwks.keys[0] });
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.equal(r.receiptType, "milestone_attestation");
  assert.equal(r.verdict, "RELEASE");
});

test("verifies real webhook verifier audit receipt", async () => {
  const r = await verifyReceiptJws(receipts.webhook, { jwksUrl: urls.webhook + "/.well-known/jwks.json" });
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.equal(r.receiptType, "webhook_audit_receipt");
  assert.equal(r.verdict, "VALID");
  assert.ok(r.kid.startsWith("awv-"));
});

test("receipt from one service fails against another service JWKS", async () => {
  const r = await verifyReceiptJws(receipts.oracle, { jwks: await jwksOf(urls.escrow) });
  assert.equal(r.valid, false);
  assert.equal(r.code, "KID_NOT_FOUND");
});

test("live Railway JWKS endpoints verify or report reachability", async (t) => {
  // Read-only public GET of each live JWKS; confirms key shape the SDK enforces.
  for (const base of Object.values(SERVICES)) {
    let jwks;
    try { jwks = await (await fetch(base + "/.well-known/jwks.json", { signal: AbortSignal.timeout(8000) })).json(); }
    catch (err) { t.diagnostic("live fetch failed for " + base + ": " + err.message); continue; }
    const k = jwks.keys[0];
    assert.equal(k.kty, "OKP"); assert.equal(k.crv, "Ed25519"); assert.equal(k.alg, "EdDSA");
    assert.equal(Buffer.from(k.x, "base64url").length, 32);
  }
});

// ---------- requestReceipt ----------
test("requestReceipt VERIFIED against local oracle and self verifies", async () => {
  clearJwksCache();
  const r = await requestReceipt(urls.oracle, { required_fields: ["id"] }, { id: "x" }, { task_id: "t1", headers: { "x-pilot-qa": "1" } });
  assert.equal(r.verdict, "VERIFIED");
  assert.equal(r.verified, true, JSON.stringify(r.verification));
  assert.equal(r.receipt.task_id, "t1");
  assert.equal(r.receipt_id, r.receipt.receipt_id);
  assert.ok(r.hashes.expected_sha256);
  assert.ok(r.semantic_diff);
});

test("requestReceipt MISMATCH", async () => {
  const r = await requestReceipt(urls.oracle + "/", { expected_values: { status: "ok" } }, { status: "error" }, { headers: { "x-pilot-qa": "1" } });
  assert.equal(r.verdict, "MISMATCH");
  assert.equal(r.verified, true);
});

test("requestReceipt INCOMPLETE", async () => {
  const r = await requestReceipt(urls.oracle, { required_fields: ["id", "total"] }, { id: "x" }, { headers: { "x-pilot-qa": "1" } });
  assert.equal(r.verdict, "INCOMPLETE");
  assert.equal(r.verified, true);
});

test("requestReceipt with verify false skips verification", async () => {
  const r = await requestReceipt(urls.oracle, { required_fields: ["id"] }, { id: "x" }, { verify: false, headers: { "x-pilot-qa": "1" } });
  assert.equal(r.verified, null);
  assert.equal(r.verification, null);
});

test("requestReceipt surfaces oracle 400 as error", async () => {
  await assert.rejects(requestReceipt(urls.oracle, undefined, {}, { headers: { "x-pilot-qa": "1" } }), (e) => e.code === "ORACLE_HTTP_ERROR" || e.code === "ORACLE_BAD_RESPONSE");
});

// ---------- caching ----------
test("JWKS cached by kid: repeated verifications fetch once", async () => {
  clearJwksCache();
  const f = countingFetch();
  const opts = { jwksUrl: urls.oracle + "/.well-known/jwks.json", fetchImpl: f };
  for (let i = 0; i < 5; i++) assert.equal((await verifyReceiptJws(receipts.oracle, opts)).valid, true);
  assert.equal(f.calls, 1);
});

test("key rotation: unknown kid on cached JWKS triggers exactly one refresh", async () => {
  clearJwksCache();
  const url = "https://rotate.test/.well-known/jwks.json";
  const oldPair = crypto.generateKeyPairSync("ed25519");
  const newPair = crypto.generateKeyPairSync("ed25519");
  const toJwk = (pair, kid) => ({ ...pair.publicKey.export({ format: "jwk" }), kid, alg: "EdDSA", use: "sig" });
  let served = { keys: [toJwk(oldPair, "k-old")] };
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify(served), { status: 200 }); };
  const mk = (pair, kid) => {
    const h = b64u({ alg: "EdDSA", typ: "JWT", kid });
    const p = b64u({ receipt_id: "rcpt_x", verdict: "VERIFIED" });
    return h + "." + p + "." + crypto.sign(null, Buffer.from(h + "." + p), pair.privateKey).toString("base64url");
  };
  assert.equal((await verifyReceiptJws(mk(oldPair, "k-old"), { jwksUrl: url, fetchImpl })).valid, true);
  assert.equal(calls, 1);
  served = { keys: [toJwk(oldPair, "k-old"), toJwk(newPair, "k-new")] };
  const r = await verifyReceiptJws(mk(newPair, "k-new"), { jwksUrl: url, fetchImpl });
  assert.equal(r.valid, true, JSON.stringify(r));
  assert.equal(r.kid, "k-new");
  assert.equal(calls, 2);
  const miss = await verifyReceiptJws(mk(newPair, "k-unknown"), { jwksUrl: url, fetchImpl });
  assert.equal(miss.valid, false);
  // cached and fresh, unknown kid: one refresh only
  assert.equal(calls, 3);
  const again = await verifyReceiptJws(mk(newPair, "k-unknown"), { jwksUrl: url, fetchImpl });
  assert.equal(again.code, "KID_NOT_FOUND");
  assert.equal(calls, 4);
});

test("TTL expiry refetches JWKS", async () => {
  clearJwksCache();
  const f = countingFetch();
  let now = 1000;
  const opts = { jwksUrl: urls.oracle + "/.well-known/jwks.json", fetchImpl: f, cacheTtlMs: 5000, nowMs: () => now };
  assert.equal((await verifyReceiptJws(receipts.oracle, opts)).valid, true);
  now = 4000;
  assert.equal((await verifyReceiptJws(receipts.oracle, opts)).valid, true);
  assert.equal(f.calls, 1);
  now = 6001;
  assert.equal((await verifyReceiptJws(receipts.oracle, opts)).valid, true);
  assert.equal(f.calls, 2);
  clearJwksCache();
  assert.equal((await verifyReceiptJws(receipts.oracle, opts)).valid, true);
  assert.equal(f.calls, 3);
});

// ---------- algorithm and header injection ----------
const oracleOpts = async () => ({ jwks: await jwksOf(urls.oracle) });

for (const alg of ["none", "None", "HS256", "RS256", "ES256", "EdDSA "]) {
  test("rejects alg " + JSON.stringify(alg), async () => {
    const r = await verifyReceiptJws(resign(receipts.oracle, { alg }), await oracleOpts());
    assert.equal(r.valid, false);
    assert.equal(r.code, "ALG_NOT_ALLOWED");
  });
}

test("rejects missing alg", async () => {
  const [, p, s] = receipts.oracle.split(".");
  const jws = b64u({ typ: "JWT", kid: JSON.parse(Buffer.from(receipts.oracle.split(".")[0], "base64url")).kid }) + "." + p + "." + s;
  const r = await verifyReceiptJws(jws, await oracleOpts());
  assert.equal(r.code, "ALG_NOT_ALLOWED");
});

test("rejects unsigned alg none with empty signature", async () => {
  const [h, p] = receipts.oracle.split(".");
  const jws = b64u({ ...JSON.parse(Buffer.from(h, "base64url")), alg: "none" }) + "." + p + ".";
  const r = await verifyReceiptJws(jws, await oracleOpts());
  assert.equal(r.valid, false);
  assert.ok(["ALG_NOT_ALLOWED", "JWS_MALFORMED"].includes(r.code));
});

for (const k of ["jwk", "jku", "x5u", "x5c"]) {
  test("rejects header key injection " + k, async () => {
    const jwks = await jwksOf(urls.oracle);
    const value = k === "jwk" ? jwks.keys[0] : k === "x5c" ? ["AAAA"] : "https://evil.test/keys";
    const r = await verifyReceiptJws(resign(receipts.oracle, { [k]: value }), { jwks });
    assert.equal(r.valid, false);
    assert.equal(r.code, "HEADER_KEY_INJECTION");
  });
}

test("rejects crit header", async () => {
  const r = await verifyReceiptJws(resign(receipts.oracle, { crit: ["exp"] }), await oracleOpts());
  assert.equal(r.code, "HEADER_UNSUPPORTED");
});

// ---------- tampering ----------
test("rejects tampered payload", async () => {
  const [h, p, s] = receipts.oracle.split(".");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  payload.verdict = "MISMATCH";
  const r = await verifyReceiptJws(h + "." + b64u(payload) + "." + s, await oracleOpts());
  assert.equal(r.code, "SIGNATURE_INVALID");
});

test("rejects tampered header typ", async () => {
  const r = await verifyReceiptJws(resign(receipts.oracle, { typ: "JOSE" }), await oracleOpts());
  assert.equal(r.code, "SIGNATURE_INVALID");
});

test("rejects tampered signature", async () => {
  const [h, p, s] = receipts.oracle.split(".");
  const sig = Buffer.from(s, "base64url");
  sig[10] ^= 0x01;
  const r = await verifyReceiptJws(h + "." + p + "." + sig.toString("base64url"), await oracleOpts());
  assert.equal(r.code, "SIGNATURE_INVALID");
});

test("rejects wrong signature length", async () => {
  const [h, p] = receipts.oracle.split(".");
  const r = await verifyReceiptJws(h + "." + p + "." + Buffer.alloc(63, 7).toString("base64url"), await oracleOpts());
  assert.equal(r.code, "SIGNATURE_LENGTH_INVALID");
});

test("rejects signature from a different key", async () => {
  const other = crypto.generateKeyPairSync("ed25519").privateKey;
  const [h, p] = receipts.oracle.split(".");
  const sig = crypto.sign(null, Buffer.from(h + "." + p), other).toString("base64url");
  const r = await verifyReceiptJws(h + "." + p + "." + sig, await oracleOpts());
  assert.equal(r.code, "SIGNATURE_INVALID");
});

// ---------- key checks ----------
test("rejects RSA key", async () => {
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" });
  const r = await verifyReceiptJws(receipts.oracle, { jwk: rsa });
  assert.equal(r.code, "KEY_TYPE_INVALID");
});

test("rejects oct symmetric key", async () => {
  const r = await verifyReceiptJws(receipts.oracle, { jwk: { kty: "oct", k: b64u("secret-secret-secret-secret-sec!") } });
  assert.equal(r.code, "KEY_TYPE_INVALID");
});

test("rejects Ed448 curve", async () => {
  const k = crypto.generateKeyPairSync("ed448").publicKey.export({ format: "jwk" });
  const r = await verifyReceiptJws(receipts.oracle, { jwk: k });
  assert.equal(r.code, "KEY_TYPE_INVALID");
});

test("rejects P-256 EC key", async () => {
  const k = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const r = await verifyReceiptJws(receipts.oracle, { jwk: k });
  assert.equal(r.code, "KEY_TYPE_INVALID");
});

test("rejects Ed25519 x of wrong length", async () => {
  const r = await verifyReceiptJws(receipts.oracle, { jwk: { kty: "OKP", crv: "Ed25519", x: Buffer.alloc(31).toString("base64url") } });
  assert.equal(r.code, "KEY_TYPE_INVALID");
});

test("rejects key alg downgrade", async () => {
  const k = { ...(await jwksOf(urls.oracle)).keys[0], alg: "HS256" };
  const r = await verifyReceiptJws(receipts.oracle, { jwk: k });
  assert.equal(r.code, "KEY_ALG_MISMATCH");
});

test("rejects key use enc", async () => {
  const k = { ...(await jwksOf(urls.oracle)).keys[0], use: "enc" };
  const r = await verifyReceiptJws(receipts.oracle, { jwk: k });
  assert.equal(r.code, "KEY_USE_INVALID");
});

test("strips private d from supplied JWK and still verifies", async () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  const priv = pair.privateKey.export({ format: "jwk" });
  const h = b64u({ alg: "EdDSA", kid: "k1" });
  const p = b64u({ type: "x" });
  const jws = h + "." + p + "." + crypto.sign(null, Buffer.from(h + "." + p), pair.privateKey).toString("base64url");
  const r = await verifyReceiptJws(jws, { jwk: priv });
  assert.equal(r.valid, true, JSON.stringify(r));
});

// ---------- kid ----------
test("rejects mismatched kid in JWKS", async () => {
  const jwks = await jwksOf(urls.oracle);
  const r = await verifyReceiptJws(receipts.oracle, { jwks: { keys: [{ ...jwks.keys[0], kid: "someone-else" }, { ...jwks.keys[0], kid: "other" }] } });
  assert.equal(r.code, "KID_NOT_FOUND");
});

test("rejects expectedKid mismatch", async () => {
  const r = await verifyReceiptJws(receipts.oracle, { ...(await oracleOpts()), expectedKid: "aro-not-this-one" });
  assert.equal(r.code, "KID_MISMATCH");
});

test("accepts matching expectedKid", async () => {
  const kid = JSON.parse(Buffer.from(receipts.oracle.split(".")[0], "base64url")).kid;
  const r = await verifyReceiptJws(receipts.oracle, { ...(await oracleOpts()), expectedKid: kid });
  assert.equal(r.valid, true);
});

test("rejects jwk whose kid differs from header kid", async () => {
  const k = { ...(await jwksOf(urls.oracle)).keys[0], kid: "different" };
  const r = await verifyReceiptJws(receipts.oracle, { jwk: k });
  assert.equal(r.code, "KID_MISMATCH");
});

// ---------- malformed ----------
test("rejects 2 part JWS", async () => {
  const [h, p] = receipts.oracle.split(".");
  assert.equal((await verifyReceiptJws(h + "." + p, await oracleOpts())).code, "JWS_MALFORMED");
});

test("rejects 4 part JWS", async () => {
  assert.equal((await verifyReceiptJws(receipts.oracle + ".AAAA", await oracleOpts())).code, "JWS_MALFORMED");
});

test("rejects non base64url characters", async () => {
  const [h, p, s] = receipts.oracle.split(".");
  assert.equal((await verifyReceiptJws(h + "." + p + "=." + s, await oracleOpts())).code, "JWS_MALFORMED");
  assert.equal((await verifyReceiptJws(h + ".a+b." + s, await oracleOpts())).code, "JWS_MALFORMED");
});

test("rejects invalid JSON header", async () => {
  const [, p, s] = receipts.oracle.split(".");
  const r = await verifyReceiptJws(b64u("not json") + "." + p + "." + s, await oracleOpts());
  assert.equal(r.code, "HEADER_INVALID");
});

test("rejects non string input", async () => {
  assert.equal((await verifyReceiptJws(null, await oracleOpts())).code, "JWS_MALFORMED");
});

test("no key source", async () => {
  assert.equal((await verifyReceiptJws(receipts.oracle, {})).code, "NO_KEY_SOURCE");
});

// ---------- JWKS fetch errors ----------
test("JWKS HTTP 500 returns JWKS_FETCH_FAILED", async () => {
  clearJwksCache();
  const r = await verifyReceiptJws(receipts.oracle, { jwksUrl: "https://down.test/jwks", fetchImpl: async () => new Response("oops", { status: 500 }) });
  assert.equal(r.valid, false);
  assert.equal(r.code, "JWKS_FETCH_FAILED");
});

test("JWKS network error returns JWKS_FETCH_FAILED", async () => {
  clearJwksCache();
  const r = await verifyReceiptJws(receipts.oracle, { jwksUrl: "https://down.test/jwks2", fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal(r.code, "JWKS_FETCH_FAILED");
});

test("JWKS without keys array returns JWKS_INVALID", async () => {
  const r = await verifyReceiptJws(receipts.oracle, { jwks: { nope: [] } });
  assert.equal(r.code, "JWKS_INVALID");
});

// ---------- assert ----------
test("assertReceiptJws returns result when valid", async () => {
  const r = await assertReceiptJws(receipts.oracle, await oracleOpts());
  assert.equal(r.valid, true);
});

test("assertReceiptJws throws with code when invalid", async () => {
  await assert.rejects(assertReceiptJws(resign(receipts.oracle, { alg: "none" }), await oracleOpts()), (e) => e.code === "ALG_NOT_ALLOWED");
});
