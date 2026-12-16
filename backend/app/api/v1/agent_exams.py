"""Spec 022: tracker exam ticket, exam hold, focus events and the tracker's
Assessments section. Owner: agent X. See specs/022-tracker-profile-jd/contracts.md
sections 2 and 3.

Device authenticated (``get_current_device``); every route acts for the
device's own employee only. Routes validate and delegate.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.assessment_deps import Database
from app.api.deps import DeviceAuthContext, get_current_device
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import (
    DeviceExamTicket,
    ExamRequestCreate,
    Revisioned,
    TrackerFocusEvent,
)
from app.services import (
    assessment_exam_hold,
    assessment_exams,
    assessment_own_device,
    assessment_tracker,
)
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/agent",
    tags=["desktop-agent"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
Device = Annotated[DeviceAuthContext, Depends(get_current_device)]
ME = "/me/assessments"


@router.post("/exam-ticket")
def exam_ticket(payload: DeviceExamTicket, db: Database, auth: Device):
    """A single-use ticket for the exam window (the key itself is never stored)."""
    return success_response(
        assessment_own_device.issue_ticket(
            db, auth.device, payload.window_key, payload.agent_version
        )
    )


@router.get("/exam-hold")
def exam_hold(db: Database, auth: Device):
    device = auth.device
    return success_response(
        assessment_exam_hold.exam_hold(db, device.company_id, device.employee_id)
    )


@router.post("/focus-events")
def focus_event(payload: TrackerFocusEvent, db: Database, auth: Device):
    return success_response(
        assessment_exam_hold.record_focus_event(
            db,
            auth.device,
            client_event_id=payload.client_event_id,
            kind=payload.kind,
            shown_at=payload.shown_at,
            hidden_at=payload.hidden_at,
            sent_at=payload.sent_at,
        )
    )


@router.get(f"{ME}/summary")
def summary(db: Database, auth: Device):
    employee = assessment_tracker.employee_of(db, auth.device)
    return success_response(assessment_tracker.summary(db, employee, auth.device))


@router.get(f"{ME}/catalogue")
def catalogue(db: Database, auth: Device):
    employee = assessment_tracker.employee_of(db, auth.device)
    return success_response(assessment_exams.catalogue(db, employee))


@router.post(f"{ME}/exam-requests", status_code=201)
def create_request(payload: ExamRequestCreate, db: Database, auth: Device):
    employee = assessment_tracker.employee_of(db, auth.device)
    return success_response(assessment_exams.create_request(db, employee, payload))


@router.post(f"{ME}/exam-requests/{{request_id}}/cancel")
def cancel_request(request_id: UUID, payload: Revisioned, db: Database, auth: Device):
    employee = assessment_tracker.employee_of(db, auth.device)
    return success_response(
        assessment_tracker.cancel(db, employee, request_id, payload.expected_revision)
    )
