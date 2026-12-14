"""Spec 013 — exam catalogue, requests, approvals, codes, devices, results (section 3). Owner: agent A. See specs/013-employee-assessments/contracts.md.

Routes authenticate, validate and delegate. Employee routes use the portal
token (``get_current_employee``); admin routes use ``access_for``.
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import (
    AiMarkChange,
    AiMarkingBatch,
    AttemptReset,
    ExamDecision,
    ExamDeviceCreate,
    ExamDeviceUpdate,
    ExamDirectAssign,
    ExamRequestCreate,
    HumanMarks,
    Revisioned,
)
from app.services import (
    assessment_ai_marking,
    assessment_devices,
    assessment_exams,
    assessment_marking_ai,
    assessment_results,
)
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="",
    tags=["assessments-exam"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)

PORTAL = "/employee-portal/assessments"
ADMIN = "/assessments"
Page = Query(1, ge=1)
PageSize = Query(25, ge=1, le=100)


# ---- employee portal --------------------------------------------------------


@router.get(f"{PORTAL}/catalogue")
def catalogue(db: Database, person: Person):
    return success_response(assessment_exams.catalogue(db, person))


@router.post(f"{PORTAL}/exam-requests", status_code=201)
def create_request(payload: ExamRequestCreate, db: Database, person: Person):
    return success_response(assessment_exams.create_request(db, person, payload))


@router.get(f"{PORTAL}/exam-requests")
def own_requests(db: Database, person: Person, page: int = Page, page_size: int = PageSize):
    rows, meta = assessment_exams.own_requests(db, person, page, page_size)
    return success_response(rows, meta)


@router.post(f"{PORTAL}/exam-requests/{{request_id}}/cancel")
def cancel_request(request_id: UUID, payload: Revisioned, db: Database, person: Person):
    return success_response(
        assessment_exams.cancel_request(db, person, request_id, payload.expected_revision)
    )


@router.get(f"{PORTAL}/results")
def own_results(db: Database, person: Person):
    return success_response(assessment_results.my_results(db, person))


# ---- admin: requests, codes, sessions -----------------------------------------


@router.get(f"{ADMIN}/exam-requests")
def admin_requests(
    db: Database,
    access: Access,
    stage: Literal["leader", "hr", "approved", "closed"] | None = None,
    team_id: UUID | None = None,
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_exams.admin_requests(db, access, stage, team_id, page, page_size)
    return success_response(rows, meta)


@router.post(f"{ADMIN}/exam-requests/{{request_id}}/leader-decision")
def leader_decision(request_id: UUID, payload: ExamDecision, db: Database, access: Access):
    return success_response(assessment_exams.leader_decision(db, access, request_id, payload))


@router.post(f"{ADMIN}/exam-requests/{{request_id}}/hr-decision")
def hr_decision(request_id: UUID, payload: ExamDecision, db: Database, access: Access):
    return success_response(assessment_exams.hr_decision(db, access, request_id, payload))


@router.post(f"{ADMIN}/exam-assignments", status_code=201)
def direct_assign(payload: ExamDirectAssign, db: Database, access: Access):
    return success_response(assessment_exams.direct_assign(db, access, payload))


@router.post(f"{ADMIN}/exam-requests/{{request_id}}/code")
def reveal_code(request_id: UUID, payload: Revisioned, db: Database, access: Access):
    return success_response(
        assessment_exams.reveal_code(db, access, request_id, payload.expected_revision)
    )


@router.get(f"{ADMIN}/exam-sessions")
def exam_sessions(
    db: Database,
    access: Access,
    state: Literal["waiting", "in_progress", "finished"] | None = None,
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_exams.exam_sessions(db, access, state, page, page_size)
    return success_response(rows, meta)


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/reset")
def reset_attempt(attempt_id: UUID, payload: AttemptReset, db: Database, access: Access):
    return success_response(assessment_exams.reset_attempt(db, access, attempt_id, payload))


# ---- admin: exam devices ----------------------------------------------------------


@router.get(f"{ADMIN}/exam-devices")
def list_devices(db: Database, access: Access):
    return success_response(assessment_devices.list_devices(db, access))


@router.post(f"{ADMIN}/exam-devices", status_code=201)
def create_device(payload: ExamDeviceCreate, db: Database, access: Access):
    return success_response(assessment_devices.create_device(db, access, payload))


@router.patch(f"{ADMIN}/exam-devices/{{device_id}}")
def update_device(device_id: UUID, payload: ExamDeviceUpdate, db: Database, access: Access):
    return success_response(assessment_devices.update_device(db, access, device_id, payload))


@router.post(f"{ADMIN}/exam-devices/{{device_id}}/pairing-code")
def pairing_code(device_id: UUID, payload: Revisioned, db: Database, access: Access):
    return success_response(
        assessment_devices.pairing_code(db, access, device_id, payload.expected_revision)
    )


# ---- admin: results, marking ------------------------------------------------


@router.get(f"{ADMIN}/results/grid")
def results_grid(
    db: Database, access: Access, team_id: UUID | None = None, subject_id: UUID | None = None
):
    return success_response(assessment_results.results_grid(db, access, team_id, subject_id))


@router.get(f"{ADMIN}/results")
def results(
    db: Database,
    access: Access,
    employee_id: UUID | None = None,
    team_id: UUID | None = None,
    kind: str | None = Query(None, max_length=20),
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_results.results(db, access, employee_id, team_id, kind, page, page_size)
    return success_response(rows, meta)


@router.get(f"{ADMIN}/employees/{{employee_id}}/assessments")
def employee_assessments(employee_id: UUID, db: Database, access: Access):
    return success_response(assessment_results.employee_assessments(db, access, employee_id))


@router.get(f"{ADMIN}/attempts/{{attempt_id}}/answers")
def answer_sheet(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_results.answer_sheet(db, access, attempt_id))


@router.get(f"{ADMIN}/marking")
def marking_queue(db: Database, access: Access, page: int = Page, page_size: int = PageSize):
    rows, meta = assessment_results.marking_queue(db, access, page, page_size)
    return success_response(rows, meta)


@router.get(f"{ADMIN}/marking/ai-summary")
def marking_ai_summary(db: Database, access: Access):
    """ "AI marked N answers, M sent to a person" for the tests this person marks."""
    return success_response(assessment_results.ai_marking_summary(db, access))


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/mark-with-ai")
def mark_with_ai(attempt_id: UUID, db: Database, access: Access):
    """HR: mark this attempt's waiting written answers with AI now. Returns when done."""
    return success_response(assessment_ai_marking.mark_now(db, access, attempt_id))


