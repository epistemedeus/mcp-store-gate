"""Tests for pilot-receipt-verify. Starts local Node 22 servers for the three receipt issuers."""
import base64
import hashlib
import hmac
import json
import os
import socket
import subprocess
import sys
import time
import unittest
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PY_ROOT = os.path.dirname(HERE)
PLAN = os.path.dirname(os.path.dirname(PY_ROOT))
sys.path.insert(0, PY_ROOT)

import receipt_verify  # noqa: E402
from receipt_verify import (  # noqa: E402
    ReceiptVerificationError, assert_receipt_jws, clear_jwks_cache, request_receipt, verify_receipt_jws,
)
from receipt_verify import verifier as V  # noqa: E402


def b64u(data):
    if not isinstance(data, (bytes, bytearray)):
        data = json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def http_json(url, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method="GET" if body is None else "POST",
                                 headers={"Content-Type": "application/json", "X-Pilot-QA": "1"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.status, json.loads(r.read())


PROCS = []
URLS = {}
RECEIPTS = {}
SERVICES = {"oracle": "09-receipt-oracle", "escrow": "w3-delivery-escrow", "webhook": "w4-webhook-verifier"}


def setUpModule():
    for name, d in SERVICES.items():
        port = free_port()
        env = dict(os.environ, PORT=str(port), HOST="127.0.0.1")
        for k in ("ORACLE_PRIVATE_KEY_PEM", "ESCROW_PRIVATE_KEY_PEM", "VERIFIER_PRIVATE_KEY_PEM"):
            env.pop(k, None)
        p = subprocess.Popen(["node", os.path.join(PLAN, d, "src", "server.mjs")], env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        PROCS.append(p)
        URLS[name] = f"http://127.0.0.1:{port}"
    for name in SERVICES:
        for _ in range(100):
            try:
                http_json(URLS[name] + "/healthz")
                break
            except Exception:
                time.sleep(0.1)
        else:
            raise RuntimeError("server did not start: " + name)

    _, o = http_json(URLS["oracle"] + "/api/verify", {"expected": {"required_fields": ["id"], "expected_values": {"status": "ok"}}, "delivered": {"id": "a1", "status": "ok"}})
    RECEIPTS["oracle"] = o["jws"]
    contract = {"buyer": "agent-buyer", "seller": "market-data-seller", "schema": {"required": ["order_id", "items"], "properties": {"items": {"type": "array", "min_items": 1}}}, "semantic_assertions": [{"path": "status", "op": "eq", "value": "filled"}], "deadline_iso": "2026-12-31T23:59:59Z", "milestone_id": "m1"}
    _, c = http_json(URLS["escrow"] + "/api/contract", contract)
    RECEIPTS["contract"] = c["jws"]
    _, a = http_json(URLS["escrow"] + "/api/attest", {"contract": contract, "delivered": {"order_id": "ord_123", "status": "filled", "items": [{"sku": "A1", "qty": 2}]}, "delivered_at_iso": "2026-12-24T09:00:00Z"})
    RECEIPTS["attest"] = a["jws"]
    raw = '{"zen":"hello"}'
    sig = "sha256=" + hmac.new(b"gh-secret", raw.encode(), hashlib.sha256).hexdigest()
    _, w = http_json(URLS["webhook"] + "/api/verify-webhook", {"provider": "github", "raw_body": raw, "headers": {"X-Hub-Signature-256": sig, "X-GitHub-Delivery": "d-1"}, "secret": "gh-secret"})
    RECEIPTS["webhook"] = w["signed_audit_jws"]


def tearDownModule():
    for p in PROCS:
        p.terminate()
    for p in PROCS:
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def jwks(name):
    return http_json(URLS[name] + "/.well-known/jwks.json")[1]


def header_of(jws):
    return json.loads(base64.urlsafe_b64decode(jws.split(".")[0] + "=="))


def with_header(jws, **patch):
    h, p, s = jws.split(".")
    hdr = header_of(jws)
    hdr.update(patch)
    return b64u(hdr) + "." + p + "." + s


def node_sign(private_pem_unused=None):
    pass


BACKENDS = ["pure", "auto"] + (["cryptography"] if V._HAS_CRYPTOGRAPHY else [])


class RealReceipts(unittest.TestCase):
    def test_pure_python_rfc8032_vector(self):
        # RFC 8032 section 7.1 TEST 2
        pk = bytes.fromhex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")
        msg = bytes.fromhex("72")
        sig = bytes.fromhex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
                            "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")
        self.assertTrue(V._pure_verify(pk, msg, sig))
        self.assertFalse(V._pure_verify(pk, b"\x73", sig))

    def test_real_receipts_all_services_every_backend(self):
        cases = [("oracle", "oracle", "delivery_receipt"), ("contract", "escrow", "contract_commitment"),
                 ("attest", "escrow", "milestone_attestation"), ("webhook", "webhook", "webhook_audit_receipt")]
        for rname, svc, rtype in cases:
            for backend in BACKENDS:
                with self.subTest(receipt=rname, backend=backend):
                    r = verify_receipt_jws(RECEIPTS[rname], jwks_url=URLS[svc] + "/.well-known/jwks.json", backend=backend)
                    self.assertTrue(r["valid"], r)
                    self.assertEqual(r["receipt_type"], rtype)
                    self.assertEqual(r["alg"], "EdDSA")

    def test_verdicts(self):
        self.assertEqual(verify_receipt_jws(RECEIPTS["oracle"], jwks=jwks("oracle"))["verdict"], "VERIFIED")
        self.assertEqual(verify_receipt_jws(RECEIPTS["attest"], jwk=jwks("escrow")["keys"][0])["verdict"], "RELEASE")
        self.assertEqual(verify_receipt_jws(RECEIPTS["webhook"], jwks=jwks("webhook"), backend="pure")["verdict"], "VALID")

    def test_cross_service_key_rejected(self):
        r = verify_receipt_jws(RECEIPTS["oracle"], jwks=jwks("escrow"))
        self.assertFalse(r["valid"])
        self.assertEqual(r["code"], "KID_NOT_FOUND")

    def test_live_railway_jwks_shape(self):
        for base in receipt_verify.SERVICES.values():
            try:
                _, j = http_json(base + "/.well-known/jwks.json")
            except Exception as err:
                print("live fetch failed", base, err)
                continue
            k = j["keys"][0]
            self.assertEqual((k["kty"], k["crv"], k["alg"]), ("OKP", "Ed25519", "EdDSA"))
            self.assertEqual(len(base64.urlsafe_b64decode(k["x"] + "==")), 32)


class RequestReceipt(unittest.TestCase):
    def test_request_verified(self):
        clear_jwks_cache()
        r = request_receipt(URLS["oracle"], {"required_fields": ["id"]}, {"id": "x"}, task_id="t1")
        self.assertEqual(r["verdict"], "VERIFIED")
        self.assertTrue(r["verified"], r["verification"])
        self.assertEqual(r["receipt"]["task_id"], "t1")
        self.assertEqual(r["receipt_id"], r["receipt"]["receipt_id"])

    def test_request_mismatch_pure(self):
        r = request_receipt(URLS["oracle"] + "/", {"expected_values": {"status": "ok"}}, {"status": "error"}, backend="pure")
        self.assertEqual(r["verdict"], "MISMATCH")
        self.assertTrue(r["verified"])

    def test_request_incomplete(self):
        r = request_receipt(URLS["oracle"], {"required_fields": ["id", "total"]}, {"id": "x"})
        self.assertEqual(r["verdict"], "INCOMPLETE")
        self.assertTrue(r["verified"])

    def test_request_without_verify(self):
        r = request_receipt(URLS["oracle"], {"required_fields": ["id"]}, {"id": "x"}, verify=False)
        self.assertIsNone(r["verified"])

    def test_request_bad_input_raises(self):
        with self.assertRaises(ReceiptVerificationError) as cm:
            request_receipt(URLS["oracle"], {"required_fields": "id"}, {})
        self.assertIn(cm.exception.code, ("ORACLE_HTTP_ERROR", "ORACLE_BAD_RESPONSE"))


class Cache(unittest.TestCase):
    def test_cache_hit_single_fetch(self):
        clear_jwks_cache()
        calls = []
        real = V._default_fetcher

        def fetcher(url, timeout):
            calls.append(url)
            return real(url, timeout)

        for _ in range(5):
            self.assertTrue(verify_receipt_jws(RECEIPTS["oracle"], jwks_url=URLS["oracle"] + "/.well-known/jwks.json", fetcher=fetcher)["valid"])
        self.assertEqual(len(calls), 1)

    def test_rotation_refresh_once_and_ttl(self):
        clear_jwks_cache()
        url = "https://rotate.test/jwks"
        script = r'''
import crypto from "node:crypto";
const out = [];
for (const kid of ["k-old", "k-new"]) {
  const kp = crypto.generateKeyPairSync("ed25519");
  const h = Buffer.from(JSON.stringify({alg:"EdDSA",typ:"JWT",kid})).toString("base64url");
  const p = Buffer.from(JSON.stringify({receipt_id:"rcpt_x",verdict:"VERIFIED"})).toString("base64url");
  const s = crypto.sign(null, Buffer.from(h + "." + p), kp.privateKey).toString("base64url");
  out.push({ kid, jwk: { ...kp.publicKey.export({format:"jwk"}), kid, alg: "EdDSA", use: "sig" }, jws: h + "." + p + "." + s });
}
process.stdout.write(JSON.stringify(out));
'''
        old, new = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script]))
        served = {"jwks": {"keys": [old["jwk"]]}, "calls": 0}

        def fetcher(u, timeout):
            served["calls"] += 1
            return 200, json.dumps(served["jwks"]).encode()

        now = {"t": 100.0}
        clock = lambda: now["t"]
        self.assertTrue(verify_receipt_jws(old["jws"], jwks_url=url, fetcher=fetcher, clock=clock)["valid"])
        self.assertEqual(served["calls"], 1)
        served["jwks"] = {"keys": [old["jwk"], new["jwk"]]}
        r = verify_receipt_jws(new["jws"], jwks_url=url, fetcher=fetcher, clock=clock, backend="pure")
        self.assertTrue(r["valid"], r)
        self.assertEqual(served["calls"], 2)
        unknown = new["jws"].split(".")
        hdr = header_of(new["jws"]); hdr["kid"] = "k-none"
        miss = verify_receipt_jws(b64u(hdr) + "." + unknown[1] + "." + unknown[2], jwks_url=url, fetcher=fetcher, clock=clock)
        self.assertEqual(miss["code"], "KID_NOT_FOUND")
        self.assertEqual(served["calls"], 3)
        now["t"] = 200.0
        self.assertTrue(verify_receipt_jws(new["jws"], jwks_url=url, fetcher=fetcher, clock=clock)["valid"])
        self.assertEqual(served["calls"], 3)
        now["t"] = 401.0
        self.assertTrue(verify_receipt_jws(new["jws"], jwks_url=url, fetcher=fetcher, clock=clock)["valid"])
        self.assertEqual(served["calls"], 4)


