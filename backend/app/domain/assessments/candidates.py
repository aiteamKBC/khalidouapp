"""Pure rules for spec 014 candidate assessments (no I/O, no frameworks).

A candidate is an ``employees`` row with status ``candidate`` so exam attempts
and results work unchanged. He is not staff: every staff query excludes him
(see ``STAFF_EXCLUDED_STATUSES``), he has no portal password, and he signs in
only at a registered exam device with a temporary password whose hash lives on
``assessment_candidates``.

Candidate codes differ from spec 013 exam codes: one code covers all of the
candidate's untaken assigned exams, may be entered more than once while it is
valid (8 hours from reveal by default), and revealing a new one revokes the
previous one. The HMAC message is domain-separated from exam codes, so an exam
code can never be accepted as a candidate code or the other way round.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Callable, Literal
from uuid import UUID

from app.domain.assessments import exam_codes

CANDIDATE_STATUS = "candidate"
# Statuses that are never staff. Queries written as "not deleted" / "not
# archived" must also exclude these; queries that list only active (or
# active and invited) employees already do.
STAFF_EXCLUDED_STATUSES: tuple[str, ...] = (CANDIDATE_STATUS,)

EMPLOYEE_CODE_PREFIX = "CAND-"

Outcome = Literal["hired", "not_hired"]
OUTCOMES: tuple[str, ...] = ("hired", "not_hired")

# Temporary password: 12 symbols from the unambiguous exam-code alphabet,
# grouped for reading aloud (about 59 bits; bcrypt-hashed, device-only,
# wrong-password attempts are rate limited like the portal).
PASSWORD_LENGTH = 12


def is_staff_status(status: str | None) -> bool:
    return status not in STAFF_EXCLUDED_STATUSES


def flag_effective(assessments_enabled: bool, candidates_enabled: bool) -> bool:
    """CANDIDATES_ENABLED has no effect while ASSESSMENTS_ENABLED is off."""
    return bool(assessments_enabled and candidates_enabled)


def employee_code(sequence: int) -> str:
    """``CAND-0001``; four digits minimum, more when needed."""
    if sequence < 1:
        raise ValueError("Candidate sequence starts at 1.")
    return f"{EMPLOYEE_CODE_PREFIX}{sequence:04d}"


def next_sequence(existing_codes: list[str]) -> int:
    """One more than the highest ``CAND-n`` already used in the company."""
    highest = 0
    for code in existing_codes:
        if not code or not code.upper().startswith(EMPLOYEE_CODE_PREFIX):
            continue
        tail = code[len(EMPLOYEE_CODE_PREFIX) :]
        if tail.isdigit():
            highest = max(highest, int(tail))
    return highest + 1


def generate_password(choice: Callable[[str], str]) -> str:
    """``choice`` must be cryptographic (``secrets.choice``)."""
    raw = "".join(choice(exam_codes.ALPHABET) for _ in range(PASSWORD_LENGTH))
    return "-".join(raw[index : index + 4] for index in range(0, PASSWORD_LENGTH, 4))


def normalize_password(value: str) -> str:
    """The stored form of a typed temporary password.

    HR sees it in groups; the candidate may type it with or without dashes or
    spaces, in any case. A value that is not shaped like a generated password
    is returned unchanged (and simply fails verification).
    """
    if not isinstance(value, str) or len(value) > 64:
        return value
    cleaned = "".join(value.split()).replace("-", "").upper()
    if len(cleaned) != PASSWORD_LENGTH or any(char not in exam_codes.ALPHABET for char in cleaned):
        return value
    return "-".join(cleaned[index : index + 4] for index in range(0, PASSWORD_LENGTH, 4))


def candidate_code_message(code: str, company_id: UUID) -> bytes:
    """Bytes HMAC'd for a candidate code; never equal to an exam-code message."""
    normalized = exam_codes.normalize_code(code)
    if normalized is None:
        raise ValueError("Not a candidate code.")
    return f"candidate-code:{company_id}:{normalized}".encode()


def account_expires_at(created_at: datetime, days: int) -> datetime:
    return created_at + timedelta(days=days)


def code_expires_at(revealed_at: datetime, hours: int) -> datetime:
    return revealed_at + timedelta(hours=hours)


def add_months(moment: datetime, months: int) -> datetime:
    """Calendar months; the day is clamped to the end of a shorter month."""
    month_index = moment.month - 1 + months
    year, month = moment.year + month_index // 12, month_index % 12 + 1
    following = date(year + (month == 12), month % 12 + 1, 1)
    last_day = (following - timedelta(days=1)).day
    return moment.replace(year=year, month=month, day=min(moment.day, last_day))


def delete_after(
    *,
    outcome: str | None,
    outcome_at: datetime | None,
    account_expires_at: datetime,
    retention_months: int,
) -> datetime | None:
    """When personal details, attempts and results are deleted automatically.

    Hired: never (he is an employee now). Not hired: six months after the
    decision. No outcome: six months after the account expired.
    """
    if outcome == "hired":
        return None
    if outcome == "not_hired":
        if outcome_at is None:
            raise ValueError("A not-hired outcome needs its decision time.")
        return add_months(outcome_at, retention_months)
    return add_months(account_expires_at, retention_months)


@dataclass(frozen=True)
class SignInState:
    status: str
    outcome: str | None
    account_expires_at: datetime
    has_password: bool


SignInRefusal = Literal["not_candidate", "decided", "expired", "no_password"]


def sign_in_refusal(state: SignInState, now: datetime) -> SignInRefusal | None:
    """None when the candidate may sign in at an exam device now."""
    if state.status != CANDIDATE_STATUS:
        return "not_candidate"
    if state.outcome is not None:
        return "decided"
    if now >= state.account_expires_at:
        return "expired"
    if not state.has_password:
        return "no_password"
    return None


@dataclass(frozen=True)
class CandidateCodeState:
    employee_id: UUID
    expires_at: datetime
    revoked_at: datetime | None


CodeOutcome = Literal["ok", "revoked", "expired", "wrong_candidate"]


def code_outcome(code: CandidateCodeState, *, employee_id: UUID, now: datetime) -> CodeOutcome:
    """Reusable while valid: there is no "used" state, unlike exam codes."""
    if code.revoked_at is not None:
        return "revoked"
    if now >= code.expires_at:
        return "expired"
    if code.employee_id != employee_id:
        return "wrong_candidate"
    return "ok"


def utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)
