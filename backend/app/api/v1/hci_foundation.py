from uuid import UUID

from fastapi import APIRouter, Query

from app.api.hci_deps import Context, Database
from app.core.responses import success_response
from app.core.config import settings
from app.schemas.hci_foundation import AccessUpdate, DepartmentCreate, DepartmentUpdate
from app.services import hci_foundation as service
from app.services.hci_access import client_scope_key


router = APIRouter(prefix="/hci", tags=["hci-foundation"])


@router.get("/context")
def read_context(db: Database, context: Context):
    return success_response(
        {
            "capabilities": sorted(context.capabilities),
            "data_scope": context.admin.data_scope,
            "company_id": str(context.admin.company_id),
            "collection_enabled": settings.hci_collection_enabled,
            "scope_key": client_scope_key(db, context),
        }
    )


@router.get("/departments")
def read_departments(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    active: bool | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_departments(db, context, search, active, page, page_size)
    return success_response(data, meta)


@router.post("/departments", status_code=201)
def create_department(payload: DepartmentCreate, db: Database, context: Context):
    return success_response(service.create_department(db, context, payload))


@router.get("/departments/{department_id}")
def read_department(department_id: UUID, db: Database, context: Context):
    return success_response(service.read_department(db, context, department_id))


@router.patch("/departments/{department_id}")
def update_department(
    department_id: UUID, payload: DepartmentUpdate, db: Database, context: Context
):
    return success_response(service.update_department(db, context, department_id, payload))


@router.get("/access")
def read_access(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_access(db, context, search, page, page_size)
    return success_response(data, meta)


@router.put("/access/{admin_id}")
def save_access(admin_id: UUID, payload: AccessUpdate, db: Database, context: Context):
    return success_response(service.update_access(db, context, admin_id, payload))
