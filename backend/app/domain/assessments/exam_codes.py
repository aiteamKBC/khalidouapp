"""One-use exam codes (spec 013 section 1, Track A step 3).

A code is created when HR reveals it, valid for 15 minutes from that moment,
bound to one employee and one exam request, and usable once. Only an HMAC of
the normalized code is stored (``app.core.assessment_secrets``), so a database
copy cannot be brute-forced offline without the server secret. Randomness and
hashing live outside this pure module.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Callable, Literal
from uuid import UUID

# No 0/O, 1/I/L: easy to read aloud and type. 31 symbols, 8 characters.
ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8
CODE_TTL = timedelta(minutes=15)
# Wrong codes allowed per employee within CODE_FAILURE_WINDOW. The count is
# kept per employee across sign-ins and devices; reaching it ends the session.
MAX_FAILED_REDEMPTIONS = 5
# How long a wrong code keeps counting against the employee.
CODE_FAILURE_WINDOW = timedelta(minutes=15)

RedeemOutcome = Literal["ok", "expired", "used", "revoked", "wrong_employee", "wrong_exam"]


def generate_code(choice: Callable[[str], str]) -> str:
    """``choice`` must be a cryptographic chooser such as ``secrets.choice``."""
    raw = "".join(choice(ALPHABET) for _ in range(CODE_LENGTH))
    return f"{raw[:4]}-{raw[4:]}"


def normalize_code(value: str) -> str | None:
    """Uppercase, drop spaces and dashes. None when it cannot be a code."""
    if not isinstance(value, str) or len(value) > 32:
        return None
    cleaned = "".join(value.split()).replace("-", "").upper()
    if len(cleaned) != CODE_LENGTH or any(char not in ALPHABET for char in cleaned):
        return None
    return cleaned


def hash_message(code: str, company_id: UUID) -> bytes:
    """The exact bytes that are HMAC'd. Raises ValueError for a non-code."""
    normalized = normalize_code(code)
    if normalized is None:
        raise ValueError("Not an exam code.")
    return f"exam-code:{company_id}:{normalized}".encode()


def expires_at(revealed_at: datetime) -> datetime:
    return revealed_at + CODE_TTL


@dataclass(frozen=True)
class CodeState:
    employee_id: UUID
    request_id: UUID
    expires_at: datetime
    redeemed_at: datetime | None
    revoked_at: datetime | None


def redeem_outcome(
    code: CodeState, *, employee_id: UUID, request_id: UUID | None, now: datetime
) -> RedeemOutcome:
    """Order matters: a used or revoked code never reveals whose it was."""
    if code.redeemed_at is not None:
        return "used"
    if code.revoked_at is not None:
        return "revoked"
    if now >= code.expires_at:
        return "expired"
    if code.employee_id != employee_id:
        return "wrong_employee"
    if request_id is not None and code.request_id != request_id:
        return "wrong_exam"
    return "ok"


# Exam-device pairing code: HR types it on a new device; one use.
PAIRING_TTL = timedelta(minutes=10)
# A station sign-in lasts long enough for the longest exam (600 minutes).
STATION_SESSION_TTL = timedelta(hours=11)


def failed_redemptions_exhausted(failures: int) -> bool:
    """True once an employee has used up the wrong-code allowance of the window."""
    return failures >= MAX_FAILED_REDEMPTIONS


def failure_window_start(now: datetime) -> datetime:
    """Wrong codes at or before this moment no longer count (and may be pruned)."""
    return now - CODE_FAILURE_WINDOW
