# Receipt Verify for Python

Verify Ed25519 signed receipts from Agent Receipt Oracle, Agent Delivery Escrow, and Agent Webhook Verifier in 2 lines of Python. Standard library only; `cryptography` is used automatically when installed for faster verification.

## Install

```bash
pip install ./python
pip install "./python[fast]"   # optional cryptography fast path
```

Or copy the `receipt_verify/` folder into your project.

## Quickstart

```python
from receipt_verify import verify_receipt_jws, request_receipt
check = verify_receipt_jws(jws, jwks_url="https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json")
got = request_receipt("https://agent-receipt-oracle-production.up.railway.app", {"required_fields": ["order_id"]}, delivered)
```

`check` is a dict: `{"valid": True, "kid", "alg", "header", "payload", "receipt_type", "verdict"}` or `{"valid": False, "code", "error"}`. `assert_receipt_jws(jws, **kwargs)` returns the verified dict or raises `ReceiptVerificationError` with `.code`.

## Live services

| Service | Base URL | Receipt types |
| --- | --- | --- |
| Agent Receipt Oracle | https://agent-receipt-oracle-production.up.railway.app | delivery_receipt (VERIFIED, MISMATCH, INCOMPLETE) |
| Agent Delivery Escrow | https://agent-delivery-escrow-production.up.railway.app | contract_commitment, milestone_attestation (RELEASE, DISPUTE, PARTIAL) |
| Agent Webhook Verifier | https://agent-webhook-verifier-production.up.railway.app | webhook_audit_receipt (VALID, INVALID) |

Each publishes its Ed25519 public key at `<base URL>/.well-known/jwks.json`.

## API

```python
verify_receipt_jws(jws, *, jwks_url=None, jwks=None, jwk=None, expected_kid=None,
                   cache_ttl_s=300, timeout_s=10, fetcher=None, backend="auto")
assert_receipt_jws(jws, **kwargs)
request_receipt(oracle_url, expected, delivered, *, verify=True, jwks_url=None,
                task_id=None, tool_name=None, provider=None, metadata=None, timeout_s=10)
clear_jwks_cache()
ed25519_backend()   # "cryptography" or "pure"
```

Verification accepts only `alg` `EdDSA`, refuses header `jwk`, `jku`, `x5u`, `x5c` and `crit`, requires an `OKP` `Ed25519` key with a 32 byte `x`, checks the 64 byte signature, caches JWKS per URL and `kid`, and refreshes once when a new `kid` shows up after key rotation.

## LangGraph

```python
from receipt_verify import request_receipt
def verify_delivery(state):
    r = request_receipt("https://agent-receipt-oracle-production.up.railway.app", state["expected"], state["tool_output"], tool_name=state["tool_name"])
    return {"verdict": r["verdict"], "receipt_jws": r["jws"], "receipt_verified": r["verified"]}
graph.add_node("verify_delivery", verify_delivery)
```

## CrewAI

```python
from receipt_verify import request_receipt
def verify_task_output(output):
    r = request_receipt("https://agent-receipt-oracle-production.up.railway.app", {"required_fields": ["result"]}, {"result": output.raw}, task_id=output.description)
    output.raw = output.raw if r["verdict"] == "VERIFIED" and r["verified"] else f"DELIVERY {r['verdict']}: receipt {r['receipt_id']}"
task = Task(description="Fetch market data", expected_output="JSON with result", callback=verify_task_output)
```

## OpenAI Agents SDK

```python
from agents import output_guardrail, GuardrailFunctionOutput
from receipt_verify import verify_receipt_jws
@output_guardrail
async def receipt_guardrail(ctx, agent, output):
    r = verify_receipt_jws(output.receipt_jws, jwks_url="https://agent-delivery-escrow-production.up.railway.app/.well-known/jwks.json")
    return GuardrailFunctionOutput(output_info=r, tripwire_triggered=not (r["valid"] and r["verdict"] == "RELEASE"))
```

## Pricing of the issuing services

- Single checks, contract commitments, attestations, and single webhook audits: free
- Batch checks, batch arbitration, and webhook streams: 0.02 USDC on Base per batch, paid to `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`
- Pro: $29 USD/mo

## Tests

```bash
python3 -m unittest discover -s tests -v
```
