from datetime import UTC, date, datetime, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.api.v1.admin_utils import day_bounds, get_company_settings
from app.api.v1.team_auth import accessible_employee_ids_statement
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, Device, Employee, Screenshot, WorkSession
from app.services.attendance import current_idle_contexts
from app.services.employee_archive import current_employee_clause

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/work-trend")
def work_trend(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    start_date: date,
    end_date: date,
    team_id: UUID | None = None,
):
    if end_date < start_date:
        raise ApiError("INVALID_DATE_RANGE", "End date must be on or after start date.", 400)
    if (end_date - start_date).days > 30:
        raise ApiError("DATE_RANGE_TOO_LARGE", "Dashboard trend is limited to 31 days.", 400)

    from app.services.timesheets import timesheet_rows

    rows = timesheet_rows(
        db,
        current_admin.company_id,
        start_date,
        end_date,
        team_id=team_id,
        current_admin=current_admin,
        refresh_current_attendance=False,
        include_screenshot_counts=False,
    )
    return success_response(
        data=[
            {
                "employee_id": row["employee_id"],
                "team_id": row["team_id"],
                "date": row["date"],
                "total_tracked_seconds": row["total_tracked_seconds"],
                "active_seconds": row["active_seconds"],
                "idle_seconds": row["idle_seconds"],
                "adjustment_seconds": row["adjustment_seconds"],
                "deducted_seconds": row["deducted_seconds"],
            }
            for row in rows
        ]
    )


@router.get("/summary")
def summary(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
):
    settings = get_company_settings(db, current_admin.company_id)
    offline_cutoff = datetime.now(UTC) - timedelta(minutes=settings.offline_threshold_minutes)
    start, end = day_bounds(date.today())

    employee_scope = accessible_employee_ids_statement(db, current_admin, team_id)

    def scoped(statement, employee_column):
        return (
            statement.where(employee_column.in_(employee_scope))
            if employee_scope is not None
            else statement
        )

    total_employees_query = scoped(
        select(func.count())
        .select_from(Employee)
        .where(Employee.company_id == current_admin.company_id, current_employee_clause()),
        Employee.id,
    )
    online_employees_query = scoped(
        select(func.count(func.distinct(Device.employee_id))).where(
            Device.company_id == current_admin.company_id,
            Device.last_seen_at >= offline_cutoff,
            Device.revoked_at.is_(None),
        ),
        Device.employee_id,
    )
    idle_candidates_query = scoped(
        select(Employee)
        .join(WorkSession, WorkSession.employee_id == Employee.id)
        .join(Device, Device.employee_id == Employee.id)
        .where(
            WorkSession.company_id == current_admin.company_id,
            WorkSession.status.in_(["idle", "locked", "sleeping"]),
            WorkSession.ended_at.is_(None),
            Device.company_id == current_admin.company_id,
            Device.last_seen_at >= offline_cutoff,
            Device.revoked_at.is_(None),
        ),
        Employee.id,
    )
    screenshots_today_query = scoped(
        select(func.count()).where(
            Screenshot.company_id == current_admin.company_id,
            Screenshot.captured_at.between(start, end),
            Screenshot.deleted_at.is_(None),
        ),
        Screenshot.employee_id,
    )
    (
        total_employees,
        connected_employees,
        screenshots_today,
    ) = db.execute(
        select(
            total_employees_query.scalar_subquery(),
            online_employees_query.scalar_subquery(),
            screenshots_today_query.scalar_subquery(),
        )
    ).one()
    idle_candidates = db.scalars(idle_candidates_query).unique().all()
    idle_contexts = list(
        current_idle_contexts(db, employees=idle_candidates).values()
    )
    idle_employees = sum(context == "accountable" for context in idle_contexts)
    on_break_employees = sum(context == "on_break" for context in idle_contexts)
    off_shift_employees = max(
        0,
        len(idle_candidates) - idle_employees - on_break_employees,
    )
    online_employees = max(0, int(connected_employees or 0) - off_shift_employees)
    from app.services.timesheets import timesheet_rows

    canonical_today = timesheet_rows(
        db,
        current_admin.company_id,
        date.today(),
        date.today(),
        team_id=team_id,
        current_admin=current_admin,
    )
    tracked_seconds = sum(int(item["total_tracked_seconds"]) for item in canonical_today)

    return success_response(
        data={
            "total_employees": total_employees,
            "online_employees": online_employees,
            "idle_employees": idle_employees,
            "on_break_employees": on_break_employees,
            "off_shift_employees": off_shift_employees,
            "offline_employees": max(0, total_employees - int(connected_employees or 0)),
            "total_hours_today": round(tracked_seconds / 3600, 2),
            "screenshots_today": screenshots_today,
        }
    )
