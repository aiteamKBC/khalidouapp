"""Spec 014 — candidate assessments admin API (contracts.md section 3). Owner: agent A.

Routes authenticate, validate and delegate to ``assessment_candidates``. The
temporary password and the candidate code appear only in the response that
creates them and are never logged.
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessment_candidates import (
    CandidateCreate,
    CandidateExamsAdd,
    CandidateExtend,
    CandidateOutcomeInput,
    CandidateUpdate,
)
from app.schemas.assessments import Revisioned
from app.services import assessment_candidates
from app.services.assessment_access import (
    require_assessments_enabled,
    require_candidates_enabled,
)

router = APIRouter(
    prefix="/assessments/candidates",
    tags=["assessments-candidates"],
    dependencies=[
        Depends(require_assessments_enabled),
        Depends(require_candidates_enabled),
        Depends(no_store),
    ],
)


@router.get("")
def list_candidates(
    db: Database,
    access: Access,
    status: Literal["open", "hired", "not_hired", "all"] = "open",
    search: str | None = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    rows, meta = assessment_candidates.list_candidates(
        db, access, status, search, page, page_size
    )
    return success_response(rows, meta)


@router.get("/exam-options")
def exam_options(db: Database, access: Access, search: str | None = Query(None, max_length=120)):
    return success_response(assessment_candidates.exam_options(db, access, search))


@router.post("", status_code=201)
def create_candidate(payload: CandidateCreate, db: Database, access: Access):
    return success_response(assessment_candidates.create(db, access, payload))


@router.get("/{candidate_id}")
def candidate_detail(candidate_id: UUID, db: Database, access: Access):
    return success_response(assessment_candidates.detail(db, access, candidate_id))


@router.patch("/{candidate_id}")
def update_candidate(candidate_id: UUID, payload: CandidateUpdate, db: Database, access: Access):
    return success_response(assessment_candidates.update(db, access, candidate_id, payload))


@router.post("/{candidate_id}/exams")
def add_exams(candidate_id: UUID, payload: CandidateExamsAdd, db: Database, access: Access):
    return success_response(assessment_candidates.add_exams(db, access, candidate_id, payload))


@router.delete("/{candidate_id}/exams/{request_id}")
def remove_exam(
    candidate_id: UUID,
    request_id: UUID,
    db: Database,
    access: Access,
    expected_revision: int = Query(ge=1),
):
    return success_response(
        assessment_candidates.remove_exam(db, access, candidate_id, request_id, expected_revision)
    )


@router.post("/{candidate_id}/password")
def new_password(candidate_id: UUID, payload: Revisioned, db: Database, access: Access):
    return success_response(
        assessment_candidates.new_password(db, access, candidate_id, payload.expected_revision)
    )


@router.post("/{candidate_id}/code")
def reveal_code(candidate_id: UUID, db: Database, access: Access):
    return success_response(assessment_candidates.reveal_code(db, access, candidate_id))


@router.post("/{candidate_id}/extend")
def extend(candidate_id: UUID, payload: CandidateExtend, db: Database, access: Access):
    return success_response(assessment_candidates.extend(db, access, candidate_id, payload))


@router.post("/{candidate_id}/outcome")
def outcome(
    candidate_id: UUID,
    payload: CandidateOutcomeInput,
    background_tasks: BackgroundTasks,
    db: Database,
    access: Access,
):
    return success_response(
        assessment_candidates.outcome(db, access, candidate_id, payload, background_tasks)
    )


@router.delete("/{candidate_id}", status_code=204)
def delete_candidate(
    candidate_id: UUID,
    db: Database,
    access: Access,
    confirm: str = Query(min_length=1, max_length=255),
):
    assessment_candidates.delete_candidate(db, access, candidate_id, confirm)
    return Response(status_code=204)
