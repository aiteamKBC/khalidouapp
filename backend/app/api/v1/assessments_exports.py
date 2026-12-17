"""Spec 018: bulk export of assessment results, and "generate missing summaries".

HR and general admin only (checked in ``assessment_exports``; 403 for leaders).
Routes authenticate, validate and delegate. Contract:
specs/018-results-export/contracts.md ("Jobs and API").
"""

from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Body, Depends
from fastapi.responses import FileResponse

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.services import assessment_exports
from app.services.assessment_access import require_assessments_enabled
from app.services.assessment_report_render import content_disposition

router = APIRouter(
    prefix="/assessments/admin",
    tags=["assessments-exports"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.post("/exports/preview")
def preview_export(db: Database, access: Access, payload: dict = Body(...)):
    return success_response(assessment_exports.preview_export(db, access, payload))


@router.post("/exports/summaries")
def start_summaries(
    background_tasks: BackgroundTasks, db: Database, access: Access, payload: dict = Body(...)
):
    return success_response(
        assessment_exports.start_summaries(db, access, payload, background_tasks)
    )


@router.post("/exports")
def start_export(
    background_tasks: BackgroundTasks, db: Database, access: Access, payload: dict = Body(...)
):
    return success_response(assessment_exports.start_export(db, access, payload, background_tasks))


@router.get("/exports")
def list_exports(db: Database, access: Access):
    return success_response(assessment_exports.list_exports(db, access))


@router.get("/exports/{export_id}")
def get_export(export_id: UUID, db: Database, access: Access):
    return success_response(assessment_exports.get_export(db, access, export_id))


@router.get("/exports/{export_id}/download")
def download_export(export_id: UUID, db: Database, access: Access):
    found = assessment_exports.download_export(db, access, export_id)
    return FileResponse(
        found["path"],
        media_type=found["media_type"],
        headers={
            "Content-Disposition": content_disposition(found["file_name"]),
            "X-Content-Type-Options": "nosniff",
        },
    )
