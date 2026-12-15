"""Spec 016: a person's assessment report and its AI manager summary (HR only).

See specs/016-ai-reports/contracts.md. Routes authenticate, validate and
delegate to ``assessment_report``; HR is checked there (403 for anyone else).
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import ReportSummaryGenerate
from app.services import assessment_report
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments/people",
    tags=["assessments-reports"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.get("/{employee_id}/report")
def person_report(
    employee_id: UUID,
    db: Database,
    access: Access,
    attempt_ids: list[UUID] | None = Query(None, max_length=50),
    language: Literal["en", "ar"] = "en",
):
    return success_response(
        assessment_report.report_view(db, access, employee_id, attempt_ids, language)
    )


@router.get("/{employee_id}/summary")
def stored_summary(employee_id: UUID, db: Database, access: Access):
    """Spec 019: ``{"summary": <stored AI summary> | null}``; never generates."""
    return success_response({"summary": assessment_report.stored_summary(db, access, employee_id)})


@router.post("/{employee_id}/report/summary")
def generate_summary(
    employee_id: UUID, payload: ReportSummaryGenerate, db: Database, access: Access
):
    return success_response(
        assessment_report.generate_summary(
            db, access, employee_id, payload.attempt_ids, payload.language
        )
    )
