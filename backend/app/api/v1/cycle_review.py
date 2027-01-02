from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser
from app.services.cycle_review import cycle_page
from app.services.cycle_workbook import export_cycle
from app.services.permissions import require_capability

router = APIRouter(prefix="/cycle-review", tags=["attendance"])
Admin = Annotated[AdminUser, Depends(get_current_admin)]
Database = Annotated[Session, Depends(get_db)]


@router.get("")
def get_cycle(
    admin: Admin,
    db: Database,
    start: date,
    end: date,
    after: UUID | None = None,
    arrivals: bool = False,
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "private, no-store"
    require_capability(admin, "payroll.view")
    return success_response(data=cycle_page(db, admin, start, end, after=after, arrivals=arrivals))


class CycleExport(BaseModel):
    start: date
    end: date
    employees: list[UUID] = Field(min_length=1, max_length=1000)


@router.post("/export")
def download_cycle(admin: Admin, db: Database, selection: CycleExport):
    require_capability(admin, "payroll.view")
    require_capability(admin, "reports.export")
    content = export_cycle(db, admin, selection.start, selection.end, selection.employees)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'attachment; filename="monitoring-{selection.start}-{selection.end}.xlsx"',
        },
    )
