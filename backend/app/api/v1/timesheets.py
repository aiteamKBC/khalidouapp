from datetime import date, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.api.deps import get_current_admin
from app.api.v1.admin_utils import apply_pagination, count_for, pagination_meta
from app.services.team_scope import apply_employee_scope
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, Employee
from app.services.financial_policy import company_today
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.services.timesheets import timesheet_rows

router = APIRouter(prefix="/timesheets", tags=["timesheets"])

@router.get("/daily")
def daily(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    day: date | None = None,
    team_id: UUID | None = None,
):
    target = day or date.today()
    return success_response(
        data=timesheet_rows(
            db,
            current_admin.company_id,
            target,
            target,
            team_id=team_id,
            current_admin=current_admin,
            refresh_current_attendance=False,
            include_empty_roster=True,
        )
    )


@router.get("/weekly")
def weekly(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    week_start: date | None = None,
    team_id: UUID | None = None,
):
    start = week_start or (date.today() - timedelta(days=date.today().weekday()))
    return success_response(
        data=timesheet_rows(
            db,
            current_admin.company_id,
            start,
            start + timedelta(days=6),
            team_id=team_id,
            current_admin=current_admin,
            refresh_current_attendance=False,
        )
    )


@router.get("/monthly")
def monthly(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    month_start: date | None = None,
    team_id: UUID | None = None,
):
    selected = month_start or company_today(db, current_admin.company_id)
    start, end = reporting_month_bounds(selected)
    return success_response(
        data=timesheet_rows(
            db,
            current_admin.company_id,
            start,
            end,
            team_id=team_id,
            current_admin=current_admin,
            refresh_current_attendance=False,
        )
    )


@router.get("/employee-options")
def employee_options(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=100),
):
    statement = select(Employee.id, Employee.name).where(
        Employee.company_id == current_admin.company_id,
        Employee.status == "active",
    )
    statement = apply_employee_scope(
        statement,
        db,
        current_admin,
        Employee.id,
        team_id,
    )
    total = count_for(db, statement)
    employees = db.execute(
        apply_pagination(statement.order_by(Employee.name, Employee.id), page, page_size)
    ).all()
    return success_response(
        data=[
            {
                "id": str(row_employee_id),
                "name": employee_name,
            }
            for row_employee_id, employee_name in employees
        ],
        meta=pagination_meta(total, page, page_size),
    )


@router.get("/employee/{employee_id}")
def employee_timesheet(
    employee_id: UUID,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    start_date: date | None = None,
    end_date: date | None = None,
    team_id: UUID | None = None,
):
    start = start_date or date.today()
    end = end_date or start
    return success_response(
        data=timesheet_rows(
            db,
            current_admin.company_id,
            start,
            end,
            employee_id,
            team_id=team_id,
            current_admin=current_admin,
        )
    )
