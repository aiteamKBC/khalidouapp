"""Spec 022: own-device exams from the Khaliduo tracker (no HR code).

Contract: specs/022-tracker-profile-jd/contracts.md section 2.

Trust chain (R05): the tracker, authenticated as its device, asks for a
single-use ticket (``kxt_`` + 32 random bytes, 60 s) bound to its employee,
its device and a per-window key that only the tracker's main process knows.
The exam page redeems the ticket with that key in the ``X-Khaliduo-Window``
header; the resulting exam session (``access = "own_device"``) keeps requiring
the same key on every request (``assessment_station.authenticate_session``).
A ticket pasted into another browser has no key and is refused.

R08: an own-device session lists the exams a code would cover, without the
code, and only on the employee's assigned device (``assigned_device``) while
HR's company switch ``own_device_exams`` is on.

Only SHA-256 hashes of the ticket and the window key are stored. Tickets,
keys and hashes are never logged.
"""

from datetime import datetime, timedelta
from hashlib import sha256
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.assessment_secrets import new_secret_token, token_hash
from app.core.exceptions import ApiError
from app.models import Device, Employee
from app.models.assessments import (
    AssessmentCompanySettings,
    AssessmentDeviceTicket,
    AssessmentExamRequest,
    AssessmentExamStationSession,
)
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_log, assessment_station
from app.services.agent_versions import is_agent_version_supported
from app.services.assessment_access import AssessmentAccess
from app.services.assigned_device import (
    UNCHOSEN,
    assigned_device,
    assigned_devices,
    device_change_pending,
    exam_device,
)
from app.services.audit import record_audit_log

TICKET_PREFIX = "kxt"
EXAM_PATH = "/exam"
TICKET_INVALID_TEXT = "This exam link can only be opened from the Khaliduo tracker."
REDEEM_REASONS = (
    "unknown",
    "reused",
    "expired",
    "no_window",
    "window_mismatch",
    "device_changed",
    "inactive",
    "setting_off",
)


