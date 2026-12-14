"""Secrets for specs 013-015: exam codes, exam sessions, sign-in lock keys.

Exam codes are short, so they are stored as an HMAC keyed by a server secret.
Exam session tokens are long random values stored as SHA-256 (like tracker
device tokens). The /exam sign-in lock counts failures under an HMAC of the
email with the same key family. Plain values are returned once, never logged.
"""

import hashlib
import hmac
import secrets
from uuid import UUID

from app.core.config import settings
from app.domain.assessments.candidates import generate_password
from app.domain.assessments.exam_codes import generate_code, hash_message, normalize_email


def _code_key() -> bytes:
    # Derived, so rotating JWT_SECRET_KEY invalidates outstanding 15-minute codes only.
    return hashlib.sha256(b"khaliduo-exam-code\0" + settings.jwt_secret_key.encode()).digest()


def new_exam_code() -> str:
    return generate_code(secrets.choice)


def exam_code_hash(code: str, company_id: UUID) -> str:
    """Raises ValueError when ``code`` is not shaped like an exam code."""
    return hmac.new(_code_key(), hash_message(code, company_id), hashlib.sha256).hexdigest()


def new_secret_token(prefix: str) -> str:
    """A 256-bit opaque credential, e.g. prefix 'kxs' (exam session)."""
    return f"{prefix}_{secrets.token_urlsafe(32)}"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---- spec 014 candidates ----------------------------------------------------


def new_candidate_password() -> str:
    """Shown to HR once; only its bcrypt hash is stored."""
    return generate_password(secrets.choice)


# ---- spec 015 /exam sign-in lock --------------------------------------------


def sign_in_account_key(email: str) -> str:
    """HMAC-SHA256 hex of the trimmed, lower-cased email (64 characters).

    Computed for every attempt, known or unknown email alike."""
    message = b"exam-sign-in:" + normalize_email(email).encode("utf-8")
    return hmac.new(_code_key(), message, hashlib.sha256).hexdigest()
