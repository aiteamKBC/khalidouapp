"""Assessor encryption uses a purpose-separated key and binds ciphertext ownership."""

import base64
import json
import os
from functools import lru_cache
from uuid import UUID

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import settings


PREFIX = "hci:assessor:v1:"


@lru_cache(maxsize=2)
def _cipher(secret: str) -> AESGCM:
    key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"khaliduo:hci:assessor:v1",
        info=b"assessor-material-encryption",
    ).derive(secret.encode("utf-8"))
    return AESGCM(key)


def _configured_cipher() -> AESGCM:
    root = settings.salary_encryption_key
    if not root:
        if settings.app_env.lower() == "production":
            raise RuntimeError(
                "The configured data-encryption root is required for assessor storage."
            )
        root = "development-only:" + settings.jwt_secret_key
    return _cipher(root)


def _owner(company_id: UUID, version_id: UUID) -> bytes:
    return f"khaliduo:hci:assessor:v1:{company_id}:{version_id}".encode("ascii")


def encrypt_assessor(value: dict, company_id: UUID, version_id: UUID) -> str:
    nonce = os.urandom(12)
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    encrypted = _configured_cipher().encrypt(nonce, payload, _owner(company_id, version_id))
    return PREFIX + base64.urlsafe_b64encode(nonce + encrypted).decode("ascii")


def decrypt_assessor(value: str, company_id: UUID, version_id: UUID) -> dict:
    try:
        if not value.startswith(PREFIX):
            raise ValueError("Unknown encrypted format")
        payload = base64.urlsafe_b64decode(value[len(PREFIX) :].encode("ascii"))
        plain = _configured_cipher().decrypt(
            payload[:12], payload[12:], _owner(company_id, version_id)
        )
        return json.loads(plain)
    except Exception:
        raise RuntimeError("Restricted assessor material could not be decrypted.") from None
