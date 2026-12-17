"""Spec 022: the tracker's Assessments section (contracts.md section 3).

Every route is device authenticated; the employee is the device's own. The
services are the portal's (catalogue, requests, released results), so no rule
differs from the portal. Questionnaires, the staff survey and check-ins are
listed as "due" only: the tracker opens the portal for them, so the
screenshot-pause rules apply unchanged.

Results never carry correct answers (the portal serializer).
"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import availability
from app.models import Device, Employee
from app.models.assessments import AssessmentExamRequest
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_open, assessment_results
from app.services.assigned_device import exam_device

# Exams taken longer ago than this leave the tracker's list (they stay in results).
DONE_SHOWN_DAYS = 30
EXAM_ROWS = 50


def employee_of(db: Session, device: Device) -> Employee:
    """The device's own employee (``get_current_device`` already checked he is active)."""
    employee = db.scalar(
        select(Employee).where(
            Employee.id == device.employee_id,
            Employee.company_id == device.company_id,
            Employee.status == "active",
            Employee.archived_at.is_(None),
        )
    )
    if employee is None:
        raise ApiError("UNAUTHORIZED", "This account cannot use assessments.", 401)
    return employee


def _exams(db: Session, employee: Employee) -> list[dict]:
    company = employee.company_id
    current = core.now()
    recent = current - timedelta(days=DONE_SHOWN_DAYS)
    rows = db.execute(
        select(AssessmentExamRequest, HciInstrument.title, HciInstrument.time_limit_minutes)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id == employee.id,
            HciInstrument.company_id == company,
            or_(
                AssessmentExamRequest.status.in_(core.OPEN_STATUSES),
                and_(
                    AssessmentExamRequest.status == "completed",
                    AssessmentExamRequest.updated_at >= recent,
                ),
            ),
        )
        .order_by(AssessmentExamRequest.created_at.desc(), AssessmentExamRequest.id)
        .limit(EXAM_ROWS)
    ).all()
    ids = [request.id for request, _title, _minutes in rows]
    attempts = (
        dict(
            db.execute(
                select(HciAssignment.exam_request_id, HciAssignment.status).where(
                    HciAssignment.company_id == company,
                    HciAssignment.employee_id == employee.id,
                    HciAssignment.exam_request_id.in_(ids),
                    HciAssignment.reset_at.is_(None),
                    HciAssignment.status != core.VOIDED_STATUS,
                )
            ).all()
        )
        if ids
        else {}
    )
    output = []
    for request, title, minutes in rows:
        window = availability.window_state(current, request.available_from, request.available_until)
        output.append(
            {
                "request_id": str(request.id),
                "test_name": title,
                "minutes": minutes or 0,
                "state": availability.list_state(
                    request_status=request.status,
                    attempt_status=attempts.get(request.id),
                    window=window,
                ),
                "available_from": core.iso(request.available_from),
                "available_until": core.iso(request.available_until),
                "window_state": window,
                "due_at": core.iso(request.due_at),
            }
        )
    return output


def _due(db: Session, employee: Employee) -> list[dict]:
    """Questionnaires, the staff survey and check-ins open now (portal data)."""
    overview = assessment_open.overview(db, employee)
    due = []
    for item in overview["assignments"]:
        if not item.get("available"):
            continue
        kind = "checkin" if item["kind"] in ("checkin", "wellbeing") else "questionnaire"
        due.append(
            {
                "kind": kind,
                "title": item["title"],
                "due_at": item.get("due_at") or item.get("closes_at"),
            }
        )
    survey = overview.get("survey")
    if survey and not survey.get("answered"):
        due.append({"kind": "survey", "title": "Staff survey", "due_at": survey.get("closes_at")})
    return due


def _exam_device(db: Session, employee: Employee, device: Device | None) -> dict:
    """Spec 022: may this computer open exams without a code? ``state`` is
    chosen | only | unchosen | none; ``this_device`` is True when it is the
    employee's exam device."""
    decision = exam_device(db, employee)
    return {
        "state": decision.state,
        "this_device": bool(
            device is not None and decision.device is not None and decision.device.id == device.id
        ),
    }


def summary(db: Session, employee: Employee, device: Device | None = None) -> dict:
    core.void_unstarted_attempts(db, employee.company_id, employee_id=employee.id)
    exams = _exams(db, employee)
    requests, _meta = core.own_requests(db, employee, 1, 25)
    due = _due(db, employee)
    results = [
        row
        for row in assessment_results.my_results(db, employee)["results"]
        if row.get("released_at")
    ]
    db.commit()
    return {
        "exams": exams,
        "requests": requests,
        "due": due,
        "results": results,
        "time_zone": core.company_time_zone(db, employee.company_id),
        "exam_device": _exam_device(db, employee, device),
        "badge": sum(1 for row in exams if row["state"] == "ready") + len(due),
    }


def cancel(db: Session, employee: Employee, request_id: UUID, expected_revision: int) -> dict:
    return core.cancel_request(db, employee, request_id, expected_revision)
