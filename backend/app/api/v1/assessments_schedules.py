"""Spec 024: questionnaire schedules, their calendar, care details and AI status.

Contract: specs/024-questionnaires/contracts.md sections 1 and 7.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import Revisioned
from app.schemas.questionnaires import (
    MONTH_PATTERN,
    CareSettings,
    ScheduleAddTests,
    ScheduleCreate,
    SchedulePreview,
    ScheduleStatus,
    ScheduleUpdate,
)
from app.services import assessment_ai_status, assessment_care, assessment_schedules
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments",
    tags=["assessments-schedules"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.get("/schedules")
def list_schedules(db: Database, access: Access):
    return success_response(assessment_schedules.list_schedules(db, access))


@router.post("/schedules/preview")
def preview(payload: SchedulePreview, db: Database, access: Access):
    return success_response(assessment_schedules.preview(db, access, payload))


@router.post("/schedules", status_code=201)
def create(payload: ScheduleCreate, db: Database, access: Access):
    return success_response(assessment_schedules.create(db, access, payload))


@router.get("/schedules/calendar")
def calendar(db: Database, access: Access, month: str = Query(pattern=MONTH_PATTERN)):
    return success_response(assessment_schedules.calendar(db, access, month))


@router.put("/schedules/{schedule_id}")
def change(schedule_id: UUID, payload: ScheduleUpdate, db: Database, access: Access):
    return success_response(assessment_schedules.change(db, access, schedule_id, payload))


@router.post("/schedules/{schedule_id}/tests")
def add_tests(schedule_id: UUID, payload: ScheduleAddTests, db: Database, access: Access):
    return success_response(assessment_schedules.add_tests(db, access, schedule_id, payload))


@router.post("/schedules/{schedule_id}/tests/{instrument_id}/remove")
def remove_test(
    schedule_id: UUID, instrument_id: UUID, payload: Revisioned, db: Database, access: Access
):
    return success_response(
        assessment_schedules.remove_test(
            db, access, schedule_id, instrument_id, payload.expected_revision
        )
    )


@router.post("/schedules/{schedule_id}/status")
def change_status(schedule_id: UUID, payload: ScheduleStatus, db: Database, access: Access):
    return success_response(assessment_schedules.change_status(db, access, schedule_id, payload))


@router.get("/settings/care")
def read_care(db: Database, access: Access):
    return success_response(assessment_care.read(db, access))


@router.put("/settings/care")
def save_care(payload: CareSettings, db: Database, access: Access):
    return success_response(assessment_care.save(db, access, payload))


@router.get("/settings/ai-status")
def ai_status(access: Access):
    return success_response(assessment_ai_status.read(access))
