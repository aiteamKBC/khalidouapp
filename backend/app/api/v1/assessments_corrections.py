"""Spec 020 part 3: corrections to a released result and re-mark from current keys.

HR and general admin only (403 for anyone else). See
specs/020-choices-and-remark/contracts.md section 3. Routes authenticate,
validate and delegate to ``services.assessment_corrections``.

Spec 021 adds ``PUT/DELETE .../exit-exemption`` here (same prefix, HR and
general admin only): "No forced submit for this attempt", before Start.
"""

from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessment_corrections import RemarkApply, ResultCorrection
from app.schemas.assessments import ExitExemption
from app.services import assessment_corrections, assessment_exam_exits
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments/attempts/{attempt_id}",
    tags=["assessments-corrections"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.get("/correction")
def correction(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_corrections.correction(db, access, attempt_id))


@router.post("/corrections")
def correct(attempt_id: UUID, payload: ResultCorrection, db: Database, access: Access):
    return success_response(assessment_corrections.correct(db, access, attempt_id, payload))


@router.get("/corrections")
def history(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_corrections.history(db, access, attempt_id))


@router.post("/remark/preview")
def remark_preview(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_corrections.remark_preview(db, access, attempt_id))


@router.post("/remark")
def remark(attempt_id: UUID, payload: RemarkApply, db: Database, access: Access):
    return success_response(assessment_corrections.remark(db, access, attempt_id, payload))


@router.put("/exit-exemption")
def set_exit_exemption(attempt_id: UUID, payload: ExitExemption, db: Database, access: Access):
    return success_response(
        assessment_exam_exits.set_exemption(db, access, attempt_id, payload.reason)
    )


@router.delete("/exit-exemption")
def clear_exit_exemption(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_exam_exits.clear_exemption(db, access, attempt_id))
