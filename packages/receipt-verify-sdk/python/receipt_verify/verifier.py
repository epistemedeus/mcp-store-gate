"""Ed25519 compact JWS receipt verification with stdlib only (cryptography optional fast path)."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import threading
import time
import urllib.error
import urllib.request

SERVICES = {
    "receipt_oracle": "https://agent-receipt-oracle-production.up.railway.app",
    "delivery_escrow": "https://agent-delivery-escrow-production.up.railway.app",
    "webhook_verifier": "https://agent-webhook-verifier-production.up.railway.app",
}

_B64URL = re.compile(r"^[A-Za-z0-9_-]+$")
_KEY_INJECTION = ("jwk", "jku", "x5u", "x5c")
_USER_AGENT = "pilot-receipt-verify/1.0.0"


class ReceiptVerificationError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.detail = message


def _fail(code, message):
    raise ReceiptVerificationError(code, message)


# ---------------------------------------------------------------- Ed25519
_P = 2 ** 255 - 19
_L = 2 ** 252 + 27742317777372353535851937790883648493
_D = (-121665 * pow(121666, _P - 2, _P)) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _recover_x(y, sign):
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = x * _SQRT_M1 % _P
    if (x * x - x2) % _P != 0:
        return None
    if (x & 1) != sign:
        x = _P - x
    return x


def _decode_point(b: bytes):
    if len(b) != 32:
        return None
    y = int.from_bytes(b, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % _P)


def _add(p1, p2):
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = (y1 - x1) * (y2 - x2) % _P
    b = (y1 + x1) * (y2 + x2) % _P
    c = t1 * 2 * _D * t2 % _P
    dd = z1 * 2 * z2 % _P
    e, f, g, h = b - a, dd - c, dd + c, b + a
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _mul(s, point):
    q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            q = _add(q, point)
        point = _add(point, point)
        s >>= 1
    return q


def _equal(p1, p2):
    x1, y1, z1, _ = p1
    x2, y2, z2, _ = p2
    return (x1 * z2 - x2 * z1) % _P == 0 and (y1 * z2 - y2 * z1) % _P == 0


_BY = 4 * pow(5, _P - 2, _P) % _P
_BX = _recover_x(_BY, 0)
_BASE = (_BX, _BY, 1, _BX * _BY % _P)


def _pure_verify(public_key: bytes, message: bytes, signature: bytes) -> bool:
    """RFC 8032 section 5.1.7 verification, pure Python."""
    if len(public_key) != 32 or len(signature) != 64:
        return False
    a_point = _decode_point(public_key)
    if a_point is None:
        return False
    r_bytes = signature[:32]
    r_point = _decode_point(r_bytes)
    if r_point is None:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= _L:
        return False
    k = int.from_bytes(hashlib.sha512(r_bytes + public_key + message).digest(), "little") % _L
    return _equal(_mul(s, _BASE), _add(r_point, _mul(k, a_point)))


try:  # optional fast path
    from cryptography.exceptions import InvalidSignature as _InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey as _Ed25519PublicKey
    _HAS_CRYPTOGRAPHY = True
except Exception:  # pragma: no cover
    _HAS_CRYPTOGRAPHY = False


def ed25519_backend() -> str:
    return "cryptography" if _HAS_CRYPTOGRAPHY else "pure"


def _crypto_verify(public_key: bytes, message: bytes, signature: bytes) -> bool:
    try:
        _Ed25519PublicKey.from_public_bytes(public_key).verify(signature, message)
        return True
    except (_InvalidSignature, ValueError):
        return False


def _verify_ed25519(public_key, message, signature, backend):
    if backend not in ("auto", "pure", "cryptography"):
        _fail("BACKEND_INVALID", "backend must be auto, pure, or cryptography")
    if backend == "cryptography" and not _HAS_CRYPTOGRAPHY:
        _fail("BACKEND_UNAVAILABLE", "cryptography is not installed")
    if backend == "cryptography" or (backend == "auto" and _HAS_CRYPTOGRAPHY):
        return _crypto_verify(public_key, message, signature)
    return _pure_verify(public_key, message, signature)


# ---------------------------------------------------------------- JWS helpers
def _b64url_decode(seg: str, what: str):
    try:
        raw = base64.urlsafe_b64decode(seg + "=" * (-len(seg) % 4))
    except Exception:
        _fail("JWS_MALFORMED", f"{what} is not valid base64url")
    if base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii") != seg:
        _fail("JWS_MALFORMED", f"{what} is not canonical base64url")
    return raw


def _json_segment(seg, what, code):
    raw = _b64url_decode(seg, what)
    try:
        value = json.loads(raw.decode("utf-8"))
    except Exception:
        _fail(code, f"{what} is not valid JSON")
    if not isinstance(value, dict):
        _fail(code, f"{what} must be a JSON object")
    return value


def _b64url_bytes(s):
    if not isinstance(s, str) or not _B64URL.match(s):
        return None
    raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return raw if base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii") == s else None


def _public_key_bytes(jwk) -> bytes:
    if not isinstance(jwk, dict):
        _fail("KEY_TYPE_INVALID", "key must be a JWK object")
    if jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519":
        _fail("KEY_TYPE_INVALID", "key must be kty OKP and crv Ed25519")
    x = _b64url_bytes(jwk.get("x"))
    if x is None or len(x) != 32:
        _fail("KEY_TYPE_INVALID", "key x must be a 32 byte base64url Ed25519 public key")
    if "alg" in jwk and jwk["alg"] != "EdDSA":
        _fail("KEY_ALG_MISMATCH", "key alg must be EdDSA when present")
    if "use" in jwk and jwk["use"] != "sig":
        _fail("KEY_USE_INVALID", "key use must be sig when present")
    if "key_ops" in jwk and not (isinstance(jwk["key_ops"], list) and "verify" in jwk["key_ops"]):
        _fail("KEY_USE_INVALID", "key key_ops must include verify when present")
    return x  # any private "d" member is ignored


def _keys_of(jwks):
    if isinstance(jwks, dict) and isinstance(jwks.get("keys"), list):
        return [k for k in jwks["keys"] if isinstance(k, dict)]
    if isinstance(jwks, dict) and isinstance(jwks.get("kty"), str):
        return [jwks]
    _fail("JWKS_INVALID", "JWKS must be an object with a keys array")


def _select_key(keys, kid):
    if kid is not None:
        match = [k for k in keys if k.get("kid") == kid]
        if match:
            return match[0]
        if len(keys) == 1 and "kid" not in keys[0]:
            return keys[0]
        return None
    if len(keys) == 1:
        return keys[0]
    _fail("KID_MISSING", "JWS header has no kid and the key set has more than one key")


# ---------------------------------------------------------------- JWKS cache
_cache = {}
_cache_lock = threading.Lock()


def clear_jwks_cache():
    with _cache_lock:
        _cache.clear()


def _default_fetcher(url, timeout_s):
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": _USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        return resp.status, resp.read()


def _fetch_jwks(url, fetcher, timeout_s, clock):
    try:
        status, body = (fetcher or _default_fetcher)(url, timeout_s)
    except urllib.error.HTTPError as err:
        _fail("JWKS_FETCH_FAILED", f"JWKS fetch returned HTTP {err.code}")
    except Exception as err:
        _fail("JWKS_FETCH_FAILED", f"JWKS fetch failed: {err}")
    if status != 200:
        _fail("JWKS_FETCH_FAILED", f"JWKS fetch returned HTTP {status}")
    try:
        jwks = json.loads(body.decode("utf-8") if isinstance(body, (bytes, bytearray)) else body)
    except Exception:
        _fail("JWKS_INVALID", "JWKS response is not valid JSON")
    _keys_of(jwks)
    with _cache_lock:
        _cache[url] = (jwks, clock())
    return jwks


def _resolve_from_url(url, kid, cache_ttl_s, fetcher, timeout_s, clock):
    with _cache_lock:
        entry = _cache.get(url)
    if entry is not None:
        jwks, at = entry
        age = clock() - at
        if 0 <= age < cache_ttl_s:
            key = _select_key(_keys_of(jwks), kid)
            if key is not None:
                return key
            # Unknown kid on a cached set: refresh once for key rotation.
    jwks = _fetch_jwks(url, fetcher, timeout_s, clock)
    key = _select_key(_keys_of(jwks), kid)
    if key is None:
        _fail("KID_NOT_FOUND", f"no JWKS key matches kid {kid}")
    return key


def _receipt_type(payload):
    if isinstance(payload.get("type"), str):
        return payload["type"]
    rid = payload.get("receipt_id")
    if payload.get("issuer") == "agent-receipt-oracle" or (isinstance(rid, str) and rid.startswith("rcpt_")):
        return "delivery_receipt"
    return None


def _verdict(payload):
    if isinstance(payload.get("verdict"), str):
        return payload["verdict"]
    if isinstance(payload.get("valid"), bool):
        return "VALID" if payload["valid"] else "INVALID"
    return None


def _verify(jws, jwks_url, jwks, jwk, expected_kid, cache_ttl_s, timeout_s, fetcher, backend, clock):
    if not isinstance(jws, str):
        _fail("JWS_MALFORMED", "jws must be a string")
    parts = jws.split(".")
    if len(parts) != 3:
        _fail("JWS_MALFORMED", "jws must have exactly three dot separated parts")
    if not all(_B64URL.match(p) for p in parts):
        _fail("JWS_MALFORMED", "jws parts must be unpadded base64url")
    h, p, s = parts

    header = _json_segment(h, "jws header", "HEADER_INVALID")
    if header.get("alg") != "EdDSA":
        _fail("ALG_NOT_ALLOWED", f"jws header alg must be EdDSA, got {json.dumps(header.get('alg'))}")
    for k in _KEY_INJECTION:
        if k in header:
            _fail("HEADER_KEY_INJECTION", f"jws header must not carry {k}")
    if "crit" in header:
        _fail("HEADER_UNSUPPORTED", "jws header crit is not supported")
    if "kid" in header and not isinstance(header["kid"], str):
        _fail("HEADER_INVALID", "jws header kid must be a string")
    kid = header.get("kid") if isinstance(header.get("kid"), str) else None
    if expected_kid is not None and kid != expected_kid:
        _fail("KID_MISMATCH", f"jws kid {json.dumps(kid)} does not match expected_kid {json.dumps(expected_kid)}")

    if jwk is not None:
        key = jwk
        if kid is not None and isinstance(key, dict) and isinstance(key.get("kid"), str) and key["kid"] != kid:
            _fail("KID_MISMATCH", "jwk kid does not match jws kid")
    elif jwks is not None:
        key = _select_key(_keys_of(jwks), kid)
        if key is None:
            _fail("KID_NOT_FOUND", f"no JWKS key matches kid {kid}")
    elif jwks_url:
        key = _resolve_from_url(str(jwks_url), kid, cache_ttl_s, fetcher, timeout_s, clock)
    else:
        _fail("NO_KEY_SOURCE", "provide jwks_url, jwks, or jwk")
    pub = _public_key_bytes(key)

    sig = _b64url_decode(s, "jws signature")
    if len(sig) != 64:
        _fail("SIGNATURE_LENGTH_INVALID", "signature must be 64 bytes")
    if not _verify_ed25519(pub, (h + "." + p).encode("ascii"), sig, backend):
        _fail("SIGNATURE_INVALID", "signature verification failed")

    payload = _json_segment(p, "jws payload", "PAYLOAD_INVALID")
    return {"valid": True, "kid": kid, "alg": "EdDSA", "header": header, "payload": payload,
            "receipt_type": _receipt_type(payload), "verdict": _verdict(payload)}


def verify_receipt_jws(jws, *, jwks_url=None, jwks=None, jwk=None, expected_kid=None, cache_ttl_s=300,
                       timeout_s=10, fetcher=None, backend="auto", clock=time.monotonic):
    """Return {"valid": True, ...} or {"valid": False, "code": ..., "error": ...}."""
    try:
        return _verify(jws, jwks_url, jwks, jwk, expected_kid, cache_ttl_s, timeout_s, fetcher, backend, clock)
    except ReceiptVerificationError as err:
        return {"valid": False, "code": err.code, "error": err.detail}
    except Exception as err:  # never raise from verify
        return {"valid": False, "code": "VERIFY_ERROR", "error": str(err)}


def assert_receipt_jws(jws, **kwargs):
    result = verify_receipt_jws(jws, **kwargs)
    if result.get("valid") is not True:
        raise ReceiptVerificationError(result["code"], result["error"])
    return result


def _post_json(url, body, timeout_s):
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json", "User-Agent": _USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def request_receipt(oracle_url, expected, delivered, *, verify=True, jwks_url=None, task_id=None, tool_name=None,
                    provider=None, metadata=None, timeout_s=10, backend="auto"):
    """POST /api/verify on Agent Receipt Oracle and verify the returned JWS locally."""
    base = str(oracle_url).rstrip("/")
    body = {"expected": expected, "delivered": delivered}
    for k, v in (("task_id", task_id), ("tool_name", tool_name), ("provider", provider), ("metadata", metadata)):
        if v is not None:
            body[k] = v
    status, raw = _post_json(base + "/api/verify", body, timeout_s)
    try:
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        raise ReceiptVerificationError("ORACLE_BAD_RESPONSE", f"oracle returned non JSON response, HTTP {status}")
    if status != 200:
        raise ReceiptVerificationError("ORACLE_HTTP_ERROR", f"oracle returned HTTP {status}: {data.get('error') if isinstance(data, dict) else raw}")
    verification = None
    verified = None
    if verify:
        verification = verify_receipt_jws(data.get("jws"), jwks_url=jwks_url or base + "/.well-known/jwks.json",
                                          timeout_s=timeout_s, backend=backend)
        verified = (verification.get("valid") is True
                    and verification["payload"].get("receipt_id") == data.get("receipt_id")
                    and verification.get("verdict") == data.get("verdict"))
    return {"verdict": data.get("verdict"), "receipt": data.get("receipt"), "jws": data.get("jws"),
            "verified": verified, "verification": verification, "hashes": data.get("hashes"),
            "semantic_diff": data.get("semantic_diff"), "receipt_id": data.get("receipt_id")}
