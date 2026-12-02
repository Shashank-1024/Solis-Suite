"""Encryption at rest for users' Groq API keys (Fernet, key = SOLIS_ENCRYPTION_KEY).

Stored form: "enc:v1:<fernet token>". Anything without that prefix is a legacy plaintext key,
which callers re-save encrypted the next time they read it (see usage.py).

Decrypt only when calling Groq. The API never returns a key, plain or encrypted.
"""
import base64
import hashlib
import logging

from cryptography.fernet import Fernet, InvalidToken

import config

log = logging.getLogger("solis.crypto")

PREFIX = "enc:v1:"
# Development-only fallback so the local setup runs without SOLIS_ENCRYPTION_KEY. Production
# refuses to start without a real key (config.validate), so this is never used there.
_DEV_KEY = base64.urlsafe_b64encode(hashlib.sha256(b"solis-dev-only-encryption-key").digest())


def _fernet() -> Fernet:
    key = config.encryption_key()
    if key:
        try:
            return Fernet(key.encode())
        except Exception:
            if config.is_production():
                raise
            log.warning("SOLIS_ENCRYPTION_KEY is not a valid Fernet key; using the development key.")
    if config.is_production():
        raise config.ConfigError("SOLIS_ENCRYPTION_KEY is required in production.")
    return Fernet(_DEV_KEY)


def is_encrypted(value: str | None) -> bool:
    return bool(value) and value.startswith(PREFIX)


def encrypt(plain: str) -> str:
    return PREFIX + _fernet().encrypt(plain.encode()).decode()


def decrypt(stored: str | None) -> str | None:
    """Plain key, or None if there is none or it cannot be decrypted (e.g. the key rotated)."""
    if not stored:
        return None
    if not is_encrypted(stored):
        return stored  # legacy plaintext; caller re-saves it encrypted
    try:
        return _fernet().decrypt(stored[len(PREFIX):].encode()).decode()
    except InvalidToken:
        log.warning("A stored Groq key could not be decrypted (encryption key changed?); treating it as absent.")
        return None
