"""Verify Ed25519 JWS receipts from Agent Receipt Oracle, Agent Delivery Escrow, and Agent Webhook Verifier."""
from .verifier import (
    SERVICES,
    ReceiptVerificationError,
    assert_receipt_jws,
    clear_jwks_cache,
    ed25519_backend,
    request_receipt,
    verify_receipt_jws,
)

__version__ = "1.0.0"
__all__ = [
    "SERVICES",
    "ReceiptVerificationError",
    "assert_receipt_jws",
    "clear_jwks_cache",
    "ed25519_backend",
    "request_receipt",
    "verify_receipt_jws",
]
