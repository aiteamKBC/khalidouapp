"""Pure rules for the assessment result views (bank People tab, per-person table).

One row is one person and one test. Its status comes from the person's latest
request for that test (exam track) or latest allocation (open track) and the
attempts under it. No I/O here: the service passes plain values in.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

# Display order of the status filter.
STATUSES = (
    "assigned",
    "waiting_leader",
    "waiting_hr",
    "approved",
    "opened",
    "in_progress",
    "submitted",
    "awaiting_marking",
    "voided",
    "reset",
    "declined",
    "cancelled",
    "closed",
)
TAKEN_STATUSES = frozenset({"submitted", "awaiting_marking"})
VOIDED = "voided"


@dataclass(frozen=True)
class AttemptFacts:
    status: str  # assigned | in_progress | submitted | voided
    reset: bool
    released: bool


def attempt_state(attempt: AttemptFacts) -> str:
    """One attempt as the views name it."""
    if attempt.status == VOIDED:
        return "voided"
    if attempt.reset:
        return "reset"
    if attempt.status == "assigned":
        return "opened"
    if attempt.status == "in_progress":
        return "in_progress"
    if attempt.status == "submitted":
        return "submitted" if attempt.released else "awaiting_marking"
    return "closed"


def exam_status(request_status: str, origin: str, attempts: list[AttemptFacts]) -> str:
    """Status of an exam row from its latest request and that request's attempts
    (oldest first). The live attempt is the last one that was not reset."""
    if request_status == "pending_leader":
        return "waiting_leader"
    if request_status == "pending_hr":
        return "waiting_hr"
    if request_status in {"declined", "cancelled"}:
        return request_status
    live = next((row for row in reversed(attempts) if not row.reset), None)
    if live is not None:
        return attempt_state(live)
    if attempts:
        return attempt_state(attempts[-1])
    return "assigned" if origin == "hr_assign" else "approved"


def open_status(assignment_status: str) -> str:
    """Identified own-device papers: assigned | in_progress | submitted, else closed."""
    if assignment_status in {"assigned", "in_progress", "submitted"}:
        return assignment_status
    return "closed"


def in_range(value: datetime | None, start: datetime | None, end: datetime | None) -> bool:
    """Date-taken filter. A row never taken is outside any range."""
    if start is None and end is None:
        return True
    if value is None:
        return False
    return (start is None or value >= start) and (end is None or value < end)


@dataclass(frozen=True)
class Summary:
    assigned: int
    taken: int
    average: float | None
    pass_rate: float | None
    scored: int


def summarize(rows: Iterable[tuple[str, float | None, bool | None]]) -> Summary:
    """(status, score of the latest live attempt, passed) per row.

    Voided and reset attempts never reach here as the latest live attempt, so
    they are outside the average and the pass rate. No value means None, not 0.
    """
    assigned = taken = passed = judged = 0
    scores: list[Decimal] = []
    for status, score, verdict in rows:
        assigned += 1
        if status in TAKEN_STATUSES:
            taken += 1
        if status == "submitted" and score is not None:
            scores.append(Decimal(str(score)))
        if status == "submitted" and verdict is not None:
            judged += 1
            passed += 1 if verdict else 0
    average = (
        float((sum(scores) / len(scores)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))
        if scores
        else None
    )
    pass_rate = (
        float((Decimal(passed * 100) / judged).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        if judged
        else None
    )
    return Summary(assigned, taken, average, pass_rate, len(scores))
