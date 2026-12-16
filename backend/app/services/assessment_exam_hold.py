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

from app.models import Device
from app.models.assessments import AssessmentTrackerFocusEvent
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core


FOCUS_EVENT_MAX_DELAY = timedelta(minutes=2)
FOCUS_EVENT_MAX_AHEAD = timedelta(minutes=1)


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
    """Upsert by (device, client_event_id). ``sent_at`` (optional) moves both
    times onto the server clock, like exits from the exam page."""
    current = core.now()
    shown, hidden = core.utc(shown_at), core.utc(hidden_at)
    if sent_at is not None:
        shift = current - core.utc(sent_at)
        shown = shown + shift
        hidden = hidden + shift if hidden is not None else None
    if hidden is not None and hidden < shown:
        hidden = shown
    row = db.scalar(
        select(AssessmentTrackerFocusEvent).where(
            AssessmentTrackerFocusEvent.company_id == device.company_id,
            AssessmentTrackerFocusEvent.device_id == device.id,
            AssessmentTrackerFocusEvent.client_event_id == client_event_id,
        )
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
            return {"accepted": False, "client_event_id": client_event_id}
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
    else:
        if hidden is not None:
            row.hidden_at = max(hidden, core.utc(row.shown_at))
        db.commit()
    return {
        "accepted": True,
        "id": str(row.id),
        "client_event_id": row.client_event_id,
        "shown_at": core.iso(row.shown_at),
        "hidden_at": core.iso(row.hidden_at),
    }
