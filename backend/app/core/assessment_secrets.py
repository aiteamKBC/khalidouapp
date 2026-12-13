"""Secrets for spec 013: exam codes, device credentials, station sessions.

Exam codes are short, so they are stored as an HMAC keyed by a server secret.
Device credentials and station tokens are long random values stored as SHA-256
(like tracker device tokens). Plain values are returned once and never logged.
"""

import hashlib
import hmac
import secrets
from uuid import UUID

from app.core.config import settings
from app.domain.assessments.candidates import candidate_code_message, generate_password
from app.domain.assessments.exam_codes import generate_code, hash_message


def _code_key() -> bytes:
    # Derived, so rotating JWT_SECRET_KEY invalidates outstanding 15-minute codes only.
    return hashlib.sha256(b"khaliduo-exam-code\0" + settings.jwt_secret_key.encode()).digest()


def new_exam_code() -> str:
    return generate_code(secrets.choice)


def exam_code_hash(code: str, company_id: UUID) -> str:
    """Raises ValueError when ``code`` is not shaped like an exam code."""
    return hmac.new(_code_key(), hash_message(code, company_id), hashlib.sha256).hexdigest()


def new_secret_token(prefix: str) -> str:
    """A 256-bit opaque credential, e.g. prefix 'kxd' (device) or 'kxs' (session)."""
    return f"{prefix}_{secrets.token_urlsafe(32)}"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_pairing_code() -> str:
    """Short code HR types on a new exam device; 10-minute, one-use."""
    return generate_code(secrets.choice)


def pairing_code_hash(code: str, company_id: UUID) -> str:
    message = b"pairing:" + hash_message(code, company_id)
    return hmac.new(_code_key(), message, hashlib.sha256).hexdigest()


# ---- spec 014 candidates ----------------------------------------------------


def new_candidate_code() -> str:
    """One code for all of a candidate's untaken exams; 8 hours by default."""
    return generate_code(secrets.choice)


def candidate_code_hash(code: str, company_id: UUID) -> str:
    """Domain-separated from exam codes. Raises ValueError for a non-code."""
    message = candidate_code_message(code, company_id)
    return hmac.new(_code_key(), message, hashlib.sha256).hexdigest()


def new_candidate_password() -> str:
    """Shown to HR once; only its bcrypt hash is stored."""
    return generate_password(secrets.choice)
