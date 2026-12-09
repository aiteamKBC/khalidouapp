from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser
from app.schemas.employee_profile import EmployeeProfileUpdate
from app.services import employee_profiles as service

router = APIRouter(prefix="/employees/{employee_id}/professional-profile", tags=["employees"])
Database = Annotated[Session, Depends(get_db)]
Admin = Annotated[AdminUser, Depends(get_current_admin)]


@router.get("")
def read_profile(employee_id: UUID, db: Database, admin: Admin):
    return success_response(service.read_profile(db, admin, employee_id))


@router.patch("")
def save_profile(employee_id: UUID, payload: EmployeeProfileUpdate, db: Database, admin: Admin):
    return success_response(service.save_profile(db, admin, employee_id, payload))


@router.get("/teams")
def memberships(
    employee_id: UUID,
    db: Database,
    admin: Admin,
    search: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_memberships(db, admin, employee_id, search, page, page_size)
    return success_response(data, meta)
