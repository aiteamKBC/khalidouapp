"""Spec 013/015 — exam catalogue, requests, approvals, codes, sessions, results. Owner: agent A.

See specs/013-employee-assessments/contracts.md and specs/015-exam-access/contracts.md.

Routes authenticate, validate and delegate. Employee routes use the portal
token (``get_current_employee``); admin routes use ``access_for``.
"""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.schemas.assessments import (
    AiMarkChange,
    AiMarkingBatch,
    AssessmentSettingsUpdate,
    AttemptReset,
    ExamDecision,
    ExamDirectAssign,
    ExamRequestCreate,
    ExamWindow,
    ExitExemption,
    HumanMarks,
    Revisioned,
)
from app.services import (
    assessment_ai_marking,
    assessment_employees_list,
    assessment_exam_exits,
    assessment_exams,
    assessment_marking_ai,
    assessment_overview,
    assessment_own_device,
    assessment_results,
    assessment_results_list,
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
def own_requests(
    db: Database,
    person: Person,
    page: int = Page,
    page_size: int = PageSize,
    status: str | None = None,
):
    rows, meta = assessment_exams.own_requests(db, person, page, page_size, status)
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


# Spec 021: "No forced submit for this attempt" before the person opens the exam.
@router.put(f"{ADMIN}/exam-requests/{{request_id}}/exit-exemption")
def set_request_exit_exemption(
    request_id: UUID, payload: ExitExemption, db: Database, access: Access
):
    return success_response(
        assessment_exam_exits.set_request_exemption(db, access, request_id, payload.reason)
    )


@router.delete(f"{ADMIN}/exam-requests/{{request_id}}/exit-exemption")
def clear_request_exit_exemption(request_id: UUID, db: Database, access: Access):
    return success_response(assessment_exam_exits.clear_request_exemption(db, access, request_id))


# Spec 022: optional availability window (UTC); 409 once the attempt started.
@router.put(f"{ADMIN}/exam-requests/{{request_id}}/availability")
def set_availability(request_id: UUID, payload: ExamWindow, db: Database, access: Access):
    return success_response(
        assessment_exams.set_availability(
            db, access, request_id, payload.available_from, payload.available_until
        )
    )


# Spec 022: company switches (HR and general admin).
@router.get(f"{ADMIN}/settings")
def assessment_settings(db: Database, access: Access):
    return success_response(assessment_own_device.get_settings(db, access))


@router.put(f"{ADMIN}/settings")
def update_assessment_settings(payload: AssessmentSettingsUpdate, db: Database, access: Access):
    return success_response(
        assessment_own_device.update_settings(db, access, payload.own_device_exams)
    )


# Spec 022: the editor note beside "Exits allowed".
@router.get(f"{ADMIN}/tests/{{instrument_id}}/tracker-readiness")
def tracker_readiness(instrument_id: UUID, db: Database, access: Access):
    return success_response(assessment_own_device.tracker_readiness(db, access, instrument_id))


@router.post(f"{ADMIN}/exam-assignments", status_code=201)
def direct_assign(payload: ExamDirectAssign, db: Database, access: Access):
    return success_response(assessment_exams.direct_assign(db, access, payload))


# Spec 015: one code per employee covers every exam ready for him now.
@router.get(f"{ADMIN}/exam-codes/ready")
def ready_for_code(
    db: Database,
    access: Access,
    search: str | None = Query(None, max_length=120),
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_exams.ready_for_code(db, access, search, page, page_size)
    return success_response(rows, meta)


@router.post(f"{ADMIN}/employees/{{employee_id}}/exam-code")
def reveal_employee_code(employee_id: UUID, db: Database, access: Access):
    return success_response(assessment_exams.reveal_employee_code(db, access, employee_id))


@router.get(f"{ADMIN}/exam-sessions")
def exam_sessions(db: Database, access: Access, page: int = Page, page_size: int = PageSize):
    rows, meta = assessment_exams.exam_sessions(db, access, page, page_size)
    return success_response(rows, meta)


@router.post(f"{ADMIN}/exam-sessions/{{session_id}}/close")
def close_exam_session(session_id: UUID, db: Database, access: Access):
    return success_response(assessment_exams.close_session(db, access, session_id))


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/reset")
def reset_attempt(attempt_id: UUID, payload: AttemptReset, db: Database, access: Access):
    return success_response(assessment_exams.reset_attempt(db, access, attempt_id, payload))


# ---- admin: overview (spec 019) ---------------------------------------------

DAY_PATTERN = r"^\d{4}-\d{2}-\d{2}$"


def _day(value: str | None, field: str) -> date | None:
    if value is None:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ApiError(
            "VALIDATION_ERROR", f"{field} must be a real date (YYYY-MM-DD).", 422
        ) from None


@router.get(f"{ADMIN}/overview/stats")
def overview_stats(
    db: Database,
    access: Access,
    date_from: str | None = Query(None, pattern=DAY_PATTERN),
    date_to: str | None = Query(None, pattern=DAY_PATTERN),
    team_id: UUID | None = None,
    person_type: Literal["employee", "candidate"] | None = None,
    preset: Literal["7d", "30d", "90d", "year"] | None = None,
):
    """Overview numbers for the admin's scope (HR: company, leader: his teams).

    ``preset`` picks the period when no explicit date is given."""
    return success_response(
        assessment_overview.overview_stats(
            db,
            access,
            _day(date_from, "date_from"),
            _day(date_to, "date_to"),
            team_id,
            person_type,
            preset,
        )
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
    search: str | None = Query(None, max_length=120),
    instrument_id: UUID | None = None,
    person_type: Literal["employee", "candidate"] | None = None,
    outcome: Literal["pass", "not_yet"] | None = None,
    state: Literal["released", "awaiting_marking", "held_for_review"] | None = None,
    date_from: str | None = Query(None, pattern=DAY_PATTERN),
    date_to: str | None = Query(None, pattern=DAY_PATTERN),
    submit_reason: Literal["person", "time_up", "forced"] | None = None,
    sort: Literal["submitted_at", "name", "test", "score"] = "submitted_at",
    direction: Literal["desc", "asc"] = "desc",
    page: int = Page,
    page_size: int = PageSize,
):
    """Spec 019 Results list: filters, sorting, candidates for HR (contract section 6)."""
    filters = assessment_results_list.ResultFilters(
        employee_id=employee_id,
        team_id=team_id,
        kind=kind,
        search=search,
        instrument_id=instrument_id,
        person_type=person_type,
        outcome=outcome,
        state=state,
        date_from=_day(date_from, "date_from"),
        date_to=_day(date_to, "date_to"),
        submit_reason=submit_reason,
        sort=sort,
        direction=direction,
    )
    rows, meta = assessment_results_list.results(db, access, filters, page, page_size)
    return success_response(rows, meta)


@router.get(f"{ADMIN}/employees")
def employees_list(
    db: Database,
    access: Access,
    search: str | None = Query(None, max_length=120),
    team_id: UUID | None = None,
    status: Literal["waiting", "all_done", "never"] | None = None,
    instrument_id: UUID | None = None,
    date_from: str | None = Query(None, pattern=DAY_PATTERN),
    date_to: str | None = Query(None, pattern=DAY_PATTERN),
    sort: Literal["name", "team", "done", "average", "last_exam"] = "name",
    direction: Literal["asc", "desc"] = "asc",
    exam_device: Literal["unchosen"] | None = None,
    page: int = Page,
    page_size: int = PageSize,
):
    """Spec 020 Employees list: every employee in scope with exam counts (section 4)."""
    filters = assessment_employees_list.EmployeeFilters(
        search=search,
        team_id=team_id,
        status=status,
        instrument_id=instrument_id,
        date_from=_day(date_from, "date_from"),
        date_to=_day(date_to, "date_to"),
        sort=sort,
        direction=direction,
        exam_device=exam_device,
    )
    rows, meta = assessment_employees_list.employees(db, access, filters, page, page_size)
    return success_response(rows, meta)


@router.get(f"{ADMIN}/employees/{{employee_id}}/assessments")
def employee_assessments(employee_id: UUID, db: Database, access: Access):
    return success_response(assessment_results.employee_assessments(db, access, employee_id))


@router.get(f"{ADMIN}/attempts/{{attempt_id}}/answers")
def answer_sheet(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_results.answer_sheet(db, access, attempt_id))


@router.get(f"{ADMIN}/marking")
def marking_queue(
    db: Database,
    access: Access,
    page: int = Page,
    page_size: int = PageSize,
    submit_reason: Literal["person", "time_up", "forced"] | None = None,
):
    rows, meta = assessment_results.marking_queue(db, access, page, page_size, submit_reason)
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


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/marking-opened")
def marking_opened(attempt_id: UUID, db: Database, access: Access):
    """Spec 021: Logs "marking started (person)", once per attempt per marker."""
    return success_response(assessment_results.marking_opened(db, access, attempt_id))


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/items/{{item_id}}/suggest-mark")
def suggest_mark(attempt_id: UUID, item_id: str, db: Database, access: Access):
    """AI-suggested mark for one written answer. Advice only, never saved as a mark."""
    return success_response(
        assessment_marking_ai.suggest_mark(db, access, attempt_id, item_id[:120])
    )
