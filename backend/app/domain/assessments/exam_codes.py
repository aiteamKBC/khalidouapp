"""One-use exam codes (spec 013 section 1; spec 015 section 3) and /exam rules.

A code is created when HR reveals it, valid for 15 minutes from that moment,
bound to one employee and usable once. Spec 015: one code covers every exam
ready for the employee at reveal (spec 013 codes covered one request). Only an HMAC of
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
    request_id: UUID | None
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


# An exam sign-in lasts long enough for the longest exam (600 minutes).
STATION_SESSION_TTL = timedelta(hours=11)


def failed_redemptions_exhausted(failures: int) -> bool:
    """True once an employee has used up the wrong-code allowance of the window."""
    return failures >= MAX_FAILED_REDEMPTIONS


def failure_window_start(now: datetime) -> datetime:
    """Wrong codes at or before this moment no longer count (and may be pruned)."""
    return now - CODE_FAILURE_WINDOW


# ---- spec 015: /exam sign-in lock ------------------------------------------------
# Wrong passwords per email (an HMAC of it, so unknown emails count the same)
# within SIGN_IN_FAILURE_WINDOW. Reaching the limit locks exam sign-in for that
# email until the oldest counted failure leaves the window.
MAX_SIGN_IN_FAILURES = 5
SIGN_IN_FAILURE_WINDOW = timedelta(minutes=15)


def normalize_email(value: str) -> str:
    """The form the sign-in lock is keyed on: trimmed and lower-cased."""
    return value.strip().lower()


def sign_in_locked(counted_failures: int) -> bool:
    """True once the window holds the allowed number of failures already."""
    return counted_failures >= MAX_SIGN_IN_FAILURES


def sign_in_window_start(now: datetime) -> datetime:
    return now - SIGN_IN_FAILURE_WINDOW


# ---- spec 015: leaving the exam page ------------------------------------------------
MAX_LEAVE_COUNT = 10_000
LEAVE_SECONDS_MARGIN = 3600


def leave_totals(
    stored: tuple[int, int], reported: tuple[int, int], duration_minutes: int
) -> tuple[int, int]:
    """Running totals never go down; each is capped (count 10 000, seconds the
    attempt length plus one hour)."""
    cap_seconds = max(0, duration_minutes) * 60 + LEAVE_SECONDS_MARGIN
    count = min(max(stored[0], reported[0], 0), MAX_LEAVE_COUNT)
    seconds = min(max(stored[1], reported[1], 0), cap_seconds)
    return count, seconds
