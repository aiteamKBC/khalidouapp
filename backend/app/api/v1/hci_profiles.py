from uuid import UUID

from fastapi import APIRouter, Query

from app.api.hci_deps import Context, Database
from app.core.responses import success_response
from app.schemas.hci_profile import ProfileUpdate
from app.services import hci_profiles as service


router = APIRouter(prefix="/hci/employees", tags=["hci-profiles"])


@router.get("")
def list_profiles(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    department_id: UUID | None = None,
    unassigned: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_profiles(
        db, context, search, department_id, unassigned, page, page_size
    )
    return success_response(data, meta)


@router.get("/{employee_id}")
def read_profile(employee_id: UUID, db: Database, context: Context):
    return success_response(service.read_profile(db, context, employee_id))


@router.put("/{employee_id}")
def save_profile(employee_id: UUID, payload: ProfileUpdate, db: Database, context: Context):
    return success_response(service.save_profile(db, context, employee_id, payload))