class Security(unittest.TestCase):
    def code(self, jws, **kw):
        kw.setdefault("jwks", jwks("oracle"))
        for backend in ("pure", "auto"):
            r = verify_receipt_jws(jws, backend=backend, **kw)
            self.assertFalse(r["valid"], r)
        return r["code"]

    def test_alg_none(self):
        self.assertEqual(self.code(with_header(RECEIPTS["oracle"], alg="none")), "ALG_NOT_ALLOWED")
        self.assertEqual(self.code(with_header(RECEIPTS["oracle"], alg="None")), "ALG_NOT_ALLOWED")

    def test_alg_hs256(self):
        self.assertEqual(self.code(with_header(RECEIPTS["oracle"], alg="HS256")), "ALG_NOT_ALLOWED")

    def test_alg_rs256(self):
        self.assertEqual(self.code(with_header(RECEIPTS["oracle"], alg="RS256")), "ALG_NOT_ALLOWED")

    def test_alg_missing(self):
        _, p, s = RECEIPTS["oracle"].split(".")
        jws = b64u({"typ": "JWT", "kid": header_of(RECEIPTS["oracle"])["kid"]}) + "." + p + "." + s
        self.assertEqual(self.code(jws), "ALG_NOT_ALLOWED")

    def test_header_injection(self):
        k = jwks("oracle")["keys"][0]
        for name, val in (("jwk", k), ("jku", "https://evil.test/k"), ("x5u", "https://evil.test/c"), ("x5c", ["AAAA"])):
            with self.subTest(name=name):
                self.assertEqual(self.code(with_header(RECEIPTS["oracle"], **{name: val})), "HEADER_KEY_INJECTION")

    def test_tampered_payload(self):
        h, p, s = RECEIPTS["oracle"].split(".")
        payload = json.loads(base64.urlsafe_b64decode(p + "=="))
        payload["verdict"] = "MISMATCH"
        self.assertEqual(self.code(h + "." + b64u(payload) + "." + s), "SIGNATURE_INVALID")

    def test_tampered_header(self):
        self.assertEqual(self.code(with_header(RECEIPTS["oracle"], typ="JOSE")), "SIGNATURE_INVALID")

    def test_tampered_signature(self):
        h, p, s = RECEIPTS["oracle"].split(".")
        sig = bytearray(base64.urlsafe_b64decode(s + "=="))
        sig[5] ^= 1
        self.assertEqual(self.code(h + "." + p + "." + b64u(bytes(sig))), "SIGNATURE_INVALID")

    def test_wrong_signature_length(self):
        h, p, _ = RECEIPTS["oracle"].split(".")
        self.assertEqual(self.code(h + "." + p + "." + b64u(bytes(63))), "SIGNATURE_LENGTH_INVALID")

    def test_non_ed25519_keys(self):
        for k in ({"kty": "RSA", "n": "AQAB", "e": "AQAB"}, {"kty": "oct", "k": "AAAA"},
                  {"kty": "OKP", "crv": "Ed448", "x": b64u(bytes(57))}, {"kty": "EC", "crv": "P-256", "x": "AA", "y": "AA"},
                  {"kty": "OKP", "crv": "Ed25519", "x": b64u(bytes(31))}):
            with self.subTest(kty=k["kty"], crv=k.get("crv")):
                self.assertEqual(self.code(RECEIPTS["oracle"], jwk=k, jwks=None), "KEY_TYPE_INVALID")

    def test_key_downgrade(self):
        k = dict(jwks("oracle")["keys"][0], alg="HS256")
        self.assertEqual(self.code(RECEIPTS["oracle"], jwk=k, jwks=None), "KEY_ALG_MISMATCH")
        k = dict(jwks("oracle")["keys"][0], use="enc")
        self.assertEqual(self.code(RECEIPTS["oracle"], jwk=k, jwks=None), "KEY_USE_INVALID")

    def test_private_d_ignored(self):
        k = dict(jwks("oracle")["keys"][0], d="AAAA")
        self.assertTrue(verify_receipt_jws(RECEIPTS["oracle"], jwk=k, backend="pure")["valid"])

    def test_wrong_kid(self):
        k = jwks("oracle")["keys"][0]
        self.assertEqual(self.code(RECEIPTS["oracle"], jwks={"keys": [dict(k, kid="a"), dict(k, kid="b")]}), "KID_NOT_FOUND")
        self.assertEqual(self.code(RECEIPTS["oracle"], expected_kid="aro-other"), "KID_MISMATCH")
        self.assertEqual(self.code(RECEIPTS["oracle"], jwk=dict(k, kid="other"), jwks=None), "KID_MISMATCH")
        self.assertTrue(verify_receipt_jws(RECEIPTS["oracle"], jwks=jwks("oracle"), expected_kid=k["kid"])["valid"])

    def test_malformed(self):
        h, p, s = RECEIPTS["oracle"].split(".")
        for bad in (h + "." + p, RECEIPTS["oracle"] + ".AAAA", h + "." + p + "=." + s, h + ".a+b." + s, "", None, 42):
            with self.subTest(bad=bad):
                self.assertEqual(self.code(bad), "JWS_MALFORMED")
        self.assertEqual(self.code(b64u(b"not json") + "." + p + "." + s), "HEADER_INVALID")

    def test_no_key_source(self):
        self.assertEqual(verify_receipt_jws(RECEIPTS["oracle"])["code"], "NO_KEY_SOURCE")

    def test_jwks_http_500(self):
        clear_jwks_cache()
        r = verify_receipt_jws(RECEIPTS["oracle"], jwks_url="https://down.test/j", fetcher=lambda u, t: (500, b"x"))
        self.assertEqual(r["code"], "JWKS_FETCH_FAILED")

        def boom(u, t):
            raise OSError("refused")
        r = verify_receipt_jws(RECEIPTS["oracle"], jwks_url="https://down.test/j2", fetcher=boom)
        self.assertEqual(r["code"], "JWKS_FETCH_FAILED")

    def test_assert(self):
        self.assertTrue(assert_receipt_jws(RECEIPTS["oracle"], jwks=jwks("oracle"))["valid"])
        with self.assertRaises(ReceiptVerificationError) as cm:
            assert_receipt_jws(with_header(RECEIPTS["oracle"], alg="none"), jwks=jwks("oracle"))
        self.assertEqual(cm.exception.code, "ALG_NOT_ALLOWED")


if __name__ == "__main__":
    unittest.main()
