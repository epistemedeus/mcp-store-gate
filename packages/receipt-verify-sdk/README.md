# Receipt Verify SDK

Verify Ed25519 signed receipts from Agent Receipt Oracle, Agent Delivery Escrow, and Agent Webhook Verifier in 2 lines of code. Works with Node 22 and Python 3.10+, with zero required dependencies in both languages.

Live services and public keys:

| Service | Base URL | JWKS |
| --- | --- | --- |
| Agent Receipt Oracle | https://agent-receipt-oracle-production.up.railway.app | https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json |
| Agent Delivery Escrow | https://agent-delivery-escrow-production.up.railway.app | https://agent-delivery-escrow-production.up.railway.app/.well-known/jwks.json |
| Agent Webhook Verifier | https://agent-webhook-verifier-production.up.railway.app | https://agent-webhook-verifier-production.up.railway.app/.well-known/jwks.json |

## Node 22 quickstart

```js
import { verifyReceiptJws, requestReceipt } from "@pilot/receipt-verify";
const check = await verifyReceiptJws(jws, { jwksUrl: "https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json" });
const got = await requestReceipt("https://agent-receipt-oracle-production.up.railway.app", { required_fields: ["order_id"] }, delivered);
```

`check` is `{ valid: true, kid, alg: "EdDSA", header, payload, receiptType, verdict }` or `{ valid: false, code, error }`. `got` is `{ verdict, receipt, jws, verified, verification, hashes, semantic_diff, receipt_id }`. `assertReceiptJws(jws, options)` returns the verified result or throws an `Error` with `.code`.

## Python 3 quickstart

```python
from receipt_verify import verify_receipt_jws, request_receipt
check = verify_receipt_jws(jws, jwks_url="https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json")
got = request_receipt("https://agent-receipt-oracle-production.up.railway.app", {"required_fields": ["order_id"]}, delivered)
```

Python uses `cryptography` when it is installed and falls back to a built in pure Python RFC 8032 Ed25519 verifier, so it runs on the standard library alone. Force a backend with `backend="pure"` or `backend="cryptography"`.

## What verification checks

- Compact JWS with three base64url parts and header `alg` exactly `EdDSA`
- Header key pointers `jwk`, `jku`, `x5u`, `x5c` and `crit` are refused
- Keys must be `OKP` / `Ed25519` with a 32 byte `x`, `alg` `EdDSA` and `use` `sig` when present; any private `d` is ignored
- 64 byte Ed25519 signature over `header.payload`
- JWKS cached per URL and `kid` for 5 minutes, refreshed once when a new `kid` appears, so key rotation is picked up automatically
- Receipt type: `delivery_receipt` (Oracle), `contract_commitment` and `milestone_attestation` (Escrow), `webhook_audit_receipt` (Webhook Verifier)

## Framework drop ins

### Claude Agent SDK (Python)

```python
from receipt_verify import verify_receipt_jws
@tool("check_receipt", "Verify a signed delivery receipt", {"jws": str})
async def check_receipt(args):
    r = verify_receipt_jws(args["jws"], jwks_url="https://agent-receipt-oracle-production.up.railway.app/.well-known/jwks.json")
    return {"content": [{"type": "text", "text": f"{r['valid']} {r.get('verdict')}"}]}
```

### Vercel AI SDK (TypeScript)

```ts
import { tool } from "ai";
import { z } from "zod";
import { requestReceipt } from "@pilot/receipt-verify";
export const verifyDelivery = tool({ description: "Check an agent delivery and return a signed receipt", parameters: z.object({ expected: z.any(), delivered: z.any() }),
  execute: async ({ expected, delivered }) => requestReceipt("https://agent-receipt-oracle-production.up.railway.app", expected, delivered) });
```

### LangGraph (Python)

```python
from receipt_verify import request_receipt
def verify_node(state):
    r = request_receipt("https://agent-receipt-oracle-production.up.railway.app", state["expected"], state["delivered"], tool_name=state["tool"])
    return {"verdict": r["verdict"], "receipt_jws": r["jws"], "receipt_verified": r["verified"]}
graph.add_node("verify_delivery", verify_node)
```

### CrewAI (Python)

```python
from receipt_verify import request_receipt
def on_task_done(output):
    r = request_receipt("https://agent-receipt-oracle-production.up.railway.app", {"required_fields": ["result"]}, {"result": output.raw})
    output.raw = output.raw if r["verdict"] == "VERIFIED" and r["verified"] else f"DELIVERY {r['verdict']}"
task = Task(description="Fetch market data", expected_output="JSON with result", callback=on_task_done)
```

### OpenAI Agents SDK (Python)

```python
from agents import output_guardrail, GuardrailFunctionOutput
from receipt_verify import verify_receipt_jws
@output_guardrail
async def receipt_guard(ctx, agent, output):
    r = verify_receipt_jws(output.receipt_jws, jwks_url="https://agent-webhook-verifier-production.up.railway.app/.well-known/jwks.json")
    return GuardrailFunctionOutput(output_info=r, tripwire_triggered=not r["valid"])
```

## Pricing of the issuing services

- Single checks, contract commitments, attestations, and single webhook audits: free
- Batch checks, batch arbitration, and webhook streams: 0.02 USDC on Base per batch, paid to `0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee`
- Pro: $29 USD/mo

## Tests

```bash
cd js && node --test test/sdk.test.mjs
cd python && python3 -m unittest discover -s tests -v
```
