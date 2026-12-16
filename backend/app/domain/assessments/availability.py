"""Spec 022: the optional availability window of an exam request. Pure rules.

``available_from`` / ``available_until`` (UTC, both optional) bound when the
person may open or start the exam, with or without a code. Outside the window
the exam is still listed (``scheduled`` / ``closed``) but never put on a code.
"""

from datetime import UTC, datetime

OPEN, NOT_YET, CLOSED = "open", "not_yet", "closed"
WINDOW_STATES = (OPEN, NOT_YET, CLOSED)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def window_state(
    now: datetime, available_from: datetime | None, available_until: datetime | None
) -> str:
    """``open`` inside [from, until), ``not_yet`` before from, ``closed`` from until on."""
    current = _utc(now)
    start, end = _utc(available_from), _utc(available_until)
    if end is not None and current >= end:
        return CLOSED
    if start is not None and current < start:
        return NOT_YET
    return OPEN


def window_problem(
    now: datetime, available_from: datetime | None, available_until: datetime | None
) -> str | None:
    """Why a window cannot be saved now, or None. Until must follow from and
    lie in the future; from alone may be any time."""
    start, end = _utc(available_from), _utc(available_until)
    if start is not None and end is not None and end <= start:
        return "The end must be after the start."
    if end is not None and end <= _utc(now):
        return "The end must be in the future."
    return None


def list_state(
    *,
    request_status: str,
    attempt_status: str | None,
    window: str,
) -> str:
    """The state the tracker and the portal show for one exam request.

    ``ready`` (can be started), ``waiting_hr`` (pending leader or HR),
    ``scheduled`` (approved, window not open yet), ``closed`` (window over,
    not taken), ``in_progress`` (opened or started), ``done`` (submitted).
    """
    if request_status == "completed" or attempt_status == "submitted":
        return "done"
    if attempt_status in ("assigned", "in_progress"):
        return "in_progress"
    if request_status in ("pending_leader", "pending_hr"):
        return "waiting_hr"
    if window == NOT_YET:
        return "scheduled"
    if window == CLOSED:
        return "closed"
    return "ready"
