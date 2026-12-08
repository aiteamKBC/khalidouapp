"""Purpose-separated encrypted HCI responses; no plaintext in diagnostics."""

from hashlib import sha256
from uuid import UUID

from app.core.hci_encryption import encrypt_assessor, decrypt_assessor


def _identity(record: UUID, purpose: str) -> UUID:
    return UUID(bytes=sha256(f"hci:{purpose}:{record}".encode()).digest()[:16])


def seal(value: dict, company: UUID, record: UUID, purpose: str) -> str:
    return encrypt_assessor(value, company, _identity(record, purpose))


def unseal(value: str, company: UUID, record: UUID, purpose: str) -> dict:
    return decrypt_assessor(value, company, _identity(record, purpose))
