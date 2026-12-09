from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Query

from app.api.hci_deps import Context, Database
from app.core.responses import success_response
from app.services import hci_workspace as service
from app.services import hci_workspace_profiles as profiles, hci_workspace_keys as keys
from app.schemas.hci_workspace import PhotoInput, AnswerKeyInput
from app.schemas.hci_audience import DepartmentAllocation
from app.services import hci_workspace_audience as audience
from app.services import hci_workspace_demo as demo

router = APIRouter(prefix="/hci/workspace", tags=["hci-workspace"])


@router.get("/employees/{employee_id}/demonstration")
def demonstration(employee_id: UUID, db: Database, context: Context):
    return success_response(demo.read(db, context, employee_id))


@router.post("/employees/{employee_id}/demonstration")
def prepare_demonstration(employee_id: UUID, db: Database, context: Context):
    return success_response(demo.create(db, context, employee_id))


@router.get("/campaigns/{campaign_id}/department-audience")
def department_audience(
    campaign_id: UUID,
    department_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
):
    return success_response(audience.preview(db, context, campaign_id, department_id, page))


@router.post("/campaigns/{campaign_id}/department-allocation")
def department_allocation(
    campaign_id: UUID, payload: DepartmentAllocation, db: Database, context: Context
):
    return success_response(audience.allocate_department(db, context, campaign_id, payload))


@router.get("/employees/{employee_id}")
def profile(employee_id: UUID, db: Database, context: Context):
    return success_response(profiles.read(db, context, employee_id))


@router.put("/employees/{employee_id}/photo")
def photo(employee_id: UUID, payload: PhotoInput, db: Database, context: Context):
    return success_response(profiles.save_photo(db, context, employee_id, payload))


@router.get("/versions/{version_id}/answer-keys")
def answer_keys(version_id: UUID, db: Database, context: Context, page: int = Query(1, ge=1)):
    return success_response(keys.read_keys(db, context, version_id, page))


@router.put("/versions/{version_id}/answer-keys")
def save_answer(version_id: UUID, payload: AnswerKeyInput, db: Database, context: Context):
    return success_response(keys.save_key(db, context, version_id, payload))


@router.get("/overview")
def overview(
    db: Database,
    context: Context,
    department_id: UUID | None = None,
    instrument_id: UUID | None = None,
):
    return success_response(service.overview(db, context, department_id, instrument_id))


@router.get("/employees")
def employees(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    department_id: UUID | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    unassigned: bool = False,
):
    rows, meta = service.employee_page(
        db, context, search, department_id, page, page_size, unassigned
    )
    return success_response(rows, meta)


@router.get("/catalog")
def catalog(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    module: Literal["M1", "M2", "M3", "M4", "M5"] | None = None,
    state: Literal["draft", "in_review", "approved", "published", "retired"] | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    rows, meta = service.catalog(db, context, search, module, state, page, page_size)
    return success_response(rows, meta)
