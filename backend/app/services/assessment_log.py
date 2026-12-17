"""Spec 021: write entries for Assessments > Logs (HR and general admin only).

Every service records through ``activity`` or ``error``; never write
``AssessmentLogEvent`` rows directly. Entries never hold answers, answer keys,
marking guides, passwords, exam codes, candidate passwords or tokens: pass
counts and ids only. ``details`` is checked against ``FORBIDDEN_KEYS``.

The entry is added to the caller's session and committed with the caller's
work. For an error raised before commit (the work is rolled back), use
``error_now``, which writes in its own short transaction.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.assessments import AssessmentLogEvent

# Activity event types (the Logs page filter lists these).
ACTIVITY_TYPES = (
    "exam_sign_in",  # details: {"ok": bool, "who": "employee"|"candidate"}
    "code_revealed",
    "code_entered",  # details: {"ok": bool}
    "exam_list_opened",
    "exam_started",
    "exit_rule_acknowledged",
    "exam_exit",  # details: {"left_at", "returned_at", "seconds_away", "counted", "used", "limit"}
    "answers_saved",  # details: {"count": int} - never the answers
    "session_taken_over",
    "exam_submitted",  # details: {"reason": "person"|"time_up"|"forced"}
    "marking_started",  # details: {"by": "person"|"ai"}
    "marking_finished",  # details: {"by": "person"|"ai"}
    "result_released",
    "result_corrected",
    "result_remarked",
    "attempt_reset",
    "exit_exemption_set",
    "assignment_created",
    "assignment_removed",
    "request_made",
    "request_approved",
    "request_refused",
    "problem_reported",
    "own_device_ticket_issued",  # spec 022: details {"device_id"} - never the ticket
    "own_device_session_started",  # spec 022: details {"device_id"}
)
# Error event types.
ERROR_TYPES = (
    "save_failed",
    "session_invalid",  # expired or invalid exam session
    "code_wrong",
    "lockout",
    "ai_marking_failed",
    "ai_summary_failed",
    "import_failed",
    "export_failed",
    "server_error",  # any 5xx on an exam-station or assessment-admin route
    "client_error",  # reported by the exam page
    "own_device_ticket_refused",  # spec 022: details {"reason"}
    "own_device_window_mismatch",  # spec 022: own-device request without its window key
)
EVENT_TYPES = ACTIVITY_TYPES + ERROR_TYPES

FORBIDDEN_KEYS = frozenset(
    {
        "answer",
        "answers",
        "key",
        "keys",
        "answer_key",
        "answer_keys",
        "marking_guide",
        "password",
        "code",
        "exam_code",
        "token",
        "access_token",
        "refresh_token",
        "authorization",
        "text",
        "response",
    }
)


# Free text kept in details is cut to this many characters (error messages
# may quote what the person typed).
MESSAGE_KEEP = 80
TRIMMED_KEYS = frozenset({"message"})


def _clean_value(value: Any) -> Any:
    if isinstance(value, dict):
        return _clean(value)
    if isinstance(value, (list, tuple)):
        return [_clean_value(item) for item in value]
    return value


def _clean(details: dict[str, Any] | None) -> dict[str, Any]:
    """Refuses forbidden keys at any depth (dicts inside lists too) and trims
    ``message`` text to ``MESSAGE_KEEP`` characters."""
    clean: dict[str, Any] = {}
    for key, value in (details or {}).items():
        if key.lower() in FORBIDDEN_KEYS:
            raise ValueError(f"log details may not hold {key!r}")
        if key.lower() in TRIMMED_KEYS and isinstance(value, str):
            value = " ".join(value.split())[:MESSAGE_KEEP]
        clean[key] = _clean_value(value)
    return clean


def _entry(
    kind: str,
    event_type: str,
    *,
    company_id: UUID,
    summary: str,
    employee_id: UUID | None = None,
    attempt_id: UUID | None = None,
    instrument_id: UUID | None = None,
    admin_user_id: UUID | None = None,
    details: dict[str, Any] | None = None,
    group_key: str | None = None,
    at: datetime | None = None,
) -> AssessmentLogEvent:
    allowed = ACTIVITY_TYPES if kind == "activity" else ERROR_TYPES
    if event_type not in allowed:
        raise ValueError(f"unknown {kind} event type {event_type!r}")
    return AssessmentLogEvent(
        company_id=company_id,
        occurred_at=at or datetime.now(UTC),
        kind=kind,
        event_type=event_type,
        employee_id=employee_id,
        attempt_id=attempt_id,
        instrument_id=instrument_id,
        admin_user_id=admin_user_id,
        summary=summary[:300],
        details=_clean(details),
        group_key=(group_key or None) and group_key[:120],
    )


def activity(db: Session, event_type: str, **fields: Any) -> AssessmentLogEvent:
    """Add an activity entry to ``db`` (committed with the caller's work)."""
    entry = _entry("activity", event_type, **fields)
    db.add(entry)
    return entry


def error(db: Session, event_type: str, **fields: Any) -> AssessmentLogEvent:
    """Add an error entry to ``db`` (committed with the caller's work)."""
    entry = _entry("error", event_type, **fields)
    db.add(entry)
    return entry


def error_now(factory, event_type: str, **fields: Any) -> None:
    """Write an error entry in its own transaction (the caller's work failed).

    ``factory`` is a session factory. Never raises: logging must not turn one
    failure into two.
    """
    try:
        with factory() as db:
            db.add(_entry("error", event_type, **fields))
            db.commit()
    except Exception:  # noqa: BLE001 - a log write must never fail the request
        import logging

        logging.getLogger(__name__).warning("assessment log write failed (%s)", event_type)
