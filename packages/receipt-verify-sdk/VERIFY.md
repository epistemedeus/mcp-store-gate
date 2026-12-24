# VERIFY: Receipt Verify SDK (Plan 40 Wave 7)

Run: Thu Dec 24, 2026, 1:52 AM PST. Local only; no pushes, deploys, sends, or payments.

## Environment

- Node v22.23.2, Python 3.13.5, cryptography 43.0.0
- Live JWKS read (public GET) confirmed OKP / Ed25519 / EdDSA keys on all three services:
  - https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json (kid aro-Qybux0xSwVNS8d6j)
  - https://agent-delivery-escrow-production.up.railway.app/.well-known/jwks.json (kid ade-GvSec4pvLWT0TzLg)
  - https://agent-webhook-verifier-production.up.railway.app/.well-known/jwks.json (kid awv-qk38gVLkxP_xomRJ)

## JS: cd js && node --test test/sdk.test.mjs

```
ok 1 - verifies real Agent Receipt Oracle receipt via jwksUrl
ok 2 - verifies real escrow contract commitment via jwks
ok 3 - verifies real escrow milestone attestation via jwk
ok 4 - verifies real webhook verifier audit receipt
ok 5 - receipt from one service fails against another service JWKS
ok 6 - live Railway JWKS endpoints verify or report reachability
ok 7 - requestReceipt VERIFIED against local oracle and self verifies
ok 8 - requestReceipt MISMATCH
ok 9 - requestReceipt INCOMPLETE
ok 10 - requestReceipt with verify false skips verification
ok 11 - requestReceipt surfaces oracle 400 as error
ok 12 - JWKS cached by kid: repeated verifications fetch once
ok 13 - key rotation: unknown kid on cached JWKS triggers exactly one refresh
ok 14 - TTL expiry refetches JWKS
ok 15 - rejects alg "none"
ok 16 - rejects alg "None"
ok 17 - rejects alg "HS256"
ok 18 - rejects alg "RS256"
ok 19 - rejects alg "ES256"
ok 20 - rejects alg "EdDSA "
ok 21 - rejects missing alg
ok 22 - rejects unsigned alg none with empty signature
ok 23 - rejects header key injection jwk
ok 24 - rejects header key injection jku
ok 25 - rejects header key injection x5u
ok 26 - rejects header key injection x5c
ok 27 - rejects crit header
ok 28 - rejects tampered payload
ok 29 - rejects tampered header typ
ok 30 - rejects tampered signature
ok 31 - rejects wrong signature length
ok 32 - rejects signature from a different key
ok 33 - rejects RSA key
ok 34 - rejects oct symmetric key
ok 35 - rejects Ed448 curve
ok 36 - rejects P-256 EC key
ok 37 - rejects Ed25519 x of wrong length
ok 38 - rejects key alg downgrade
ok 39 - rejects key use enc
ok 40 - strips private d from supplied JWK and still verifies
ok 41 - rejects mismatched kid in JWKS
ok 42 - rejects expectedKid mismatch
ok 43 - accepts matching expectedKid
ok 44 - rejects jwk whose kid differs from header kid
ok 45 - rejects 2 part JWS
ok 46 - rejects 4 part JWS
ok 47 - rejects non base64url characters
ok 48 - rejects invalid JSON header
ok 49 - rejects non string input
ok 50 - no key source
ok 51 - JWKS HTTP 500 returns JWKS_FETCH_FAILED
ok 52 - JWKS network error returns JWKS_FETCH_FAILED
ok 53 - JWKS without keys array returns JWKS_INVALID
ok 54 - assertReceiptJws returns result when valid
ok 55 - assertReceiptJws throws with code when invalid
# tests 55
# suites 0
# pass 55
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

Covers real receipts from local 09-receipt-oracle, w3-delivery-escrow (contract commitment and milestone attestation), and w4-webhook-verifier servers, requestReceipt VERIFIED / MISMATCH / INCOMPLETE, JWKS cache hit (1 fetch over 5 calls), rotation refresh, TTL expiry, and all listed security negatives.

## Python: cd python && python3 -m unittest discover -s tests -v

```
test_cache_hit_single_fetch (test_sdk.Cache.test_cache_hit_single_fetch) ... ok
test_rotation_refresh_once_and_ttl (test_sdk.Cache.test_rotation_refresh_once_and_ttl) ... ok
test_cross_service_key_rejected (test_sdk.RealReceipts.test_cross_service_key_rejected) ... ok
test_live_railway_jwks_shape (test_sdk.RealReceipts.test_live_railway_jwks_shape) ... ok
test_pure_python_rfc8032_vector (test_sdk.RealReceipts.test_pure_python_rfc8032_vector) ... ok
test_real_receipts_all_services_every_backend (test_sdk.RealReceipts.test_real_receipts_all_services_every_backend) ... ok
test_verdicts (test_sdk.RealReceipts.test_verdicts) ... ok
test_request_bad_input_raises (test_sdk.RequestReceipt.test_request_bad_input_raises) ... ok
test_request_incomplete (test_sdk.RequestReceipt.test_request_incomplete) ... ok
test_request_mismatch_pure (test_sdk.RequestReceipt.test_request_mismatch_pure) ... ok
test_request_verified (test_sdk.RequestReceipt.test_request_verified) ... ok
test_request_without_verify (test_sdk.RequestReceipt.test_request_without_verify) ... ok
test_alg_hs256 (test_sdk.Security.test_alg_hs256) ... ok
test_alg_missing (test_sdk.Security.test_alg_missing) ... ok
test_alg_none (test_sdk.Security.test_alg_none) ... ok
test_alg_rs256 (test_sdk.Security.test_alg_rs256) ... ok
test_assert (test_sdk.Security.test_assert) ... ok
test_header_injection (test_sdk.Security.test_header_injection) ... ok
test_jwks_http_500 (test_sdk.Security.test_jwks_http_500) ... ok
test_key_downgrade (test_sdk.Security.test_key_downgrade) ... ok
test_malformed (test_sdk.Security.test_malformed) ... ok
test_no_key_source (test_sdk.Security.test_no_key_source) ... ok
test_non_ed25519_keys (test_sdk.Security.test_non_ed25519_keys) ... ok
test_private_d_ignored (test_sdk.Security.test_private_d_ignored) ... ok
test_tampered_header (test_sdk.Security.test_tampered_header) ... ok
test_tampered_payload (test_sdk.Security.test_tampered_payload) ... ok
test_tampered_signature (test_sdk.Security.test_tampered_signature) ... ok
test_wrong_kid (test_sdk.Security.test_wrong_kid) ... ok
test_wrong_signature_length (test_sdk.Security.test_wrong_signature_length) ... ok
Ran 29 tests in 0.939s
OK
```

`test_real_receipts_all_services_every_backend` verifies the four real Node 22 signed receipts with `backend="pure"`, `backend="auto"`, and `backend="cryptography"`.

## Python stdlib only (cryptography import blocked)

```
$ cd python && python3 /tmp/w7_nocrypto.py
backend without cryptography: pure
Ran 29 tests in 1.012s
OK
```

## Hygiene

- Em dash U+2014 and en dash U+2013 scan over the whole folder: 0 hits
- Placeholder wallet scan (0x0000...0000, 0x742d...): 0 hits; the only 40 hex address present is the treasury 0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee
- copy_hygiene.py:

```
PASS       . (2 customer-facing files, 0 findings)
```

## Servers

All temporary local servers were started by the test suites on random 127.0.0.1 ports and stopped in teardown. After the runs, no node server process from /workspace/plan40-20261224 was left running.
