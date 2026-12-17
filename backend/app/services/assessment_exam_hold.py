"""Spec 022: the tracker holds its idle alert while an exam runs, and reports
the windows it showed meanwhile (contracts.md section 2, "Exam hold").

R03/R09: only the alert *display* is held on the tracker; idle is still
measured and recorded exactly as before. The hold is bounded by the exam's
deadline plus ``ASSESSMENT_EXAM_HOLD_GRACE_MINUTES``.

Focus events make an overlapping exit from the exam page uncounted
(``assessment_station.record_exit``); they never hold answers or titles.
"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.domain.assessments import exam_exits as exit_rules
from app.models import Device
from app.models.assessments import AssessmentTrackerFocusEvent
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core


FOCUS_EVENT_MAX_DELAY = timedelta(minutes=2)
FOCUS_EVENT_MAX_AHEAD = timedelta(minutes=1)
# ``sent_at`` may move a report onto the server clock by at most this much.
SENT_AT_MAX_SKEW = timedelta(seconds=60)
# A window can be closed (``hidden_at`` set) only while an open one still
# counts (``OPEN_FOCUS_EVENT_MAX``) plus the live-report delay; later reports
# change nothing.
FOCUS_EVENT_UPDATE_LIMIT = exit_rules.OPEN_FOCUS_EVENT_MAX + FOCUS_EVENT_MAX_DELAY


def _running(company_id: UUID, employee_id: UUID):
    return (
        HciAssignment.company_id == company_id,
        HciAssignment.employee_id == employee_id,
        HciAssignment.track == "exam",
        HciAssignment.status == "in_progress",
        HciAssignment.reset_at.is_(None),
    )


def has_exam_in_progress(db: Session, company_id: UUID, employee_id: UUID) -> bool:
    """The heartbeat's ``exam_hold_check`` (one indexed lookup)."""
    return (
        db.scalar(select(HciAssignment.id).where(*_running(company_id, employee_id)).limit(1))
        is not None
    )


def exam_hold(db: Session, company_id: UUID, employee_id: UUID) -> dict:
    """``{active, hold_until, attempt_id, server_time}`` for one employee."""
    from app.core.config import settings

    current = core.now()
    grace = timedelta(minutes=settings.assessment_exam_hold_grace_minutes)
    row = db.execute(
        select(HciAssignment.id, HciAssignment.deadline)
        .where(*_running(company_id, employee_id), HciAssignment.deadline.is_not(None))
        .order_by(HciAssignment.deadline.desc())
        .limit(1)
    ).first()
    hold_until = core.utc(row.deadline) + grace if row is not None else None
    active = hold_until is not None and current < hold_until
    return {
        "active": active,
        "hold_until": core.iso(hold_until) if active else None,
        "attempt_id": str(row.id) if active else None,
        "server_time": core.iso(current),
    }


def _server_times(current, shown_at, hidden_at, sent_at):
    """Move the tracker's times onto the server clock (R08).

    ``sent_at`` shifts both times only when it is within ``SENT_AT_MAX_SKEW``
    of the server clock; a larger shift would let a caller make any old
    window look live, so then the raw times are used. ``hidden`` is never
    before ``shown``, never later than the server clock (plus the focus
    margin) and never more than ``OPEN_FOCUS_EVENT_MAX`` after ``shown``."""
    shown, hidden = core.utc(shown_at), core.utc(hidden_at)
    if sent_at is not None:
        shift = current - core.utc(sent_at)
        if abs(shift) <= SENT_AT_MAX_SKEW:
            shown = shown + shift
            hidden = hidden + shift if hidden is not None else None
    if hidden is not None:
        hidden = min(
            max(hidden, shown),
            current + exit_rules.FOCUS_MARGIN,
            shown + exit_rules.OPEN_FOCUS_EVENT_MAX,
        )
    return shown, hidden


def _refused(client_event_id: str) -> dict:
    return {"accepted": False, "client_event_id": client_event_id}


def record_focus_event(
    db: Session,
    device: Device,
    *,
    client_event_id: str,
    kind: str,
    shown_at,
    hidden_at,
    sent_at=None,
) -> dict:
    """Upsert by (device, client_event_id). ``sent_at`` (optional, within
    60 s of the server clock) moves both times onto the server clock, like
    exits from the exam page.

    R08: a window is only recorded from a live report during a running exam,
    is closed at most once (a closed event is never reopened or moved), and
    can be closed only while it can still matter (``FOCUS_EVENT_UPDATE_LIMIT``
    after it was shown)."""
    current = core.now()
    shown, hidden = _server_times(current, shown_at, hidden_at, sent_at)
    row = db.scalar(
        select(AssessmentTrackerFocusEvent)
        .where(
            AssessmentTrackerFocusEvent.company_id == device.company_id,
            AssessmentTrackerFocusEvent.device_id == device.id,
            AssessmentTrackerFocusEvent.client_event_id == client_event_id,
        )
        .with_for_update()
    )
    if row is None:
        # Only live reports count (R08): a window first reported long after
        # it was shown, dated in the future, or reported while no exam runs
        # cannot make an exit uncounted.
        if (
            shown < current - FOCUS_EVENT_MAX_DELAY
            or shown > current + FOCUS_EVENT_MAX_AHEAD
            or not has_exam_in_progress(db, device.company_id, device.employee_id)
        ):
            return _refused(client_event_id)
        row = AssessmentTrackerFocusEvent(
            company_id=device.company_id,
            employee_id=device.employee_id,
            device_id=device.id,
            client_event_id=client_event_id,
            kind=kind,
            shown_at=shown,
            hidden_at=hidden,
            created_at=current,
        )
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            # The same event sent twice at once: the first one is kept.
            db.rollback()
            return record_focus_event(
                db,
                device,
                client_event_id=client_event_id,
                kind=kind,
                shown_at=shown_at,
                hidden_at=hidden_at,
                sent_at=sent_at,
            )
    elif hidden is not None:
        row_shown = core.utc(row.shown_at)
        if row.hidden_at is not None or current > row_shown + FOCUS_EVENT_UPDATE_LIMIT:
            # Already closed, or too old to matter: never reopened or moved.
            db.commit()
            return _refused(client_event_id)
        # The stored start counts, not the one in this report.
        row.hidden_at = min(
            max(hidden, row_shown),
            current + exit_rules.FOCUS_MARGIN,
            row_shown + exit_rules.OPEN_FOCUS_EVENT_MAX,
        )
        db.commit()
    else:
        db.commit()
    return {
        "accepted": True,
        "id": str(row.id),
        "client_event_id": row.client_event_id,
        "shown_at": core.iso(row.shown_at),
        "hidden_at": core.iso(row.hidden_at),
    }