def key_hash(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


# ---- company setting -----------------------------------------------------------------


def own_device_exams_enabled(db: Session, company_id: UUID) -> bool:
    """A missing row means the default (on)."""
    value = db.scalar(
        select(AssessmentCompanySettings.own_device_exams).where(
            AssessmentCompanySettings.company_id == company_id
        )
    )
    return True if value is None else bool(value)


def get_settings(db: Session, access: AssessmentAccess) -> dict:
    # Leaders read it too: assign dialogs show times in the company zone.
    access.require_leader_or_hr()
    company = access.admin.company_id
    return {
        "own_device_exams": own_device_exams_enabled(db, company),
        "time_zone": core.company_time_zone(db, company),
    }


def _close_own_device_sessions(db: Session, company: UUID) -> int:
    """Switch turned off (R05): end the company's open own-device sessions
    (``closed``), except one whose attempt is in progress: that attempt keeps
    saving and is submitted as usual (it cannot open another exam)."""
    running = select(HciAssignment.id).where(
        HciAssignment.company_id == company, HciAssignment.status == "in_progress"
    )
    current = core.now()
    rows = db.scalars(
        select(AssessmentExamStationSession)
        .where(
            AssessmentExamStationSession.company_id == company,
            AssessmentExamStationSession.access == assessment_station.OWN_DEVICE,
            AssessmentExamStationSession.ended_at.is_(None),
            or_(
                AssessmentExamStationSession.attempt_id.is_(None),
                AssessmentExamStationSession.attempt_id.not_in(running),
            ),
        )
        .with_for_update()
    ).all()
    for row in rows:
        row.ended_at, row.end_reason = current, "closed"
    return len(rows)


def update_settings(db: Session, access: AssessmentAccess, own_device_exams: bool) -> dict:
    access.require_hr()
    company = access.admin.company_id
    row = db.scalar(
        select(AssessmentCompanySettings)
        .where(AssessmentCompanySettings.company_id == company)
        .with_for_update()
    )
    before = True if row is None else bool(row.own_device_exams)
    if row is None:
        row = AssessmentCompanySettings(company_id=company)
        db.add(row)
    row.own_device_exams = bool(own_device_exams)
    row.updated_at = core.now()
    row.updated_by_admin_user_id = access.admin.id
    closed = 0 if own_device_exams else _close_own_device_sessions(db, company)
    record_audit_log(
        db,
        access.admin,
        "assessment_settings_updated",
        "assessment_company_settings",
        details={
            "own_device_exams": {"from": before, "to": bool(own_device_exams)},
            "own_device_sessions_closed": closed,
        },
    )
    db.commit()
    return {
        "own_device_exams": bool(row.own_device_exams),
        "time_zone": core.company_time_zone(db, company),
    }


# ---- ticket (device authenticated) ------------------------------------------------------


def _refuse_ticket(
    db: Session, device: Device, reason: str, code: str, message: str, details=None
) -> ApiError:
    assessment_log.error(
        db,
        "own_device_ticket_refused",
        company_id=device.company_id,
        summary=f"Exam ticket refused ({reason})",
        employee_id=device.employee_id,
        details={"reason": reason, "error_code": code, "status": 403, "step": "ticket"},
        group_key=f"own_device_ticket_refused:{reason}",
    )
    db.commit()
    return ApiError(code, message, 403, details=details or {})


def issue_ticket(db: Session, device: Device, window_key: str, agent_version: str) -> dict:
    """Checks, in order: company switch, active employee, assigned device, no
    pending change, tracker version. Each refusal is logged and answered 403."""
    from app.core.config import settings

    company = device.company_id
    if not own_device_exams_enabled(db, company):
        raise _refuse_ticket(
            db,
            device,
            "setting_off",
            "OWN_DEVICE_EXAMS_OFF",
            "Exams without a code are turned off. Ask HR for a code.",
        )
    employee = db.scalar(
        select(Employee).where(Employee.id == device.employee_id, Employee.company_id == company)
    )
    if employee is None or employee.status != "active" or employee.archived_at is not None:
        raise _refuse_ticket(
            db, device, "inactive", "EMPLOYEE_NOT_ACTIVE", "This account cannot open exams."
        )
    decision = exam_device(db, employee)
    if decision.state == UNCHOSEN:
        raise _refuse_ticket(
            db,
            device,
            "exam_device_unconfirmed",
            "EXAM_DEVICE_NOT_CONFIRMED",
            "Ask HR to confirm your exam device. Until then, ask HR for a code.",
        )
    assigned = decision.device
    if assigned is None or assigned.id != device.id:
        raise _refuse_ticket(
            db,
            device,
            "not_assigned",
            "DEVICE_NOT_ASSIGNED",
            "Exams open only on your assigned computer. Ask HR for a code.",
        )
    if device_change_pending(db, device):
        raise _refuse_ticket(
            db,
            device,
            "change_pending",
            "DEVICE_CHANGE_PENDING",
            "This computer is waiting for HR to confirm a change. Ask HR for a code.",
        )
    minimum = settings.assessment_own_device_min_agent_version
    if not is_agent_version_supported(agent_version, minimum):
        raise _refuse_ticket(
            db,
            device,
            "tracker_too_old",
            "TRACKER_TOO_OLD",
            f"Update Khaliduo to {minimum} or later to open exams without a code.",
            {"minimum": minimum},
        )
    current = core.now()
    ticket = new_secret_token(TICKET_PREFIX)
    row = AssessmentDeviceTicket(
        company_id=company,
        employee_id=employee.id,
        device_id=device.id,
        ticket_hash=token_hash(ticket),
        window_key_hash=key_hash(window_key),
        agent_version=agent_version[:40],
        issued_at=current,
        expires_at=current + timedelta(seconds=settings.assessment_device_ticket_seconds),
    )
    db.add(row)
    assessment_log.activity(
        db,
        "own_device_ticket_issued",
        company_id=company,
        summary="Exam ticket issued to the assigned computer",
        employee_id=employee.id,
        details={"device_id": str(device.id)},
    )
    db.commit()
    return {"ticket": ticket, "expires_at": core.iso(row.expires_at), "exam_path": EXAM_PATH}


# ---- redeem (exam page) ------------------------------------------------------------------


def _ticket_invalid() -> ApiError:
    return ApiError("EXAM_TICKET_INVALID", TICKET_INVALID_TEXT, 401)


def _log_redeem_refused(db: Session, company: UUID, employee_id: UUID | None, reason: str) -> None:
    assessment_log.error(
        db,
        "own_device_ticket_refused",
        company_id=company,
        summary=f"Exam ticket refused at the exam page ({reason})",
        employee_id=employee_id,
        details={
            "reason": reason,
            "error_code": "EXAM_TICKET_INVALID",
            "status": 401,
            "step": "redeem",
        },
        group_key=f"own_device_ticket_refused:{reason}",
    )


def _redeem_refusal(
    db: Session, row: AssessmentDeviceTicket, window_key: str | None, current: datetime
) -> str | None:
    if row.redeemed_at is not None:
        return "reused"
    if current >= core.utc(row.expires_at):
        return "expired"
    if not window_key:
        return "no_window"
    if key_hash(window_key) != row.window_key_hash:
        return "window_mismatch"
    employee = db.scalar(
        select(Employee).where(
            Employee.id == row.employee_id, Employee.company_id == row.company_id
        )
    )
    if employee is None or employee.status != "active" or employee.archived_at is not None:
        return "inactive"
    # HR may have turned the switch off after the ticket was issued.
    if not own_device_exams_enabled(db, row.company_id):
        return "setting_off"
    device = assigned_device(db, employee)
    if device is None or device.id != row.device_id or device_change_pending(db, device):
        return "device_changed"
    return None


def redeem_ticket(db: Session, ticket: str, window_key: str | None) -> dict:
    """Open an own-device exam session; one refusal message for every reason."""
    current = core.now()
    row = None
    if ticket.startswith(f"{TICKET_PREFIX}_") and len(ticket) <= 200:
        row = db.scalar(
            select(AssessmentDeviceTicket)
            .where(AssessmentDeviceTicket.ticket_hash == token_hash(ticket))
            .with_for_update()
        )
    if row is None:
        # An unknown ticket has no known owner: refused without a log entry
        # (a window key sent with it proves nothing about whose it is, R08).
        db.commit()
        raise _ticket_invalid()
    reason = _redeem_refusal(db, row, window_key, current)
    if reason is not None:
        # Single use: a refused ticket is spent as well.
        if row.redeemed_at is None:
            row.redeemed_at = current
        _log_redeem_refused(db, row.company_id, row.employee_id, reason)
        db.commit()
        raise _ticket_invalid()
    row.redeemed_at = current
    employee = db.get(Employee, row.employee_id)
    assessment_log.activity(
        db,
        "own_device_session_started",
        company_id=row.company_id,
        summary="Exam page opened from the tracker on the assigned computer",
        employee_id=row.employee_id,
        details={"device_id": str(row.device_id)},
    )
    result = assessment_station.open_own_device_session(
        db, employee, current, device_id=row.device_id, window_key_hash=row.window_key_hash
    )
    row.session_id = result.pop("_session_id")
    db.commit()
    return result


# ---- editor note (HR / test author) ------------------------------------------------------


def tracker_readiness(db: Session, access: AssessmentAccess, instrument_id: UUID) -> dict:
    """``{minimum_version, below_count, assigned_count}``: the people with an
    open request for this test whose assigned device runs an older tracker, or
    who have no assigned device."""
    from app.core.config import settings

    access.require_leader_or_hr()
    company = access.admin.company_id
    instrument = db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == instrument_id, HciInstrument.company_id == company
        )
    )
    if instrument is None or not access.can_edit(instrument):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    employee_ids = list(
        db.scalars(
            select(AssessmentExamRequest.employee_id)
            .join(Employee, Employee.id == AssessmentExamRequest.employee_id)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.instrument_id == instrument.id,
                AssessmentExamRequest.status.in_(core.OPEN_STATUSES),
                Employee.company_id == company,
                Employee.status == "active",
            )
            .distinct()
            .limit(5000)
        )
    )
    minimum = settings.assessment_own_device_min_agent_version
    devices = assigned_devices(db, company, employee_ids)
    below = sum(
        1
        for employee_id in employee_ids
        if employee_id not in devices
        or not is_agent_version_supported(devices[employee_id].agent_version, minimum)
    )
    return {
        "minimum_version": minimum,
        "below_count": below,
        "assigned_count": len(employee_ids),
    }