@router.post(f"{ADMIN}/marking/mark-with-ai")
def mark_waiting_with_ai(payload: AiMarkingBatch, db: Database, access: Access):
    """HR: mark up to 20 waiting attempts with AI now. Returns when done."""
    return success_response(assessment_ai_marking.mark_waiting(db, access, payload.attempt_ids))


@router.put(f"{ADMIN}/attempts/{{attempt_id}}/items/{{item_id}}/mark")
def change_ai_mark(
    attempt_id: UUID, item_id: str, payload: AiMarkChange, db: Database, access: Access
):
    """HR changes an AI mark; the AI mark stays in the history and the total is recalculated."""
    return success_response(
        assessment_results.change_ai_mark(
            db, access, attempt_id, item_id[:120], payload.mark, payload.expected_revision
        )
    )


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/marks")
def save_marks(attempt_id: UUID, payload: HumanMarks, db: Database, access: Access):
    return success_response(assessment_results.save_marks(db, access, attempt_id, payload))


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/items/{{item_id}}/suggest-mark")
def suggest_mark(attempt_id: UUID, item_id: str, db: Database, access: Access):
    """AI-suggested mark for one written answer. Advice only, never saved as a mark."""
    return success_response(
        assessment_marking_ai.suggest_mark(db, access, attempt_id, item_id[:120])
    )
